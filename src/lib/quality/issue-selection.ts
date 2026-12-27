import type {
  IssueFinding,
  IssuePlanView,
  IssueProposal,
  QualityRequest,
} from '../client';
import { timingFamily } from './quality-display.ts';
import type { TimingKind } from '../workspace/workspace-view.svelte';

export type IssueFilter = Pick<QualityRequest, 'rule' | 'severity'> & {
  source: string;
  fixable: boolean;
  scope: number[] | null;
  timing: TimingKind | null;
};

export function checkerSources(findings: readonly IssueFinding[]) {
  const labels = new Map<string, string>();
  for (const { plugin } of findings) {
    if (plugin) labels.set('checker:' + plugin.sourceKey, plugin.source);
  }
  return labels;
}

export function cueId(row: IssueFinding) {
  return row.native?.cueId ?? row.plugin!.cueId;
}

// The IPC pages append plugin reports after the built-in findings. Merge
// them in file order once per plan, before filtering, paging or following.
export function orderedPlan(
  view: IssuePlanView,
  cues: readonly { id: number }[],
) {
  if (!view.findings.some((row) => row.plugin)) return view;
  const indices = new Map(cues.map((cue, index) => [String(cue.id), index]));
  const position = (row: IssueFinding) => indices.get(cueId(row)) ?? Infinity;
  return {
    ...view,
    findings: [...view.findings].sort((a, b) => position(a) - position(b)),
  };
}

// Compact consecutive file numbers without turning a disjoint set into a
// misleading range. For a large sparse set the inline preview lists every cue.
export function changedCueNumbers(
  p: IssueProposal,
  numbers: ReadonlyMap<string, number>,
) {
  const changed = p.changes
    .map((c) => numbers.get(c.cueId))
    .filter((n): n is number => n !== undefined)
    .sort((a, b) => a - b);
  const fragments: string[] = [];
  for (let i = 0; i < changed.length; i++) {
    if (fragments.length === 5) {
      fragments.push('…');
      break;
    }
    const start = changed[i]!;
    while (i + 1 < changed.length && changed[i + 1] === changed[i]! + 1) i++;
    const end = changed[i]!;
    fragments.push(start === end ? String(start) : start + '–' + end);
  }
  return fragments.join(', ');
}

export function selectable(p: IssueProposal) {
  return ['eligible', 'decision', 'provisional'].includes(p.reason);
}

// A filtered list is an admission boundary, not just a visual preference.
// Work on the complete index and page only after checking grouped claims.
export function projectIssues(view: IssuePlanView, filter: IssueFilter) {
  const scope = filter.scope && new Set(filter.scope.map(String));
  const rows = view.findings.filter(({ native, plugin }) => {
    const f = native ?? plugin;
    if (!f || (scope && !scope.has(f.cueId))) return false;
    if (filter.severity && filter.severity !== f.severity) return false;
    if (filter.rule && filter.rule !== native?.rule) return false;
    if (filter.timing) {
      const family = native && timingFamily(native.rule);
      if (!family || (filter.timing !== 'all' && family !== filter.timing))
        return false;
    }
    switch (filter.source) {
      case '':
        return true;
      case 'builtIn':
        return !!native;
      case 'plugins':
        return !!plugin;
      default:
        return !!plugin && 'checker:' + plugin.sourceKey === filter.source;
    }
  });
  const matched = new Set(rows.map((f) => f.id));
  const byFinding = new Map<string, IssueProposal[]>();
  const byId = new Map<string, IssueProposal>();
  const visible = new Map<string, IssueProposal>();
  for (const p of view.proposals) {
    byId.set(p.id, p);
    if (filter.timing && p.kind !== 'timing') continue;
    for (const id of p.findingIds) {
      const values = byFinding.get(id) ?? [];
      values.push(p);
      byFinding.set(id, values);
    }
    if (
      !selectable(p) ||
      (filter.fixable && p.reason !== 'eligible') ||
      !p.findingIds.length ||
      !p.findingIds.every((id) => matched.has(id)) ||
      (scope && !p.changes.every((c) => scope.has(c.cueId)))
    )
      continue;
    visible.set(p.id, p);
  }
  prune(visible);
  const eligible = new Map(
    [...visible].filter(([, p]) => p.reason === 'eligible'),
  );
  prune(eligible);
  const fixable = new Set([...eligible.values()].flatMap((p) => p.findingIds));
  const findings = filter.fixable
    ? rows.filter((row) => fixable.has(row.id))
    : rows;
  // Index every affected cue to the page that explains it. A checker can
  // report on one cue and write several, including cues with no finding.
  const affected = new Map<string, number>();
  const indexByFinding = new Map<string, number>();
  for (const [index, row] of findings.entries()) {
    indexByFinding.set(row.id, index);
    const id = cueId(row);
    if (!affected.has(id)) affected.set(id, index);
    const related = row.native?.relatedCueId;
    if (related && !affected.has(related)) affected.set(related, index);
  }
  for (const p of visible.values()) {
    const index = indexByFinding.get(p.findingIds[0]!);
    if (index === undefined) continue;
    for (const change of p.changes) {
      if (!affected.has(change.cueId)) affected.set(change.cueId, index);
    }
  }
  return {
    findings,
    affected,
    byFinding,
    byId,
    visible,
    eligible,
    manual: findings.filter((row) => !fixable.has(row.id)).length,
  };
}

function prune(map: Map<string, IssueProposal>) {
  const dependents = new Map<string, string[]>();
  const missing: string[] = [];
  for (const p of map.values()) {
    for (const id of p.dependsOn) {
      const values = dependents.get(id) ?? [];
      values.push(p.id);
      dependents.set(id, values);
      if (!map.has(id)) missing.push(p.id);
    }
  }
  while (missing.length) {
    const id = missing.pop()!;
    if (map.delete(id))
      for (const other of dependents.get(id) ?? []) missing.push(other);
  }
}

export type Projection = ReturnType<typeof projectIssues>;
// Proposal IDs belong to a single plan. Only exact, unchanged edits may
// carry exclusions through a refreshed scope in the same document revision.
export function exclusionKey(p: IssueProposal) {
  return JSON.stringify([p.kind, p.changes]);
}
export function selectedProposals(
  projection: Projection,
  excluded: ReadonlySet<string>,
  opted: ReadonlySet<string>,
) {
  const chosen = new Map(
    [...projection.visible].filter(
      ([id, p]) =>
        (opted.has(id) || projection.eligible.has(id)) &&
        (!excluded.size || !excluded.has(exclusionKey(p))),
    ),
  );
  prune(chosen);
  return chosen;
}

export function withDependencies(
  id: string,
  proposals: ReadonlyMap<string, IssueProposal>,
) {
  const result = new Set<string>();
  const todo = [id];
  while (todo.length) {
    const next = todo.pop()!;
    const p = proposals.get(next);
    if (!p || result.has(next)) continue;
    result.add(next);
    todo.push(...p.dependsOn);
  }
  return [...result];
}
