import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixSummary, issueDetail, issueKey } from './cue-issue-detail.ts';
import type { CueFixesView, QualityView } from '../client';

test('a summary describes signed endpoint moves and actual corrections independently of counts', () => {
  const view: CueFixesView = {
    id: 8,
    key: { generation: 2, revision: 1, epoch: 3, loaded: true },
    cueId: '4',
    phase: 'reviewing',
    error: null,
    sceneSnapshot: {
      session: 0,
      revision: 0,
      identity: null,
      coverage: 'unavailable',
      videoStream: null,
      analysisVersion: null,
    },
    provisional: true,
    fixed: 3,
    remaining: 1,
    languageCorrections: 2,
    reflowed: false,
    startDeltaMs: 80,
    endDeltaMs: -135,
  };
  assert.equal(
    fixSummary(view),
    'Provisional timing · Start +80 ms, End −135 ms + 2 language corrections · 1 left to review',
  );
  assert.equal(
    fixSummary({
      ...view,
      provisional: false,
      remaining: 0,
      languageCorrections: 1,
      startDeltaMs: 0,
      endDeltaMs: 0,
    }),
    '1 language correction',
  );
});

test('a related gap keeps its identity as measurements change, but a different neighbor gets its own chip', () => {
  const finding: QualityView['findings'][number] = {
    rule: 'gap',
    cueId: '1',
    cueIndex: 0,
    relatedCueId: '4',
    severity: 'violation',
    measured: 42,
    expected: 'At least 80 ms',
    explanation: 'Gap below minimum.',
    language: null,
  };
  const group = { rule: finding.rule, findings: [finding] };
  assert.equal(
    issueDetail(group),
    '42 ms · At least 80 ms · Move the facing edges apart.',
  );
  assert.equal(
    issueKey(group),
    issueKey({ ...group, findings: [{ ...finding, measured: 50 }] }),
  );
  assert.notEqual(
    issueKey(group),
    issueKey({ ...group, findings: [{ ...finding, relatedCueId: '5' }] }),
  );
});
