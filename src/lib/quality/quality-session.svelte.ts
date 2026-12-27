/* eslint-disable svelte/prefer-svelte-reactivity -- Collections are replaced as immutable projections; the private metric cache is not reactive state. */
import { interfaceText } from '../i18n/interface.svelte';
import { diagnosticDetail } from '../ui/error-message';
import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { reconcileCueIssues, type IssueSeverity } from './cue-issues';
import {
  readQuality,
  cancelQuality,
  type Cue,
  type DocumentSnapshot,
  type QualityRequest,
  type QualityView,
  type EditQuality,
  type QualityDraft,
} from '../client';

import type { WorkspaceActivity } from '../workspace/workspace-activity.svelte';

export interface QualityInput {
  session: number;
  enabled: boolean;
  generation: number;
  revision: number;
  context: string;
  selected: number | null;
  metricsOffset: number;
  metricsLimit: number;
  draft: QualityDraft | null;
  indexIssues?: boolean;
  metricOffsets?: number[];
}
const client = { readQuality, cancelQuality };

// A bounded projection, UI filters and drafts only. Rust owns reports and worker
// admission. One in-flight read avoids unordered draft updates or polling queues.
export class QualitySession {
  view = $state.raw<QualityView | null>(null);
  private failure = $state.raw<{
    reason: 'readFailed' | 'pauseFailed';
    detail: string;
  } | null>(null);
  get error() {
    if (this.failure)
      return interfaceText().t(this.failure.reason, { ns: 'issues' });
    return this.view?.error || this.view?.phase === 'failed'
      ? interfaceText().t('findings:failed')
      : '';
  }
  get detail() {
    return this.failure?.detail ?? this.view?.error ?? '';
  }
  stale = $state(true);
  // Keep the configure debounce separate from the visual hold on an IPC read.
  refreshStarted = $state(false);
  listStale = $state(true);
  displayedList = $state.raw<QualityView | null>(null);
  // During a same-context revision, the table can paint the last complete index
  // until the compact index arrives. Commands only consume the current index.
  private retainedIndex = $state.raw<{
    issues: QualitySession['issues'];
    metrics: QualitySession['metrics'];
  } | null>(null);
  get displayedIssues() {
    return this.retainedIndex?.issues ?? this.issues;
  }
  get displayedMetrics() {
    return this.retainedIndex?.metrics ?? this.metrics;
  }
  get retainingIndex() {
    return this.retainedIndex !== null;
  }
  lastDraft = $state.raw<QualityView['draft']>(null);
  private displayedIndex: QualityView['issueIndex'];
  private displayMap = new SvelteMap<string, IssueSeverity>();
  private indexedCues: readonly Cue[] = [];
  private inputCues: readonly Cue[] = [];
  private editedIds = $state.raw<ReadonlySet<number>>(new Set());
  checkingCue(id: number | null) {
    return this.retainingIndex && id !== null && this.editedIds.has(id);
  }
  private retainCompletedIndex() {
    if (this.issueIndexComplete)
      this.retainedIndex = { issues: this.issues, metrics: this.metrics };
  }
  private clearDisplay() {
    this.displayedIndex = undefined;
    this.displayMap = new SvelteMap();
    this.indexedCues = [];
    this.editedIds = new Set();
    this.retainedIndex = null;
    this.displayedList = null;
    this.lastDraft = null;
  }
  private listQuery = '';
  paused = $state(false);
  rule = $state<QualityRequest['rule']>(null);
  severity = $state<QualityRequest['severity']>(null);
  offset = $state(0);
  selectedOffset = $state(0);
  // Only the browser that is still showing this accepted revision may move
  // focus. Ordinary report refreshes, polling and Undo never request a move.
  followRequest = $state.raw<{
    generation: number;
    revision: number;
    cueIndex: number;
    selectedCue: number | null;
    firstPage: number;
    lastPage: number | null;
    takeFirst: boolean;
    rule: QualityRequest['rule'];
    severity: QualityRequest['severity'];
  } | null>(null);
  followAfterRepair(
    document: DocumentSnapshot,
    origin: number | null,
    selectedCue: number | null,
  ) {
    this.followRequest = {
      generation: document.generation,
      revision: document.revision,
      selectedCue,
      cueIndex: Math.max(
        0,
        document.cues.findIndex((cue) => cue.id === origin),
      ),
      firstPage: 0,
      lastPage: null,
      takeFirst: false,
      rule: this.rule,
      severity: this.severity,
    };
  }
  issues = $state.raw<ReadonlyMap<string, IssueSeverity>>(new Map());
  metrics = $state.raw<ReadonlyMap<string, QualityView['metrics'][number]>>(
    new Map(),
  );
  issueIndexComplete = $state(false);
  projectionError = $state('');
  projectionDetail = $state('');
  private reportKey = '';
  private indexedReport = 0;
  private afterWorker: number | null = null;
  private due = 0;
  private metricWindows = new Map<number, QualityView['metrics']>();
  private input: QualityInput | null = null;
  private signature = '';
  private version = '';
  private sequence = 0;
  private id: number | null = null;
  private alive = true;
  private pending = false;
  private restartPending = false;
  private draftSignature: string | undefined;
  private epoch: number | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private userKey = '';
  private nextUserRead = false;
  constructor(
    private api = client,
    private activity?: WorkspaceActivity,
  ) {}

