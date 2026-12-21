import { catalogs, languageNames } from './catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTranslator,
  resolveLanguage,
  matchLanguage,
} from './language.ts';
import { checkMessages } from './catalog-check.ts';

test('automatic language follows host order, explicit overrides take precedence', () => {
  for (const code of Object.keys(catalogs)) {
    assert.equal(resolveLanguage(null, ['bad_locale', code, 'en']), code);
    assert.equal(resolveLanguage(code, ['fr', 'en']), code);
    assert.ok(languageNames[code]);
    assert.equal(createTranslator(code).language, code);
  }
  assert.equal(
    resolveLanguage('fr-CA', ['en']),
    catalogs['fr-CA'] ? 'fr-CA' : 'fr',
  );
  assert.equal(resolveLanguage('invalid_tag', ['fr']), 'en');
  assert.equal(resolveLanguage(null, []), 'en');
});

test('Automatic tries exact, explicit or inferred script, then the parent language', () => {
  const available = { 'zh-Hant': {}, zh: {}, 'zh-Hant-HK': {}, pt: {} };
  for (const tag of ['zh-TW', 'zh-Hant-TW', 'zh-Hant-CN']) {
    assert.equal(resolveLanguage(null, [tag, 'pt'], available), 'zh-Hant');
  }
  assert.equal(resolveLanguage(null, ['zh-Hant-HK'], available), 'zh-Hant-HK');
  assert.equal(resolveLanguage(null, ['zh-CN'], available), 'zh');
  assert.equal(resolveLanguage(null, ['pt-BR'], available), 'pt');
  assert.equal(resolveLanguage(null, ['zh-CN'], { 'zh-Hant': {} }), 'en');
});

test('offline catalogs select plural forms and preserve filenames literally', () => {
  const en = createTranslator('en').getFixedT(null, 'start');
  const translator = createTranslator('fr').cloneInstance({
    forkResourceStore: true,
  });
  translator.addResourceBundle(
    'fr',
    'start',
    {
      cues_one: '{{count}} singular',
      cues_other: '{{count}} plural',
      forget: 'Remove {{filename}} safely',
    },
    true,
    true,
  );
  const fr = translator.getFixedT(null, 'start');
  assert.deepEqual(
    [0, 1, 2].map((count) => en('cues', { count })),
    ['0 cues', '1 cue', '2 cues'],
  );
  assert.deepEqual(
    [0, 1, 2].map((count) => fr('cues', { count })),
    ['0 singular', '1 singular', '2 plural'],
  );
  const filename = '<b>&$t(title) {{name}}.srt';
  assert.equal(fr('forget', { filename }), `Remove ${filename} safely`);
  // Exercise English fallback on an isolated store without mutating the bundled catalogs.
  const partial = translator.cloneInstance({ forkResourceStore: true });
  partial.removeResourceBundle('fr', 'start');
  assert.equal(partial.t('start:cues', { count: 0 }), '0 cues');
  assert.equal(fr('cues', { count: 0 }), '0 singular');
});

test('pseudo-localization expands English without touching parameters', () => {
  const t = createTranslator('en', true).getFixedT(null, 'start');
  assert.equal(
    t('commands', { shortcut: 'Control+K' }),
    '［Control+K fiinds aany coommaand］',
  );
});

test('one message requires every plural form in the target language', () => {
  const reference = {
    open: 'Open',
    cues_one: '{{count}} cue',
    cues_other: '{{count}} cues',
  };
  const english = checkMessages(reference, reference, 'en');
  const french = checkMessages(
    reference,
    { ...reference, cues_many: '{{count}} sous-titres' },
    'fr',
  );
  assert.equal(english.validEntries, 3);
  assert.equal(french.validEntries, 4);
  for (const report of [english, french]) {
    assert.equal(report.messageTotal, 2);
    assert.equal(report.completeMessages, 2);
    assert.deepEqual(report.errors, []);
  }
  const partial = checkMessages(reference, reference, 'fr');
  assert.deepEqual(partial.missing, ['cues_many']);
  assert.equal(partial.messageTotal, 2);
  assert.equal(partial.completeMessages, 1);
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
  assert.equal(report.validEntries, 1);
  assert.equal(report.messageTotal, 2);
  assert.equal(report.completeMessages, 0);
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
  assert.equal(report.validEntries, 0);
  assert.equal(report.completeMessages, 0);
  assert.match(report.errors[0]!, /name.*file/);
  assert.deepEqual(
    checkMessages({ a: '{{one}} {{two}}' }, { a: '{{two}} {{one}}' }, 'fr')
      .errors,
    [],
  );
});

test('keep the exact matched preference for plugin catalogs only', () => {
  const available = { en: {}, fr: {}, 'zh-Hant': {} };
  const host = ['it-IT', 'fr-ca-u-nu-latn', 'en-US'];
  assert.deepEqual(matchLanguage(null, host, available), {
    language: 'fr',
    locale: 'fr-CA',
  });
  assert.deepEqual(matchLanguage('fr', host, available), {
    language: 'fr',
    locale: 'fr',
  });
  assert.deepEqual(matchLanguage('en-GB', host, available), {
    language: 'en',
    locale: 'en-GB',
  });
  assert.deepEqual(matchLanguage('it', host, available), {
    language: 'en',
    locale: 'en',
  });
  assert.deepEqual(matchLanguage(null, ['zh-TW'], available), {
    language: 'zh-Hant',
    locale: 'zh-TW',
  });
});
