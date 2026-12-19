import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator, resolveLanguage } from './language.ts';
import { checkMessages } from './catalog-check.ts';

test('automatic language follows host order, explicit overrides take precedence', () => {
  assert.equal(
    resolveLanguage(null, ['bad_locale', 'it', 'fr-CA', 'en']),
    'fr',
  );
  assert.equal(resolveLanguage('en-GB', ['fr']), 'en');
  assert.equal(resolveLanguage('fr-FR', ['en']), 'fr');
  assert.equal(resolveLanguage('unknown', ['fr']), 'en');
  assert.equal(resolveLanguage(null, []), 'en');
});

test('offline catalogs select plural forms and preserve filenames literally', () => {
  const en = createTranslator('en').getFixedT(null, 'start');
  const translator = createTranslator('fr');
  const fr = translator.getFixedT(null, 'start');
  assert.deepEqual(
    [0, 1, 2].map((count) => en('cues', { count })),
    ['0 cues', '1 cue', '2 cues'],
  );
  assert.deepEqual(
    [0, 1, 2].map((count) => fr('cues', { count })),
    ['0 sous-titre', '1 sous-titre', '2 sous-titres'],
  );
  const filename = '<b>&$t(title) {{name}}.srt';
  assert.equal(
    fr('forget', { filename }),
    `Retirer ${filename} des fichiers récents`,
  );
  // Exercise English fallback on an isolated store without mutating the bundled catalogs.
  const partial = translator.cloneInstance({ forkResourceStore: true });
  partial.removeResourceBundle('fr', 'start');
  assert.equal(partial.t('start:cues', { count: 0 }), '0 cues');
  assert.equal(fr('cues', { count: 0 }), '0 sous-titre');
});

test('pseudo-localization expands English without touching parameters', () => {
  const t = createTranslator('en', true).getFixedT(null, 'start');
  assert.equal(
    t('commands', { shortcut: 'Control+K' }),
    '［Control+K fiinds aany coommaand］',
  );
});

test('coverage follows target plural categories and counts untranslated keys as missing', () => {
  const reference = {
    open: 'Open',
    cues_one: '{{count}} cue',
    cues_other: '{{count}} cues',
  };
  const report = checkMessages(
    reference,
    { cues_few: '{{count}} napisy' },
    'pl',
  );
  assert.equal(report.total, 5);
  assert.deepEqual(report.missing.sort(), [
    'cues_many',
    'cues_one',
    'cues_other',
    'open',
  ]);
  assert.deepEqual(report.errors, []);
  assert.equal(
    checkMessages({ files_other: '{{count}} files' }, {}, 'en').errors.length,
    1,
  );
});

test('translations reject unknown keys, malformed text and changed parameters', () => {
  const reference = {
    name: '{{file}}',
    open: 'Open',
    remove: 'Remove',
    close: 'Close',
  };
  const report = checkMessages(
    reference,
    {
      name: '{{filename}}',
      open: '{{bad}',
      remove: 42,
      close: ' ',
      stale: 'Old',
    },
    'fr',
  );
  assert.equal(report.errors.length, 5);
  assert.match(report.errors[0]!, /name.*file/);
  assert.deepEqual(
    checkMessages({ a: '{{one}} {{two}}' }, { a: '{{two}} {{one}}' }, 'fr')
      .errors,
    [],
  );
});