  userSelectedCue() {
    this.nextUserRead = true;
  }
  configure(input: QualityInput, cues: readonly Cue[] = []) {
    if (!this.alive) return;
    const signature = JSON.stringify([
      input,
      this.rule,
      this.severity,
      this.offset,
      this.selectedOffset,
    ]);
    if (signature === this.signature) return;
    const version = `${input.session}/${input.generation}/${input.revision}/${input.context}`;
    const replaced =
      !input.enabled ||
      this.input?.session !== input.session ||
      this.input.generation !== input.generation ||
      this.input.context !== input.context;
    if (replaced) this.clearDisplay();
    else if (version !== this.version) this.retainCompletedIndex();
    this.inputCues = cues;
    if (!replaced && version !== this.version && this.retainedIndex) {
      // Single-cue replies preserve file order and all unchanged identities.
      // Keep the ID lookup for structural edits and non-adjacent revisions.
      const sameOrder =
        cues.length === this.indexedCues.length &&
        cues.every((cue, i) => cue.id === this.indexedCues[i]?.id);
      const previous = sameOrder
        ? null
        : new Map(this.indexedCues.map((cue) => [cue.id, cue]));
      const edited = new Set<number>();
      for (let i = 0; i < cues.length; i++) {
        const cue = cues[i]!;
        const prior = previous ? previous.get(cue.id) : this.indexedCues[i];
        previous?.delete(cue.id);
        if (cue === prior) continue;
        if (
          !prior ||
          prior.startMs !== cue.startMs ||
          prior.endMs !== cue.endMs ||
          prior.text !== cue.text ||
          prior.style !== cue.style ||
          prior.actor !== cue.actor
        )
          edited.add(cue.id);
      }
      if (previous)
        for (const deletedId of previous.keys()) edited.add(deletedId);
      this.editedIds = edited;
    }
    if (input.selected !== this.input?.selected || !input.draft)
      this.lastDraft = null;
    if (version !== this.version) {
      this.version = version;
      this.failure = null;
      this.view = null;
      this.clearProjection();
      this.draftSignature = undefined;
      this.epoch = null;
      // Rust clamps an out-of-range page after edits or a new scan.
      if (!this.input || this.input.generation !== input.generation)
        this.offset = 0;
    }
    if (input.selected !== this.input?.selected) this.selectedOffset = 0;
    const listQuery = JSON.stringify([
      version,
      this.rule,
      this.severity,
      this.offset,
    ]);
    if (listQuery !== this.listQuery || !input.enabled) this.listStale = true;
    this.listQuery = listQuery;
    const userKey = JSON.stringify([
      version,
      this.rule,
      this.severity,
      this.offset,
      this.selectedOffset,
    ]);
    if (userKey !== this.userKey) {
      this.nextUserRead = input.enabled;
      this.userKey = userKey;
    }
    const committed =
      !!this.input &&
      this.input.generation === input.generation &&
      this.input.revision !== input.revision;
    this.afterWorker = null;
    this.due = performance.now() + (committed ? 0 : 180);
    this.refreshStarted = false;
    this.signature = signature;
    this.input = input;
    ++this.sequence;
    this.stale = true;
    if (!input.enabled) {
      this.clearTimer();
      this.view = null;
      this.clearProjection();
      this.draftSignature = undefined;
      if (this.id !== null)
        void this.api.cancelQuality(this.id).catch(() => {});
      this.restartPending = true;
    } else {
      const prepared = this.editReads.get(cues);
      this.editReads.delete(cues);
      if (
        committed &&
        !replaced &&
        prepared &&
        prepared.sequence + 1 === this.sequence &&
        JSON.stringify(prepared.request) ===
          JSON.stringify(this.readRequest(input))
      ) {
        untrack(() => void this.poll(prepared.view));
      } else this.schedule(Math.max(0, this.due - performance.now()));
    }
  }
  private clearProjection() {
    this.reportKey = '';
    this.indexedReport = 0;
    this.issues = new Map();
    this.metrics = new Map();
    this.metricWindows.clear();
    this.issueIndexComplete = false;
    this.projectionError = '';
    this.projectionDetail = '';
  }
  private reportIdentity(view: QualityView) {
    return JSON.stringify([view.reportId ?? view.id, view.key]);
  }
  private keepMetrics(offset: number, rows: QualityView['metrics']) {
    this.metricWindows.delete(offset);
    this.metricWindows.set(offset, rows);
    // Bound retained windows even when a filter selects widely separated cues.
    while (this.metricWindows.size > 32)
      this.metricWindows.delete(this.metricWindows.keys().next().value!);
    this.metrics = new Map(
      [...this.metricWindows.values()].flatMap((page) =>
        page.map((metric) => [metric.data.cueId, metric] as const),
      ),
    );
  }
  private missingMetricWindow() {
    return this.input?.metricOffsets
      ?.slice(0, 32)
      .find((offset) => !this.metricWindows.has(offset));
  }
  private get projectionPending() {
    return (
      !!this.input?.indexIssues &&
      !this.paused &&
      !this.projectionError &&
      (!this.issueIndexComplete || this.missingMetricWindow() !== undefined)
    );
  }
  private async project(
    view: QualityView,
    request: QualityRequest,
    version: string,
  ) {
    if (!this.input?.indexIssues || view.phase !== 'ready' || this.paused)
      return;
    const identity = this.reportIdentity(view);
    if (identity !== this.reportKey) {
      this.clearProjection();
      this.reportKey = identity;
    }
    if (request.metricsLimit)
      this.keepMetrics(request.metricsOffset, view.metrics);
    if (view.issueIndex) {
      // Evidence can change without changing any severity. Compare the
      // complete lists before allocating another map or touching reactive keys.
      const prior = this.displayedIndex;
      const same = (a: string[], b: string[]) =>
        a.length === b.length && a.every((id, i) => id === b[i]);
      if (
        !prior ||
        !same(prior.advisories, view.issueIndex.advisories) ||
        !same(prior.violations, view.issueIndex.violations)
      )
        reconcileCueIssues(this.displayMap, view.issueIndex);
      this.displayedIndex = view.issueIndex;
      this.issues = this.displayMap;
      this.indexedCues = this.inputCues;
      this.editedIds = new Set();
      this.indexedReport = view.reportId ?? view.id;
      this.issueIndexComplete = true;
      // Keep a single User Timing entry for commit-to-index measurements.
      performance.clearMarks('quality-index-complete');
      performance.mark('quality-index-complete', {
        detail: {
          generation: request.generation,
          revision: request.revision,
          cues: this.issues.size,
          findings: view.findingsCount,
        },
      });
    }
    const sequence = this.sequence;
    if (!this.issueIndexComplete) {
      this.projectionError = interfaceText().t('issues:missingIndex');
      this.projectionDetail = '';
      return;
    }
    try {
      let offset = this.missingMetricWindow();
      while (offset !== undefined) {
        const page = await this.api.readQuality({
          ...request,
          run: false,
          restart: false,
          draft: null,
          selected: null,
          indexSince: null,
          afterWorker: null,
          rule: null,
          severity: null,
          offset: 0,
          limit: 0,
          metricsOffset: offset,
          metricsLimit: 200,
        });
        if (
          !this.alive ||
          !this.input?.enabled ||
          this.paused ||
          sequence !== this.sequence ||
          version !== this.version ||
          page.phase !== 'ready' ||
          identity !== this.reportIdentity(page)
        )
          return;
        this.keepMetrics(offset, page.metrics);
        offset = this.missingMetricWindow();
      }
      this.projectionError = '';
      this.projectionDetail = '';
    } catch (error) {
      if (
        this.alive &&
        this.input?.enabled &&
        !this.paused &&
        sequence === this.sequence &&
        version === this.version &&
        identity === this.reportKey
      ) {
        this.projectionError = interfaceText().t('issues:metricsReadFailed');
        this.projectionDetail = diagnosticDetail(error);
      }
    }
  }
  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  private schedule(delay: number) {
    this.clearTimer();
    if (this.alive && this.input?.enabled && !this.paused && !this.pending)
      this.timer = setTimeout(() => void this.poll(), delay);
  }
  private readRequest(input: QualityInput): QualityRequest {
    const draftSignature = JSON.stringify(input.draft);
    return {
      session: input.session,
      generation: input.generation,
      revision: input.revision,
      run: true,
      afterWorker: this.afterWorker,
      indexSince: input.indexIssues ? this.indexedReport : null,
      restart: this.restartPending,
      offset: this.offset,
      limit: 100,
      metricsOffset: input.metricsOffset,
      metricsLimit: Math.min(200, input.metricsLimit),
      selected: input.selected,
      selectedOffset: this.selectedOffset,
      rule: this.rule,
      severity: this.severity,
      draft:
        draftSignature === this.draftSignature
          ? null
          : input.draft
            ? { kind: 'update', value: input.draft }
            : { kind: 'clear' },
    };
  }

