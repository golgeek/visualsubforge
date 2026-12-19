import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecentFailure } from '../client';
import { createTranslator } from '../i18n/language.ts';
import { recentMessage } from './recent-error.ts';

test('recent list failures render in the chosen language even after an early read', () => {
  const text = createTranslator('fr');
  const read = (cause: unknown) =>
    recentMessage({ operation: 'recentRead', cause }, text);
  const t = text.getFixedT(null, 'start');
  const detail = 'EIO <b>東京</b> · {{name}}';
  const cases: [RecentFailure, string][] = [
    [{ kind: 'invalidPath' }, t('recentInvalidPath')],
    [{ kind: 'tooLarge' }, t('recentTooLarge')],
    [{ kind: 'duplicate' }, t('recentDuplicate')],
    [{ kind: 'invalidSummary' }, t('recentInvalidSummary')],
    [{ kind: 'invalidFile', detail }, t('recentInvalidFile', { detail })],
    [{ kind: 'unsupportedVersion' }, t('recentVersion')],
    [{ kind: 'detail', detail }, t('recentRead') + ' ' + detail],
  ];
  for (const [failure, expected] of cases)
    assert.equal(read(failure), expected);
  assert.equal(read({ kind: 'unknown' }), t('recentRead'));
  assert.equal(read({ kind: 'invalidFile', detail: null }), t('recentRead'));
  assert.equal(read(new Error(detail)), t('recentRead') + ' ' + detail);
  for (const operation of ['recentWrite', 'recentForget'] as const) {
    assert.equal(
      recentMessage({ operation, cause: detail }, text),
      t(operation) + ' ' + detail,
    );
  }
});
