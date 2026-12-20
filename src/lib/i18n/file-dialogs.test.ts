import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogs } from './catalogs.ts';
import { createTranslator } from './language.ts';
import {
  FileDialogError,
  fileDialogLabels,
  fileFilters,
} from './file-dialogs.ts';

test('file chooser captions are single-line text for every language and file operation', () => {
  for (const language of Object.keys(catalogs)) {
    const text = createTranslator(language);
    for (const key of Object.keys(
      fileFilters,
    ) as (keyof typeof fileFilters)[]) {
      const { title, filter } = fileDialogLabels(key, text);
      assert.ok(title.trim() && title !== key);
      assert.equal(Boolean(filter.trim()), fileFilters[key] !== null);
      assert.doesNotMatch(title + filter, /\p{Cc}/u);
    }
  }
});

test('file chooser uses the translated title and falls back separately for its filter', () => {
  const text = createTranslator('en').cloneInstance({
    forkResourceStore: true,
  });
  text.addResource('it', 'fileDialogs', 'subtitles', 'Apri i sottotitoli');
  void text.changeLanguage('it');
  assert.deepEqual(fileDialogLabels('subtitles', text), {
    title: 'Apri i sottotitoli',
    filter: catalogs.en.fileDialogs.filterSubtitles,
  });
});

test('picker errors separate support details and fall back safely for future codes', () => {
  const text = createTranslator('en');
  for (const kind of [
    'portal',
    'invalidSelection',
    'incomplete',
    'unavailable',
  ] as const) {
    const detail = 'EIO · Été 東京';
    const error = new FileDialogError({ kind, detail }, text);
    assert.equal(String(error), catalogs.en.fileDialogs[kind]);
    assert.equal(error.detail, detail);
  }
  for (const unknown of [
    null,
    1,
    'internal',
    {},
    { kind: 'toString' },
    { kind: 'workspace' },
    { kind: 'future', detail: {} },
  ]) {
    const error = new FileDialogError(unknown, text);
    assert.equal(error.message, catalogs.en.fileDialogs.unavailable);
    assert.equal(error.detail, typeof unknown === 'string' ? unknown : '');
  }
});
