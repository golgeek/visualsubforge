import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changedCueNumbers,
  orderedPlan,
  projectIssues,
  selectedProposals,
  exclusionKeys,
  withDependencies,
  toggleProposals,
} from './issue-selection.ts';
import type { IssuePlanView, IssueProposal } from '../client';

const check = {
  rule: null,
  severity: null,
  scope: null,
  timing: null,
  source: '',
  fixable: false,
};
function choices(excluded = new Set<string>()) {
  return { excluded, opted: new Set<string>(), displaced: new Set<string>() };
}
function edit(
  id: string,
  reason: IssueProposal['reason'] = 'eligible',
  findingIds = [id],
): IssueProposal {
  return {
    id,
    reason,
    kind: 'plugin',
    findingIds,
    dependsOn: [],
    conflictsWith: [],
    unit: null,
    changes: findingIds.map((cueId) => ({
      cueId,
      before: { text: '“Go”', startMs: 0, endMs: 1000 },
      after: { text: '"Go"', startMs: 0, endMs: 1000 },
    })),
  };
}
const plan: IssuePlanView = {
  id: 1,
  failures: [],
  manual: [],
  findings: Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    native: null,
    plugin: {
      source: '1. Quotes',
      sourceKey: 'pack-a',
      cueId: String(i),
      message: '<literal>',
      severity: i === 9999 ? ('advisory' as const) : ('violation' as const),
    },
  })),
  proposals: [
    edit('1'),
    edit('2', 'conflict'),
    { ...edit('3'), dependsOn: ['1'] },
    edit('group', 'eligible', ['4', '9999']),
    edit('5', 'decision'),
  ],
};
test('grouped claims across pages count once, excluded and dependent changes stay out', () => {
  const projection = projectIssues(plan, check);
  assert.equal(projection.findings.length, 10000);
  assert.equal(projection.affected.size, 10000);
  assert.equal(projection.eligible.size, 3);
  assert.equal(projection.manual, 9996);
  assert.deepEqual(
    [
      ...selectedProposals(
        projection,
        choices(new Set(exclusionKeys(plan.proposals[0]!, projection))),
      ).keys(),
    ],
    ['group'],
  );
  assert.deepEqual(withDependencies('3', projection.visible), ['3', '1']);
  assert.equal(
    projectIssues(plan, { ...check, fixable: true }).findings.length,
    4,
  );
});
test('filtering away any claim, dependency or linked write excludes the group', () => {
  assert.equal(
    projectIssues(plan, { ...check, scope: [3, 4] }).visible.size,
    0,
  );
  assert.equal(
    projectIssues(plan, { ...check, severity: 'violation' }).visible.has(
      'group',
    ),
    false,
  );
  assert.equal(
    projectIssues(plan, { ...check, source: 'checker:Other' }).visible.size,
    0,
  );
  assert.equal(
    projectIssues(plan, { ...check, source: 'checker:pack-a' }).visible.size,
    4,
  );
  assert.equal(
    projectIssues(plan, { ...check, source: 'builtIn' }).findings.length,
    0,
  );
  assert.equal(
    projectIssues(plan, { ...check, timing: 'all' }).findings.length,
    0,
  );
});
test('appended checker findings follow cue order and keep stable order on a shared cue', () => {
  const view = {
    ...plan,
    findings: [
      plan.findings[1]!,
      plan.findings[2]!,
      plan.findings[0]!,
      { ...plan.findings[1]!, id: 'extra' },
    ],
  };
  const result = orderedPlan(view, [{ id: 2 }, { id: 1 }, { id: 0 }]);
  assert.deepEqual(
    result.findings.map((f) => f.id),
    ['2', '1', 'extra', '0'],
  );
  assert.equal(view.findings[0]!.id, '1');
});
test('one checker finding accounts for every cue the group would change', () => {
  const group = edit('linked', 'eligible', ['1', '2', '3', '8']);
  group.findingIds = ['1'];
  const view = { ...plan, findings: [plan.findings[1]!], proposals: [group] };
  const projection = projectIssues(view, check);
  assert.equal(projection.findings.length, 1);
  assert.equal(projection.affected.size, 4);
  assert.equal(projection.affected.get('8'), 0);
  assert.equal(
    changedCueNumbers(
      group,
      new Map([
        ['1', 10],
        ['2', 11],
        ['3', 9],
        ['8', 17],
      ]),
    ),
    '9–11, 17',
  );
  const partial = projectIssues(view, { ...check, scope: [1, 2] });
  assert.equal(partial.affected.size, 1);
  assert.equal(partial.eligible.size, 0);
});

test('declining a cue field protects it through replanning without excluding unrelated edits', () => {
  const prior = projectIssues(plan, check);
  const excluded = new Set(exclusionKeys(plan.proposals[3]!, prior));
  const changed = edit('regrouped', 'eligible', ['4', '5']);
  changed.changes[0]!.after.text = 'Different text';
  const timing = edit('retimed', 'eligible', ['4']);
  const cue = timing.changes[0]!;
  cue.after = { ...cue.before, startMs: 200 };
  const projection = projectIssues(
    {
      ...plan,
      proposals: [changed, timing, edit('unrelated', 'eligible', ['6'])],
    },
    check,
  );
  const selected = selectedProposals(projection, choices(excluded));
  assert.deepEqual([...selected.keys()], ['retimed', 'unrelated']);
});

