import { qualitySettingsData } from '../quality-settings-data';
import { visualCheckpoint } from '../visual-checkpoint';
import { emptyQuality } from '../empty-quality';
import { mount, tick, unmount } from 'svelte';
import App from '../../../src/App.svelte';
import {
  actionDescription,
  shortcutLabel,
} from '../../../src/lib/workspace/action-registry';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type MediaAction,
  type DocumentAction,
  type Preferences,
  type updateMenu,
} from '../../../src/lib/client';

// Production workspace, modeled IPC. Visibility follows accepted media status;
// no requests or document ownership are replaced by UI-only action flags.
const host = document.querySelector<HTMLElement>('#test')!;
const announcements: string[] = [];
const heading = document.querySelector<HTMLElement>('#result')!;
const output = document.querySelector<HTMLElement>('#checks')!;
const media = { ...emptyStatus, available: true, surfaceAboveWebview: true };
const snapshot = {
  ...emptyDocument,
  loaded: true,
  generation: 1,
  cues: [
    { id: 1, startMs: 1000, endMs: 2000, text: 'A subtitle' },
    { id: 2, startMs: 3000, endMs: 4000, text: 'Green apples' },
  ],
};
const callbacks = new Map<number, (value: unknown) => void>();
let listener = 0;
let occluded = false;
let preferences = structuredClone(defaultPreferences);
let settingsEpoch = 1;
let creations = 0;
let menuState: Parameters<typeof updateMenu>[0] = {
  enabled: [],
  checked: [],
  splitInHalfReason: null,
  labels: null,
};
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${message}`;
  output.append(li);
}
function button(label: string) {
  return [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
}
async function until(predicate: () => boolean) {
  const end = performance.now() + 5000;
  while (!predicate()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await tick();
  await visualCheckpoint();
}
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback(callback: (value: unknown) => void) {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback() {},
    async invoke(
      command: string,
      args: {
        action?: MediaAction | DocumentAction;
        handler?: number;
        event?: string;
        baseline?: Preferences;
        draft?: Preferences;
        state?: Parameters<typeof updateMenu>[0];
        message?: string;
      },
    ) {
      switch (command) {
        case 'announce_status':
          announcements.push(args.message!);
          host.dataset.announcements = JSON.stringify(announcements);
          return;
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'quality_read':
          return emptyQuality(args);
        case 'quality_cancel':
          return null;
        case 'plugin:event|listen':
          if (args.event !== 'workspace-action') return 2;
          listener = args.handler!;
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'update_menu':
          menuState = args.state!;
          if (menuState.labels) {
            host.dataset.labelUpdates = String(
              Number(host.dataset.labelUpdates ?? 0) + 1,
            );
            host.dataset.splitTitle = menuState.labels.splitCue;
            host.dataset.viewTitle = menuState.labels.View;
          }
          return;
        case 'preferences_get':
          return structuredClone(preferences);
        case 'preferences_save':
          preferences = structuredClone(args.draft!);
          return {
            epoch: ++settingsEpoch,
            preferences: preferences,
            previous: args.baseline!,
          };
        case 'document_action':
          if (args.action?.kind === 'create') {
            creations++;
            snapshot.cues.push({
              id: 2 + creations,
              startMs: args.action.startMs,
              endMs: args.action.endMs,
              text: args.action.text,
            });
            snapshot.revision++;
          }
          return structuredClone(snapshot);
        case 'media_action':
          if (args.action?.kind === 'occlude') occluded = args.action.occluded;
          return structuredClone(media);
        case 'recovery_status':
          return { entries: [], error: null };
        case 'quality_settings':
          return qualitySettingsData(
            {
              epoch: settingsEpoch,
              profile: preferences.quality,
              timing: preferences.timing,
            },
            [defaultPreferences.quality],
          );
        case 'language_words':
          return {
            epoch: settingsEpoch,
            personal: { englishUs: [], french: [] },
            ignored: { englishUs: [], french: [] },
          };
        default:
          throw new Error('Unexpected test command: ' + command);
      }
    },
  },
});

const browser = () =>
  host.querySelector<HTMLDialogElement>(
    'dialog[aria-labelledby="action-browser-title"][open]',
  );
function key(
  target: EventTarget,
  value: string,
  modifiers: KeyboardEventInit = {},
) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: value,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    }),
  );
}
async function search(value: string) {
  const field = browser()!.querySelector<HTMLInputElement>('input')!;
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  await tick();
}
async function close() {
  browser()!.dispatchEvent(new Event('cancel', { cancelable: true }));
  await until(() => !browser() && !occluded);
}
async function run() {
  const app = mount(App, { target: host });
  try {
    await until(
      () => !!listener && host.querySelectorAll('.cue-row').length === 2,
    );
    const editor = host.querySelector<HTMLTextAreaElement>(
      '[aria-label="Subtitle text"]',
    )!;
    editor.focus();
    key(editor, '?', { shiftKey: true });
    await tick();
    assert(!browser(), 'Question mark stays text inside the editor');
    key(editor, 'k', { ctrlKey: true });
    await until(() => !!browser());
    assert(occluded, 'Palette hides native video before showing');
    assert(
      browser()!.querySelector('input') === document.activeElement,
      'Palette focuses search',
    );
    await search('Pause / Resume');
    const play = browser()!.querySelector<HTMLButtonElement>(
      '[data-action="play"]',
    )!;
    assert(
      play.disabled && play.textContent!.includes('Open media first'),
      `Unavailable command explains why: disabled=${play.disabled}, text=${play.textContent}`,
    );
    await search('Enforce minimum gaps');
    assert(
      browser()!.querySelector('[data-action="fixGaps"]'),
      'Legacy tool alias finds renamed action',
    );
    await close();
    await until(() => document.activeElement === editor);
    passed(
      'Palette opens while typing, filters aliases and reasons, and Escape restores focus/video',
    );
    key(editor, 'k', { ctrlKey: true });
    await until(() => !!browser());
    await search('#2');
    const cue = browser()!.querySelector<HTMLButtonElement>('[data-result]')!;
    assert(
      cue.textContent!.includes('Green apples'),
      'Cue number resolves accepted cue',
    );
    cue.click();
    await until(() => !browser() && editor.value === 'Green apples');
    key(editor, 'k', { ctrlKey: true });
    await until(() => !!browser());
    await search('subtitle');
    assert(
      browser()!.textContent!.includes('#1 · A subtitle'),
      'Cue text is searchable',
    );
    await search('Edit Selected Cue');
    browser()!
      .querySelector<HTMLButtonElement>('[data-action="focusText"]')!
      .click();
    await until(
      () => !browser() && document.activeElement === editor && !occluded,
    );
    passed(
      'Palette jumps by cue number, searches text and executes an existing focus action',
    );
    const commands = host.querySelector<HTMLCanvasElement>(
      'canvas[aria-label^="Audio waveform"]',
    )!;
    commands.focus();
    key(commands, '?', { shiftKey: true });
    await until(() => !!browser());
    assert(
      browser()!.textContent!.includes('Keyboard Shortcuts'),
      'Question mark opens the sheet outside text',
    );
    await search('Split at Playhead');
    const label = actionDescription('splitCue');
    const chord = shortcutLabel(
      label.shortcut,
      navigator.platform.startsWith('Mac'),
    );
    assert(
      browser()!.textContent!.includes(label.label) &&
        browser()!.textContent!.includes(chord),
      'Sheet uses shared label and shortcut',
    );
    await close();
    key(commands, 'k', { ctrlKey: true });
    await until(() => !!browser());
    await search('Split at Playhead');
    assert(
      browser()!.textContent!.includes(label.label) &&
        browser()!.textContent!.includes(chord),
      'Command menu uses shared label and shortcut',
    );
    await close();
    const anchor = host.querySelector<HTMLElement>(
      '[data-tooltip-action="splitCue"]',
    )!;
    anchor.dispatchEvent(new PointerEvent('pointerenter'));
    await until(() => !!host.querySelector('[role="tooltip"]'));
    assert(!occluded, 'Toolbar tooltip away from video must leave it visible');
    const tooltip = host.querySelector('[role="tooltip"]')!;
    assert(
      tooltip.textContent!.includes(label.label) &&
        tooltip.textContent!.includes(chord),
      'Tooltip uses shared label and shortcut',
    );
    anchor.dispatchEvent(new PointerEvent('pointerleave'));
    await until(() => !host.querySelector('[role="tooltip"]') && !occluded);
    passed(
      'Searchable shortcut sheet, command menu and delayed tooltip share metadata and safe video restoration',
    );
    for (const id of [
      'commandPalette',
      'shortcutSheet',
      'layoutTiming',
      'layoutReview',
      'problems',
      'statistics',
      'translationReference',
    ])
      assert(menuState.enabled.includes(id), `Native menu exposes ${id}`);
    callbacks.get(listener)!({ payload: 'translationReference' });
    await until(() => menuState.checked.includes('translationReference'));
    callbacks.get(listener)!({ payload: 'translationReference' });
    await until(() => !menuState.checked.includes('translationReference'));
    callbacks.get(listener)!({ payload: 'layoutReview' });
    await until(
      () =>
        menuState.checked.includes('layoutReview') &&
        menuState.checked.includes('problems'),
    );
    callbacks.get(listener)!({ payload: 'layoutTiming' });
    await until(
      () =>
        menuState.checked.includes('layoutTiming') &&
        !menuState.checked.includes('layoutReview'),
    );
    passed(
      'Native menu projection exposes discovery and panel actions and tracks translation and preset checks',
    );
    await until(() => menuState.enabled.includes('settings'));
    callbacks.get(listener)!({ payload: 'settings' });
    await until(() => !!host.querySelector('[aria-label="Shortcut preset"]'));
    button('Shortcuts')!.click();
    const preset = host.querySelector<HTMLSelectElement>(
      '[aria-label="Shortcut preset"]',
    )!;
    await until(() => !preset.disabled);
    const shiftBinding = () =>
      host.querySelector<HTMLInputElement>(
        '[aria-label="Shift / Align Cues… — Everywhere"]',
      )!;
    assert(
      shiftBinding().value === 'CmdOrCtrl+D',
      'Current shows the Shift shortcut',
    );
    preset.value = 'vsfDefault';
    preset.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => preferences.shortcuts.preset === 'vsfDefault');
    button('Close')!.click();
    await until(() => !host.querySelector('dialog[open]') && !occluded);
    await until(() => menuState.enabled.includes('settings'));
    callbacks.get(listener)!({ payload: 'settings' });
    await until(() => !!host.querySelector('[aria-label="Shortcut preset"]'));
    button('Shortcuts')!.click();
    const savedPreset = host.querySelector<HTMLSelectElement>(
      '[aria-label="Shortcut preset"]',
    )!;
    await until(
      () => !savedPreset.disabled && savedPreset.value === 'vsfDefault',
    );
    assert(
      savedPreset.selectedOptions[0]?.textContent === 'Single-key editing',
      'Saved vsfDefault loads as Single-key editing',
    );
    assert(
      shiftBinding().value === 'CmdOrCtrl+D',
      'Single-key editing shows the Shift shortcut',
    );
    const setShiftKey = (key: string) => {
      const field = shiftBinding();
      field.value = key;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    setShiftKey('CmdOrCtrl+Shift+D');
    await until(
      () =>
        !!host
          .querySelector('[role="alert"]')
          ?.textContent?.includes('Delete Cue'),
    );
    assert(
      preferences.shortcuts.preset === 'vsfDefault',
      'A conflict preserves saved bindings',
    );
    setShiftKey('');
    await until(() => preferences.shortcuts.preset === 'custom');
    const savedShift = preferences.shortcuts.bindings.find(
      (b) => b.action === 'shiftCues' && b.mode === 'global',
    );
    assert(savedShift?.key === '', 'Clearing Shift saves an empty Custom slot');
    const issuesBinding = host.querySelector<HTMLInputElement>(
      '[aria-label="Issues & Fixes — Everywhere"]',
    )!;
    issuesBinding.value = 'CmdOrCtrl+9';
    issuesBinding.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() =>
      preferences.shortcuts.bindings.some(
        (b) => b.action === 'problems' && b.key === 'CmdOrCtrl+9',
      ),
    );
    passed(
      'Settings displays the shipped Shift shortcut, reports the Delete conflict and saves an explicit clear',
    );
    button('Close')!.click();
    await until(() => !host.querySelector('dialog[open]') && !occluded);
    key(editor, 'k', { ctrlKey: true });
    await until(() => !!browser());
    await search('delay');
    const shiftResult = browser()!.querySelector('[aria-current="true"]');
    assert(
      shiftResult?.getAttribute('data-action') === 'shiftCues' &&
        !shiftResult.querySelector('kbd'),
      'A cleared shortcut stays unassigned in the palette',
    );
    await search('issues');
    assert(
      browser()!.querySelector('[aria-current="true"] kbd')?.textContent ===
        shortcutLabel('CmdOrCtrl+9', navigator.platform.startsWith('Mac')),
      'The highlighted row shows the confirmed custom shortcut',
    );
    await close();
    editor.focus();
    key(editor, 'n');
    await tick();
    assert(creations === 0, 'Single-letter command stays ordinary cue text');
    const row = host.querySelector<HTMLButtonElement>('.cue-row')!;
    row.focus();
    key(row, 'n', { isComposing: true });
    await tick();
    assert(creations === 0, 'Composition cannot dispatch a list command');
    key(row, 'n');
    await until(() => creations === 1);
    await until(() => document.activeElement === editor);
    commands.focus();
    key(commands, 'n');
    await tick();
    assert(
      Number(creations) === 1,
      'Other buttons retain ordinary control focus',
    );
    passed(
      'Single-key editing routes cue-row keys through Rust while protecting text, composition and other controls',
    );
    heading.textContent = `PASS: all ${output.childElementCount} action discovery checks`;
  } catch (error) {
    heading.textContent = 'FAIL: ' + String(error);
  } finally {
    await unmount(app);
    for (const name of [
      'isTauri',
      '__TAURI_INTERNALS__',
      '__TAURI_EVENT_PLUGIN_INTERNALS__',
    ])
      Reflect.deleteProperty(window, name);
  }
}
const preview = new URLSearchParams(location.search).get('preview');
if (preview) {
  preferences.appearance.uiLanguage = preview;
  preferences.automaticUpdates = false;
  host.addEventListener('fixture-action', (event) =>
    callbacks.get(listener)?.({ payload: (event as CustomEvent).detail }),
  );
  heading.hidden = true;
  output.hidden = true;
  mount(App, { target: host });
} else void run();
