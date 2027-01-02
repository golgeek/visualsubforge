import { Buffer } from 'node:buffer';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nativeMenus, historyMenu, nativeMenuImages } from './native-menus.mjs';
import { timingRedraw } from './localized-redraw.mjs';
import { settingsPathForEditor } from './settings-path.mjs';
import { recoveryPaths } from './recovery-driver.mjs';
import { submitCreateProject } from './create-project.mjs';
import { preferences } from '../frontend/ipc-contract-samples.ts';
import {
  createTranslator,
  resolveLanguage,
} from '../../src/lib/i18n/language.ts';

// Match the browser enlargement checks inside each OS webview. Keep system
// scale independent and restore the app's sheets before the next interaction.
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
  const snapshot = (large) =>
    recordView(browser, evidence, record, language, view, width, height, large);
  await snapshot(false);
  // timingRedraw already measures and captures the enlarged editor.
  if (view === 'editor') return;
  await browser.execute(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :is(.toolbar, .start-screen, .recovery, main > footer, dialog[open]),
      :is(.toolbar, .start-screen, .recovery, main > footer, dialog[open])
        :is(button,input,select,span,p,label,textarea,summary,fieldset,small,li,time) {
        font-size: 16px !important;
      }
    `);
    window.__vsfLargeText = sheet;
    document.adoptedStyleSheets.push(sheet);
  });
  try {
    await snapshot(true);
  } finally {
    await browser.execute(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
        (sheet) => sheet !== window.__vsfLargeText,
      );
      delete window.__vsfLargeText;
    });
  }
}

async function recordView(
  browser,
  evidence,
  record,
  language,
  view,
  width,
  height,
  large,
) {
  const state = await browser.execute(async (view) => {
    await document.fonts.ready;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
    document
      .querySelector('dialog[open] nav [aria-current=page]')
      ?.scrollIntoView({ block: 'nearest' });
    if (view === 'language')
      document
        .querySelector('.language-choice + [role=status]')
        .scrollIntoView({ block: 'nearest' });
    if (view === 'settings-conflict' || view === 'timing-duplicate')
      document
        .querySelector('dialog[open] .feedback')
        .scrollIntoView({ block: 'nearest' });
    if (view === 'recovery')
      document
        .querySelector('.recovery-row')
        .scrollIntoView({ block: 'center' });
    if (view === 'save-error' || view === 'conflict')
      document
        .querySelector('footer .message')
        .scrollIntoView({ block: 'end' });
    if (view === 'import-profile')
      document
        .querySelector('dialog[open] .note')
        .previousElementSibling.scrollIntoView({ block: 'center' });
    if (view === 'import-notices')
      document
        .querySelector('dialog[open] li')
        .scrollIntoView({ block: 'start' });
    if (view === 'import-reference')
      document
        .querySelector('dialog[open] article [role=alert]')
        .scrollIntoView({ block: 'center' });
    if (view === 'create-conflict' || view === 'import-duplicate')
      document
        .querySelector('dialog[open] [role=alert]')
        .scrollIntoView({ block: 'end' });
    if (view === 'project-conflict')
      document
        .querySelector('dialog[open] .error')
        .scrollIntoView({ block: 'end' });
    const surface =
      document.querySelector('dialog[open]') ??
      document.querySelector('.recovery') ??
      document.querySelector('.start-screen') ??
      document.querySelector('main > footer');
    return {
      font: getComputedStyle(surface).fontSize,
      language: document.documentElement.lang,
      region: Intl.DateTimeFormat().resolvedOptions().locale,
      viewport: [innerWidth, innerHeight],
      scale: devicePixelRatio,
      overflow: [
        ...document.querySelectorAll(
          '.toolbar,.start-screen,.welcome,.settings-content,.recovery,.recovery-row,dialog.project-reference[open],dialog.project-reference[open] :is(section,.actions),dialog[open] :is(.fields,.actions,[role=alert],.content,li,article)',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    };
  }, view);
  const screenshot = `ui-${language}-${view}-${width}${large ? '-large' : ''}.png`;
  await browser.saveScreenshot(join(evidence, screenshot));
  await record({
    step: 'localized desktop',
    enlarged: large,
    view,
    requested: [width, height],
    screenshot,
    ...state,
  });
  if (large) assert.equal(state.font, '16px');
  assert.equal(state.language, language);
  assert.deepEqual(state.overflow, []);
  assert.equal(state.viewport[0] < 800, width < 800);
}

// Read the actual OS list through the production command. A fallback to an
// English WebView must not silently turn this into another English-only test.
export async function automaticLanguage(
  expected,
  { root, evidence, launch, invoke, menu, until, record },
) {
  const initial = structuredClone(preferences);
  initial.automaticUpdates = false;
  delete initial.appearance.uiLanguage;
  await writeFile(join(root, 'settings-v1.json'), JSON.stringify(initial), {
    flag: 'wx',
  });
  const browser = await launch([]);
  await until('Automatic startup', () =>
    browser.$('.start-screen').isExisting(),
  );
  const native = await invoke('system_languages');
  assert.equal(native[0], expected, JSON.stringify(native));
  assert.equal(
    (await invoke('preferences_get')).appearance.uiLanguage,
    undefined,
  );
  const language = resolveLanguage(null, [expected]);
  assert.notEqual(
    language,
    'en',
    'Choose a supported non-English system language',
  );
  assert.equal(
    await browser.execute(() => document.documentElement.lang),
    language,
  );
  await nativeMenus(browser, null, { invoke, until, record });
  await browser.saveScreenshot(join(evidence, 'automatic.png'));

  const { t } = createTranslator(language);
  const label = t('settings:quality');
  const profile = (await invoke('quality_settings')).current.profile.id;
  await menu('settings');
  const dialog = browser.$('dialog[open]');
  const button = dialog.$('button=' + label);
  await until('localized quality page', () => button.isClickable());
  await button.click();
  const picker = dialog.$('select[aria-label="' + label + '"]');
  await until(
    'localized quality profile',
    async () =>
      (await button.getAttribute('aria-current')) === 'page' &&
      (await picker.isDisplayed()) &&
      (await picker.isEnabled()) &&
      (await picker.getValue()) === profile,
  );
  await browser.saveScreenshot(join(evidence, 'quality.png'));
  await dialog.$('button=' + t('settings:close')).click();
  await until('settings closed', async () => !(await dialog.isExisting()));
  assert.equal(
    (await invoke('preferences_get')).appearance.uiLanguage,
    undefined,
  );
  await record({
    step: 'automatic language quality profile',
    language,
    label,
    profile,
  });
}

export async function localization({
  root,
  getPid,
  checkpoint,
  terminate,
  status,
  samePath,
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
  const stable = join(root, 'settings-v1.json');
  const seed = JSON.stringify(initial);
  await writeFile(stable, seed, { flag: 'wx' });
  const file = join(root, 'Épisode 東京.srt');
  const original =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>世界</i>\r\n\r\n';
  await writeFile(file, original, { flag: 'wx' });
  const legacy = join(root, 'Import 東京.vssprj');
  const legacyText =
    '[VisualSubSync]\r\nSubtitlesFile=Épisode 東京.srt\r\nDictionary=Français\r\nTextPipeSource=<b>東京</b>\r\n';
  await writeFile(legacy, legacyText, { flag: 'wx' });
  const malformed = join(root, 'Doublon 東京.vssprj');
  const duplicate = '[VisualSubsync]\r\nVideoSource=a\r\nVideoSource=b';
  await writeFile(malformed, duplicate, { flag: 'wx' });
  const preset = join(root, 'Calage 東京.ini');
  const ini =
    '[Misc]\nSpaceKeyBlankBetweenSubtitles=100\nSpaceKeyBlankBetweenSubtitles=200';
  await writeFile(preset, ini, { flag: 'wx' });
  let projectTemplate;
  for (const language of ['en', 'fr']) {
    const text = createTranslator(language);
    const output = join(root, `copy-${language}.srt`);
    let browser = await launch([
      { kind: 'subtitles', path: file },
      { kind: 'legacyProject', path: malformed },
      { kind: 'legacyProject', path: legacy },
      {
        kind: 'saveSubtitles',
        path: join(root, 'missing-parent', 'épisode.srt'),
      },
      { kind: 'saveSubtitles', path: output },
    ]);
    const photo = (view, width, height) =>
      capture(browser, evidence, record, language, view, width, height);
    await until('localized Start', () =>
      browser.$('.start-screen').isExisting(),
    );
    await nativeMenus(browser, language, { invoke, until, record });
    const settingsPath = await settingsPathForEditor(root, invoke);
    if (settingsPath !== stable && language === 'en') {
      // Exercise the first real beta write before simulating a second writer.
      const baseline = await invoke('preferences_get');
      assert.equal(baseline.appearance.uiLanguage, 'en');
      await invoke('preferences_save', {
        baseline,
        draft: { ...baseline, reviewName: 'Beta tester' },
        epoch: (await invoke('quality_settings')).current.epoch,
      });
      assert.equal(
        JSON.parse(await readFile(settingsPath, 'utf8')).reviewName,
        'Beta tester',
      );
    }
    assert.equal(
      await browser.$('.editor textarea').getAttribute('aria-label'),
      text.t('editor:text'),
    );
    for (const [width, height] of [
      [1100, 720],
      [400, 300],
    ]) {
      await photo('start', width, height);
      await nativeMenuImages(getPid(), evidence, record, language, width);
    }
    await browser.setWindowSize(1100, 720);
    await menu('openSubtitles');
    await documentIs(
      'Unicode source',
      (doc) => doc.loaded && doc.cues[0]?.text === '<i>世界</i>',
    );
    await photo('editor', 1100, 720);
    await timingRedraw(browser, text, { until, record, evidence });
    await photo('editor', 400, 300);
    await timingRedraw(browser, text, { until, record, evidence });
    await browser.setWindowSize(1100, 720);
    await menu('importLegacyProject');
    const review = browser.$(
      'dialog[open][aria-labelledby="legacy-import-title"]',
    );
    const label = text.getFixedT(null, 'legacyImport');
    await until('legacy review opened', () => review.isDisplayed());
    await review.$('button=' + label('choose')).click();
    const inspect = review.$('button=' + label('review'));
    await until('legacy source selected', () => inspect.isEnabled());
    await inspect.click();
    await until('duplicate legacy key', () =>
      review.$('[role=alert]').isExisting(),
    );
    assert.equal(
      await browser.execute(() =>
        document.querySelector('dialog[open] [role=alert]').textContent.trim(),
      ),
      label('duplicateKey', {
        field: '[visualsubsync] videosource',
        line: '3',
      }),
    );
    await photo('import-duplicate', 1100, 720);
    await photo('import-duplicate', 400, 300);
    await browser.setWindowSize(1100, 720);
    assert.equal(await readFile(malformed, 'utf8'), duplicate);
    await review.$('button=' + label('choose')).click();
    await until(
      'corrected legacy project selected',
      async () =>
        !(await review.$('[role=alert]').isExisting()) &&
        (await inspect.isEnabled()),
    );
    await inspect.click();
    await until(
      'legacy notices',
      async () => (await review.$$('li')).length === 2,
    );
    assert.equal(
      await review.$('article [role=alert]').getText(),
      label('missing'),
    );
    const notices = await browser.execute(() =>
      Array.from(
        document.querySelectorAll('dialog[open] li'),
        (li) => li.textContent,
      ),
    );
    assert.equal(notices.length, 2);
    assert.equal(
      await browser.execute(
        () =>
          document.querySelector('dialog[open] .note').previousElementSibling
            .textContent,
      ),
      label('defaults', { profile: text.t('profiles:defaultName') }),
    );
    assert.ok(
      notices[0].includes(label('dictionary')) &&
        notices[0].includes('Français'),
    );
    assert.ok(
      notices[1].includes(label('textPipe')) &&
        notices[1].includes('<b>東京</b>'),
    );
    assert.equal(await review.$('li b').isExisting(), false);
    assert.equal(
      await review.$('button=' + label('create')).isEnabled(),
      false,
    );
    for (const [w, h] of [
      [1100, 720],
      [400, 300],
    ]) {
      await photo('import-reference', w, h);
      await photo('import-profile', w, h);
      await photo('import-notices', w, h);
    }
    await browser.setWindowSize(1100, 720);
    await review.$('header button').click();
    await until(
      'legacy review closed',
      async () => !(await review.isExisting()),
    );
    assert.equal(await readFile(legacy, 'utf8'), legacyText);
    await documentIs(
      'legacy review kept the active subtitle',
      (doc) => doc.loaded && doc.cues[0]?.text === '<i>世界</i>',
    );
    const changed = 'Été שלום 世界';
    await edit(changed);
    await historyMenu({ invoke, until }, true, false);
    await browser
      .$('.editor')
      .$('button=' + text.t('actions:undo'))
      .click();
    await documentIs(
      'undo localized edit',
      (doc) => doc.cues[0]?.text === '<i>世界</i>',
    );
    await historyMenu({ invoke, until }, false, true);
    await browser
      .$('.editor')
      .$('button=' + text.t('actions:redo'))
      .click();
    await documentIs(
      'redo localized edit',
      (doc) => doc.cues[0]?.text === changed,
    );
    const checkFailure = async (label, expected) =>
      until(label, () =>
        browser.execute((expected) => {
          const el = document.querySelector('footer .message[role=status]');
          return (
            el?.title &&
            el.textContent === el.title &&
            el.title.includes(expected)
          );
        }, expected),
      );
    const edited = await status();
    await menu('saveAs');
    await checkFailure(
      'localized missing folder',
      text.t('workspace:saveDirectory', { detail: '' }).trim(),
    );
    assert.deepEqual(await status(), edited);
    assert.equal(edited.dirty, true);
    assert.deepEqual(await readFile(file), Buffer.from(original));
    await photo('save-error', 1100, 720);
    await photo('save-error', 400, 300);
    await browser.setWindowSize(1100, 720);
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

    // Simulate process loss only after this language's unique edit is durable.
    const marker = 'Reprise ' + language + ' 世界 שלום';
    await edit(marker);
    await checkpoint(marker);
    await terminate();
    const newer = Buffer.from(
      original.replace('<i>世界</i>', 'External ' + language),
    );
    await writeFile(output, newer);
    const copy = join(root, 'recovered-' + language + '.srt');
    browser = await launch([
      { kind: 'saveSubtitles', path: output },
      { kind: 'saveSubtitles', path: copy },
      { kind: 'timingPreset', path: preset },
    ]);
    const paths = recoveryPaths(output);
    await until('localized recovery action', () =>
      browser.execute(
        (paths, label) =>
          window.__vsfRecoveryButton(paths)?.textContent.trim() === label,
        paths,
        text.t('recovery:recover'),
      ),
    );
    const snapshot = (await invoke('recovery_status')).entries.find((entry) =>
      paths.includes(entry.sourcePath),
    );
    assert.ok(Number.isSafeInteger(snapshot?.capturedMs));
    const { timestamp, month } = await browser.execute(
      (paths, ms) => ({
        timestamp: window
          .__vsfRecoveryButton(paths)
          .closest('.recovery-row')
          .querySelector('time').textContent,
        month: new Intl.DateTimeFormat(document.documentElement.lang, {
          day: 'numeric',
          month: 'short',
        })
          .formatToParts(ms)
          .find((part) => part.type === 'month').value,
      }),
      paths,
      snapshot.capturedMs,
    );
    assert.ok(timestamp.includes(month), `Expected ${month} in ${timestamp}`);
    if (language === 'fr') assert.doesNotMatch(timestamp, /\bat\b/i);
    await record({
      step: 'localized recovery date',
      language,
      timestamp,
      month,
    });
    await photo('recovery', 1100, 720);
    await photo('recovery', 400, 300);
    await browser.setWindowSize(1100, 720);
    await browser.execute(
      (paths) => window.__vsfRecoveryButton(paths).click(),
      paths,
    );
    const recovered = await documentIs(
      'restored unsaved copy',
      (doc) => doc.requiresSaveAs && doc.dirty && doc.cues[0]?.text === marker,
    );
    await menu('saveAs');
    await checkFailure(
      'localized external save conflict',
      text.t('workspace:saveChangedOnDisk', {
        action: text.t('actions:saveAs'),
      }),
    );
    assert.deepEqual(await status(), recovered);
    assert.deepEqual(await readFile(output), newer);
    await photo('conflict', 1100, 720);
    await photo('conflict', 400, 300);
    await browser.setWindowSize(1100, 720);
    await menu('saveAs');
    await documentIs(
      'saved recovered copy',
      (doc) => !doc.requiresSaveAs && !doc.dirty && samePath(doc.path, copy),
    );
    assert.deepEqual(
      await readFile(copy),
      Buffer.from(original.replace('<i>世界</i>', marker)),
    );
    assert.deepEqual(await readFile(output), newer);
    assert.deepEqual(await readFile(file), Buffer.from(original));
    await record({
      step: 'failed Save As, restart recovery, external conflict and exact separate copy',
      language,
    });

    // VSF writes subtitles before the project. Change each file independently
    // to prove a failed project write and its retry protect the newer bytes.
    const project = join(root, 'Travail 東京-' + language + '.vsfproject');
    const taken = join(root, 'Déjà pris 東京-' + language + '.vsfproject');
    const originalProject = 'other work';
    await writeFile(taken, originalProject, { flag: 'wx' });
    await menu('saveProjectAs');
    await submitCreateProject(browser, taken);
    await until('localized project name collision', () =>
      browser.execute(
        (expected) =>
          document.querySelector('dialog[open] [role=alert]')?.textContent ===
          expected,
        text.t('project:createExists', { path: taken }),
      ),
    );
    await photo('create-conflict', 1100, 720);
    await photo('create-conflict', 400, 300);
    await browser.setWindowSize(1100, 720);
    assert.equal(await readFile(taken, 'utf8'), originalProject);
    await submitCreateProject(browser, project);
    await until('localized project created', () =>
      browser.execute(
        (filename) =>
          document
            .querySelector('footer .message')
            ?.textContent.includes(filename),
        'Travail 東京-' + language + '.vsfproject',
      ),
    );
    const baseline = await readFile(project);
    const data = JSON.parse(baseline.toString());
    assert.equal(data.subtitlePath, 'recovered-' + language + '.srt');
    const normalized = { ...data, subtitlePath: 'recovered.srt' };
    if (projectTemplate) assert.deepEqual(normalized, projectTemplate);
    else projectTemplate = normalized;
    const otherProject = Buffer.concat([baseline, Buffer.from('\n')]);
    await writeFile(project, otherProject);
    const revision = 'Projet 東京 שלום';
    await edit(revision);
    await menu('saveProject');
    const dialog = browser.$(
      'dialog[open][aria-labelledby="project-save-failure-title"]',
    );
    await until('localized project conflict', () => dialog.isDisplayed());
    assert.equal(
      await browser.execute(
        () => document.querySelector('dialog[open] .error').textContent,
      ),
      text.t('project:afterSubtitleSave', {
        dismiss: text.t('project:dismiss'),
        action: text.t('actions:saveProjectAs'),
      }),
    );
    assert.equal(await dialog.$('h2').getText(), text.t('project:failure'));
    assert.deepEqual(await readFile(project), otherProject);
    const saved = Buffer.from(original.replace('<i>世界</i>', revision));
    assert.deepEqual(await readFile(copy), saved);
    await photo('project-conflict', 1100, 720);
    await photo('project-conflict', 400, 300);
    await browser.setWindowSize(1100, 720);
    await writeFile(project, baseline);
    await writeFile(copy, newer);
    await dialog.$('button=' + text.t('project:retryProject')).click();
    await until('project retry complete', () =>
      browser.execute(
        (expected) =>
          document.querySelector('footer .message')?.textContent === expected,
        text.t('project:bothSaved'),
      ),
    );
    assert.deepEqual(await readFile(copy), newer);
    assert.deepEqual(await readFile(project), baseline);
    await writeFile(copy, saved);
    await record({
      step: 'project conflict after saving subtitles and project-only retry',
      language,
      version: data.version,
    });

    await menu('settings');
    const picker = browser.$('.language-choice select');
    await until('language preference loaded', () => picker.isEnabled());
    const settingsText = text.getFixedT(null, 'settings');
    const page = (name) =>
      browser.execute((label) => {
        const action = [
          ...document.querySelectorAll('dialog[open] nav button'),
        ].find((el) => el.textContent.trim() === label);
        action.click();
      }, name);
    const beforePreset = await readFile(settingsPath, 'utf8');
    await page(settingsText('timing'));
    await browser
      .$('dialog[open]')
      .$('button=' + text.t('snapping:import'))
      .click();
    const warning = settingsText('presetDuplicate', {
      field: 'SpaceKeyBlankBetweenSubtitles',
    });
    const hasWarning = (message) =>
      browser.execute(
        (expected) =>
          document
            .querySelector('dialog[open] .feedback [role=alert]')
            ?.textContent.trim() === expected,
        message,
      );
    await until('localized duplicate timing field', () => hasWarning(warning));
    await photo('timing-duplicate', 1100, 720);
    await photo('timing-duplicate', 400, 300);
    await browser.setWindowSize(1100, 720);
    assert.equal(await readFile(preset, 'utf8'), ini);
    assert.equal(await readFile(settingsPath, 'utf8'), beforePreset);
    await page(settingsText('appearance'));
    await until('language picker visible', () => picker.isDisplayed());
    assert.equal(await picker.getValue(), language);
    // Another writer selects Automatic while this dialog still has the
    // explicit language. Checking the conflict must not retry the save.
    const remote = JSON.parse(await readFile(settingsPath, 'utf8'));
    assert.equal(remote.appearance.uiLanguage, language);
    remote.appearance.uiLanguage = null;
    const externalSettings = JSON.stringify(remote);
    await writeFile(settingsPath, externalSettings);
    const next = language === 'en' ? 'fr' : 'en';
    await browser.execute((code) => {
      const select = document.querySelector('.language-choice select');
      select.value = code;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }, next);
    const settingsButton = (key) =>
      browser.$('dialog[open]').$('button=' + settingsText(key));
    const conflict = settingsText('conflict', {
      sections: settingsText('appearance'),
      check: settingsText('check'),
    });
    await until('localized settings conflict', () => hasWarning(conflict));
    assert.equal(await readFile(settingsPath, 'utf8'), externalSettings);
    await photo('settings-conflict', 1100, 720);
    await photo('settings-conflict', 400, 300);
    await browser.setWindowSize(1100, 720);
    await settingsButton('check').click();
    await until('settings draft retained', () =>
      settingsButton('retry').isEnabled(),
    );
    assert.equal(await picker.getValue(), next);
    assert.equal(await readFile(settingsPath, 'utf8'), externalSettings);
    await settingsButton('retry').click();
    await record({
      step: 'checked changed language settings without overwriting an external edit',
      language,
    });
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
    if (settingsPath !== stable)
      assert.equal(await readFile(stable, 'utf8'), seed);
  }

  for (const preference of [null, 'qaa-ZZ']) {
    const profile = join(root, preference ?? 'automatic');
    await mkdir(profile);
    initial.appearance.uiLanguage = preference;
    await writeFile(
      join(profile, 'settings-v1.json'),
      JSON.stringify(initial),
      { flag: 'wx' },
    );
    const history = join(profile, 'recent-work-v1.json');
    const unsupported = JSON.stringify({ version: 2, entries: [] });
    await writeFile(history, unsupported, { flag: 'wx' });
    const session = join(profile, 'recovery-v1', 'session-damaged');
    const damaged = join(session, 'snapshot.json');
    await mkdir(session, { recursive: true });
    await writeFile(join(session, 'lease'), '', { flag: 'wx' });
    await writeFile(damaged, '{', { flag: 'wx' });
    const browser = await launch([], profile);
    await until('localized Start', () =>
      browser.$('.start-screen').isExisting(),
    );
    assert.equal(
      (await invoke('preferences_get')).appearance.uiLanguage ?? null,
      preference,
    );
    await nativeMenus(browser, preference, { invoke, until, record });
    const language = await browser.execute(() => document.documentElement.lang);
    const text = createTranslator(language);
    const card = browser.$('.start-screen .recovery');
    await until('unreadable recovery snapshot', () => card.isExisting());
    const snapshot = (await invoke('recovery_status')).entries.find(
      (entry) => entry.id === 'session-damaged',
    );
    assert.equal(snapshot.error.kind, 'unreadable');
    assert.equal(await card.$('h2').getText(), text.t('recovery:label'));
    assert.ok(
      (await card.$('.identity').getText()).includes(
        text.t('recovery:unreadable', { error: snapshot.error.detail }),
      ),
    );
    assert.equal(
      await card.$('button=' + text.t('recovery:recover')).isEnabled(),
      false,
    );
    assert.equal(await readFile(damaged, 'utf8'), '{');
    await record({
      step: 'retained unreadable recovery snapshot',
      preference,
      language,
    });
    const t = text.getFixedT(null, 'start');
    const list = browser.$('.start-screen .recent');
    const alert = list.$('[role=alert]');
    await until('unsupported recent history', () => alert.isExisting());
    assert.equal(await alert.getText(), t('recentVersion'));
    assert.equal(await readFile(history, 'utf8'), unsupported);
    await writeFile(history, JSON.stringify({ version: 1, entries: [] }));
    await list.$('button=' + t('reload')).click();
    await until('reloaded recent history', async () =>
      (await list.getText()).includes(t('empty')),
    );
    assert.equal(await alert.isExisting(), false);
    await record({
      step: 'preserved and reloaded recent history',
      preference,
      language,
    });
    await quit();
  }
}
