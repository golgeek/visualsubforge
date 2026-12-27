import { interfaceText } from '../i18n/interface.svelte';
import { diagnosticDetail } from '../ui/error-message';
import {
  issueBegin,
  issueCancel,
  issuePrepare,
  issuePage,
  issuePreview,
  type IssuePlanView,
  type TimingFixInput,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';

export type { IssuePlanView, IssueProposal, IssueFinding } from '../client';
type Input = Pick<TimingFixInput, 'options' | 'families' | 'scope'> & {
  session: number;
  generation: number;
  revision: number;
  context: string;
  enabled: boolean;
  restart: number;
};
const api = { issuePage, issueBegin, issuePrepare, issuePreview, issueCancel };

// The signature deliberately excludes playback position, navigation, page,
// draft text and checkboxes. A separate serial guards subset replies.
export class IssuePlan {
  view = $state.raw<IssuePlanView | null>(null);
  pending = $state(false);
  accepting = $state(false);
  error = $state('');
  detail = $state('');
  validationError = $state('');
  private serial = 0;
  private validation = 0;
  private validating: Promise<unknown> | null = null;
  private signature = '';
  private input: Input | null = null;
  private id: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private client = api) {}

  configure(input: Input) {
    const signature = JSON.stringify(input);
    if (signature === this.signature) return;
    this.dispose();
    this.signature = signature;
    this.input = input;
    this.error = '';
    this.detail = '';
    this.validationError = '';
    if (!input.enabled) return;
    this.pending = true;
    const serial = this.serial;
    this.timer = setTimeout(() => void this.prepare(input, serial), 180);
  }

  private async prepare(input: Input, serial: number) {
    try {
      const id = await this.client.issueBegin(input.generation, input.revision);
      if (serial !== this.serial) {
        this.cancel(id);
        return;
      }
      this.id = id;
      const { families, options, scope } = input;
      const view = await this.client.issuePrepare(id, input.session, {
        families,
        options,
        scope,
      });
      let offset = view.nextOffset;
      while (serial === this.serial && offset !== undefined) {
        const page = await this.client.issuePage(id, offset);
        if (
          page.id !== id ||
          (page.nextOffset !== undefined && page.nextOffset <= offset)
        )
          throw new Error('Inconsistent issue page');
        view.findings.push(...page.findings);
        view.proposals.push(...page.proposals);
        view.manual.push(...page.manual);
        offset = page.nextOffset;
      }
      delete view.nextOffset;
      if (serial === this.serial && view.id === id) this.view = view;
    } catch (error) {
      if (serial === this.serial) {
        this.error = interfaceText().t('issues:readFailed');
        this.detail = diagnosticDetail(error);
      }
    } finally {
      if (serial === this.serial) this.pending = false;
    }
  }

  async preview(ids: string[]) {
    const view = this.view;
    const serial = ++this.validation;
    this.validationError = '';
    if (!view) return null;
    try {
      // Coalesce rapid toggles behind one whole-document read. A superseded
      // selection must never queue work ahead of a newer Apply.
      if (this.validating) await this.validating.catch(() => {});
      if (serial !== this.validation || this.accepting) return null;
      const request = this.client.issuePreview(view.id, ids);
      this.validating = request;
      const result = await request;
      return serial === this.validation ? result : null;
    } catch (error) {
      if (serial === this.validation) {
        this.validationError = interfaceText().t('issues:selectionConflict');
        this.detail = diagnosticDetail(error);
      }
      return null;
    } finally {
      if (serial === this.validation) this.validating = null;
    }
  }

  async apply(
    ids: string[],
    document: Pick<DocumentSession, 'snapshot' | 'dirty' | 'acceptIssues'>,
  ) {
    const view = this.view;
    const expected = document.snapshot;
    if (
      !view ||
      this.pending ||
      this.accepting ||
      !ids.length ||
      document.dirty ||
      expected.generation !== this.input?.generation ||
      expected.revision !== this.input.revision
    )
      return false;
    this.validation++;
    this.accepting = true;
    try {
      return await document.acceptIssues(view.id, ids, expected);
    } catch (error) {
      if (
        this.input?.generation === expected.generation &&
        this.input.revision === expected.revision &&
        document.snapshot.generation === expected.generation &&
        document.snapshot.revision === expected.revision
      ) {
        // A reconciliation read can temporarily change stateConfirmed. Retain
        // the failed signature so only Check again or a new context restarts.
        this.retire();
        this.error = interfaceText().t('issues:fixesChanged');
        this.detail = diagnosticDetail(error);
        this.validationError = '';
      }
      return false;
    } finally {
      this.accepting = false;
    }
  }
  private cancel(id: number) {
    void this.client.issueCancel(id).catch(() => {});
  }
  private retire() {
    this.serial++;
    this.validation++;
    clearTimeout(this.timer);
    if (this.id !== null) this.cancel(this.id);
    this.id = null;
    this.validating = null;
    this.pending = false;
    this.view = null;
  }
  dispose() {
    this.retire();
    this.input = null;
    this.signature = '';
  }
}
