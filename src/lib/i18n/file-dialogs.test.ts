import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogs } from './catalogs.ts';
import { createTranslator } from './language.ts';
import { fileDialogLabels, fileFilters } from './file-dialogs.ts';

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
