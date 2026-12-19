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
    if (!('expectation' in row)) {
      assert.equal(expectedText(row, fr), row.expected);
      assert.equal(explanationText(row, fr), row.explanation);
      continue;
    }
    assert.equal(
      expectedText(row),
      expectedText({ ...row, expected: 'unrelated' }),
    );
    const other = { ...row, expected: 'unrelated', explanation: 'unrelated' };
    assert.equal(expectedText(other, fr), expectedText(row, fr));
    assert.equal(explanationText(other, fr), explanationText(row, fr));
    assert.notEqual(explanationText(other, fr), 'unrelated');
    if ('value' in row.expectation)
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
