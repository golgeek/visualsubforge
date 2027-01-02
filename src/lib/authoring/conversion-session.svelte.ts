import { stlLive } from './stl-live.svelte';
import { blank, request, type Draft } from './stl-draft';
import { stlProof, stlSave, type StlProof } from '../client';
import { DiagnosticError, diagnosticDetail } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import {
  chooseFile,
  conversionStart,
  conversionView,
  conversionCancel,
  conversionPublish,
  type ConversionOptions,
  type ConversionReview,
  type DocumentSnapshot,
  type FileChoice,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
const client = {
  chooseFile,
  conversionStart,
  conversionView,
  conversionCancel,
  conversionPublish,
};

function extension(target: ConversionOptions['target']) {
  return target === 'stl25' ? 'stl' : target;
}

function failureMessage(view: ConversionReview) {
  const t = interfaceText().getFixedT(null, 'conversion');
  const code = view.exportFailure;
  const messages = {
    destination: 'destination',
    directory: 'directory',
    extension: 'extension',
    protected: 'protected',
    busy: 'busy',
    write: 'write',
  } as const satisfies Record<
    NonNullable<ConversionReview['exportFailure']>,
    string
  >;
  if (code && Object.hasOwn(messages, code))
    return t(messages[code], { extension: extension(view.options.target) });
  return t(view.report ? 'write' : 'reviewFailed');
}

// Only options, bounded report projection and request lifetime live here. Export
// does not replace DocumentSession's snapshot or change accepted/saved history.
export class ConversionSession {
  options = $state.raw<ConversionOptions>({
    target: 'ass',
    precision: 'exact',
  });
  view = $state.raw<ConversionReview | null>(null);
  pending = $state(false);
  picking = $state(false);
  publishing = $state(false);
  applyingDraft = $state(false);
  error = $state('');
  detail = $state('');
  draft = $state.raw<Draft>(blank());
  proof = $state.raw<StlProof | null>(null);
  receipt = $state('');
  reportFailed = $state(false);
  private report(message = '', cause?: unknown) {
    this.error = cause instanceof DiagnosticError ? cause.message : message;
    this.detail =
      cause instanceof DiagnosticError ? cause.detail : diagnosticDetail(cause);
  }
  private alive = true;
  private epoch = 0;
  private polling = false;
  private id: number | null = null;
  private capture: { document: DocumentSnapshot; options: string } | null =
    null;
  constructor(
    private subtitles: DocumentSession,
    private api = client,
  ) {
    this.draft = stlLive.forDocument(subtitles, subtitles.snapshot);
    this.options = {
      target: this.master ? 'stl25' : this.source === 'srt' ? 'ass' : 'srt',
      precision: 'exact',
    };
  }
  get master() {
    return this.subtitles.snapshot.stlSource;
  }
  get source() {
    return (this.subtitles.snapshot.format?.name ?? 'srt').toLowerCase();
  }
  get running() {
    return (
      this.id !== null &&
      (this.publishing ||
        !this.view ||
        ['preparing', 'publishing', 'cancelling'].includes(this.view.phase))
    );
  }
  get canClose() {
    return !this.picking && !this.publishing && !this.applyingDraft;
  }
  get canConfigure() {
    return this.alive && !this.pending && !this.running && !this.publishing;
  }
  get canStart() {
    return (
      this.canConfigure &&
      this.subtitles.snapshot.loaded &&
      !this.subtitles.dirty &&
      this.options.target !== this.source
    );
  }
  get current() {
    return (
      this.capture?.document === this.subtitles.snapshot &&
      !this.subtitles.dirty &&
      this.capture?.options === JSON.stringify(this.options)
    );
  }
  get canPublish() {
    return (
      this.canStart &&
      this.current &&
      !!this.view &&
      ['reviewing', 'failed'].includes(this.view.phase) &&
      (this.options.target !== 'stl25' || this.proof?.passed === true) &&
      this.view.report?.outputBytes != null
    );
  }
  private active(epoch: number) {
    return this.alive && epoch === this.epoch;
  }
  edit(draft: Draft) {
    if (!this.canConfigure) return;
    this.draft = draft;
    stlLive.remember(draft);
    this.configure(this.options);
  }
  preview(enabled: boolean) {
    if (!enabled) {
      stlLive.setEnabled(false);
      return;
    }
    if (this.current && this.proof?.quality)
      stlLive.show(this.subtitles.snapshot, this.proof);
  }
  async saveReport() {
    if (!this.canConfigure || !this.current || !this.proof || this.id === null)
      return;
    const epoch = ++this.epoch;
    this.picking = this.pending = true;
    this.receipt = '';
    try {
      const path = await this.api.chooseFile('stlReport', 'STL-QC.json');
      if (!path || !this.active(epoch)) return;
      if (!this.current) {
        this.report(interfaceText().t('conversion:invalid'));
        return;
      }
      await stlSave(this.id, path);
      if (this.active(epoch)) {
        this.receipt = path;
        this.reportFailed = false;
        this.report();
      }
    } catch {
      if (this.active(epoch)) this.reportFailed = true;
    } finally {
      if (this.active(epoch)) this.picking = this.pending = false;
    }
  }
  configure(options: ConversionOptions) {
    if (!this.canConfigure) return;
    this.proof = null;
    this.reportFailed = false;
    this.receipt = '';
    if (this.options.target === 'stl25') stlLive.resetPreview();
    this.options = {
      ...options,
      precision: options.target === 'srt' ? 'exact' : options.precision,
    };
    ++this.epoch;
    if (this.id !== null)
      void this.api.conversionCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.view = null;
    this.report();
  }
  async applyDraft() {
    if (!this.canConfigure) return;
    this.pending = this.applyingDraft = true;
    try {
      this.report();
      await this.subtitles.apply();
      if (this.alive)
        this.draft = stlLive.forDocument(
          this.subtitles,
          this.subtitles.snapshot,
        );
    } catch (e) {
      if (this.alive)
        this.report(interfaceText().t('conversion:draftFailed'), e);
    } finally {
      if (this.alive) this.pending = this.applyingDraft = false;
    }
  }
  async start() {
    if (!this.canStart) return;
    this.proof = null;
    this.reportFailed = false;
    this.receipt = '';
    if (this.options.target === 'stl25') stlLive.resetPreview();
    const capture = {
      document: this.subtitles.snapshot,
      options: JSON.stringify(this.options),
    };
    const options = { ...this.options };
    const epoch = ++this.epoch;
    this.pending = true;
    this.report();
    this.view = null;
    try {
      if (this.id !== null) await this.api.conversionCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      this.capture = capture;
      const id = await this.api.conversionStart(
        capture.document,
        options,
        options.target === 'stl25' ? request(this.draft) : null,
      );
      if (!this.active(epoch)) {
        await this.api.conversionCancel(id).catch(() => {});
        return;
      }
      this.id = id;
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('conversion:reviewFailed'), e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  private fail(message: string, cause?: unknown) {
    if (this.id !== null)
      void this.api.conversionCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.view = null;
    this.report(message, cause);
  }
  private async read(epoch: number, refresh = false) {
    if (this.id === null) return;
    const view = await this.api.conversionView(this.id);
    if (!this.active(epoch)) return;
    if (view.phase === 'published') {
      // Publication can win a late cancel/edit race. Always retain its receipt.
      this.view = view;
      this.publishing = false;
      this.report();
      return;
    }
    if (this.publishing && ['publishing', 'cancelling'].includes(view.phase)) {
      this.view = view;
      if (!this.current) {
        this.report(interfaceText().t('conversion:changed'));
        await this.api.conversionCancel(this.id);
      } else this.report();
      return;
    }
    const awaitingReceipt = this.publishing;
    this.publishing = false;
    if (!this.current) {
      this.fail(interfaceText().t('conversion:invalid'));
      return;
    }
    if (
      view.phase === 'reviewing' &&
      view.options.target === 'stl25' &&
      !this.proof
    ) {
      const proof = await stlProof(this.id);
      if (!this.active(epoch)) return;
      if (!this.current) {
        this.fail(interfaceText().t('conversion:invalid'));
        return;
      }
      this.proof = proof;
    }
    if (view.phase === 'stale' || view.phase === 'cancelled') this.proof = null;
    const previous = this.view?.phase;
    this.view = view;
    // Routine reads of an unchanged review must not erase a picker or dispatch failure.
    if (
      refresh &&
      !awaitingReceipt &&
      previous === view.phase &&
      (view.phase === 'reviewing' || view.phase === 'failed') &&
      this.error
    )
      return;
    if (view.error || view.phase === 'failed')
      this.report(failureMessage(view), view.error);
    else this.report();
  }
  async poll() {
    if (!this.alive || this.pending || this.polling || this.id === null) return;
    this.polling = true;
    const epoch = this.epoch;
    try {
      await this.read(epoch, true);
    } catch (e) {
      if (this.active(epoch)) {
        if (this.publishing)
          this.report(interfaceText().t('conversion:retry'), e);
        else this.fail(interfaceText().t('conversion:reviewFailed'), e);
      }
    } finally {
      this.polling = false;
    }
  }
  async publish() {
    if (!this.canPublish || this.id === null || !this.capture) return;
    const epoch = ++this.epoch;
    this.pending = this.picking = true;
    this.report();
    try {
      const kind: Record<ConversionOptions['target'], FileChoice> = {
        srt: 'exportSrt',
        ass: 'exportAss',
        ssa: 'exportSsa',
        stl25: 'exportStl',
      };
      const original = this.capture.document.path ?? 'Untitled';
      const dot = original.lastIndexOf('.');
      const separator = Math.max(
        original.lastIndexOf('/'),
        original.lastIndexOf('\\'),
      );
      const stem = dot > separator + 1 ? original.slice(0, dot) : original;
      const path = await this.api.chooseFile(
        kind[this.options.target],
        `${stem}.converted.${extension(this.options.target)}`,
      );
      if (!this.active(epoch)) return;
      if (!this.current) {
        this.report(interfaceText().t('conversion:pickerChanged'));
        return;
      }
      if (!path) return;
      this.picking = false;
      this.publishing = true;
      let requestError: unknown;
      let rejected = false;
      try {
        await this.api.conversionPublish(this.id, path);
      } catch (e) {
        requestError = e;
        rejected = true;
      }
      await this.read(epoch);
      if (this.active(epoch) && rejected && this.view?.phase === 'reviewing')
        this.report(
          interfaceText().t('conversion:dispatchFailed'),
          requestError,
        );
    } catch (e) {
      if (this.active(epoch))
        this.report(
          interfaceText().t(
            this.publishing ? 'conversion:retry' : 'conversion:pickerFailed',
          ),
          e,
        );
    } finally {
      if (this.active(epoch)) this.pending = this.picking = false;
    }
  }
  async cancel() {
    if (!this.alive || this.id === null || this.pending) return;
    const epoch = ++this.epoch;
    this.pending = true;
    try {
      await this.api.conversionCancel(this.id);
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.report(interfaceText().t('conversion:cancelFailed'), e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    ++this.epoch;
    if (this.id !== null)
      void this.api.conversionCancel(this.id).catch(() => {});
  }
}