test('rejecting a gap also excludes a replan that moves the other side of the same pair', () => {
  const pair = {
    id: 'gap',
    plugin: null,
    native: {
      cueId: '1',
      relatedCueId: '2',
      cueIndex: 0,
      rule: 'gap' as const,
      severity: 'violation' as const,
      measured: 50,
      expected: '80 ms',
      explanation: 'Short gap',
      language: null,
      expectation: null,
    },
  };
  const trim = edit('trim', 'eligible', ['gap']);
  trim.kind = 'timing';
  const left = trim.changes[0]!;
  left.cueId = '1';
  left.after = { ...left.before, endMs: 970 };
  const first = projectIssues(
    { ...plan, findings: [pair], proposals: [trim] },
    check,
  );
  const excluded = new Set(exclusionKeys(trim, first));
  const shift = edit('shift', 'eligible', ['gap-after-edit']);
  shift.kind = 'timing';
  const right = shift.changes[0]!;
  right.cueId = '2';
  right.after = { ...right.before, startMs: 30 };
  const next = projectIssues(
    {
      ...plan,
      findings: [{ ...pair, id: 'gap-after-edit' }],
      proposals: [shift],
    },
    check,
  );
  assert.equal(next.eligible.size, 1);
  assert.equal(selectedProposals(next, choices(excluded)).size, 0);
});

test('timing alternatives sharing an endpoint can be switched in either direction', () => {
  const full = edit('full', 'eligible', ['1']);
  full.kind = 'timing';
  full.conflictsWith = ['partial'];
  const first = full.changes[0]!;
  first.after = { ...first.before, endMs: 2000 };
  const partial = structuredClone(full);
  partial.id = 'partial';
  partial.reason = 'decision';
  partial.conflictsWith = ['full'];
  partial.changes[0]!.after.endMs = 1500;
  const projection = projectIssues(
    { ...plan, proposals: [full, partial] },
    check,
  );
  const selection = choices();
  const chosen = () => [...selectedProposals(projection, selection).keys()];
  assert.deepEqual(chosen(), ['full']);
  toggleProposals(projection, [partial], true, selection);
  assert.deepEqual(chosen(), ['partial']);
  toggleProposals(projection, [full], true, selection);
  assert.deepEqual(chosen(), ['full']);
});

test('resetting filters cannot repair a rejected speed finding from the opposite edge', () => {
  // With 100 ms of start tolerance the combined plan can move cue 2 later
  // to fix both the short gap and slow reading, instead of trimming its end.
  const speed = {
    cueId: '2',
    relatedCueId: null,
    cueIndex: 1,
    rule: 'rs_low' as const,
    measured: 4.94,
    expected: 'At least 5 RS',
    explanation: 'Slow',
    severity: 'violation' as const,
    language: null,
  };
  const before = { startMs: 2500, endMs: 5026, text: 'Thank you!' };
  const trim = edit('trim', 'eligible', ['speed']);
  trim.kind = 'timing';
  trim.changes = [{ cueId: '2', before, after: { ...before, endMs: 5000 } }];
  const initial = projectIssues(
    {
      ...plan,
      proposals: [trim],
      findings: [{ id: 'speed', native: speed, plugin: null }],
    },
    { ...check, timing: 'duration' },
  );
  const selection = choices();
  toggleProposals(initial, [trim], false, selection);
  const shift = edit('shift', 'eligible', ['gap', 'renumbered']);
  shift.kind = 'timing';
  const first = { startMs: 1000, endMs: 2450, text: 'I think so.' };
  shift.changes = [
    { cueId: '1', before: first, after: { ...first, endMs: 2446 } },
    { cueId: '2', before, after: { ...before, startMs: 2526 } },
  ];
  const gap = {
    ...speed,
    cueId: '1',
    cueIndex: 0,
    relatedCueId: '2',
    rule: 'gap' as const,
    measured: 50,
    expected: 'At least 80 ms',
    explanation: 'Short gap',
  };
  const combined = {
    ...plan,
    findings: [
      { id: 'gap', native: gap, plugin: null },
      { id: 'renumbered', native: speed, plugin: null },
    ],
    proposals: [shift],
  };
  const reset = projectIssues(combined, check);
  assert.equal(reset.eligible.size, 1);
  assert.equal(selectedProposals(reset, selection).size, 0);
  // A separate gap repair that does not claim the declined finding is safe.
  const independent = projectIssues(
    {
      ...combined,
      proposals: [
        {
          ...shift,
          findingIds: ['gap'],
          changes: [
            { cueId: '1', before: first, after: { ...first, endMs: 2430 } },
            { cueId: '2', before, after: { ...before, startMs: 2510 } },
          ],
        },
      ],
    },
    check,
  );
  assert.equal(selectedProposals(independent, selection).size, 1);
  toggleProposals(reset, [shift], true, selection);
  assert.equal(selectedProposals(reset, selection).size, 1);
});
