import test from 'node:test';
import assert from 'node:assert/strict';
import type { LaunchFailure } from '../client';
import { createTranslator } from '../i18n/language.ts';
import { nativeMenuLabels } from '../workspace/action-registry.ts';
import { launchMessage } from './launch-error.ts';

test('launch messages share their catalog with Finder and preserve literal system details', () => {
  const text = createTranslator('fr');
  const labels = nativeMenuLabels(text);
  assert.equal(labels['launch.openFailed'], text.t('start:openFailed'));
  const detail = 'Épisode <1> & 東京 {{path}}';
  const cases: LaunchFailure[] = [
    { kind: 'fileCount' },
    { kind: 'invalidPath' },
    { kind: 'invalidUnicode' },
    { kind: 'resolvePath', detail },
    { kind: 'launchUnavailable' },
    { kind: 'finderLocal' },
    { kind: 'bundleMissing' },
    { kind: 'startFailed', detail },
  ];
  for (const failure of cases) {
    const message = text.t(`start:${failure.kind}`);
    assert.equal(
      labels[`launch.${failure.kind}`],
      message.replace(/\s+/gu, ' ').trim(),
    );
    assert.equal(
      launchMessage(failure, text),
      message + ('detail' in failure ? ' ' + detail : ''),
    );
  }
  assert.equal(
    launchMessage({ kind: 'unknown' }, text),
    text.t('start:openFailed'),
  );
  assert.equal(launchMessage(new Error(detail), text), detail);
});
