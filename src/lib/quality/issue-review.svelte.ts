/* eslint-disable svelte/prefer-svelte-reactivity -- Sets and maps are immutable projections, replaced as a whole to avoid one reactive write per finding. */
import { IssuePlan, type IssueProposal } from './issue-plan.svelte';
import {
  exclusionKey,
  orderedPlan,
  projectIssues,
  selectedProposals,
  withDependencies,
} from './issue-selection';
import type { QualitySession } from './quality-session.svelte';
import type { TimingKind } from '../workspace/workspace-view.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { TimingPreview } from '../timing/review-preview';
import type { TimingFixOptions } from '../client';

type Scope = 'all' | 'selected' | 'filtered' | 'current';

// The review owns only interaction state. Every edit and the final decision
// about whether a subset is valid belongs to the captured Rust plan.
export class IssueReview {
  plan = new IssuePlan();
  source = $state('');
  fixable = $state(false);
  timing = $state<TimingKind | null>(null);
  scope = $state<Scope>('all');
  page = $state(0);
  show = $state(false);
  private excluded = $state.raw<ReadonlySet<string>>(new Set());
  private opted = $state.raw<ReadonlySet<string>>(new Set());
  private selectionPlan = $state(0);
  private version = '';
  private filtered: () => number[];
  private document: DocumentSession;
  private quality: QualitySession;
  constructor(
    document: DocumentSession,
    quality: QualitySession,
    filtered: () => number[],
  ) {
    this.document = document;
    this.quality = quality;
    this.filtered = filtered;
  }
  get ids() {
    switch (this.scope) {
      case 'selected':
        return [...this.document.selectedIds];
      case 'filtered':
        return this.filtered();
      case 'current':
        return this.document.selected === null ? [] : [this.document.selected];
      default:
        return null;
    }
  }
  // The native quality page supports rule and severity, but cannot substitute
  // for a checker, timing family, fixability or cue scope during a recheck.
  get waitingForProjection() {
    if (this.plan.view) return false;
    if (this.source || this.scope !== 'all' || this.fixable) return true;
    if (!this.timing) return false;
    // An all-timing filter is equivalent only when the complete native
    // report contains exclusively timing findings.
    const report = this.quality.displayedList ?? this.quality.view;
    return (
      this.timing !== 'all' ||
      !report ||
      report.timingFindingsCount !== report.findingsCount
    );
  }
  get filteredList() {
    return !!(
      this.quality.rule ||
      this.quality.severity ||
      this.timing ||
      this.source ||
      this.fixable
    );
  }
  get families() {
    const all = !this.timing || this.timing === 'all';
    return {
      gaps: all || this.timing === 'gap',
      speed: all || this.timing === 'duration',
      shots: all || this.timing === 'scene',
    };
  }
  configure(
    session: number,
    context: string,
    enabled: boolean,
    options: TimingFixOptions,
  ) {
    const { generation, revision } = this.document.snapshot;
    const version = generation + '/' + revision;
    if (version !== this.version) {
      this.excluded = new Set();
      this.opted = new Set();
      this.version = version;
    }
    this.plan.configure({
      generation,
      revision,
      session,
      context,
      options: { ...options },
      families: this.families,
      scope: this.ids,
      enabled: enabled && !this.quality.paused,
      restart: this.quality.restartCount,
    });
  }
  reset() {
    this.timing = null;
    this.source = '';
    this.fixable = false;
    this.quality.rule = null;
    this.quality.severity = null;
    this.quality.offset = 0;
    this.page = 0;
  }
  openTiming(kind: TimingKind, current: boolean) {
    this.reset();
    this.timing = kind;
    this.scope = current ? 'current' : 'all';
  }
  private ordered = $derived.by(
    () =>
      this.plan.view &&
      orderedPlan(this.plan.view, this.document.snapshot.cues),
  );
  projection = $derived.by(() => {
    const view = this.ordered;
    if (!view) return null;
    return projectIssues(view, {
      scope: this.ids,
      source: this.source,
      timing: this.timing,
      fixable: this.fixable,
      rule: this.quality.rule,
      severity: this.quality.severity,
    });
  });
  // F4 follows distinct affected cues in document order across every page.
  neighbour(backward: boolean) {
    const projection = this.projection;
    if (!projection || this.plan.pending || this.quality.paused) return null;
    const { cues } = this.document.snapshot;
    const current = cues.findIndex((c) => c.id === this.document.selected);
    const scope = this.ids;
    const allowed = scope && new Set(scope);
    for (let step = 1; step <= cues.length; step++) {
      const index =
        ((current < 0 && backward ? 0 : current) +
          (backward ? -step : step) +
          cues.length) %
        cues.length;
      const id = String(cues[index]!.id);
      const row = projection.affected.get(id);
      if (row === undefined || (allowed && !allowed.has(Number(id)))) continue;
      this.page = Math.floor(row / 100);
      return id;
    }
    return null;
  }
  selected = $derived.by(() => {
    const projection = this.projection;
    if (!projection) return new Map<string, IssueProposal>();
    return selectedProposals(
      projection,
      this.excluded,
      this.selectionPlan === this.plan.view?.id ? this.opted : new Set(),
    );
  });
  selectedIds = $derived([...this.selected.keys()]);
  toggle(items: IssueProposal[], checked: boolean) {
    const view = this.plan.view,
      projection = this.projection;
    if (!view || !projection || this.plan.accepting) return;
    const excluded = new Set(this.excluded);
    const opted = new Set(this.selectionPlan === view.id ? this.opted : []);
    // Select-all already includes each eligible dependency. Avoid traversing
    // the same chain once per proposal on a large document.
    const all =
      checked &&
      items.length === projection.eligible.size &&
      items.every((p) => projection.eligible.has(p.id));
    for (const p of items) {
      // A visible finding can describe a linked edit outside the current
      // scope. Skip still excludes that exact edit if the scope widens.
      if (checked && !projection.visible.has(p.id)) continue;
      if (!checked) {
        excluded.add(exclusionKey(p));
        opted.delete(p.id);
      } else {
        for (const id of all
          ? [p.id]
          : withDependencies(p.id, projection.visible)) {
          const item = projection.visible.get(id)!;
          excluded.delete(exclusionKey(item));
          if (item.reason !== 'eligible') opted.add(id);
          for (const other of item.conflictsWith) {
            const conflict = projection.byId.get(other);
            if (conflict) excluded.add(exclusionKey(conflict));
            opted.delete(other);
          }
        }
      }
    }
    this.selectionPlan = view.id;
    this.opted = opted;
    this.excluded = excluded;
  }
  ghosts(ids: readonly number[]): TimingPreview | null {
    if (!this.show || !this.plan.view || this.plan.validationError) return null;
    const visible = new Set(ids.slice(0, 200));
    const ghosts = new Map<number, TimingPreview['ghosts'][number]>();
    for (const item of this.selected.values()) {
      for (const { cueId, before, after } of item.changes) {
        const id = Number(cueId);
        if (
          !visible.has(id) ||
          (before.startMs === after.startMs && before.endMs === after.endMs)
        )
          continue;
        const g = ghosts.get(id) ?? {
          id,
          startMs: before.startMs,
          endMs: before.endMs,
          oldStartMs: before.startMs,
          oldEndMs: before.endMs,
        };
        if (before.startMs !== after.startMs) g.startMs = after.startMs;
        if (before.endMs !== after.endMs) g.endMs = after.endMs;
        ghosts.set(id, g);
      }
    }
    return { document: this.document.snapshot, ghosts: [...ghosts.values()] };
  }
  dispose() {
    this.plan.dispose();
  }
}
