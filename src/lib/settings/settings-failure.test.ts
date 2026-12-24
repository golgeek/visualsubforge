import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { settingsFailureText } from './settings-failure.ts';

test('settings failures translate known sections and preserve external details', () => {
  const text = createTranslator('fr');
  const t = text.getFixedT(null, 'settings');
  const check = t('check');
  const save = (failure: unknown) => settingsFailureText(failure, text, 'save');
  const names = [
    'appearance',
    'qualityTiming',
    'cueMetrics',
    'waveformZoom',
    'sceneScan',
    'reviewName',
    'reviewDisplay',
  ] as const;
  const sections = new Intl.ListFormat('fr').format([
    ...names.map((name) => t(name)),
    text.t('shortcuts:title'),
  ]);
  assert.equal(
    save({ kind: 'conflict', sections: [...names, 'shortcuts'] }),
    t('conflict', { sections, check }),
  );
  assert.equal(
    save({ kind: 'workspaceChanged' }),
    t('workspaceChanged', { check }),
  );
  assert.equal(save({ kind: 'unsupportedVersion' }), t('unsupportedVersion'));
  const detail = '{{value}} • 東京 <img>';
  assert.equal(
    save({ kind: 'invalid', detail }),
    t('invalidDraft', { detail }),
  );
  assert.equal(
    settingsFailureText({ kind: 'detail', detail }, text, 'read'),
    t('readFailed', { detail }),
  );
  for (const failure of [
    { kind: 'conflict', sections: ['actions:quit'] },
    { kind: 'conflict' },
    null,
    { kind: 'future' },
  ])
    assert.equal(save(failure), t('saveFailed', { check, detail: '' }).trim());
  assert.equal(save(new Error(detail)), t('saveFailed', { check, detail }));
});
