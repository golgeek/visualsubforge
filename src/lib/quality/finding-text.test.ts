import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  qualityView,
  statisticsView,
} from '../../../tests/frontend/ipc-contract-samples.ts';
import { createTranslator, english } from '../i18n/language.ts';
import { issueDetail } from './cue-issue-detail.ts';
import { expectedText, explanationText } from './finding-text.ts';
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