  // Bind a speculative read to the exact array produced by the accepted
  // edit. Lost replies and other adoptions cannot consume this projection.
  private editReads = new WeakMap<
    readonly Cue[],
    { sequence: number; request: QualityRequest; view: QualityView }
  >();
  prepareEdit(): EditQuality | undefined {
    const input = this.input;
    if (
      !this.alive ||
      this.paused ||
      this.pending ||
      !input?.enabled ||
      !input.indexIssues ||
      this.restartPending ||
      !this.issueIndexComplete ||
      this.view?.phase !== 'ready'
    )
      return;
    const sequence = this.sequence;
    const request: QualityRequest = {
      ...this.readRequest(input),
      revision: input.revision + 1,
      afterWorker: null,
      indexSince: 0,
      draft: { kind: 'clear' },
    };
    return {
      request,
      receive: (cues, view) => {
        if (!this.alive || this.paused || !this.input?.enabled) {
          void this.api.cancelQuality(view.id).catch(() => {});
        } else if (
          sequence === this.sequence &&
          view.key.epoch === this.epoch
        ) {
          this.editReads.set(cues, { sequence, request, view });
        }
      },
    };
  }

  async poll(prefetched?: QualityView) {
    this.clearTimer();
    const input = this.input;
    if (!this.alive || !input?.enabled || this.paused || this.pending) return;
    const sequence = this.sequence;
    const version = this.version;
    const draftSignature = JSON.stringify(input.draft);
    const request = this.readRequest(input);
    this.afterWorker = null;
    this.restartPending = false;
    this.pending = true;
    this.refreshStarted = true;
    try {
      const userRead = this.nextUserRead;
      this.nextUserRead = false;
      const read = () => this.api.readQuality(request);
      const view =
        prefetched ??
        (await (userRead && this.activity
          ? this.activity.track(read())
          : read()));
      const previousId = this.id;
      this.id = view.id;
      if (!this.alive || !this.input?.enabled || this.paused) {
        // A read already in flight at pause can reveal a different worker.
        if (!this.paused || view.id !== previousId)
          await this.api.cancelQuality(view.id).catch(() => {});
        return;
      }
      // A retired document/context cannot acknowledge the current draft. Within
      // the same context, Rust accepted the sent draft even if typing moved on.
      if (version !== this.version) return;
      if (request.draft) this.draftSignature = draftSignature;
      if (this.epoch !== null && this.epoch !== view.key.epoch)
        this.draftSignature = undefined;
      this.epoch = view.key.epoch;
      if (sequence !== this.sequence) return;
      if (
        view.key.generation !== input.generation ||
        view.key.revision !== input.revision
      )
        return;
      if (this.displayedList && this.displayedList.key.epoch !== view.key.epoch)
        this.clearDisplay();
      if (this.reportKey && this.reportKey !== this.reportIdentity(view))
        this.clearProjection();
      this.listStale = view.phase !== 'ready';
      if (!this.listStale) this.displayedList = view;
      if (
        view.draft &&
        input.draft &&
        view.draft.data.cueId === String(input.selected)
      )
        this.lastDraft = view.draft;
      if (
        !this.paused &&
        (view.phase === 'checking' ||
          view.phase === 'cancelling' ||
          (view.phase === 'ready' && view.draftChecking))
      )
        this.afterWorker = view.id;
      this.view = view;
      this.failure = null;
      this.stale = false;
      await this.project(view, request, version);
      if (
        version === this.version &&
        this.issueIndexComplete &&
        this.missingMetricWindow() === undefined
      )
        this.retainedIndex = null;
    } catch (error) {
      if (this.alive && sequence === this.sequence) {
        this.retainCompletedIndex();
        this.failure = {
          reason: 'readFailed',
          detail: diagnosticDetail(error),
        };
        this.listStale = true;
        this.stale = true;
        this.view = null;
        this.clearProjection();
      }
    } finally {
      this.pending = false;
      this.schedule(
        sequence !== this.sequence
          ? Math.max(0, this.due - performance.now())
          : this.afterWorker !== null ||
              (this.view?.phase === 'ready' && this.projectionPending)
            ? 0
            : this.view?.phase === 'ready' && !this.view.draftChecking
              ? 800
              : 180,
      );
    }
  }
  restartCount = $state(0);
  restart() {
    this.restartCount++;
    this.afterWorker = null;
    this.due = 0;
    this.nextUserRead = true;
    this.paused = false;
    this.restartPending = true;
    this.retainCompletedIndex();
    this.listStale = true;
    this.view = null;
    this.clearProjection();
    this.failure = null;
    this.stale = true;
    ++this.sequence;
    this.schedule(0);
  }
  pause() {
    if (this.paused) return;
    this.clearTimer();
    this.paused = true;
    const sequence = ++this.sequence;
    if (this.id !== null)
      void this.api.cancelQuality(this.id).catch((e) => {
        if (this.alive && this.paused && sequence === this.sequence)
          this.failure = { reason: 'pauseFailed', detail: diagnosticDetail(e) };
      });
  }
  dispose() {
    this.alive = false;
    this.clearDisplay();
    this.clearProjection();
    this.view = null;
    ++this.sequence;
    this.clearTimer();
    if (this.id !== null) void this.api.cancelQuality(this.id).catch(() => {});
  }
}
