import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { env, platform } from 'node:process';
import { promisify } from 'node:util';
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
  const { webview, language, region } = await browser.execute(() => ({
    webview: navigator.languages,
    language: document.documentElement.lang,
    region: Intl.DateTimeFormat().resolvedOptions().locale,
  }));
  const native = await invoke('system_languages');
  if (platform !== 'linux')
    assert.ok(native.length, 'missing OS language list');
  const preferred = native.length ? native : webview;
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
    native,
    webview,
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
    'Timing',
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
  const edit = ['editCut', 'editCopy', 'editPaste', 'editSelectAll'];
  // GTK converts the displayed literal & back to muda's && when reading
  // labels. Windows also keeps the escape. AppKit returns the display title.
  const displayTitle = (text) =>
    platform === 'darwin' ? text : text.replaceAll('&&', '&');
  const roleTitles = (parent) =>
    roles
      .filter((item) => item.parent === parent)
      .map(({ text }) => displayTitle(text));
  if (platform === 'linux') expected.push(...edit);
  else
    assert.deepEqual(
      roleTitles('Edit'),
      edit.map((key) => labels[key]),
    );
  if (platform === 'darwin') {
    const application = items.find((item) => item.text === 'VisualSubForge');
    assert.ok(application, 'missing application menu');
    assert.deepEqual(roleTitles(application.id), [
      labels.appAbout,
      labels.appHide,
      labels.appHideOthers,
      labels.appShowAll,
      labels.appQuit,
    ]);
  } else assert.deepEqual(roleTitles('Help'), [labels.appAbout]);
  for (const id of expected) {
    const item = byId.get(id);
    assert.ok(item, 'missing native menu item ' + id);
    // Some commands append a keyboard hint or a reason for unavailability.
    const title = displayTitle(item.text);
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

// A webview screenshot cannot include native dropdowns. Keep this optional
// observation on disposable hosted runners, away from a developer's desktop.
export async function nativeMenuImages(pid, evidence, record, language, width) {
  if (
    (platform !== 'win32' && platform !== 'darwin') ||
    env.GITHUB_ACTIONS !== 'true' ||
    env.VSF_MENU_IMAGES !== '1'
  )
    return;
  const mac = platform === 'darwin';
  const prefix = `menu-${language}-${width}-`;
  const report = {
    step: (mac ? 'macOS' : 'Windows') + ' dropdown images for visual review',
    prefix,
    language,
    width,
  };
  const script = `
    $ErrorActionPreference = 'Stop'
    Add-Type -TypeDefinition (Get-Content -Raw -LiteralPath 'tests/desktop/WindowsMenus.cs') -ReferencedAssemblies 'System.Drawing.dll'
    [WindowsMenus]::Inspect([int]$env:VSF_MENU_PID, $env:VSF_MENU_PREFIX)
  `;
  let stdout, warning;
  try {
    ({ stdout } = await promisify(execFile)(
      mac ? join(env.RUNNER_TEMP, 'vsf-menus') : 'powershell.exe',
      mac ? [] : ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        env: {
          ...env,
          VSF_MENU_PID: String(pid),
          VSF_MENU_PREFIX: join(evidence, prefix),
          VSF_MENU_TITLES: mac
            ? JSON.stringify(nativeMenuLabels(createTranslator(language)))
            : undefined,
        },
        windowsHide: true,
        timeout: 20000,
      },
    ));
  } catch (error) {
    // Lack of an interactive desktop must be visible in the evidence without
    // skipping the independent menu assertions and restart checks.
    stdout = error.stdout ?? '';
    warning = error.killed
      ? 'Menu capture timed out'
      : String(error.stderr || error.message).slice(-600);
  }
  const images = stdout
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((name) => prefix + name + '.png');
  await record({
    ...report,
    images,
    warning:
      warning || (images.length === 8 ? null : 'Incomplete menu capture'),
  });
}
