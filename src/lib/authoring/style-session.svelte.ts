import { catalogs } from '../i18n/catalogs';
import { diagnosticDetail } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import {
  styleForm,
  styleStart,
  styleView,
  styleCancel,
  type StyleForm,
  type StyleReview,
  type StyleOperation,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
const client = { styleForm, styleStart, styleView, styleCancel };

// Translate the known captions in the table and validation errors alike.
// The script owns non-standard field names.
export function styleCaption(
  field: string,
  group: 'field' | 'script' = 'field',
) {
  const key = group + '_' + field.toLowerCase().replaceAll(' ', '_');
  return Object.hasOwn(catalogs.en.styles, key)
    ? interfaceText().getFixedT(
        null,
        'styles',
      )(key as keyof typeof catalogs.en.styles)
    : field;
}
function previewError(problem: StyleReview['problem']) {
  const text = interfaceText();
  const t = text.getFixedT(null, 'styles');
  switch (problem?.kind) {
    case 'field':
      return t('invalidField', { field: styleCaption(problem.name) });
    case 'defaultName':
      return t('defaultName');
    case 'ambiguous':
      return t('ambiguousName');
    case 'definition':
      return t('invalidDefinition');
    case 'malformedComment':
      return t('malformedComment', {
        line: new Intl.NumberFormat(text.language).format(problem.line),
      });
    case 'reset':
      return t('resetFailed');
    case 'tooManyCues':
      return t('tooManyCues', {
        limit: new Intl.NumberFormat(text.language).format(problem.limit),
      });
    default:
      return t('previewFailed');
  }
}

// Only form drafts and review identity live here. Rust retains the candidate;
// DocumentSession is the sole frontend adoption path for accepted snapshots.
export class StyleSession {
  mode = $state<'edit' | 'new' | 'copy' | null>(null);
  fields = $state<StyleForm['fields']>([]);
  view = $state.raw<StyleReview | null>(null);
  pending = $state(false);
  accepting = $state(false);
  applyingDraft = $state(false);
  error = $state('');
  detail = $state('');
  private report(message = '', cause?: unknown) {
    this.error = message;
    this.detail = diagnosticDetail(cause);
  }
  private alive = true;
  private epoch = 0;
  private polling = false;
  private id: number | null = null;
  private selected = '';
  private baseline: StyleForm['fields'] = [];
  private formDocument: DocumentSnapshot | null = null;
  private capture: { document: DocumentSnapshot; operation: string } | null =
    null;
  constructor(
    private subtitles: DocumentSession,
    private api = client,
  ) {}
  get operation(): StyleOperation {
    const fields = this.fields
      .filter((f, i) => f.editable && f.value !== this.baseline[i]?.value)
      .map(({ name, value }) => ({ name, value }));
    if (this.mode === 'edit')
      return { kind: 'edit', name: this.selected, fields };
    return {
      kind: 'create',
      name:
        this.fields.find((f) => f.name.toLowerCase() === 'name')?.value ?? '',
      copyFrom: this.mode === 'copy' ? this.selected : null,
      fields: fields.filter((f) => f.name.toLowerCase() !== 'name'),
    };
  }
  get running() {
    return (
      this.id !== null &&
      (!this.view || ['preparing', 'cancelling'].includes(this.view.phase))
    );
  }
  get canClose() {
    return !this.accepting && !this.applyingDraft;
  }
  get canStart() {
    return this.alive && !this.pending && !this.accepting && !this.running;
  }
  get current() {
    return (
      !!this.capture &&
      this.capture.document === this.subtitles.snapshot &&
      !this.subtitles.dirty &&
      this.capture.operation === JSON.stringify(this.operation)
    );
  }
  get formCurrent() {
    return this.formDocument === this.subtitles.snapshot;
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
      if (this.alive) this.report(interfaceText().t('styles:draftFailed'), e);
    } finally {
      if (this.alive) this.pending = this.applyingDraft = false;
    }
  }
  async begin(mode: 'edit' | 'new' | 'copy', selected: string) {
    if (!this.canStart || this.subtitles.dirty) return;
    const epoch = ++this.epoch;
    const document = this.subtitles.snapshot;
    this.pending = true;
    this.report();
    this.view = null;
    try {
      if (this.id !== null) await this.api.styleCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      this.capture = null;
      const form = await this.api.styleForm(
        document,
        mode === 'new' ? null : selected,
      );
      if (!this.active(epoch)) return;
      if (document !== this.subtitles.snapshot || this.subtitles.dirty) {
        this.report(interfaceText().t('styles:changed'));
        this.mode = null;
        return;
      }
      this.mode = mode;
      this.selected = selected;
      this.formDocument = document;
      this.baseline = structuredClone(form.fields);
      this.fields = structuredClone(form.fields);
      if (mode !== 'edit') {
        const name = this.fields.find((f) => f.name.toLowerCase() === 'name');
        // These initial values can become saved ASS/SSA identifiers. Keep them locale independent.
        if (name)
          name.value = mode === 'copy' ? `${selected} copy` : 'New style';
      }
    } catch (e) {
      if (this.active(epoch)) {
        this.report(interfaceText().t('styles:formFailed'), e);
        this.mode = null;
      }
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  async start() {
    if (
      !this.canStart ||
      !this.mode ||
      this.subtitles.dirty ||
      !this.formCurrent
    )
      return;
    const operation = this.operation;
    const capture = {
      document: this.subtitles.snapshot,
      operation: JSON.stringify(operation),
    };
    const epoch = ++this.epoch;
    this.pending = true;
    this.report();
    this.view = null;
    try {
      if (this.id !== null) await this.api.styleCancel(this.id);
      if (!this.active(epoch)) return;
      this.id = null;
      this.capture = capture;
      const id = await this.api.styleStart(capture.document, operation);
      if (!this.active(epoch)) {
        await this.api.styleCancel(id).catch(() => {});
        return;
      }
      this.id = id;
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('styles:previewFailed'), e);
    } finally {
      if (this.active(epoch)) this.pending = false;
    }
  }
  private fail(message: string, cause?: unknown) {
    if (this.id !== null) void this.api.styleCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.view = null;
    this.report(message, cause);
  }
  private async read(epoch: number) {
    if (this.id === null) return;
    const view = await this.api.styleView(this.id);
    if (!this.active(epoch)) return;
    if (!this.current) {
      this.fail(interfaceText().t('styles:changedPreview'));
      return;
    }
    this.view = view;
    if (view.error || view.phase === 'failed')
      this.report(previewError(view.problem), view.error);
  }
  async poll() {
    if (
      !this.alive ||
      this.pending ||
      this.accepting ||
      // A failed preview has no candidate to invalidate. Polling it again
      // would replace a cleared field warning with a stale-preview alert.
      this.view?.phase === 'failed' ||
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
        this.fail(interfaceText().t('styles:previewFailed'), e);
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
      await this.api.styleCancel(this.id);
      await this.read(epoch);
    } catch (e) {
      if (this.active(epoch))
        this.fail(interfaceText().t('styles:cancelFailed'), e);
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
      const accepted = await this.subtitles.acceptStyle(
        this.id,
        this.capture.document,
      );
      return this.alive && accepted;
    } catch (e) {
      if (this.alive) this.report(interfaceText().t('styles:acceptFailed'), e);
      return false;
    } finally {
      if (this.alive) this.accepting = false;
    }
  }
  discardForm() {
    if (!this.canStart) return;
    ++this.epoch;
    if (this.id !== null) void this.api.styleCancel(this.id).catch(() => {});
    this.id = null;
    this.capture = null;
    this.formDocument = null;
    this.mode = null;
    this.fields = [];
    this.view = null;
    this.report();
  }
  dispose() {
    if (!this.alive) return;
    this.alive = false;
    ++this.epoch;
    if (this.id !== null) void this.api.styleCancel(this.id).catch(() => {});
  }
}
