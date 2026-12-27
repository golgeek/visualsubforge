import { FileDialogError } from '../i18n/file-dialogs';
import { diagnosticDetail } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import {
  chooseFile,
  fontStart,
  fontView,
  fontCancel,
  type FontReview,
  type FontOperation,
  type FontInventory,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
const client = { chooseFile, fontStart, fontView, fontCancel };

function previewError(problem: FontReview['problem']) {
  const text = interfaceText();
  const t = text.getFixedT(null, 'fonts');
  const number = (value: number) =>
    new Intl.NumberFormat(text.language).format(value);
  switch (problem?.kind) {
    case 'filename':
      return t('filenameLimit', { bytes: number(problem.bytes) });
    case 'fileSize':
      return t('fileSize', { mib: number(problem.mib) });
    case 'read':
      return t('readFailed');
    case 'tools':
      return t('toolsFailed');
    case 'video':
      return t('videoFailed');
    case 'extraction':
      return t('extractFailed');
    case 'attachment': {
      const reason = problem.reason;
      switch (reason.kind) {
        case 'tooManyCues':
          return t('tooManyCues', { limit: number(reason.limit) });
        case 'tooManyRecords':
          return t('recordLimit', { limit: number(reason.limit) });
        case 'totalSize':
          return t('totalSize', { mib: number(reason.mib) });
        case 'invalidFont':
          return t('invalidFont');
        case 'readOnly':
          return t('requiresSupport');
      }
    }
  }
  return t('previewFailed');
}

// Metadata and review identity are transient. Payloads and accepted history stay
// in Rust; every accepted snapshot is reconciled by DocumentSession.
export class FontSession {
  inventory = $state.raw<FontInventory | null>(null);
  view = $state.raw<FontReview | null>(null);
  selected = $state<number | null>(null);
  videoPath = $state('');
  videoSelected = $state<number | null>(null);
  pending = $state(false);
  accepting = $state(false);
  applyingDraft = $state(false);
  picking = $state(false);
  error = $state('');
  detail = $state('');
  acceptanceError = $state(false);
  private report(message = '', cause?: unknown, acceptance = false) {
    this.error = message;
    this.detail = diagnosticDetail(cause);
    this.acceptanceError = acceptance;
  }
  private pickerFailure(cause: unknown) {
    const error =
      cause instanceof FileDialogError
        ? cause
        : new FileDialogError(cause, interfaceText());
    this.report(error.message, error.detail);
  }
  private alive = true;
  private epoch = 0;
  private polling = false;
  private id: number | null = null;
  private inventoryDocument: DocumentSnapshot | null = null;
  private capture: {
    document: DocumentSnapshot;
    operation: FontOperation;
  } | null = null;
  constructor(
    private subtitles: DocumentSession,
    private api = client,
  ) {}
  get running() {
    return (
      this.id !== null &&
      (!this.view || ['preparing', 'cancelling'].includes(this.view.phase))
    );
  }
  get canClose() {
    return !this.accepting && !this.applyingDraft && !this.picking;
  }
  get canStart() {
    return this.alive && !this.pending && !this.accepting && !this.running;
  }
  get current() {
    return (
      !!this.capture &&
      this.capture.document === this.subtitles.snapshot &&
      (this.capture.operation.kind === 'inspect' || !this.subtitles.dirty)
    );
  }
  get inventoryCurrent() {
    return this.inventoryDocument === this.subtitles.snapshot;
  }
  get entry() {
    return this.inventory?.entries.find((e) => e.id === this.selected);
  }
  get editable() {
    return (
      this.entry?.kind === 'font' && !!this.entry.font && !this.entry.problem
    );
  }
  get canChange() {
    return (
      this.canStart &&
      this.inventoryCurrent &&
      !!this.inventory?.complete &&
      !this.subtitles.dirty
    );
  }
  get canPut() {
    return (
      this.canChange &&
      !this.inventory?.entries.some((e) => e.kind === 'font' && e.problem)
    );
  }
  get canAccept() {
    return (
      this.canStart &&
      this.current &&
      this.view?.phase === 'reviewing' &&
      this.view.changed
    );
  }
  private active(epoch: number) {
    return this.alive && epoch === this.epoch;
  }
  async applyDraft() {
    if (!this.canStart) return;
    this.pending = this.applyingDraft = true;
    try {
      this.report();
      await this.subtitles.apply();
    } catch (e) {
      if (this.alive) this.report(interfaceText().t('fonts:draftFailed'), e);
    } finally {
      if (this.alive) this.pending = this.applyingDraft = false;
    }
  }
  async audit(video: string | null) {
    if (this.canStart && !this.subtitles.dirty)
      await this.launch({ kind: 'audit', video });
  }
  async inspect() {
    if (this.canStart) await this.launch({ kind: 'inspect' });
  }
  async pick(replace = false) {
    if (!this.canPut || (replace && !this.editable)) return;
    const epoch = ++this.epoch;
    const document = this.subtitles.snapshot;
    const selected = this.selected;
    this.pending = this.picking = true;
    this.report();
    try {
      const path = await this.api.chooseFile('font');
      if (!this.active(epoch)) return;
      if (document !== this.subtitles.snapshot || this.subtitles.dirty) {
        this.report(interfaceText().t('fonts:changedFont'));
        return;
      }
      this.pending = this.picking = false;
      if (path)
        await this.launch(
          replace && selected !== null
            ? { kind: 'replace', id: selected, path }
            : { kind: 'add', path },
        );
    } catch (e) {
      if (this.active(epoch)) this.pickerFailure(e);
    } finally {
      if (this.active(epoch)) this.pending = this.picking = false;
    }
  }
  async pickVideo(defaultPath?: string) {
    if (!this.canPut) return;
    const epoch = ++this.epoch;
    const document = this.subtitles.snapshot;
    this.pending = this.picking = true;
    this.report();
    try {
      const path = defaultPath || (await this.api.chooseFile('videoFonts'));
      if (!this.active(epoch) || !path) return;
      if (document !== this.subtitles.snapshot || this.subtitles.dirty) {
        this.report(interfaceText().t('fonts:changedVideo'));
        return;
      }
      this.pending = this.picking = false;
      this.videoPath = path;
      this.videoSelected = null;
      await this.launch({ kind: 'videoFonts', path });
    } catch (error) {
      if (this.active(epoch)) this.pickerFailure(error);
    } finally {
      if (this.active(epoch)) this.pending = this.picking = false;
    }
  }
  async embedVideoFont() {
    if (!this.canPut || this.videoSelected === null) return;
    await this.launch({
      kind: 'embedVideoFont',
      path: this.videoPath,
      index: this.videoSelected,
    });
  }
  async remove() {
    if (this.canChange && this.editable && this.selected !== null)
      await this.launch({ kind: 'remove', id: this.selected });
  }
  private async launch(operation: FontOperation) {
    const capture = { document: this.subtitles.snapshot, operation };
    const epoch = ++this.epoch;
    this.pending = true;
    this.report();
    this.view = null;
    try {
      if (this.id !== null) await this.api.fontCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      this.capture = capture;
      const id = await this.api.fontStart(capture.document, operation);
      if (!this.active(epoch)) {
        await this.api.fontCancel(id).catch(() => {});
        return;
      }
      this.id = id;
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('fonts:previewFailed'), e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  private fail(message: string, cause?: unknown) {
    if (this.id !== null) void this.api.fontCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.view = null;
    this.report(message, cause);
  }
  private async read(epoch: number) {
    if (this.id === null) return;
    const view = await this.api.fontView(this.id);
    if (!this.active(epoch)) return;
    if (!this.current) {
      this.fail(interfaceText().t('fonts:changed'));
      return;
    }
    this.view = view;
    if (view.videoFonts && this.videoSelected === null)
      this.videoSelected = view.videoFonts[0]?.index ?? null;
    if (view.error || view.phase === 'failed')
      this.report(previewError(view.problem), view.error);
    if (view.phase === 'reviewing' && view.inventory) {
      this.inventory = view.inventory;
      this.inventoryDocument = this.capture!.document;
      if (!this.inventory.entries.some((e) => e.id === this.selected))
        this.selected = this.inventory.entries[0]?.id ?? null;
    }
  }
  async poll() {
    if (
      !this.alive ||
      this.pending ||
      this.accepting ||
      this.view?.phase === 'failed' ||
      (this.view?.audit && this.current) ||
      this.polling ||
      this.id === null
    )
      return;
    this.polling = true;
    const epoch = this.epoch;
    try {
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('fonts:previewFailed'), e);
    } finally {
      this.polling = false;
    }
  }
  async cancel() {
    if (!this.alive || this.id === null || this.pending || this.accepting)
      return;
    const epoch = ++this.epoch;
    this.pending = true;
    try {
      await this.api.fontCancel(this.id);
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('fonts:cancelFailed'), e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async accept(): Promise<boolean> {
    if (!this.canAccept || this.id === null || !this.capture) return false;
    ++this.epoch;
    this.accepting = true;
    this.report();
    try {
      const accepted = await this.subtitles.acceptFont(
        this.id,
        this.capture.document,
      );
      return this.alive && accepted;
    } catch (e) {
      if (this.alive)
        this.report(interfaceText().t('fonts:acceptFailed'), e, true);
      return false;
    } finally {
      if (this.alive) this.accepting = false;
    }
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    ++this.epoch;
    if (this.id !== null) void this.api.fontCancel(this.id).catch(() => {});
  }
}
