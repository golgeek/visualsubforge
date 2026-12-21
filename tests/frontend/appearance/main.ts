import { hookList } from '../plugins/hook-sample';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import { builtinQualityProfiles, pluginReview } from '../ipc-contract-samples';
import { languageNames } from '../../../src/lib/i18n/catalogs';
import {
  setSystemLanguages,
  startInterface,
} from '../../../src/lib/i18n/interface.svelte';
import { qualitySettingsData } from '../quality-settings-data';
import { mount, tick, unmount } from 'svelte';
import { UpdateSession } from '../../../src/lib/updates/update-session.svelte';
import SettingsDialog from '../../../src/lib/settings/SettingsDialog.svelte';
import { Appearance } from '../../../src/lib/ui/appearance';
import { defaultPreferences, type Preferences } from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';

const host = document.querySelector<HTMLElement>('#test')!;
const announcements: string[] = [];
const sample = new URLSearchParams(location.search);
const root = document.documentElement;
let saved = structuredClone(defaultPreferences);
let epoch = 1;
let saves = 0;
let failure = false;
let closed = false;
let systemDark = true;
let listeners = 0;
const callbacks = new Set<() => void>();
const system = {
  get matches() {
    return systemDark;
  },
  addEventListener: (_event: string, listener: () => void) => {
    ++listeners;
    callbacks.add(listener);
  },
  removeEventListener: (_event: string, listener: () => void) => {
    --listeners;
    callbacks.delete(listener);
  },
  change: () => {
    for (const callback of callbacks) callback();
  },
};
const owner = new Appearance(root, system);
owner.apply(saved.appearance);
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (
      command: string,
      args: {
        baseline?: Preferences;
        draft?: Preferences;
        epoch?: number;
        message?: string;
      },
    ) => {
      switch (command) {
        case 'announce_status':
          announcements.push(args.message!);
          host.dataset.announcements = JSON.stringify(announcements);
          return;
        case 'preferences_get':
          return structuredClone(saved);
        case 'quality_settings':
          return qualitySettingsData(
            { epoch, profile: saved.quality, timing: saved.timing },
            builtinQualityProfiles,
            sample.has('project')
              ? { profile: saved.quality, timing: saved.timing }
              : undefined,
          );
        case 'language_notices':
          if (host.dataset.failNotices) {
            delete host.dataset.failNotices;
            throw new Error('IPC / notices / 東京');
          }
          if (host.dataset.holdNotices) {
            host.dataset.pending = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-notices', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.holdNotices;
            delete host.dataset.pending;
          }
          return {
            english: 'SCOWL <sample>',
            french: 'Grammalecte • été',
            mpl: 'MPL-2.0',
            sources: 'LibreOffice — ' + 'ab'.repeat(32),
          };
        case 'quality_profile_open':
          return Promise.reject({ kind: 'quality', detail: 'line 12 • 東京' });
        case 'quality_profile_save':
          host.dataset.export = JSON.stringify(args);
          return null;
        case 'language_words':
          return {
            epoch,
            personal: saved.personalWords,
            ignored: { englishUs: [], french: [] },
          };
        case 'choose_file':
          return '/fixture/timing.vsfpreset';
        case 'timing_preset_open':
          if (host.dataset.holdPreset) {
            host.dataset.reading = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-preset', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.reading;
            delete host.dataset.holdPreset;
          }
          if (host.dataset.preset === 'duplicate')
            return Promise.reject({
              kind: 'duplicate',
              field: 'SpaceKeyBlankBetweenSubtitles',
            });
          return {
            preset: {
              version: 1,
              name: 'Guide été',
              timing: { ...saved.timing, cueGapMs: 200 },
            },
            legacy:
              host.dataset.preset === 'ini' ? { mapped: 2, ignored: 5 } : null,
          };
        case 'timing_preset_save':
          if (host.dataset.preset === 'extension')
            return Promise.reject({ kind: 'extension' });
          host.dataset.export = JSON.stringify(args);
          return null;
        case 'preferences_save':
          if (host.dataset.holdSave) {
            host.dataset.waiting = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-save', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.waiting;
            delete host.dataset.holdSave;
          }
          if (host.dataset.conflict) {
            delete host.dataset.conflict;
            return Promise.reject({
              kind: 'conflict',
              sections: ['qualityTiming', 'shortcuts'],
            });
          }
          if (host.dataset.missingReceipt) {
            delete host.dataset.missingReceipt;
            return {};
          }
          if (failure) throw new Error('Appearance save rejected');
          if (args.epoch !== epoch) throw new Error('Stale settings');
          saved = JSON.parse(JSON.stringify(args.draft)) as Preferences;
          ++saves;
          host.dataset.profile = saved.quality.id;
          host.dataset.dictionary = saved.quality.languageTools?.dictionary;
          host.dataset.gap = String(saved.timing.cueGapMs);
          host.dataset.saves = String(saves);
          return {
            epoch: ++epoch,
            preferences: saved,
            previous: args.baseline!,
          };
        default:
          throw new Error('Unexpected command: ' + command);
      }
    },
  },
});
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const item = document.createElement('li');
  item.textContent = 'PASS: ' + message;
  document.querySelector('#checks')!.append(item);
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    assert(
      performance.now() < deadline,
      'Appearance did not settle: ' + host.textContent,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await tick();
}
function button(text: string) {
  return [...host.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === text,
  )!;
}
async function select(label: string, value: string) {
  const input = host.querySelector<HTMLSelectElement>(
    `[aria-label="${label}"]`,
  )!;
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
}
function open(plugins?: PluginList) {
  closed = false;
  return mount(SettingsDialog, {
    target: host,
    context: new Map(plugins ? [[PluginList, plugins]] : []),
    props: {
      updates: new UpdateSession(
        (enabled) => {
          saved.automaticUpdates = enabled;
        },
        () => saved.automaticUpdates === true,
      ),
      preferences: structuredClone(saved),
      onprojectapply: async () => {
        throw new Error('No project attached');
      },
      onapply: (value) => owner.apply(value.appearance),
      onclose: () => {
        closed = true;
      },
    },
  });
}
async function run() {
  setSystemLanguages(['en']);
  startInterface(null);
  let dialog = open();
  try {
    await until(
      () =>
        !host.querySelector<HTMLSelectElement>('[aria-label="Theme"]')!
          .disabled,
    );
    button('Appearance').click();
    await tick();
    await select('Theme', 'light');
    await until(() => root.dataset.theme === 'light');
    assert(
      saved.appearance.theme === 'light' && saves === 1,
      'Theme persisted before publication',
    );
    assert(
      getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)',
      'Body stays transparent',
    );
    passed(
      'Light theme saves and applies without reload, preserving the transparent body',
    );
    button('Undo settings change').click();
    await until(() => root.dataset.theme === 'dark');
    assert(saved.appearance.theme === 'dark', 'Undo persisted');
    passed('Settings Undo restores the previous confirmed theme');
    await select('Interface language', 'fr');
    await until(() => saved.appearance.uiLanguage === 'fr');
    assert(
      host.textContent?.includes('Restart VisualSubForge'),
      'Language change requires restart',
    );
    button('Undo settings change').click();
    await until(() => saved.appearance.uiLanguage === null);
    assert(
      !host.textContent?.includes('Restart VisualSubForge'),
      'Language Undo restores automatic',
    );
    passed('Interface language saves and Undo restores the system preference');
    const columns = JSON.stringify(saved.layout);
    const compactPadding = getComputedStyle(button('Close')).paddingTop;
    await select('Control density', 'comfortable');
    await until(() => root.dataset.density === 'comfortable');
    assert(
      getComputedStyle(button('Close')).paddingTop !== compactPadding,
      'Control density changes token spacing',
    );
    assert(
      JSON.stringify(saved.layout) === columns,
      'Per-preset cue rows unchanged',
    );
    passed(
      'Global density changes controls while preserving every preset’s cue-row preferences',
    );
    await select('Theme', 'system');
    await until(() => saved.appearance.theme === 'system');
    systemDark = false;
    system.change();
    await tick();
    assert(
      root.dataset.theme === 'light' && listeners === 1,
      'One system observer follows light',
    );
    systemDark = true;
    system.change();
    await tick();
    assert(root.dataset.theme === 'dark', 'System dark follows without saving');
    passed('System follows color-scheme changes through one listener');
    await select('Theme', 'light');
    await until(() => saved.appearance.theme === 'light');
    systemDark = true;
    system.change();
    await tick();
    assert(
      root.dataset.theme === 'light',
      'Explicit theme ignores system changes',
    );
    button('Close').click();
    await until(() => closed);
    await unmount(dialog);
    dialog = open();
    await until(
      () =>
        !host.querySelector<HTMLSelectElement>('[aria-label="Theme"]')!
          .disabled,
    );
    button('Appearance').click();
    await tick();
    assert(
      host.querySelector<HTMLSelectElement>('[aria-label="Theme"]')!.value ===
        'light' &&
        host.querySelector<HTMLSelectElement>('[aria-label="Control density"]')!
          .value === 'comfortable',
      'Restored persisted settings',
    );
    passed(
      'Explicit theme ignores the system and saved theme/density survive dialog remount',
    );
    failure = true;
    await select('Theme', 'dark');
    await until(() => !!host.textContent?.includes('Appearance save rejected'));
    assert(
      root.dataset.theme === 'light' && saved.appearance.theme === 'light',
      'Rejected preference never becomes effective',
    );
    passed('A failed save preserves the effective theme');
    owner.dispose();
    const theme = root.getAttribute('data-theme');
    systemDark = false;
    system.change();
    owner.apply({ ...saved.appearance, theme: 'dark' });
    assert(
      listeners === 0 && root.getAttribute('data-theme') === theme,
      'Disposal retires observer and late changes',
    );
    passed(
      'Disposal removes the system listener and prevents late publication',
    );
    document.querySelector('#result')!.textContent =
      'PASS: all 8 appearance checks';
  } finally {
    await unmount(dialog);
    owner.dispose();
  }
}
const preview = sample.get('preview');
if (preview) {
  // Exercise a longer regional name in the isolated pseudo-locale fixture.
  if (sample.has('pseudo')) {
    languageNames.fr = 'Français (Canada)';
  }
  setSystemLanguages(sample.getAll('systemLanguage'));
  saved.appearance.uiLanguage = preview === 'automatic' ? null : preview;
  startInterface(saved.appearance.uiLanguage);
  if (sample.has('hooks')) open(hookList());
  else if (sample.has('pluginShortcuts')) {
    const plugins = new PluginList();
    plugins.current.shortcuts = { Upper: 'F8', Split: 'CmdOrCtrl+Shift+J' };
    plugins.register(plugins.current, {
      ...pluginReview,
      name: 'Été & Tools',
      general: {
        actions: {
          Trim: 'Trim lines',
          Upper: 'Uppercase',
          Split: 'Split at cursor',
        },
        suggestions: { Trim: 'F9', Split: 'Ctrl+Shift+J' },
        columns: [],
        widths: [],
        grid: [],
        cueIndex: null,
        status: '',
      },
    });
    open(plugins);
  } else open();
} else
  run().catch((error) => {
    document.querySelector('#result')!.textContent = 'FAIL: ' + String(error);
    console.error(error);
  });
