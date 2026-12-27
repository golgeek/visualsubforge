import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  qualityView,
  statisticsView,
} from '../../../tests/frontend/ipc-contract-samples.ts';
import { createTranslator, english } from '../i18n/language.ts';
import { issueDetail } from './cue-issue-detail.ts';
import {
  findingSummary,
  expectedText,
  explanationText,
} from './finding-text.ts';
import type { QualityView } from '../client';
const fr = createTranslator('fr');

test('desktop comparisons keep their original numbers and inclusive or exclusive bounds', () => {
  const issue = qualityView.selectedIssues.issues[0]!;
  for (const translator of [english, fr]) {
    const detail = issueDetail(issue, translator);
    assert.ok(detail.includes(translator.t('findings:atMost', { value: 20 })));
    assert.ok(detail.includes(translator.t('findings:below', { value: 35 })));
  }
  for (const row of [...qualityView.findings, ...statisticsView.findings]) {
    assert.equal(
      expectedText(row),
      expectedText({ ...row, expected: 'unrelated' }),
    );
    const other = { ...row, expected: 'unrelated', explanation: 'unrelated' };
    assert.equal(expectedText(other, fr), expectedText(row, fr));
    assert.equal(explanationText(other, fr), explanationText(row, fr));
    assert.notEqual(explanationText(other, fr), 'unrelated');
    if ('value' in row.expectation && typeof row.expectation.value === 'number')
      assert.ok(
        expectedText(other, fr).includes(String(row.expectation.value)),
      );
  }
});

test('a strict line limit remains distinct from a preference, including a single character', () => {
  const row: QualityView['findings'][number] = {
    ...qualityView.findings[0]!,
    rule: 'line_length',
    expectation: { kind: 'maximumCharacters', value: 1 },
  };
  assert.equal(
    expectedText(row, fr),
    fr.t('findings:maximumCharacters', { count: 1 }),
  );
  assert.equal(explanationText(row, fr), fr.t('findings:why_line_length'));
  row.expectation = { kind: 'preferredCharacters', value: 28 };
  row.severity = 'advisory';
  assert.equal(
    expectedText(row, fr),
    fr.t('findings:preferredCharacters', { count: 28 }),
  );
  assert.equal(explanationText(row, fr), fr.t('findings:why_preferred'));
});

test('scene findings preserve signed bounds, exact cuts, scan state and legacy diagnostics', () => {
  const sample = statisticsView.findings.find((f) => f.rule === 'scene_start')!;
  const { expectation, ...legacy } = sample;
  assert.equal(expectedText(legacy, fr), sample.expected);
  assert.equal(explanationText(legacy, fr), sample.explanation);
  const cut = expectation.value;
  assert.deepEqual(cut.timecodes, ['00:00:04,000']);
  for (const text of [english, fr]) {
    const t = text.getFixedT(null, 'findings');
    assert.equal(
      expectedText(sample, text),
      t('sceneWindow', { left: '3870', right: '4130' }),
    );
    assert.equal(
      explanationText(sample, text),
      t('cutStart', { time: '00:00:04,000' }) + ' ' + t('checkedCuts'),
    );
    const times = ['00:00:00,000', '00:00:00,127'];
    const row: QualityView['findings'][number] = {
      ...sample,
      rule: 'scene_end',
      expectation: {
        kind: 'scene',
        value: {
          ...cut,
          cutCount: 2,
          leftMs: '-130',
          rightMs: '257',
          timecodes: times,
          provisional: true,
        },
      },
    };
    assert.equal(
      expectedText(row, text),
      t('sceneWindow', { left: '-130', right: '257' }),
    );
    assert.equal(
      explanationText(row, text),
      t('mergedEnd', {
        times: new Intl.ListFormat(text.language).format(times),
      }) +
        ' ' +
        t('provisionalCuts'),
    );
    row.expectation = {
      kind: 'scene',
      value: {
        ...cut,
        cutCount: 100000,
        timecodes: ['00:00:04,000', '9999:59:59,999'],
      },
    };
    assert.equal(
      explanationText(row, text),
      t('chainEnd', {
        total: 100000,
        first: '00:00:04,000',
        last: '9999:59:59,999',
      }) +
        ' ' +
        t('checkedCuts'),
    );
  }
});

