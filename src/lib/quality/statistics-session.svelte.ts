import { interfaceText } from '../i18n/interface.svelte';
import { diagnosticDetail } from '../ui/error-message';
import { untrack } from 'svelte';
import {
  SceneReviewFailure,
  statisticsStart,
  statisticsView,
  statisticsCancel,
  type StatisticsView,
  type StatisticsSelection,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
const client = { statisticsStart, statisticsView, statisticsCancel };
// Read-only projection. Drafts never enter statistics and remain owned by the
// document session. Rust owns the report and validates every context on reads.
export class StatisticsSession {
  view = $state.raw<StatisticsView | null>(null);
  error = $state('');
  detail = $state('');
  pageFailure = $state<string | null>(null);
  private clearFailure() {
    this.error = '';
    this.detail = '';
    this.pageFailure = null;
  }
  private fail(
    key:
      | 'busy'
      | 'scopeChanged'
      | 'changed'
      | 'failed'
      | 'readFailed'
      | 'startFailed'
      | 'cancelFailed',
    cause?: unknown,
  ) {
    this.error = interfaceText().getFixedT(null, 'statistics')(key);
    this.detail = diagnosticDetail(cause);
    this.pageFailure = null;
  }
  private startFailure(cause: unknown) {
    if (cause && typeof cause === 'object' && 'kind' in cause) {
      const detail = 'message' in cause ? cause.message : cause;
      switch (cause.kind) {
        case 'invalidScope':
          return this.fail('scopeChanged', detail);
        case 'documentChanged':
          return this.fail('changed');
        case 'busy':
          return this.fail('busy');
        case 'other':
          return this.fail('startFailed', detail);
      }
    }
    this.fail('startFailed', cause);
  }
  pending = $state(false);
  private alive = true;
  private epoch = 0;
  private id: number | null = null;
  private polling = false;
  private offset = 0;
  private capture = $state.raw<{
    generation: number;
    revision: number;
    session: number;
    context: string;
    scope: string;
  } | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private liveKey = '';
  private refresh = false;
  private attempts = 0;
  constructor(
    private subtitles: DocumentSession,
    private mediaSession: () => number,
    private context: () => string,
    private input: () => { key: string; selection: StatisticsSelection | null },
    private api = client,
    private live?: () => boolean,
  ) {
    if (live)
      $effect(() => {
        const key = JSON.stringify([
          subtitles.snapshot.generation,
          subtitles.snapshot.revision,
          mediaSession(),
          context(),
          input().key,
          live(),
        ]);
        untrack(() => {
          if (key === this.liveKey) return;
          if (key !== this.liveKey) {
            this.liveKey = key;
            this.refresh = true;
            this.attempts = 0;
            this.clearFailure();
          }
          this.schedule(250);
        });
      });
  }
  private schedule(delay: number) {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.drive();
    }, delay);
  }
  private async drive() {
    if (!this.alive || !this.live) return;
    if (this.pending || this.polling) {
      this.schedule(100);
      return;
    }
    const key = this.liveKey;
    if (!this.live() || this.refresh) {
      if (
        this.id !== null &&
        (!this.view ||
          !['cancelled', 'stale', 'failed', 'closed'].includes(this.view.phase))
      ) {
        await this.cancel();
        if (this.alive) this.schedule(250);
        return;
      }
      if (!this.live()) return;
      if (!this.input().selection) {
        this.refresh = false;
        return;
      }
      await this.start();
      if (!this.alive) return;
      if (key !== this.liveKey) {
        this.schedule(250);
        return;
      }
      if (this.id === null) {
        if (++this.attempts < 3) this.schedule(250);
        else this.refresh = false;
        return;
      }
      this.refresh = false;
    } else await this.poll();
    if (this.alive && this.id !== null) this.schedule(400);
  }
  get current() {
    const s = this.subtitles.snapshot;
    return (
      !!this.capture &&
      s.generation === this.capture.generation &&
      s.revision === this.capture.revision &&
      this.mediaSession() === this.capture.session &&
      this.context() === this.capture.context &&
      this.input().key === this.capture.scope
    );
  }
  get running() {
    return (
      this.id !== null &&
      (!this.view || ['preparing', 'cancelling'].includes(this.view.phase))
    );
  }
  get canStart() {
    return (
      this.alive &&
      !this.pending &&
      !this.running &&
      this.input().selection !== null
    );
  }
  private active(epoch: number) {
    return this.alive && this.epoch === epoch;
  }
  async start() {
    const input = this.input();
    if (!this.canStart || !input.selection) return;
    const document = this.subtitles.snapshot;
    const capture = {
      generation: document.generation,
      revision: document.revision,
      session: this.mediaSession(),
      context: this.context(),
      scope: input.key,
    };
    const epoch = ++this.epoch;
    this.pending = true;
    // Keep an existing alert and its focused retry control through admission.
    // A changed scope clears them independently in the live effect.
    this.pageFailure = null;
    this.view = null;
    this.offset = 0;
    let stage: 'cancel' | 'start' | 'read' = 'cancel';
    try {
      if (this.id !== null) await this.api.statisticsCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      stage = 'start';
      this.capture = capture;
      const id = await this.api.statisticsStart(
        capture.session,
        document,
        input.selection,
      );
      if (!this.active(epoch)) {
        await this.api.statisticsCancel(id).catch(() => {});
        return;
      }
      stage = 'read';
      this.id = id;
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) {
        if (this.id !== null)
          void this.api.statisticsCancel(this.id).catch(() => {});
        if (stage === 'start') this.startFailure(e);
        else this.fail(stage === 'cancel' ? 'cancelFailed' : 'readFailed', e);
        this.id = null;
        this.capture = null;
      }
    } finally {
      if (this.active(epoch)) {
        this.pending = false;
        // A manual retry can follow the last automatic admission attempt.
        if (
          this.live?.() &&
          !this.refresh &&
          this.timer === null &&
          this.id !== null
        )
          this.schedule(400);
      }
    }
  }
  private async read(epoch: number) {
    if (this.id === null) return;
    let view: StatisticsView;
    try {
      view = await this.api.statisticsView(this.id, this.offset, 100);
    } catch (error) {
      if (!this.active(epoch)) return;
      if (
        !this.live?.() ||
        !(error instanceof SceneReviewFailure) ||
        error.kind !== 'sceneSuperseded'
      )
        throw error;
      // The backend has retired this report. Restart even if the next scene poll is late.
      this.id = null;
      this.capture = null;
      this.view = null;
      this.refresh = true;
      this.schedule(250);
      return;
    }
    if (!this.active(epoch)) return;
    if (
      !this.current ||
      view.id !== this.id ||
      view.key.generation !== this.capture?.generation ||
      view.key.revision !== this.capture?.revision ||
      view.session !== this.capture?.session
    ) {
      await this.api.statisticsCancel(this.id).catch(() => {});
      if (!this.active(epoch)) return;
      this.view = null;
      this.id = null;
      this.capture = null;
      this.fail('changed');
      return;
    }
    this.view = view;
    this.error = '';
    this.detail = '';
    if (view.phase === 'failed' || view.error) this.fail('failed', view.error);
  }
  async poll() {
    if (!this.alive || this.pending || this.polling || this.id === null) return;
    this.polling = true;
    const epoch = this.epoch;
    try {
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) {
        if (this.id !== null)
          void this.api.statisticsCancel(this.id).catch(() => {});
        this.fail('readFailed', e);
        this.view = null;
        this.id = null;
        this.capture = null;
      }
    } finally {
      this.polling = false;
    }
  }
  async page(offset: number) {
    if (!this.canStart || !this.current || this.view?.phase !== 'ready') return;
    const previous = this.view.offset;
    this.offset = offset;
    this.pending = true;
    const epoch = ++this.epoch;
    try {
      await this.read(epoch);
      if (this.active(epoch)) this.pageFailure = null;
    } catch (e) {
      if (this.active(epoch)) {
        // Keep polling the visible page. Only an explicit retry may advance it.
        this.offset = previous;
        this.pageFailure = diagnosticDetail(e);
      }
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async cancel() {
    if (!this.alive || this.pending || this.id === null) return;
    const epoch = ++this.epoch;
    this.pending = true;
    try {
      await this.api.statisticsCancel(this.id);
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch)) this.fail('cancelFailed', e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    ++this.epoch;
    if (this.id !== null)
      void this.api.statisticsCancel(this.id).catch(() => {});
  }
}
