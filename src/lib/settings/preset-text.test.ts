import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { presetFailureText, timingImportText } from './preset-text.ts';
import { defaultTiming } from '../timing/magnetic-timing.ts';

test('timing imports keep preset names literal and format both VSS counts', () => {
  const text = createTranslator('fr');
  const t = text.getFixedT(null, 'settings');
  const preset = {
    version: 1,
    name: '{{mapped}} <Été> 東京',
    timing: defaultTiming,
  };
  assert.equal(
    timingImportText({ preset, legacy: null }, text),
    t('imported', { name: preset.name }),
  );
  assert.equal(
    timingImportText({ preset, legacy: { mapped: 1, ignored: 12345 } }, text),
    t('legacyTiming', {
      name: preset.name,
      mapped: '1',
      ignored: new Intl.NumberFormat('fr').format(12345),
    }),
  );
});

test('preset failures preserve field names and external diagnostics without trusting unknown codes', () => {
  const text = createTranslator('fr');
  const t = text.getFixedT(null, 'settings');
  const read = (error: unknown) => presetFailureText(error, text, true);
  const field = 'scenechangestartoffset';
  assert.equal(
    read({ kind: 'duplicate', field }),
    t('presetDuplicate', { field }),
  );
  assert.equal(
    read({ kind: 'milliseconds', field }),
    t('presetMilliseconds', { field }),
  );
  const detail = 'EACCES • 東京 {{name}}';
  assert.equal(read({ kind: 'json', detail }), t('presetJson', { detail }));
  assert.equal(
    read({ kind: 'quality', detail }),
    t('presetQuality', { detail }),
  );
  assert.equal(
    read({ kind: 'detail', detail }),
    t('presetImportFailed', { detail }),
  );
  assert.equal(
    presetFailureText(new Error(detail), text, false),
    t('presetExportFailed', { detail }),
  );
  for (const cause of [
    null,
    { kind: 'actions:quit' },
    { kind: 'milliseconds' },
  ])
    assert.equal(read(cause), t('presetImportFailed', { detail: '' }).trim());
});

test('expanded copy leaves the extension and INI values intact', () => {
  const text = createTranslator('en', true);
  assert.ok(
    presetFailureText({ kind: 'extension' }, text, false).includes(
      '.vsfpreset',
    ),
  );
  const message = presetFailureText({ kind: 'boolean' }, text, true);
  for (const literal of ['EnableMouseSnapping', 'true', 'false'])
    assert.ok(message.includes(literal));
});