test('language advice keeps source words intact and follows the UI independently of dictionary rules', () => {
  const row: QualityView['findings'][number] = {
    ...qualityView.findings[0]!,
    rule: 'typography',
    severity: 'advisory',
    measured: null,
    expected: 'stored expectation',
    explanation: 'stored explanation',
    language: {
      word: '...',
      start: 4,
      end: 14,
      replacement: '…',
      manualReason: 'stored warning',
    },
    expectation: { kind: 'language', value: { kind: 'ellipsis' } },
  };
  const issue = { rule: row.rule, findings: [row] };
  for (const text of [english, fr]) {
    const t = text.getFixedT(null, 'findings');
    assert.equal(expectedText(row, text), t('reviewTypography'));
    assert.ok(issueDetail(issue, text).includes(t('quoted', { word: '...' })));
    assert.ok(issueDetail(issue, text).includes(t('protectedText')));
    for (const kind of [
      'ellipsis',
      'apostrophe',
      'insertSpace',
      'replaceSpace',
      'removeSpaces',
      'dialogueMarker',
      'capitalization',
      'spelling',
      'oversizedCue',
    ] as const) {
      const f = {
        ...row,
        expectation: { kind: 'language' as const, value: { kind } },
      };
      assert.equal(explanationText(f, text), t(`advice_${kind}`));
    }
    for (const value of [
      'unbalancedHtml',
      'unsupportedHtml',
      'incompleteAss',
      'complexOverrides',
      'nestedWebVtt',
      'unsupportedWebVtt',
      'unbalancedWebVtt',
    ] as const) {
      assert.equal(
        explanationText(
          {
            ...row,
            expectation: { kind: 'language', value: { kind: 'markup', value } },
          },
          text,
        ),
        t(`markup_${value}`),
      );
    }
    for (const count of [1, 3, 1_000_000]) {
      const f: typeof row = {
        ...row,
        rule: 'language_coverage',
        language: null,
        expectation: {
          kind: 'language',
          value: { kind: 'skippedWords', value: count },
        },
      };
      assert.equal(
        issueDetail({ rule: f.rule, findings: [f] }, text),
        t('skippedWords', { count }),
      );
    }
  }
  const { expectation, ...legacy } = row;
  assert.ok(expectation);
  assert.ok(
    issueDetail({ rule: legacy.rule, findings: [legacy] }, fr).includes(
      'stored warning',
    ),
  );
  assert.equal(explanationText(legacy, fr), 'stored explanation');
});

test('actionable measurements keep inclusive and exclusive limits distinct', () => {
  const sample = statisticsView.findings.find((f) => f.rule === 'scene_start')!;
  const shot = {
    ...sample,
    cueIndex: 1,
    measured: 25000,
    expectation: {
      kind: 'scene' as const,
      value: { ...sample.expectation.value, leftMs: '24870', rightMs: '25130' },
    },
  };
  assert.equal(
    findingSummary(shot),
    'Cue 2 starts too close to a scene change. Move the start at least 130 ms earlier or later. Current 00:00:25.000 · Boundaries 00:00:24.870 / 00:00:25.130',
  );
  assert.match(findingSummary(shot, fr), /00:00:24,870/);
  assert.match(
    findingSummary({ ...shot, measured: 24900 }),
    /30 ms earlier or 230 ms later/,
  );
  const describe = (
    rule: QualityView['findings'][number]['rule'],
    measured: number,
    expectation: QualityView['findings'][number]['expectation'],
  ) => findingSummary({ ...sample, rule, measured, expectation: expectation! });
  assert.equal(
    describe('gap', 40, { kind: 'minimumMs', value: 80 }),
    '40 ms gap, 80 ms required.',
  );
  assert.equal(
    describe('line_length', 47, { kind: 'maximumCharacters', value: 42 }),
    '47 characters on this line, 5 over the limit of 42.',
  );
  assert.equal(
    describe('cps_high', 24, { kind: 'maximumCps', value: 20 }),
    '24 characters/s exceeds the limit of 20.',
  );
  assert.match(
    describe('cps_low', 4.99999, { kind: 'minimumCps', value: 5 }),
    /4.99999 .*below/,
  );
  assert.match(
    describe('rs_high', 35, { kind: 'belowRs', value: 35 }),
    /Reading speed 35 must be below 35/,
  );
  assert.equal(
    findingSummary({ ...shot, measured: null }),
    explanationText(shot),
  );
});
