import { DiagnosticError } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import { PluginSelection } from '../authoring/plugin-selection';
import { keepDraftOnAdoption } from './draft-adoption';
import {
  DocumentFailure,
  SceneReviewFailure,
  applyProjectRules,
  type QualityProfile,
  type TimingSettings,
  pasteCues,
  fitCueEnd,
  type CueEndFitConfirmation,
  type CuePasteReply,
  type ClipboardPlacement,
  extractionAction,
  reviewAction,
  type ReviewAction,
  type ReviewReply,
  chooseFile,
  documentAction,
  resyncAccept,
  timingFixAccept,
  cueFixesAccept,
  issueAccept,
  batchTimingAccept,
  textAccept,
  styleAccept,
  fontAccept,
  blockAccept,
  motionApply,
  type Motion,
  pluginAccept,
  type PluginInput,
  translationAction,
  type TranslationAction,
  type TextTarget,
  emptyDocument,
  type DocumentAction,
  type EditQuality,
  type DocumentSnapshot,
} from '../client';
import {
  operationSelection,
  reconcileCueSelection,
  type CueOperationPlan,
} from '../cues/cue-operations';
import { formatTime, parseTime } from '../timeline/timeline';
import {
  selectCues,
  selectAllCues,
  insertedSelection,
  reconcileSelection,
  type CueSelection,
  type SelectionMode,
} from '../cues/cue-selection';

const client = {
  chooseFile,
  documentAction,
  resyncAccept,
  timingFixAccept,
  cueFixesAccept,
  issueAccept,
  batchTimingAccept,
  textAccept,
  styleAccept,
  fontAccept,
  pluginAccept,
  translationAction,
};
type Client = Omit<
  typeof client,
  | 'styleAccept'
  | 'fontAccept'
  | 'pluginAccept'
  | 'textAccept'
  | 'timingFixAccept'
  | 'cueFixesAccept'
  | 'issueAccept'
  | 'batchTimingAccept'
  | 'translationAction'
> &
  Partial<
    Pick<
      typeof client,
      | 'styleAccept'
      | 'fontAccept'
      | 'pluginAccept'
      | 'textAccept'
      | 'timingFixAccept'
      | 'cueFixesAccept'
      | 'issueAccept'
      | 'batchTimingAccept'
      | 'translationAction'
    >
  >;
type Version = Pick<DocumentSnapshot, 'generation' | 'revision'>;
type CueDraft = { text: string; start: string; end: string; style: string };
type CommandOptions = {
  plan?: CueOperationPlan;
  insertedIds?: number[];
  version?: Version;
  preferred?: number | null;
  preserveDraft?: boolean;
  discardDraft?: boolean;
  submittedDraft?: CueDraft;
  retainNewerDraft?: boolean;
};

// Rust owns the document and history. This owner replaces accepted projections;
// Only selection and cue draft fields are editable frontend state.
export class DocumentSession {
  readonly pluginSelection = new PluginSelection();
  get styled() {
    return ['ass', 'ssa'].includes(this.accepted.format?.name ?? '');
  }
  private accepted = $state.raw<DocumentSnapshot>({ ...emptyDocument });
  private selection = $state<number | null>(null);
  private multi = $state.raw<CueSelection>(selectAllCues([], null));
  private alive = true;
  private pending = false;
  // An edit may advance its own revision. A different adoption or explicit
  // selection invalidates continuations waiting for that edit.
  private draftTarget = 0;
  private pendingEdit = $state.raw<Promise<boolean> | null>(null);
  private editQuality?: () => EditQuality | undefined;
  connectEditQuality(prepare: () => EditQuality | undefined) {
    this.editQuality = prepare;
  }
  private commitSession: () => string | null = () => null;
  private client: Client;
  editError = $state('');
  stateConfirmed = $state(true);
  text = $state('');
  start = $state('');
  end = $state('');
  style = $state('');

