/* eslint-disable svelte/prefer-svelte-reactivity -- Checked sets are replaced atomically. Navigation sets and the export timestamp are local snapshots. */
import { interfaceText } from '../i18n/interface.svelte';
import { diagnosticDetail } from '../ui/error-message';
import { SvelteMap } from 'svelte/reactivity';
import {
  reviewRows,
  checkKey,
  retainedChecks,
  exportProgress,
  type ReviewRow,
  type Summary,
  type TableFilter,
} from './presentation';
import {
  type CommentEdit,
  type Preferences,
  defaultPreferences,
  copyReviewChange,
  type Codec,
  type ReviewThread,
  chooseFile,
  reviewAction,
  type ReviewAction,
  type ReviewChange,
  type ReviewReply,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import { confirmReviewChange } from '../document/review-change';
import type { UnsavedChanges } from '../document/unsaved-changes';
import type { Workspace } from '../workspace/workspace.svelte';
import type { WorkspaceView } from '../workspace/workspace-view.svelte';
type Display = Preferences['reviewDisplay'];
type PackageInspection = NonNullable<ReviewReply['inspection']>;
function sameRestriction(a: PackageInspection, b: PackageInspection) {
  const left = a.formatMismatch,
    right = b.formatMismatch;
  return (
    left?.working === right?.working &&
    left?.other === right?.other &&
    left?.canConvert === right?.canConvert
  );
}
export type ReviewEncodingPrompt = {
  path: string;
  side: 'original' | 'revised';
  preview: NonNullable<ReviewReply['originalEncoding']>;
};
export type ReviewEncodingAnswer = { codec: Codec; sha256: string } | null;
export type ExchangePrompt =
  | {
      kind: 'package' | 'report';
      hasReference?: boolean;
      dirty: boolean;
      author: string;
      progress: ReturnType<typeof exportProgress>;
    }
  | {
      kind: 'different';
      author: string;
      time: number;
      mismatch: PackageInspection['formatMismatch'];
    };
export type ExchangeAnswer =
  | 'open'
  | 'theirs'
  | 'review'
  | 'mine'
  | 'cancel'
  | { kind: 'export' | 'readable'; author: string; includeReference?: boolean };
export type BlockRow = NonNullable<ReviewReply['blocks']>[number];
// Only the text changes while typing. Other rows subscribe to map membership.
class CommentDraft {
  text = $state('');
  constructor(readonly label: string) {}
}
export class ReviewSession {
  readonly drafts = new SvelteMap<string, CommentDraft>();
  // A replacement may already have passed the unsaved-work decision.
  get canCompose() {
    return this.workspace.canAct;
  }
  writeDraft(target: string, label: string, text: string) {
    if (!text) {
      this.drafts.delete(target);
      return;
    }
    let draft = this.drafts.get(target);
    if (!draft) {
      draft = new CommentDraft(label);
      this.drafts.set(target, draft);
    }
    draft.text = text;
  }
  page = $state.raw<ReviewReply | null>(null);
  bulkPage = $state.raw<{
    key: ReviewReply['key'];
    filter: ReviewSession['filter'];
    matched: number;
  } | null>(null);
  loadingPage = $state(false);
  get canRevertPage() {
    return (
      this.canRevert &&
      !this.loadingPage &&
      !this.threadFilter &&
      !!this.bulkPage?.matched &&
      this.bulkPage.filter === this.filter &&
      JSON.stringify(this.bulkPage.key) === JSON.stringify(this.key())
    );
  }
  expanded = $state.raw<number[]>([]);
  summary = $state.raw<Summary | null>(null);
  private summaryCapture = '';
  tableFilter = $state<TableFilter>('all');
  checked = $state.raw<ReadonlySet<string>>(new Set());
  readonly index = $derived(reviewRows(this.summary?.rows ?? []));
  readonly progress = $derived(
    exportProgress(this.summary?.rows ?? [], this.checked),
  );
  private selectedCapture = $state('');
  private selectedRow = $state<string | null>(null);
  rowSummary(c: ReviewChange) {
    return this.index.bySource.get(this.rowId(c));
  }
  toggleCheck(row: ReviewRow, group = false) {
    const members = (group && row.block != null
      ? this.index.blocks.get(row.block)
      : null) ?? [row];
    const next = new Set(this.checked);
    const checked = members.every((r) => next.has(checkKey(r)));
    for (const r of members) {
      if (checked) next.delete(checkKey(r));
      else next.add(checkKey(r));
    }
    this.checked = next;
  }
  private readonly visible = $derived(new Set(this.page?.visibleIndices));
  private readonly stops = $derived(
    (this.summary?.rows ?? []).filter((row) => {
      if (this.threadFilter)
        return this.threadFilter === 'open' ? row.open : row.hasThreads;
      if (this.scope) return this.visible.has(row.index);
      if (row.kind === 'unchanged') return false;
      if (
        row.block != null &&
        row.index !== row.block &&
        !this.expanded.includes(row.block)
      )
        return false;
      return (
        !this.filter ||
        row.kind === this.filter ||
        (row.kind === 'text_and_timing' &&
          (this.filter === 'text' || this.filter === 'timing')) ||
        (this.filter === 'split' && row.kind === 'merged')
      );
    }),
  );
  private readonly stopNumbers = $derived(
    new Map(this.stops.map((row, i) => [row, i + 1])),
  );
  private readonly activeStop = $derived.by(() => {
    const id = this.subtitles.selected;
    const selected =
      this.selectedRow &&
      this.selectedCapture === JSON.stringify(this.key()) &&
      id === this.selectedCue
        ? this.index.bySource.get(this.selectedRow)
        : null;
    const candidates = [selected, id == null ? null : this.index.byCue.get(id)];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const row =
        !this.threadFilter &&
        !this.scope &&
        candidate.block != null &&
        !this.expanded.includes(candidate.block)
          ? this.index.blocks.get(candidate.block)?.[0]
          : candidate;
      if (row && this.stopNumbers.has(row)) return row;
    }
    return (
      this.selectedRemovalGroup.find((row) => this.stopNumbers.has(row)) ?? null
    );
  });
  get activeRowId() {
    return this.activeStop
      ? this.activeStop.key + '/' + this.activeStop.sourceIndex
      : null;
  }
  get stopCount() {
    return this.stops.length;
  }
  get position() {
    return this.activeStop ? this.stopNumbers.get(this.activeStop) : undefined;
  }
  async goToRow(row: ReviewRow, threadFilter: typeof this.threadFilter = null) {
    const key = this.key();
    const threaded = threadFilter != null;
    this.threadFilter = threadFilter;
    this.filter = null;
    if (row.block != null && !this.expanded.includes(row.block))
      this.toggleBlock(row.block);
    const pos = this.stops.indexOf(row);
    if (pos < 0) return;
    const sequence = ++this.moveSequence;
    const request = threaded
      ? {
          kind: 'threads' as const,
          key,
          open: threadFilter === 'open',
          offset: pos,
          limit: 1,
        }
      : {
          kind: 'query' as const,
          key,
          filter: null,
          expanded: this.expanded,
          offset: pos,
          limit: 1,
        };
    try {
      const reply = await reviewAction(request);
      if (
        this.alive &&
        sequence === this.moveSequence &&
        threadFilter === this.threadFilter &&
        JSON.stringify(key) === JSON.stringify(this.key()) &&
        reply.rows[0] &&
        this.rowSummary(reply.rows[0]) === row
      ) {
        this.offset = Math.floor(pos / 100) * 100;
        await this.select(reply.rows[0], undefined, reply.key);
      }
    } catch (e) {
      if (this.alive && sequence === this.moveSequence)
        this.failureDetail = diagnosticDetail(e);
    }
  }
  setTableFilter(value: TableFilter) {
    this.moveSequence++;
    this.tableFilter = value;
    this.threadFilter = value === 'threads' ? 'commented' : null;
    this.filter = null;
    this.offset = 0;
  }
  private moveSequence = 0;
  private documentCapture = '';
  private expandedCapture = '';
  offset = $state(0);
  filter = $state.raw<Extract<ReviewAction, { kind: 'query' }>['filter']>(null);
  get scope() {
    return typeof this.filter === 'object' ? this.filter : null;
  }
  setFilter(
    filter: typeof this.filter,
    threads: typeof this.threadFilter = null,
  ) {
    ++this.moveSequence;
    this.offset = 0;
    this.threadFilter = threads;
    this.filter = filter;
  }
  private selectedCue = $state<number | null>(null);
  // A failure without a readable diagnostic still needs a visible alert.
  failureDetail = $state<string | null>(null);
  projection = $state.raw<ReviewChange[]>([]);
  showOriginal = $state(true);
  includeUnchanged = $state(false);
  savedDisplay: () => Display = () => defaultPreferences.reviewDisplay;
  saveDisplay: (display: Display) => Promise<void> = async () => {};
  private pendingDisplay = $state.raw<Display | null>(null);
  displayStatus = $state<
    'displaySaving' | 'displaySaved' | 'displayFailed' | null
  >(null);
  get display() {
    return this.pendingDisplay ?? this.savedDisplay();
  }
  get showReference() {
    return this.display.reference;
  }
  // Apply the latest local choice immediately. Serialize saves so a slower
  // preference write cannot replace a newer click.
  async setDisplay(name: keyof Display, value: boolean) {
    this.pendingDisplay = { ...this.display, [name]: value };
    if (this.displayStatus === 'displaySaving') return;
    this.displayStatus = 'displaySaving';
    while (this.pendingDisplay && this.alive) {
      const capture: Display = this.pendingDisplay;
      try {
        await this.saveDisplay(capture);
      } catch {
        this.displayStatus = 'displayFailed';
        this.pendingDisplay = null;
        return;
      }
      if (this.pendingDisplay === capture) this.pendingDisplay = null;
    }
    this.displayStatus = 'displaySaved';
  }
  async copyChange(
    change: ReviewChange,
    context: 'plain' | 'discussion' | 'reference',
  ) {
    const page = this.page;
    const row = this.rowSummary(change);
    if (
      !row ||
      !page?.rows.includes(change) ||
      this.loadingPage ||
      JSON.stringify(page.key) !== JSON.stringify(this.key())
    )
      return false;
    const epoch =
      context === 'reference' && this.showReference
        ? this.translation?.epoch
        : null;
    if (context === 'reference' && epoch == null) return false;
    try {
      await copyReviewChange(
        page.key,
        row.index,
        context === 'discussion',
        epoch ?? null,
      );
      return true;
    } catch {
      return false;
    }
  }
  get translation() {
    const current = this.subtitles.snapshot.translation;
    return current?.reference ? current : null;
  }
  async referenceRows(page: ReviewReply, epoch: number) {
    const indices = page.rows.map((change) => {
      const row = this.rowSummary(change);
      if (!row) throw new Error('Review row unavailable');
      return row.index;
    });
    const reply = await reviewAction({
      kind: 'referenceRows',
      key: page.key,
      indices,
      epoch,
    });
    if (reply.referenceRows?.length !== indices.length)
      throw new Error('Reference rows unavailable');
    return reply.referenceRows;
  }
  threadFilter = $state<'open' | 'commented' | null>(null);
  removalDetails = $state.raw<ReadonlyMap<string, ReviewChange>>(new Map());
  private readonly selectedRemovalGroup = $derived.by(() =>
    this.subtitles.selected == null
      ? []
      : (this.index.removals.get(this.subtitles.selected) ?? []),
  );
  readonly removalPosition = $derived.by(() => {
    const row =
      this.selectedCapture === JSON.stringify(this.key()) &&
      this.selectedCue === this.subtitles.selected &&
      this.selectedRow
        ? this.index.bySource.get(this.selectedRow)
        : null;
    return row?.kind === 'removed' && row.nextCue === this.subtitles.selected
      ? this.selectedRemovalGroup.indexOf(row)
      : 0;
  });
  get removalCount() {
    return this.selectedRemovalGroup.length;
  }
  private readonly removalRow = $derived(
    this.selectedRemovalGroup[this.removalPosition],
  );
  get selectedRemoval() {
    return (
      this.removalRow && this.removalDetails.get(checkKey(this.removalRow))
    );
  }
  async goToRemoval(position: number) {
    const row = this.selectedRemovalGroup[position];
    if (row) await this.goToRow(row);
  }
  visibleDiscussion = $state.raw<ReviewReply['discussion']>(undefined);
  currentThread = $state<string | null>(null);
  lineLimit: () => number | undefined = () => undefined;
  name: () => string = () => '';
  saveName: (name: string) => Promise<void> = async () => {};
  goToTime: (ms: number) => void = () => {};
  rowId(c: ReviewChange) {
    return c.key + '/' + (c.revised[0] ?? c.original[0])?.source_index;
  }
  threads(c: ReviewChange, projection = false) {
    // The discussion IPC uses the original source position when both sides exist.
    return (
      (projection ? this.visibleDiscussion : this.page?.discussion)?.rows[
        c.key + '/' + (c.original[0] ?? c.revised[0])?.source_index
      ] ?? []
    );
  }
  private task(run: () => Promise<unknown>, revision?: number) {
    const epoch = this.subtitles.snapshot.review?.epoch;
    return this.workspace.task(async () => {
      if (this.subtitles.committing) {
        if (!(await this.subtitles.waitForCommit()) || !this.alive) return;
        if (
          (revision !== undefined &&
            this.subtitles.snapshot.revision !== revision) ||
          this.subtitles.snapshot.review?.epoch !== epoch
        )
          throw new Error(interfaceText().t('changes:changed'));
      }
      await run();
    });
  }
  private projectionKey: ReviewReply['key'] | undefined;
  async comment(edit: CommentEdit, inlineName: string, projection: boolean) {
    if (!this.canCompose) return interfaceText().t('comments:busy');
    const key = this.key();
    // A previous page can remain visible while comparison is in progress.
    const rendered = projection ? this.projectionKey : this.page?.key;
    if (JSON.stringify(rendered) !== JSON.stringify(key))
      return interfaceText().t('comments:wait');
    let posted = false;
    await this.task(async () => {
      if (!this.name() && edit.kind !== 'delete')
        await this.saveName(inlineName.trim());
      if (!this.alive || JSON.stringify(key) !== JSON.stringify(this.key()))
        return;
      posted = await this.subtitles.changeReview(
        { kind: 'comment', key, author: this.name(), edit },
        this.subtitles.snapshot,
      );
    }, key.revision);
    return posted
      ? null
      : this.workspace.error || interfaceText().t('comments:changed');
  }
  async navigateThread(forward: boolean) {
    if (!this.workspace.canAct || !this.page?.statistics) return;
    const key = this.key();
    const sequence = ++this.moveSequence;
    try {
      const r = await reviewAction({
        kind: 'navigateThread',
        key,
        from: this.currentThread,
        forward,
      });
      if (
        !this.alive ||
        JSON.stringify(key) !== JSON.stringify(this.key()) ||
        sequence !== this.moveSequence ||
        !r.threadId
      )
        return;
      this.view.openReview('changes');
      this.currentThread = r.threadId;
      this.setFilter(null, 'open');
      this.offset = Math.floor(((r.position ?? 1) - 1) / 100) * 100;
      if (r.rows[0]) await this.select(r.rows[0], undefined, r.key);
      else if (r.discussion?.detached[0])
        this.frameThread(r.discussion.detached[0]);
    } catch (error) {
      if (
        this.alive &&
        sequence === this.moveSequence &&
        JSON.stringify(key) === JSON.stringify(this.key())
      )
        this.failureDetail = diagnosticDetail(error);
    }
  }
  frameThread(t: ReviewThread) {
    ++this.moveSequence;
    const q =
      t.anchor.revised[0] ??
      (t.anchor.kind === 'change' ? t.anchor.original[0] : null);
    if (q) this.goToTime(q.start_ms!);
  }
  navigateTo: (change: ReviewChange, block?: BlockRow) => Promise<boolean> =
    async () => false;
  projectionInput: () => { ids: number[]; startMs: number; endMs: number } =
    () => ({ ids: [], startMs: 0, endMs: 0 });
  private projectionSequence = 0;
  get attached() {
    return !!this.subtitles.snapshot.review?.path;
  }
  get options() {
    return this.subtitles.snapshot.review?.options;
  }
  get revertDisabledReason() {
    const mismatch = this.subtitles.snapshot.review?.revertMismatch;
    if (!mismatch) return undefined;
    const t = interfaceText().getFixedT(null, 'changes');
    return (
      t('mismatch', { working: mismatch.working, other: mismatch.other }) +
      (mismatch.canConvert ? ' ' + t('convert', { other: mismatch.other }) : '')
    );
  }
  get canRevert() {
    return (
      this.workspace.canAct &&
      !this.subtitles.dirty &&
      !!this.page?.statistics &&
      !this.subtitles.snapshot.review?.revertMismatch
    );
  }
  get selectedChange() {
    return (
      this.projection.find((c) =>
        c.revised.some((cue) => cue.cue_id === this.subtitles.selected),
      ) ?? null
    );
  }

  replaceSubtitle: (
    action: 'review' | 'compare',
    path: string,
    protect: () => Promise<boolean>,
  ) => Promise<boolean> = (_action, _path, protect) => protect();
  detachProject: () => Promise<void> = async () => {};
  projectAttached: () => boolean = () => false;
  decideProject: () => Promise<'save' | 'later'> = async () => 'later';
  private offeredProject = '';
  async afterSave() {
    const context = this.subtitles.snapshot.review;
    const identity = `${this.subtitles.snapshot.generation}/${context?.path}`;
    if (
      !context?.path ||
      this.projectAttached() ||
      this.offeredProject === identity
    )
      return;
    this.offeredProject = identity;
    if ((await this.decideProject()) === 'save' && this.alive)
      await this.saveProject();
  }
  private alive = true;
  private sequence = 0;
  constructor(
    private subtitles: DocumentSession,
    private workspace: Workspace,
    private view: WorkspaceView,
    private unsaved: UnsavedChanges,
    private saveProject: () => Promise<boolean>,
    private decideSwap: (path: string) => Promise<'swap' | 'keep' | 'cancel'>,
  ) {
    $effect(() => {
      const snapshot = this.subtitles.snapshot;
      const capture = `${snapshot.generation}/${snapshot.revision}/${snapshot.review?.epoch}`;
      const documentCapture = JSON.stringify([
        snapshot.generation,
        snapshot.review?.path,
      ]);
      const comparisonCapture = JSON.stringify([
        documentCapture,
        snapshot.revision,
        snapshot.review?.options,
      ]);
      const sameComparison = this.expandedCapture === comparisonCapture;
      if (!sameComparison) {
        this.expandedCapture = comparisonCapture;
        this.expanded = [];
      }
      const expanded = this.expanded;
      if (this.documentCapture !== documentCapture) {
        this.documentCapture = documentCapture;
        this.setFilter(null);
        this.currentThread = null;
        this.drafts.clear();
        this.checked = new Set();
        this.summary = null;
        this.summaryCapture = '';
        this.selectedRow = null;
        this.tableFilter = 'all';
        this.page = null;
        this.bulkPage = null;
        this.projection = [];
        this.removalDetails = new Map();
        this.visibleDiscussion = undefined;
      }
      const offset = this.offset;
      const filter = this.filter;
      const threadFilter = this.threadFilter;
      const sequence = ++this.sequence;
      if (!snapshot.review?.path) return;
      this.loadingPage = true;
      const timer = setTimeout(
        () =>
          void this.query(
            capture,
            offset,
            filter,
            sequence,
            expanded,
            threadFilter,
          ),
        sameComparison ? 0 : 250,
      );
      return () => {
        clearTimeout(timer);
        if (sequence === this.sequence) {
          ++this.sequence;
          this.loadingPage = false;
        }
      };
    });
  }
  async projectVisible() {
    const input = this.projectionInput();
    const key = this.key();
    const serial = ++this.projectionSequence;
    if (JSON.stringify(this.page?.key) !== JSON.stringify(key)) return;
    // The editor needs one occurrence. The table tooltip previews only the
    // first removal for each visible successor; all other rows stay as IDs.
    const removals = new Set<ReviewRow>();
    if (this.removalRow) removals.add(this.removalRow);
    for (const id of input.ids) {
      const first = this.index.removals.get(id)?.[0];
      if (first && removals.size < 200) removals.add(first);
    }
    const current = () =>
      this.alive &&
      serial === this.projectionSequence &&
      JSON.stringify(key) === JSON.stringify(this.key());
    try {
      const reply = await reviewAction({
        kind: 'projection',
        key,
        ids: input.ids.slice(0, 200),
        startMs: Math.max(0, Math.round(input.startMs)),
        endMs: Math.max(0, Math.round(input.endMs)),
      });
      if (!current()) return;
      this.projectionKey = key;
      this.projection = reply.rows;
      this.visibleDiscussion = reply.discussion;
      const details = new Map<string, ReviewChange>();
      for (const change of reply.rows) {
        const row = change.kind === 'removed' && this.rowSummary(change);
        if (row) details.set(checkKey(row), change);
      }
      const missing = [...removals].filter(
        (row) => !details.has(checkKey(row)),
      );
      if (missing.length) {
        const batch = await reviewAction({
          kind: 'projectRemovals',
          key,
          indices: missing.map((row) => row.index),
        });
        if (!current()) return;
        for (const change of batch.rows) {
          const row = this.rowSummary(change);
          if (row) details.set(checkKey(row), change);
        }
      }
      this.removalDetails = details;
    } catch (error) {
      if (
        this.alive &&
        serial === this.projectionSequence &&
        JSON.stringify(key) === JSON.stringify(this.key())
      )
        this.failureDetail = diagnosticDetail(error);
    }
  }
  async select(change: ReviewChange, block?: BlockRow, key = this.page?.key) {
    // A rendered card may still belong to the previous page while its
    // replacement is being computed. Direct navigation replies carry their own key.
    if (
      !this.workspace.canAct ||
      !key ||
      JSON.stringify(key) !== JSON.stringify(this.key())
    )
      return;
    const sequence = ++this.moveSequence;
    if (
      !(await this.navigateTo(change, block)) ||
      sequence !== this.moveSequence
    )
      return;
    if (this.alive && JSON.stringify(key) === JSON.stringify(this.key())) {
      this.selectedCapture = JSON.stringify(key);
      this.selectedRow = this.rowId(change);
      this.selectedCue = this.subtitles.selected;
    }
  }
  async navigate(forward: boolean) {
    if (!this.workspace.canAct || !this.page?.statistics) return;
    if (this.threadFilter) {
      const rows =
        this.summary?.rows.filter((r) =>
          this.threadFilter === 'open' ? r.open : r.hasThreads,
        ) ?? [];
      const i = (this.position ?? 0) - 1;
      const row =
        rows[i < 0 ? (forward ? 0 : rows.length - 1) : i + (forward ? 1 : -1)];
      if (row) await this.goToRow(row, this.threadFilter);
      return;
    }
    const key = this.key();
    const sequence = ++this.moveSequence;
    const filter = this.filter;
    try {
      const reply = await reviewAction({
        kind: 'navigate',
        key,
        from:
          this.activeStop &&
          this.activeRowId === this.selectedRow &&
          this.selectedCapture === JSON.stringify(key)
            ? {
                capture: key,
                changeKey: this.activeStop.key,
                sourceIndex: this.activeStop.sourceIndex,
              }
            : null,
        cueId: this.subtitles.selected,
        forward,
        expanded: this.expanded,
        filter: this.filter,
      });
      if (
        this.alive &&
        sequence === this.moveSequence &&
        filter === this.filter &&
        !this.threadFilter &&
        reply.rows[0] &&
        JSON.stringify(key) === JSON.stringify(this.key())
      ) {
        if (reply.position)
          this.offset = Math.floor((reply.position - 1) / 100) * 100;
        const block = reply.blocks?.[0];
        await this.select(
          reply.rows[0],
          block && !this.expanded.includes(block.block.first)
            ? block
            : undefined,
          reply.key,
        );
      }
    } catch (error) {
      if (
        this.alive &&
        sequence === this.moveSequence &&
        JSON.stringify(key) === JSON.stringify(this.key())
      )
        this.failureDetail = diagnosticDetail(error);
    }
  }
  async revert(change: ReviewChange | null) {
    if (!this.canRevert || (!change && !this.canRevertPage)) return;
    const key = change ? this.key() : this.bulkPage!.key;
    const filter = change ? null : this.bulkPage!.filter;
    await this.task(async () => {
      await this.subtitles.changeReview(
        {
          kind: 'revert',
          key,
          changeKey: change?.key ?? null,
          sourceIndex:
            change?.original[0]?.source_index ??
            change?.revised[0]?.source_index ??
            null,
          filter,
        },
        this.subtitles.snapshot,
      );
    }, key.revision);
  }
  async revertBlock(first: number) {
    if (
      !this.canRevert ||
      JSON.stringify(this.page?.key) !== JSON.stringify(this.key())
    )
      return;
    await this.task(
      () =>
        this.subtitles.changeReview(
          { kind: 'revertBlock', key: this.key(), first },
          this.subtitles.snapshot,
        ),
      this.page?.key.revision,
    );
  }
  toggleBlock(first: number) {
    this.expanded = this.expanded.includes(first)
      ? this.expanded.filter((i) => i !== first)
      : [...this.expanded, first];
  }
  get sceneCount() {
    return this.subtitles.snapshot.review?.sceneCount ?? 0;
  }
  async sceneChanges(detach: boolean) {
    if (!this.workspace.canAct) return;
    await this.task(async () => {
      const expected = this.subtitles.snapshot;
      const key = this.key();
      const path = detach
        ? null
        : await chooseFile('reviewScenes', expected.path);
      if (!this.alive || (!detach && !path)) return;
      await this.subtitles.changeReview(
        { kind: 'sceneChanges', key, path },
        expected,
      );
    });
  }
  async setOptions(options: NonNullable<ReviewReply['context']>['options']) {
    if (!this.workspace.canAct) return;
    await this.task(() =>
      this.subtitles.changeReview(
        { kind: 'options', key: this.key(), options },
        this.subtitles.snapshot,
      ),
    );
  }
  decideEncoding: (
    prompt: ReviewEncodingPrompt,
  ) => Promise<ReviewEncodingAnswer> = async () => null;
  decideExchange: (prompt: ExchangePrompt) => Promise<ExchangeAnswer> =
    async () => 'cancel';
  async exportReport(kind: 'report' | 'package' = 'report') {
    if (!this.workspace.canAct || !this.page?.statistics) return;
    const expected = this.subtitles.snapshot;
    const before = this.progress;
    let reviewFirst = false;
    await this.task(async () => {
      if (this.subtitles.dirty)
        throw new Error(interfaceText().t('exchange:finish'));
      if (
        this.summaryCapture !==
        `${expected.generation}/${expected.revision}/${expected.review?.epoch}`
      )
        throw new Error(interfaceText().t('exchange:wait'));
      const key = this.key();
      const answer = await this.decideExchange({
        kind,
        hasReference: !!expected.translation?.reference,
        dirty: expected.dirty,
        progress: before,
        author: this.name(),
      });
      reviewFirst = answer === 'review';
      if (
        !this.alive ||
        typeof answer === 'string' ||
        expected !== this.subtitles.snapshot
      )
        return;
      const suffix = kind === 'report' ? '.comparison.html' : '.vsfreview';
      const stem =
        expected.path ?? expected.suggestedSavePath ?? 'Untitled.srt';
      const path = await chooseFile(
        kind === 'report' ? 'comparisonReport' : 'saveReviewPackage',
        stem.replace(/\.[^./\\]+$/u, '') + suffix,
      );
      if (!path || !this.alive) return;
      await this.subtitles.changeReview(
        {
          kind: 'export',
          key,
          path,
          output: answer.kind === 'readable' ? 'readable' : kind,
          author: answer.author,
          utcOffsetMinutes: -new Date().getTimezoneOffset(),
          includeUnchanged: this.includeUnchanged,
          ...(kind === 'report' &&
            answer.includeReference &&
            expected.translation?.reference && {
              referenceEpoch: expected.translation.epoch,
            }),
        },
        expected,
      );
      if (this.alive)
        this.workspace.notice =
          kind === 'report'
            ? interfaceText().t('exchange:reportDone')
            : interfaceText().t('exchange:packageDone');
    }, expected.revision);
    if (
      this.alive &&
      reviewFirst &&
      expected === this.subtitles.snapshot &&
      before.unchecked[0]
    ) {
      this.setTableFilter('changed');
      this.view.openReview('changes');
      await this.goToRow(before.unchecked[0]);
    }
  }
  async openPackage() {
    if (!this.workspace.canAct) return;
    await this.task(async () => {
      const path = await chooseFile(
        'reviewPackage',
        this.subtitles.snapshot.path,
      );
      if (!path || !this.alive) return;

      let key = this.key();
      const inspected = await reviewAction({
        kind: 'inspectPackage',
        key,
        path,
      });
      let info = inspected.inspection;
      if (
        !info ||
        !this.alive ||
        JSON.stringify(key) !== JSON.stringify(this.key())
      )
        return;
      let choice: 'open' | 'merge' | 'keep' | 'useTheirs' =
        info.case === 'new' ? 'open' : 'merge';
      while (info.case === 'different') {
        const answer = await this.decideExchange({
          kind: 'different',
          author: info.exportedBy,
          time: info.exportedAtMs,
          mismatch: info.formatMismatch,
        });
        if (!this.alive || JSON.stringify(key) !== JSON.stringify(this.key()))
          return;
        if (answer === 'open' && info.formatMismatch) choice = 'open';
        else if (answer === 'theirs' && !info.formatMismatch)
          choice = 'useTheirs';
        else if (answer === 'mine') choice = 'keep';
        else return;
        if (choice !== 'useTheirs') break;
        if (!(await this.subtitles.apply()) || !this.alive) return;
        const settled = this.key();
        if (
          key.generation !== settled.generation ||
          key.epoch !== settled.epoch
        )
          throw new Error(interfaceText().t('exchange:changed'));
        if (key.revision === settled.revision) break;
        key = settled;
        const { inspection } = await reviewAction({
          kind: 'inspectPackage',
          path,
          key,
        });
        if (!this.alive || JSON.stringify(key) !== JSON.stringify(this.key()))
          return;
        if (inspection?.case !== 'different')
          throw new Error(interfaceText().t('exchange:changed'));
        const renew =
          inspection.digest !== info.digest ||
          !sameRestriction(inspection, info);
        info = inspection;
        if (!renew) break;
      }
      if (choice === 'open') {
        if (!(await this.unsaved.protect(this.saveProject)) || !this.alive)
          return;
        const protectedKey = this.key();
        if (protectedKey.generation !== key.generation) return;
        if (JSON.stringify(key) !== JSON.stringify(protectedKey)) {
          const checked = await reviewAction({
            kind: 'inspectPackage',
            key: protectedKey,
            path,
          });
          if (
            checked.inspection?.case !== info.case ||
            checked.inspection.digest !== info.digest ||
            !sameRestriction(checked.inspection, info)
          )
            throw new Error(interfaceText().t('exchange:changed'));
          key = protectedKey;
        }
      }
      if (
        !this.alive ||
        JSON.stringify(key) !== JSON.stringify(this.key()) ||
        (choice === 'useTheirs' && this.subtitles.dirty)
      )
        return;
      const adopted = await this.subtitles.changeReview(
        {
          kind: 'importPackage',
          key,
          path,
          digest: info.digest,
          choice,
          discard: choice === 'open',
        },
        this.subtitles.snapshot,
        ({ added, resolved }) => {
          if (!this.alive) return;
          const t = interfaceText().getFixedT(null, 'exchange');
          this.workspace.notice = t('importSummary', {
            added: t('addedMessages', { count: added }),
            resolved: t('resolvedThreads', { count: resolved }),
          });
        },
      );
      if (adopted && this.alive) {
        if (choice === 'open') {
          await this.detachProject();
          this.offset = 0;
        }
        this.view.openReview('changes');
      }
    });
  }
  key() {
    const s = this.subtitles.snapshot;
    return {
      generation: s.generation,
      revision: s.revision,
      epoch: s.review?.epoch ?? 0,
    };
  }
  private async query(
    capture: string,
    offset: number,
    filter: typeof this.filter,
    sequence: number,
    expanded: number[],
    threadFilter: typeof this.threadFilter,
  ) {
    let pollScheduled = false;
    try {
      let reply = await reviewAction({
        kind: 'query',
        presentation: this.summaryCapture !== capture,
        key: this.key(),
        offset,
        limit: 100,
        expanded,
        filter,
      });
      const presentation = reply.presentation;
      if (threadFilter && reply.statistics && !reply.working)
        reply = await reviewAction({
          kind: 'threads',
          key: reply.key,
          open: threadFilter === 'open',
          offset,
          limit: 100,
        });
      const key = this.key();
      if (
        !this.alive ||
        sequence !== this.sequence ||
        capture !== `${key.generation}/${key.revision}/${key.epoch}`
      )
        return;
      if (
        !reply.working &&
        reply.statistics &&
        offset > 0 &&
        offset >= reply.total
      ) {
        this.bulkPage = null;
        this.offset = Math.floor(Math.max(0, reply.total - 1) / 100) * 100;
        return;
      }
      if (presentation && !reply.working) {
        // A refresh can change the epoch while leaving a selected removal
        // intact. Several removals can share a key and the same successor.
        if (this.selectedRow) {
          const selected = this.selectedRow;
          const previous = this.index.bySource.get(selected);
          const retained =
            previous &&
            this.selectedCue === this.subtitles.selected &&
            presentation.rows.some(
              (row) =>
                row.key + '/' + row.sourceIndex === selected &&
                row.occurrence === previous.occurrence &&
                row.nextCue === previous.nextCue,
            );
          if (retained) this.selectedCapture = JSON.stringify(reply.key);
          else this.selectedRow = null;
        }
        this.summary = presentation;
        this.summaryCapture = capture;
        this.checked = retainedChecks(presentation.rows, this.checked);
      }
      if (!reply.working || reply.statistics || !this.page) this.page = reply;
      if (!reply.working) {
        this.bulkPage =
          reply.statistics && !reply.error && !threadFilter
            ? { key: reply.key, filter, matched: reply.matched }
            : null;
      }
      this.failureDetail = reply.error ?? null;
      if (reply.working) {
        pollScheduled = true;
        setTimeout(() => {
          if (this.alive && sequence === this.sequence)
            void this.query(
              capture,
              offset,
              filter,
              sequence,
              expanded,
              threadFilter,
            );
        }, 75);
      }
    } catch (error) {
      if (this.alive && sequence === this.sequence) {
        this.bulkPage = null;
        this.failureDetail = diagnosticDetail(error);
      }
    } finally {
      if (sequence === this.sequence && !pollScheduled)
        this.loadingPage = false;
    }
  }
  private async resolveEncoding(
    prompt: ReviewEncodingPrompt,
  ): Promise<ReviewEncodingAnswer> {
    const { confirmed, codec, sha256 } = prompt.preview;
    if (confirmed) return { codec, sha256 };
    return this.decideEncoding(prompt);
  }
  private confirmReplacement(
    key: ReviewReply['key'],
    sameOriginal = false,
    replaceDocument = false,
  ) {
    const review = this.subtitles.snapshot.review;
    const losesReview =
      !sameOriginal && Boolean(review?.dirty || review?.hasDiscussion);
    return confirmReviewChange(
      key,
      () => this.key(),
      replaceDocument || losesReview || (!sameOriginal && this.drafts.size > 0)
        ? () => this.unsaved.decide(this.saveProject, losesReview)
        : null,
      () => this.subtitles.apply(),
      interfaceText(),
    );
  }
  run = async (
    operation: 'startReview' | 'compareOriginal' | 'compareFiles' | 'endReview',
  ) => {
    if (!this.workspace.canAct) return;
    await this.task(async () => {
      if (operation === 'endReview') {
        const consent = await this.confirmReplacement(this.key());
        if (!consent || !this.alive) return;
        await this.subtitles.changeReview(
          { kind: 'detach', ...consent },
          this.subtitles.snapshot,
        );
        return;
      }
      if (operation === 'startReview') {
        const neededSave = !this.subtitles.snapshot.path;
        if (
          neededSave &&
          (!(await this.unsaved.protect(this.saveProject)) || !this.alive)
        )
          return;
        const original = this.subtitles.snapshot.path;
        if (!original) throw new Error(interfaceText().t('changes:saveFirst'));
        // Discard reloads accepted saved content; the Rust copy command preserves attached contexts.
        const proposal = original.replace(/(\.[^./\\]+)$/u, '.reviewed$1');
        const path = await chooseFile('saveSubtitles', proposal);
        if (!path || !this.alive) return;
        if (
          !(await this.replaceSubtitle('review', path, () =>
            neededSave
              ? Promise.resolve(true)
              : this.unsaved.protect(this.saveProject),
          )) ||
          !this.alive
        )
          return;
        await this.subtitles.changeReview(
          { kind: 'start', key: this.key(), path, discard: true },
          this.subtitles.snapshot,
        );
      } else {
        let original = await chooseFile(
          'reviewOriginal',
          this.subtitles.snapshot.review?.path ?? this.subtitles.snapshot.path,
        );
        if (!original || !this.alive) return;
        let revised =
          operation === 'compareFiles'
            ? await chooseFile('reviewRevised', this.subtitles.snapshot.path)
            : this.subtitles.snapshot.path;
        if (!this.alive || (operation === 'compareFiles' && !revised)) return;
        const inspect = await reviewAction({
          kind: 'inspect',
          original,
          revised,
        });
        if (!this.alive) return;
        let originalPreview = inspect.originalEncoding;
        let revisedPreview = inspect.revisedEncoding;
        let replace = operation === 'compareFiles';
        if (inspect.newerOriginal && revised) {
          const choice = await this.decideSwap(original);
          if (!this.alive || choice === 'cancel') return;
          if (choice === 'swap') {
            [original, revised] = [revised, original];
            [originalPreview, revisedPreview] = [
              revisedPreview,
              originalPreview,
            ];
            replace = true;
          }
        }
        let originalEncoding: ReviewEncodingAnswer = null;
        let revisedEncoding: ReviewEncodingAnswer = null;
        if (originalPreview) {
          originalEncoding = await this.resolveEncoding({
            path: original,
            side: 'original',
            preview: originalPreview,
          });
          if (!this.alive || !originalEncoding) return;
        }
        // Compare with Original keeps the accepted working document, including
        // unsaved edits and its existing decoding choice.
        if (replace && revised && revisedPreview) {
          revisedEncoding = await this.resolveEncoding({
            path: revised,
            side: 'revised',
            preview: revisedPreview,
          });
          if (!this.alive || !revisedEncoding) return;
        }
        const consent = () =>
          this.confirmReplacement(
            inspect.key,
            !replace &&
              !!inspect.sameOriginal &&
              originalEncoding?.codec === originalPreview?.codec,
            replace,
          );
        let attachConsent;
        if (replace && revised) {
          if (
            !(await this.replaceSubtitle(
              'compare',
              revised,
              async () => !!(await consent()),
            )) ||
            !this.alive
          )
            return;
          if (
            !(await this.subtitles.command(
              revisedEncoding
                ? {
                    kind: 'changeEncoding',
                    change: {
                      kind: 'review',
                      path: revised,
                      discard: true,
                      encoding: revisedEncoding,
                    },
                  }
                : {
                    kind: 'open',
                    path: revised,
                    discard: true,
                  },
            ))
          )
            return;
          attachConsent = { key: this.key(), discard: false };
        } else {
          attachConsent = await consent();
          if (!attachConsent || !this.alive) return;
        }
        try {
          await this.subtitles.changeReview(
            {
              kind: 'attach',
              path: original,
              ...(originalEncoding && { encoding: originalEncoding }),
              ...attachConsent,
            },
            this.subtitles.snapshot,
          );
        } finally {
          // Different original bytes can arrive under the same canonical path.
          // An identical attachment keeps its epoch, as does a rejected change.
          if (this.key().epoch !== attachConsent.key.epoch) this.drafts.clear();
        }
      }
      if (this.alive) {
        this.view.openReview('changes');
        if (!this.subtitles.snapshot.path)
          this.workspace.notice = interfaceText().t('changes:saveProject');
      }
    });
  };
  dispose() {
    this.alive = false;
    this.loadingPage = false;
    ++this.sequence;
  }
}
