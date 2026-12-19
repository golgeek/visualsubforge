import assert from 'node:assert/strict';
import { platform } from 'node:process';
import {
  actions,
  nativeMenuLabels,
} from '../../src/lib/workspace/action-registry.ts';
import {
  createTranslator,
  resolveLanguage,
} from '../../src/lib/i18n/language.ts';

// Read back the attached menu, independently of the webview's publication
// request. The fixture selects Dark. A ready workspace also enables Open.
export async function nativeMenus(
  browser,
  preference,
  { invoke, until, record },
) {
  const { preferred, language, region } = await browser.execute(() => ({
    preferred: navigator.languages,
    language: document.documentElement.lang,
    region: Intl.DateTimeFormat().resolvedOptions().locale,
  }));
  const expectedLanguage =
    preference === null
      ? resolveLanguage(null, preferred)
      : preference === 'qaa-ZZ'
        ? 'en'
        : preference;
  assert.equal(language, expectedLanguage);
  const text = createTranslator(language);
  assert.equal(
    await browser.$('.start-screen').getAttribute('aria-label'),
    text.t('start:title'),
  );
  const labels = nativeMenuLabels(text);
  const items = await until('attached menu and theme checkmark', async () => {
    const menu = await invoke('desktop_menu_snapshot');
    return (
      menu.some((item) => item.id === 'themeDark' && item.checked) &&
      menu.some((item) => item.id === 'openSubtitles' && item.enabled) &&
      menu
    );
  });
  const roles = items.filter((item) => item.predefined && item.text);
  await record({
    step: 'attached native menu',
    preference,
    preferred,
    language,
    region,
    items,
  });
  const byId = new Map(
    items.filter((item) => !item.predefined).map((item) => [item.id, item]),
  );
  const expected = [
    'File',
    'Edit',
    'Cue',
    'Playback',
    'Review',
    'View',
    'Help',
    'Layout',
    'Theme',
    'Density',
    ...actions
      .filter(
        ({ native, id }) => native && id !== 'saveProject' && id !== 'quit',
      )
      .map(({ id }) => id),
  ];
  if (platform === 'linux')
    expected.push('editCut', 'editCopy', 'editPaste', 'editSelectAll');
  else assert.equal(roles.filter((item) => item.parent === 'Edit').length, 4);
  for (const id of expected) {
    const item = byId.get(id);
    assert.ok(item, 'missing native menu item ' + id);
    // Windows keeps escaped mnemonics. The app can append a keyboard
    // hint or the reason why splitting a cue is unavailable.
    const title =
      platform === 'win32' ? item.text.replaceAll('&&', '&') : item.text;
    const label = labels[id];
    assert.ok(
      title === label ||
        title.startsWith(label + ' (') ||
        (id === 'splitInHalf' && title.startsWith(label + ' — ')),
      JSON.stringify({ id, language, label, title }),
    );
  }
  assert.equal(byId.get('themeLight').checked, false);
  assert.equal(byId.get('densityCompact').checked, true);
  assert.equal(byId.get('openSubtitles').enabled, true);
  assert.equal(byId.get('undo').enabled, false);
}

export async function historyMenu({ invoke, until }, undo, redo) {
  await until('native history actions after edit or undo', async () => {
    const items = await invoke('desktop_menu_snapshot');
    return (
      items.find((item) => item.id === 'undo')?.enabled === undo &&
      items.find((item) => item.id === 'redo')?.enabled === redo
    );
  });
}
