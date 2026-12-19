import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { preferences } from '../frontend/ipc-contract-samples.ts';
import { createTranslator } from '../../src/lib/i18n/language.ts';

async function capture(
  browser,
  evidence,
  record,
  language,
  view,
  width,
  height,
) {
  await browser.setWindowSize(width, height);
  const state = await browser.execute(async (view) => {
    await document.fonts.ready;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    if (view === 'language')
      document
        .querySelector('.language-choice')
        .scrollIntoView({ block: 'center' });
    return {
      language: document.documentElement.lang,
      region: Intl.DateTimeFormat().resolvedOptions().locale,
      viewport: [innerWidth, innerHeight],
      scale: devicePixelRatio,
      overflow: [
        ...document.querySelectorAll(
          '.toolbar,.start-screen,.welcome,.settings-content',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    };
  }, view);
  const screenshot = `ui-${language}-${view}-${width}.png`;
  await browser.saveScreenshot(join(evidence, screenshot));
  await record({
    step: 'localized desktop',
    view,
    requested: [width, height],
    screenshot,
    ...state,
  });
  assert.equal(state.language, language);
  assert.deepEqual(state.overflow, []);
  assert.equal(state.viewport[0] < 800, width < 800);
}

export async function localization({
  root,
  evidence,
  launch,
  menu,
  invoke,
  edit,
  documentIs,
  until,
  record,
  quit,
}) {
  const initial = structuredClone(preferences);
  initial.automaticUpdates = false;
  initial.appearance.uiLanguage = 'en';
  await writeFile(join(root, 'settings-v1.json'), JSON.stringify(initial), {
    flag: 'wx',
  });
  const file = join(root, 'Épisode 東京.srt');
  const original =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>世界</i>\r\n\r\n';
  await writeFile(file, original, { flag: 'wx' });
  for (const language of ['en', 'fr']) {
    const text = createTranslator(language);
    const output = join(root, `copy-${language}.srt`);
    const browser = await launch([
      { kind: 'subtitles', path: file },
      { kind: 'saveSubtitles', path: output },
    ]);
    const photo = (view, width, height) =>
      capture(browser, evidence, record, language, view, width, height);
    await until('localized Start', () =>
      browser.$('.start-screen').isExisting(),
    );
    assert.equal(
      await browser.$('.start-screen').getAttribute('aria-label'),
      text.t('start:title'),
    );
    assert.equal(
      await browser.$('.editor textarea').getAttribute('aria-label'),
      text.t('editor:text'),
    );
    await photo('start', 1100, 720);
    await photo('start', 400, 300);
    await browser.setWindowSize(1100, 720);
    await menu('openSubtitles');
    await documentIs(
      'Unicode source',
      (doc) => doc.loaded && doc.cues[0]?.text === '<i>世界</i>',
    );
    await photo('editor', 1100, 720);
    await photo('editor', 400, 300);
    await browser.setWindowSize(1100, 720);
    const changed = 'Été שלום 世界';
    await edit(changed);
    await browser
      .$('.editor')
      .$('button=' + text.t('actions:undo'))
      .click();
    await documentIs(
      'undo localized edit',
      (doc) => doc.cues[0]?.text === '<i>世界</i>',
    );
    await browser
      .$('.editor')
      .$('button=' + text.t('actions:redo'))
      .click();
    await documentIs(
      'redo localized edit',
      (doc) => doc.cues[0]?.text === changed,
    );
    await menu('saveAs');
    await documentIs(
      'save localized copy',
      (doc) => !doc.dirty && doc.cues[0]?.text === changed,
    );
    assert.deepEqual(await readFile(file), Buffer.from(original));
    assert.deepEqual(
      await readFile(output),
      Buffer.from(original.replace('<i>世界</i>', changed)),
    );

    await menu('settings');
    const picker = browser.$('.language-choice select');
    await until('language preference loaded', () => picker.isEnabled());
    await browser.execute((label) => {
      const action = [
        ...document.querySelectorAll('dialog[open] nav button'),
      ].find((el) => el.textContent.trim() === label);
      action.click();
    }, text.t('settings:appearance'));
    await until('language picker visible', () => picker.isDisplayed());
    assert.equal(await picker.getValue(), language);
    const next = language === 'en' ? 'fr' : 'en';
    await browser.execute((code) => {
      const select = document.querySelector('.language-choice select');
      select.value = code;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, next);
    await until(
      'persisted language override',
      async () =>
        (await invoke('preferences_get')).appearance.uiLanguage === next,
    );
    const hint = browser.$('.language-choice + [role="status"]');
    assert.equal(await hint.getText(), text.t('appearance:restart'));
    await photo('language', 1100, 720);
    await photo('language', 400, 300);
    await browser.execute(() =>
      document
        .querySelector('dialog[open]')
        .dispatchEvent(new Event('cancel', { cancelable: true })),
    );
    await until(
      'settings closed',
      async () => !(await browser.$('dialog[open]').isExisting()),
    );
    await record({
      step: 'saved language for next launch and verified unchanged SRT timing, markup restoration and exact saved bytes',
      language,
      next,
    });
    await quit();
  }
}
