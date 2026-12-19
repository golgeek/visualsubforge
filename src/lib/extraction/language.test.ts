import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTranslator } from '../i18n/language.ts';
import { languageName } from './language.ts';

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
  const fr = createTranslator('fr').getFixedT(null, 'extraction');
  assert.equal(
    fr('tracks', { count: 1 }),
    'Cette vidéo contient 1 piste de sous-titres.',
  );
  assert.equal(
    fr('tracks', { count: 2 }),
    'Cette vidéo contient 2 pistes de sous-titres.',
  );
  assert.equal(
    fr('result', { count: 2, index: 7, language: 'anglais' }),
    '2 sous-titres extraits de la piste 7 (anglais).',
  );
});
