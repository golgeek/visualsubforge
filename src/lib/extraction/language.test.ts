import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../i18n/language.ts';
import { languageName, restrictionText } from './language.ts';

test('extraction displays localized language names and preserves unknown track codes', () => {
  const en = createTranslator('en');
  const fr = createTranslator('fr');
  for (const code of ['fre', 'fra', 'fr']) {
    assert.equal(languageName(code, en), 'French');
    assert.equal(languageName(code, fr), 'français');
  }
  assert.equal(languageName('eng', fr), 'anglais');
  for (const code of [null, undefined, '', 'und']) {
    assert.equal(languageName(code, fr), fr.t('extraction:unknown'));
  }
  assert.equal(languageName('not_a_code', fr), 'not_a_code');
});

test('French extraction counts use the singular and plural forms with the original track index', () => {
  const fixture = createTranslator('fr').cloneInstance({
    forkResourceStore: true,
  });
  fixture.addResourceBundle(
    'fr',
    'extraction',
    {
      tracks_one: 'Single track ({{count}})',
      tracks_other: 'Multiple tracks ({{count}})',
      result_other: '{{language}} / {{index}} / {{count}}',
    },
    true,
    true,
  );
  const fr = fixture.getFixedT(null, 'extraction');
  assert.equal(fr('tracks', { count: 1 }), 'Single track (1)');
  assert.equal(fr('tracks', { count: 2 }), 'Multiple tracks (2)');
  assert.equal(
    fr('result', { count: 2, index: 7, language: 'anglais' }),
    'anglais / 7 / 2',
  );
});

test('track restrictions use known reasons and preserve unrecognized diagnostics', () => {
  const fr = createTranslator('fr');
  for (const code of ['picture', 'teletext', 'unsupportedCodec'] as const) {
    assert.equal(
      restrictionText(code, 'original', fr),
      fr.t(`extraction:${code}`),
    );
  }
  assert.equal(restrictionText(undefined, 'Codec 世界', fr), 'Codec 世界');
});