  constructor(api: Client = client) {
    this.client = api;
  }
  connectCommitSession(read: () => string | null) {
    if (this.alive) this.commitSession = read;
  }
  get committing() {
    return this.pendingEdit !== null;
  }
  async waitForCommit(): Promise<boolean> {
    const target = this.draftTarget;
    try {
      while (this.pendingEdit) {
        if (!(await this.pendingEdit) || target !== this.draftTarget)
          return false;
      }
    } catch (failure) {
      if (!this.alive || target !== this.draftTarget) return false;
      throw failure;
    }
    return this.alive;
  }
  get snapshot() {
    return this.accepted;
  }
  get selected() {
    return this.selection;
  }
  get cueSelection() {
    return this.multi;
  }
  get selectedIds() {
    return this.multi.ids;
  }
  // Playback can focus a different cue while Undo reduces a group to one.
  // A timing gesture must target both the editor and the sole selected row.
  get soleSelectedId() {
    return this.selection !== null &&
      this.multi.ids.size === 1 &&
      this.multi.ids.has(this.selection)
      ? this.selection
      : null;
  }
  get cue() {
    return this.accepted.cues.find((cue) => cue.id === this.selection);
  }
  get dirty() {
    const cue = this.cue;
    if (!cue)
      return Object.values(this.captureDraft()).some((value) => value !== '');
    return (
      !!cue &&
      (this.text !== cue.text ||
        this.start !== formatTime(cue.startMs) ||
        this.end !== formatTime(cue.endMs) ||
        this.style !== (cue.style ?? ''))
    );
  }
  select(
    id: number | null,
    mode: SelectionMode = 'replace',
    order: readonly { id: number }[] = this.accepted.cues,
    scope = this.multi,
  ) {
    if (!this.alive) return;
    this.draftTarget++;
    this.multi = selectCues(order, scope, id, mode);
    this.selection = this.multi.primary;
    this.revert();
  }
  inspectCue(id: number, preserveSelection = false) {
    if (!preserveSelection && this.multi.ids.size <= 1) {
      this.select(id);
      return;
    }
    // An explicit review link moves the editor without changing a list batch.
    this.draftTarget++;
    this.selection = id;
    this.revert();
  }
  selectAll(order: readonly { id: number }[] = this.accepted.cues) {
    if (!this.alive) return;
    this.draftTarget++;
    this.selection = order.some((c) => c.id === this.selection)
      ? this.selection
      : (order[0]?.id ?? null);
    this.multi = selectAllCues(order, this.selection);
    this.revert();
  }
  revert() {
    if (!this.alive) return;
    const cue = this.cue;
    this.text = cue?.text ?? '';
    this.start = cue ? formatTime(cue.startMs) : '';
    this.end = cue ? formatTime(cue.endMs) : '';
    this.style = cue?.style ?? '';
  }
  command(
    action: DocumentAction,
    options: CommandOptions = {},
  ): Promise<boolean> {
    return this.update(
      (before) => this.client.documentAction(action, options.version ?? before),
      options,
      action.kind === 'status',
    );
  }
  applyProjectRules(
    epoch: number,
    profile: QualityProfile,
    timing: TimingSettings,
  ) {
    return this.update(() => applyProjectRules(epoch, profile, timing), {
      preserveDraft: true,
    });
  }
  async pasteCues(expected: DocumentSnapshot, placement: ClipboardPlacement) {
    if (this.accepted !== expected || this.dirty)
      throw new Error(interfaceText().t('cueMenu:beforePaste'));
    const selected = this.selected;
    const options: CommandOptions = {};
    let reply: CuePasteReply | undefined;
    try {
      const accepted = await this.update(async (before) => {
        reply = await pasteCues(before, placement);
        options.insertedIds = reply.insertedIds;
        options.preferred = reply.insertedIds[0] ?? null;
        return reply.document;
      }, options);
      return accepted ? reply : undefined;
    } catch (error) {
      if (
        error instanceof DocumentFailure &&
        error.detail.kind !== 'rejected' &&
        this.alive &&
        this.accepted === expected
      ) {
        this.stateConfirmed = false;
        await this.refreshExclusively(expected, selected, false).catch(
          () => {},
        );
        if (!this.stateConfirmed || error.detail.kind === 'outcomeUnknown')
          throw new Error(
            interfaceText().t(
              this.stateConfirmed
                ? 'cueMenu:pasteRefreshed'
                : 'cueMenu:pasteOffline',
              { message: error.message },
            ),
            { cause: error },
          );
      }
      throw error;
    }
  }
  async fitCueEnd(
    expected: DocumentSnapshot,
    session: number,
    cueId: number,
    confirmation: CueEndFitConfirmation | null,
  ) {
    if (this.accepted !== expected || this.dirty)
      throw new Error(interfaceText().t('waveform:changed'));
    const selected = this.selected;
    let reply: Awaited<ReturnType<typeof fitCueEnd>> | undefined;
    try {
      const current = await this.update(
        async (before) => {
          reply = await fitCueEnd(before, session, cueId, confirmation);
          return reply.document;
        },
        { submittedDraft: this.captureDraft(), retainNewerDraft: true },
      );
      return current ? reply : undefined;
    } catch (error) {
      if (
        error instanceof DocumentFailure &&
        error.detail.kind === 'outcomeUnknown' &&
        this.alive &&
        this.accepted === expected
      ) {
        this.stateConfirmed = false;
        await this.refreshExclusively(expected, selected, false).catch(
          () => {},
        );
      }
      throw error;
    }
  }
  async changeReview(
    action: ReviewAction,
    expected: DocumentSnapshot,
    onNotice?: (notice: NonNullable<ReviewReply['notice']>) => void,
  ): Promise<boolean> {
    if (this.accepted !== expected)
      throw new Error(interfaceText().t('changes:changed'));
    try {
      return await this.update(
        async (before) => {
          const reply = await reviewAction(action);
          if (reply.notice) onNotice?.(reply.notice);
          if (reply.document) return reply.document;
          if (
            reply.key.generation !== before.generation ||
            reply.key.revision !== before.revision
          )
            throw new Error(interfaceText().t('changes:changed'));
          return { ...before, review: reply.context };
        },
        { preserveDraft: true },
      );
    } catch (error) {
      if (this.alive && this.accepted === expected)
        await this.command({ kind: 'status' }).catch(() => {});
      throw error;
    }
  }
  async changeTranslation(
    action: Extract<
      TranslationAction,
      {
        kind:
          'accept' | 'setOffset' | 'setLanguages' | 'detach' | 'detachMemory';
      }
    >,
    expected: DocumentSnapshot,
  ): Promise<boolean> {
    if (this.accepted !== expected)
      return Promise.reject(
        new DiagnosticError(
          interfaceText().t('translation:targetChanged'),
          null,
        ),
      );
    try {
      return await this.update(
        async (before) => {
          const reply = await (
            this.client.translationAction ?? translationAction
          )(action);
          if (reply.document) return reply.document;
          if (
            reply.key.generation !== before.generation ||
            reply.key.revision !== before.revision
          )
            throw new DiagnosticError(
              interfaceText().t('translation:reopenTarget'),
              null,
            );
          return { ...before, translation: reply.context };
        },
        { preserveDraft: true },
      );
    } catch (failure) {
      // A lost acceptance reply can follow a successful Rust commit. Refresh
      // accepted state, retaining the draft when the target version is unchanged.
      if (this.alive && this.accepted === expected)
        await this.command({ kind: 'status' }).catch(() => {});
      throw failure;
    }
  }
  async acceptExtraction(
    id: number,
    expected: DocumentSnapshot,
  ): Promise<boolean> {
    if (this.accepted !== expected)
      throw new Error(interfaceText().t('extraction:changed'));
    try {
      return await this.update(async () => {
        const reply = await extractionAction({ kind: 'accept', id });
        if (!reply.snapshot)
          throw new Error(interfaceText().t('extraction:missingDocument'));
        return reply.snapshot;
      });
    } catch (error) {
      await this.command({ kind: 'status' }).catch(() => {});
      throw error;
    }
  }
  acceptResync(id: number, expected: DocumentSnapshot): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(
        new Error(interfaceText().t('resync:draftChanged')),
      );
    return this.update(() => this.client.resyncAccept(id));
  }
  acceptText(
    id: number,
    expected: DocumentSnapshot,
    target: TextTarget,
  ): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() =>
      (this.client.textAccept ?? textAccept)(id, target),
    );
  }
  refreshTextOutcome() {
    this.stateConfirmed = false;
    return this.refreshExclusively(this.accepted, this.selection, false);
  }
  acceptStyle(id: number, expected: DocumentSnapshot): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() => (this.client.styleAccept ?? styleAccept)(id));
  }
  applyMotion(
    expected: DocumentSnapshot,
    id: number,
    motion: Motion,
    links: number[],
  ): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() =>
      motionApply(expected.generation, expected.revision, id, motion, links),
    );
  }
  acceptBlock(
    id: number,
    expected: DocumentSnapshot,
    keepCoordinates: boolean,
  ): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() => blockAccept(id, keepCoordinates));
  }
  acceptFont(id: number, expected: DocumentSnapshot): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() => (this.client.fontAccept ?? fontAccept)(id));
  }
  acceptPlugin(
    id: number,
    expected: DocumentSnapshot,
    input: PluginInput,
  ): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('plugins:draftStale')));
    const request = this.update(() =>
      (this.client.pluginAccept ?? pluginAccept)(id, input),
    );
    if (input.gesture !== 'direct') return request;
    // There is no review dialog to reconcile a lost acceptance reply.
    // Block further writes until an authoritative snapshot is available.
    return request.catch(async (error: unknown) => {
      if (this.alive && this.accepted === expected) {
        this.stateConfirmed = false;
        await this.refreshExclusively(expected, this.selection, false);
      }
      throw error;
    });
  }
  acceptTimingFix(id: number, expected: DocumentSnapshot): Promise<boolean> {
    if (this.accepted !== expected || this.dirty || !this.stateConfirmed)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() =>
      (this.client.timingFixAccept ?? timingFixAccept)(id),
    );
  }
  async acceptIssues(id: number, ids: string[], expected: DocumentSnapshot) {
    if (
      this.accepted !== expected ||
      this.dirty ||
      !this.stateConfirmed ||
      !ids.length
    )
      throw new Error(interfaceText().t('issues:fixesChanged'));
    const selected = this.selection;
    let sent = false;
    try {
      return await this.update(() => {
        sent = true;
        return (this.client.issueAccept ?? issueAccept)(id, ids);
      });
    } catch (error) {
      // An IPC rejection can follow a committed edit. Read back, never replay.
      if (sent && this.alive && this.accepted === expected) {
        this.stateConfirmed = false;
        await this.refreshExclusively(expected, selected, false).catch(
          () => {},
        );
        if (!this.stateConfirmed)
          this.editError = interfaceText().t('editor:confirmFixes');
      }
      throw error;
    }
  }
  async acceptCueFixes(
    id: number,
    expected: DocumentSnapshot,
  ): Promise<boolean> {
    if (this.accepted !== expected || this.dirty || !this.stateConfirmed)
      throw new Error(interfaceText().t('issues:fixesChanged'));
    const selected = this.selection;
    let dispatched = false;
    try {
      return await this.update(() => {
        dispatched = true;
        return (this.client.cueFixesAccept ?? cueFixesAccept)(id);
      });
    } catch (failure) {
      if (
        failure instanceof SceneReviewFailure &&
        failure.kind === 'publicationRace'
      )
        throw failure;
      if (dispatched && this.alive && this.accepted === expected) {
        this.stateConfirmed = false;
        await this.refreshExclusively(expected, selected, false).catch(
          () => {},
        );
        if (this.alive && !this.stateConfirmed)
          this.editError = interfaceText().t('editor:confirmFixes');
      }
      throw failure;
    }
  }
  acceptBatchTiming(id: number, expected: DocumentSnapshot): Promise<boolean> {
    if (this.accepted !== expected || this.dirty)
      return Promise.reject(new Error(interfaceText().t('timing:changed')));
    return this.update(() =>
      (this.client.batchTimingAccept ?? batchTimingAccept)(id),
    );
  }
  private async update(
    request: (before: DocumentSnapshot) => Promise<DocumentSnapshot | null>,
    options: CommandOptions = {},
    readOnly = false,
  ): Promise<boolean> {
    if (!this.alive) return false;
    if (!this.stateConfirmed && !readOnly)
      throw new Error(interfaceText().t('editor:refresh'));
    // App disables editing while a command is pending. Enforce the same rule
    // here so a second caller cannot send a mutation with the same revision.
    if (this.pending) throw new Error(interfaceText().t('editor:wait'));
    this.pending = true;
    const before = this.accepted;
    try {
      const next = await request(before);
      if (!this.alive) return false;
      if (!next) return true;
      const currentDraft = this.captureDraft();
      const changedDraft =
        options.submittedDraft &&
        (Object.keys(currentDraft) as (keyof CueDraft)[]).some(
          (key) => currentDraft[key] !== options.submittedDraft![key],
        );
      this.adopt(next, before, options, readOnly);
      if (changedDraft) {
        // A successful commit is authoritative, but cannot consume newer input
        // or authorize a Save/navigation continuation for that unapplied draft.
        Object.assign(this, currentDraft);
        if (options.retainNewerDraft) return true;
        throw new Error(interfaceText().t('editor:newerDraft'));
      }
      return true;
    } finally {
      this.pending = false;
    }
  }
  private adopt(
    next: DocumentSnapshot,
    before: DocumentSnapshot,
    options: CommandOptions = {},
    readOnly = false,
  ) {
    const preferred = options.plan
      ? operationSelection(options.plan, before.cues, next.cues)
      : options.preferred;
    const preserveList =
      this.multi.ids.size > 0 &&
      preferred === undefined &&
      this.selection !== this.multi.primary;
    this.selection =
      next.generation !== before.generation
        ? (next.cues[0]?.id ?? null)
        : preferred === undefined
          ? this.selection === null
            ? null
            : reconcileCueSelection(before.cues, next.cues, this.selection)
          : preferred;
    this.multi = options.insertedIds
      ? insertedSelection(options.insertedIds)
      : next.generation !== before.generation ||
          options.plan?.selection === 'created'
        ? selectCues(next.cues, this.multi, this.selection, 'replace')
        : reconcileSelection(
            next.cues,
            this.multi,
            preserveList ? this.multi.primary : this.selection,
          );
    if (!options.submittedDraft || next.generation !== before.generation)
      this.draftTarget++;
    this.accepted = next;
    this.stateConfirmed = true;
    if (!keepDraftOnAdoption(before, next, readOnly, options)) this.revert();
  }

  private captureDraft(): CueDraft {
    return {
      text: this.text,
      start: this.start,
      end: this.end,
      style: this.style,
    };
  }

  private async submitEdit(
    edit: Extract<DocumentAction, { kind: 'edit' | 'editStyled' }>,
    base: DocumentSnapshot,
    textSession: string | null,
  ): Promise<DocumentSnapshot> {
    const selected = this.selection;
    try {
      return await this.client.documentAction(
        edit,
        base,
        textSession,
        this.editQuality?.(),
      );
    } catch (failure) {
      if (!this.alive) throw failure;
      if (
        failure instanceof DocumentFailure &&
        failure.detail.kind === 'rejected'
      )
        throw failure;
      const message =
        failure instanceof Error ? failure.message : String(failure);
      this.stateConfirmed = false;
      // Stale refusal and unknown outcome both require authoritative state.
      // Never replay: a lost reply can follow a successful Rust commit.
      try {
        if (!(await this.refreshEditBase(base, selected))) throw failure;
      } catch {
        if (!this.alive) throw failure;
        throw new Error(
          interfaceText().t('editor:refreshFailed', { message }),
          { cause: failure },
        );
      }
      throw new Error(interfaceText().t('editor:refreshed', { message }), {
        cause: failure,
      });
    }
  }
  private async refreshEditBase(
    base: DocumentSnapshot,
    selected: number | null,
    retainCleanDraft = true,
  ) {
    const current = await this.client.documentAction({ kind: 'status' }, base);
    if (!this.alive) return false;
    const draft = this.captureDraft();
    const keep = retainCleanDraft || this.dirty;
    this.adopt(current, base);
    if (
      current.generation !== base.generation ||
      !current.cues.some((c) => c.id === selected)
    ) {
      this.selection = null;
      this.multi = selectCues(current.cues, this.multi, null, 'replace');
    }
    if (keep) Object.assign(this, draft);
    return true;
  }
  private async refreshExclusively(
    base: DocumentSnapshot,
    selected: number | null,
    retainCleanDraft = true,
  ): Promise<boolean> {
    if (!this.alive) return false;
    if (this.pending) throw new Error(interfaceText().t('editor:wait'));
    this.pending = true;
    try {
      return await this.refreshEditBase(base, selected, retainCleanDraft);
    } finally {
      this.pending = false;
    }
  }
  private async refreshUnknownEdit(): Promise<boolean> {
    try {
      if (!(await this.refreshExclusively(this.accepted, this.selection)))
        return false;
      this.editError = interfaceText().t('editor:reviewEdit');
    } catch (failure) {
      if (!this.alive) return false;
      this.editError = interfaceText().t('editor:retained', {
        message: String(failure),
      });
      return false;
    }
    throw new Error(this.editError);
  }
  async apply(textSession = this.commitSession()): Promise<boolean> {
    // Explicit continuations wait for an automatic commit, then submit any
    // newer fields once. A rejection propagates; unknown outcomes are not replayed.
    const target = this.draftTarget;
    while (this.pendingEdit) {
      if (!(await this.pendingEdit) || target !== this.draftTarget)
        return false;
    }
    if (!this.stateConfirmed) {
      const request = this.refreshUnknownEdit().finally(() => {
        if (this.pendingEdit === request) this.pendingEdit = null;
      });
      this.pendingEdit = request;
      return request;
    }
    return (
      (await this.commitDraft(textSession, false)) &&
      target === this.draftTarget
    );
  }
  async commitAutomatically(textSession: string | null): Promise<boolean> {
    if (this.pendingEdit) return this.pendingEdit;
    if (!this.stateConfirmed) return false;
    return this.commitDraft(textSession, true);
  }
  private async commitDraft(
    textSession: string | null,
    retainNewerDraft: boolean,
  ): Promise<boolean> {
    try {
      if (!this.alive) return false;
      const cue = this.cue;
      if (!cue) return !this.dirty;
      if (!this.dirty) return true;
      const fields = {
        cueId: cue.id,
        startMs: parseTime(this.start, interfaceText()),
        endMs: parseTime(this.end, interfaceText()),
        text: this.text,
      };
      const edit: Extract<DocumentAction, { kind: 'edit' | 'editStyled' }> =
        this.styled
          ? { kind: 'editStyled', ...fields, style: this.style }
          : { kind: 'edit', ...fields };
      this.editError = '';
      const request = this.update(
        (base) => this.submitEdit(edit, base, textSession),
        {
          submittedDraft: this.captureDraft(),
          retainNewerDraft,
        },
      ).finally(() => {
        if (this.pendingEdit === request) this.pendingEdit = null;
      });
      this.pendingEdit = request;
      return await request;
    } catch (failure) {
      if (this.alive)
        this.editError =
          failure instanceof Error ? failure.message : String(failure);
      throw failure;
    }
  }
  // Picking a path grants no permission to write a later document. Keep the
  // accepted projection across the chooser, including same-revision Save As.
  async prepareSave(as: boolean) {
    if (!(await this.apply())) return null;
    const document = this.accepted;
    const choose = as || document.requiresSaveAs;
    const path = choose
      ? await this.client.chooseFile(
          'saveSubtitles',
          document.path ?? document.suggestedSavePath ?? null,
        )
      : null;
    if (!this.alive || (choose && !path)) return null;
    const publish = () => {
      if (this.accepted !== document || this.dirty)
        throw new Error(interfaceText().t('workspace:saveTargetChanged'));
      return this.command({ kind: 'save', path }, { version: document });
    };
    return { document, destination: path ?? document.path, publish };
  }
  async save(as: boolean): Promise<boolean> {
    const prepared = await this.prepareSave(as);
    return prepared ? prepared.publish() : false;
  }
  dispose() {
    // An already accepted Rust edit is not rolled back. Ignore its late reply
    // and prevent subsequent chooser/save operations from this dead workspace.
    this.alive = false;
  }
}
