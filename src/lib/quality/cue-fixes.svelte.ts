import { DiagnosticError, diagnosticDetail } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import { untrack } from 'svelte';
import {
  cueFixesStart,
  cueFixesView,
  cueFixesCancel,
  SceneReviewFailure,
  timingStartError,
  timingSlotWait,
  timingSlotCancelWait,
  type CueFixOrigin,
  type CueFixesView,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
interface Input {
  canApply: boolean;
  document: DocumentSnapshot;
  cueId: number;
  session: number;
  context: string;
  epoch: number;
}
function proposalIdentity(input: Input) {
  return JSON.stringify([
    input.document.generation,
    input.document.revision,
    input.cueId,
    input.session,
    input.context,
    input.epoch,
  ]);
}
const api = {
  start: cueFixesStart,
  view: cueFixesView,
  cancel: cueFixesCancel,
  wait: timingSlotWait,
  cancelWait: timingSlotCancelWait,
};
/** Projection of one Rust plan. The shared timing worker owns computation;
 * DocumentSession alone adopts acceptance. No arithmetic or history here. */
export class CueFixes {
  view = $state.raw<CueFixesView | null>(null);
  error = $state('');
  detail = $state('');
  private report(message = '', cause?: unknown) {
    this.error = message;
    this.detail = diagnosticDetail(cause);
  }
  waitingForReview = $state(false);
  preparing = $state(false);
  accepting = $state(false);
  private alive = true;
  private sequence = 0;
  private identity = '';
  private input: Input | null = null;
  private id: number | null = null;
  private pending = false;
  private waitId: number | null = null;
  private origin: CueFixOrigin = 'automatic';
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private read: () => Input | null,
    private subtitles: Pick<DocumentSession, 'acceptCueFixes'>,
    private client = api,
  ) {
    $effect(() => {
      const input = this.read();
      const accepting = this.accepting;
      untrack(() => {
        if (!accepting) this.configure(input);
      });
    });
  }
  private configure(input: Input | null) {
    const identity = input ? proposalIdentity(input) : '';
    this.input = input;
    if (identity === this.identity) return;
    this.identity = identity;
    this.origin = 'automatic';
    ++this.sequence;
    this.clearTimer();
    this.cancelWait();
    if (this.id !== null) void this.client.cancel(this.id).catch(() => {});
    this.id = null;
    this.view = null;
    this.report();
    this.waitingForReview = false;
    // The automatic debounce is idle time, not worker progress.
    this.preparing = false;
    if (input) this.schedule(350);
  }
  private cancelWait() {
    if (this.waitId !== null)
      void this.client.cancelWait(this.waitId).catch(() => {});
    this.waitId = null;
  }
  private async resumeAfterRelease(id: number, sequence: number) {
    this.waitId = id;
    try {
      await this.client.wait(id);
    } catch (error) {
      if (this.alive && sequence === this.sequence) {
        this.waitingForReview = false;
        this.report(interfaceText().t('issues:fixesFailed'), error);
      }
      return;
    } finally {
      if (this.waitId === id) this.waitId = null;
    }
    if (this.alive && sequence === this.sequence) void this.poll();
  }
  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  private schedule(delay: number) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.poll();
    }, delay);
  }
  private async poll() {
    const input = this.input;
    if (!this.alive || !input || this.pending || this.accepting) return;
    const sequence = this.sequence;
    this.pending = true;
    this.preparing = true;
    try {
      if (this.id === null) {
        const id = await this.client.start(
          input.session,
          input.document,
          input.cueId,
          this.origin,
        );
        if (!this.alive || sequence !== this.sequence) {
          await this.client.cancel(id).catch(() => {});
          return;
        }
        this.waitingForReview = false;
        this.report();
        this.id = id;
      }
      const view = await this.client.view(this.id);
      if (!this.alive || sequence !== this.sequence) return;
      this.view = view;
      this.preparing = view.phase === 'preparing';
      if (view.error || view.phase === 'failed')
        this.report(interfaceText().t('issues:fixesFailed'), view.error);
      else this.report();
      if (this.preparing) this.schedule(200);
      else if (
        !this.error &&
        (view.phase !== 'reviewing' ||
          view.id !== this.id ||
          view.cueId !== String(input.cueId) ||
          view.key.generation !== input.document.generation ||
          view.key.revision !== input.document.revision ||
          view.key.epoch !== input.epoch)
      )
        this.report(interfaceText().t('issues:fixesExpired'));
    } catch (error) {
      const refusal = timingStartError(error);
      const waitId = refusal?.waitId;
      const current = this.alive && sequence === this.sequence;
      if (current) {
        this.waitingForReview =
          waitId != null &&
          (refusal?.kind === 'reviewOpen' ||
            (this.waitingForReview && refusal?.kind === 'workerBusy'));
        const message = {
          reviewOpen: 'fixesWaiting',
          workerBusy: 'fixesBusy',
          policyChanged: 'fixesPolicy',
          selectionEvidenceChanged: 'fixesScene',
          rejected: 'fixesFailed',
        } as const;
        this.report(
          interfaceText().t(message[refusal?.kind ?? 'rejected'], {
            ns: 'issues',
          }),
          refusal?.message ?? error,
        );
        this.preparing = false;
      }
      if (waitId != null) {
        if (current && this.waitingForReview)
          void this.resumeAfterRelease(waitId, sequence);
        else void this.client.cancelWait(waitId).catch(() => {});
      }
    } finally {
      this.pending = false;
      if (this.alive && sequence !== this.sequence && this.input)
        this.schedule(350);
    }
  }
  get retrying() {
    return this.preparing && this.origin === 'user';
  }
  retry() {
    if (
      !this.alive ||
      this.accepting ||
      this.waitingForReview ||
      this.preparing ||
      !this.read()?.canApply
    )
      return;
    ++this.sequence;
    if (this.id !== null) void this.client.cancel(this.id).catch(() => {});
    this.id = null;
    this.view = null;
    this.report();
    this.preparing = true;
    this.origin = 'user';
    this.schedule(350);
  }
  // A new selection, modal or revision can render before configure runs.
  // Never describe the previous plan against that new context.
  get plan() {
    if (this.view?.phase !== 'reviewing' || this.error) return null;
    const current = this.read();
    return current && proposalIdentity(current) === this.identity
      ? this.view
      : null;
  }
  get count() {
    return this.plan?.fixed ?? 0;
  }
  get canApply() {
    return !!this.count && !this.accepting && !!this.read()?.canApply;
  }
  async accept() {
    if (!this.alive || !this.count || this.id === null || this.accepting)
      return false;
    const current = this.read();
    if (!current?.canApply || proposalIdentity(current) !== this.identity)
      return false;
    this.accepting = true;
    try {
      const accepted = await this.subtitles.acceptCueFixes(
        this.id,
        current.document,
      );
      return this.alive && accepted;
    } catch (error) {
      const t = interfaceText().getFixedT(null, 'issues');
      const scene =
        error instanceof SceneReviewFailure && error.kind !== 'other';
      // A transient publication race keeps the proposal available for rechecking.
      const recheck = scene && error.kind === 'publicationRace';
      const reason = recheck
        ? t('fixesRecheck')
        : scene
          ? t('fixesScene')
          : t('fixesAccept');
      if (this.alive && !recheck) this.report(reason, error);
      throw new DiagnosticError(reason, error);
    } finally {
      if (this.alive) this.accepting = false;
    }
  }
  dispose() {
    this.alive = false;
    ++this.sequence;
    this.clearTimer();
    this.cancelWait();
    if (this.id !== null) void this.client.cancel(this.id).catch(() => {});
  }
}
