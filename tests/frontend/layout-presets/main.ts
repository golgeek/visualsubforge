import { english } from '../../../src/lib/i18n/language';
import { qualitySettingsData } from '../quality-settings-data';
import { visualCheckpoint } from '../visual-checkpoint';
import { emptyQuality } from '../empty-quality';
import { mount, tick, unmount } from 'svelte';
import { preferences as rustPreferences } from '../ipc-contract-samples';
import App from '../../../src/App.svelte';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type MediaAction,
  type Preferences,
} from '../../../src/lib/client';

// Production workspace, modeled IPC. Visibility follows accepted media status;
// no requests or document ownership are replaced by UI-only action flags.
const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector('#result')!;
const output = document.querySelector('#checks')!;
const media = { ...emptyStatus, available: true, surfaceAboveWebview: true };
const snapshot = {
  ...emptyDocument,
  loaded: true,
  generation: 1,
  cues: Array.from({ length: 80 }, (_, index) => ({
    id: index + 1,
    startMs: index * 2000,
    endMs: index * 2000 + 1500,
    text: `Subtitle ${index + 1}`,
  })),
};
const callbacks = new Map<number, (value: unknown) => void>();
let listener = 0;
let occluded = false;
let stored = structuredClone(defaultPreferences.layout);
let saves = 0;
let nativeBounds: MediaAction | null = null;
let holdHide: (() => void) | null = null;
let delayHide = false;
let boundsBeforeRestore = false;
let rejectHide = false;
let rejectRestoreAfterHide = false;
let rejectRestore = false;
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${message}`;
  output.append(li);
}
function button(label: string, scope: ParentNode = host) {
  return [...scope.querySelectorAll('button')].find(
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
// Keep grouped platform menus present even when this fixture runs on macOS.
Object.defineProperty(navigator, 'platform', {
  configurable: true,
  value: 'Linux x86_64',
});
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
        action?: MediaAction;
        handler?: number;
        event?: string;
        layout?: Preferences['layout'];
      },
    ) {
      switch (command) {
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
        case 'update_menu':
          return;
        case 'preferences_get':
          return {
            ...structuredClone(defaultPreferences),
            layout: structuredClone(stored),
          };
        case 'layout_save':
          stored = structuredClone(args.layout!);
          ++saves;
          return null;
        case 'document_action':
          return structuredClone(snapshot);
        case 'media_action':
          if (args.action?.kind === 'occlude') {
            if (args.action.occluded && rejectHide) {
              rejectHide = false;
              throw new Error('Injected layout hide failure');
            }
            if (args.action.occluded && rejectRestoreAfterHide) {
              rejectRestoreAfterHide = false;
              rejectRestore = true;
            } else if (!args.action.occluded && rejectRestore) {
              rejectRestore = false;
              throw new Error('Injected layout restore failure');
            }
            if (args.action.occluded && delayHide)
              await new Promise<void>((resolve) => {
                holdHide = resolve;
              });
            if (!args.action.occluded) {
              const rect = host
                .querySelector('.video-space')
                ?.getBoundingClientRect();
              if (rect && nativeBounds?.kind === 'layout')
                boundsBeforeRestore =
                  Math.abs(rect.x - nativeBounds.x) < 1 &&
                  Math.abs(rect.width - nativeBounds.width) < 1;
            }
            occluded = args.action.occluded;
          }
          if (args.action?.kind === 'layout') nativeBounds = args.action;
          return structuredClone(media);
        case 'recovery_status':
          return { entries: [], error: null };
        case 'quality_settings':
          return qualitySettingsData(
            {
              epoch: 1,
              profile: defaultPreferences.quality,
              timing: defaultPreferences.timing,
            },
            [defaultPreferences.quality],
          );
        case 'language_words':
          return {
            epoch: 1,
            personal: { englishUs: [], french: [] },
            ignored: { englishUs: [], french: [] },
          };
        default:
          throw new Error('Unexpected test command: ' + command);
      }
    },
  },
});

async function choose(label: string) {
  await until(
    () =>
      !!host.querySelector('main') &&
      host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  callbacks.get(listener)!({ payload: 'layoutOptions' });
  await until(
    () => !!host.querySelector('dialog[aria-label="Workspace layout"][open]'),
  );
  button(
    label,
    host.querySelector('dialog[aria-label="Workspace layout"][open]')!,
  )!.click();
  await until(
    () =>
      !host.querySelector('dialog[open]') &&
      host.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
      !occluded,
  );
}
async function run() {
  let app = mount(App, { target: host });
  try {
    await until(
      () =>
        !!listener &&
        !!host.querySelector('main') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    for (const key of [
      'timing',
      'editorAbove',
      'review',
      'translation',
      'bigPicture',
    ] as const) {
      for (const field of ['topPct', 'editorPct', 'wavePct'] as const)
        assert(
          defaultPreferences.layout[key][field] ===
            rustPreferences.layout[key][field],
          'Frontend layout defaults match Rust',
        );
    }
    const capacity = Number(
      new URLSearchParams(location.search).get('capacity'),
    );
    if (capacity) {
      // Pane measurements reach the grid on the frame after ResizeObserver.
      await until(() => {
        const text = host.querySelector<HTMLTextAreaElement>(
          '[aria-label="Subtitle text"]',
        )!;
        const css = getComputedStyle(text);
        const contentHeight =
          text.clientHeight -
          parseFloat(css.paddingTop) -
          parseFloat(css.paddingBottom);
        const rowHeight = host
          .querySelector('.cue-row')!
          .getBoundingClientRect().height;
        return (
          host.querySelector('.cue-list')!.clientHeight >=
            capacity * rowHeight &&
          contentHeight >= 2 * parseFloat(css.lineHeight)
        );
      });
      passed(
        'Timing preserves requested rows and two editor lines in the smaller hosted client area',
      );
    }
    const waveform = host.querySelector('[aria-label="Waveform"]');
    const editor = host.querySelector('[aria-label="Subtitle text"]');
    const video = host.querySelector('.video-space');
    for (const [id, label] of [
      ['editorAbove', english.t('actions:layoutEditorAbove')],
      ['review', 'Review'],
      ['translation', 'Translation'],
      ['bigPicture', english.t('actions:layoutBigPicture')],
      ['timing', 'Timing'],
    ]) {
      boundsBeforeRestore = false;
      await choose(label!);
      assert(
        host.querySelector('.workspace')?.getAttribute('data-preset') === id,
        'Preset selected: ' + label,
      );
      assert(
        host.querySelector('[aria-label="Waveform"]') === waveform &&
          host.querySelector('[aria-label="Subtitle text"]') === editor &&
          host.querySelector('.video-space') === video,
        'Mounted regions survive preset switching',
      );
      assert(
        boundsBeforeRestore,
        'Native bounds acknowledged before restore: ' + label,
      );
      if (id === 'editorAbove')
        assert(
          editor!.getBoundingClientRect().top <
            host.querySelector('.cue-list')!.getBoundingClientRect().top,
          'Editor above cues',
        );
      if (id === 'review')
        assert(!!host.querySelector('.problems'), 'Review dock appears');
      if (id === 'review' && innerWidth >= 900 && innerHeight >= 610) {
        const divider = host.querySelector<HTMLButtonElement>(
          '[data-splitter="review"]',
        )!;
        const review = host.querySelector<HTMLElement>('.review-dock')!;
        const oldWidth = review.offsetWidth;
        const press = (key: string) =>
          divider.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              bubbles: true,
              cancelable: true,
            }),
          );
        press('ArrowLeft');
        await until(
          () => review.offsetWidth > oldWidth && stored.review.cuesPct === 56,
        );
        assert(
          divider.getAttribute('aria-valuenow') === '56',
          'Accessible split percentage',
        );
        press('Home');
        await until(
          () =>
            review.offsetWidth === oldWidth && stored.review.cuesPct == null,
        );
        assert(
          editor === host.querySelector('[aria-label="Subtitle text"]'),
          'Divider does not remount the editor',
        );
      }
      if (id === 'translation')
        assert(
          !!host.querySelector('.translation'),
          'Translation dock appears',
        );
    }
    passed(
      'all five presets keep mounted owners and acknowledge native bounds before restoring video',
    );
    for (const failure of ['hide', 'restore'] as const) {
      await choose('Timing');
      callbacks.get(listener)!({ payload: 'layoutOptions' });
      await until(
        () =>
          !!host.querySelector('dialog[aria-label="Workspace layout"][open]'),
      );
      if (failure === 'hide') rejectHide = true;
      else rejectRestoreAfterHide = true;
      button(
        'Review',
        host.querySelector('dialog[aria-label="Workspace layout"][open]')!,
      )!.click();
      await until(
        () =>
          host.querySelector('footer .message')?.getAttribute('title') ===
            `Injected layout ${failure} failure` &&
          host.querySelector('footer .message')?.textContent?.trim() ===
            (failure === 'hide'
              ? english.t('workspace:hideVideoFailed')
              : english.t('workspace:restoreVideoFailed')) &&
          !host.querySelector('dialog[open]') &&
          host.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
          !occluded,
      );
      assert(
        host.querySelector('.workspace')?.getAttribute('data-preset') ===
          (failure === 'hide' ? 'timing' : 'review'),
        'Failed hide preserves preset; failed restore does not replay its change',
      );
      assert(
        !!host.querySelector('.problems') === (failure === 'restore'),
        'Dock changes only after successful hide',
      );
      assert(
        boundsBeforeRestore,
        'Recovery acknowledges current native bounds',
      );
      await choose(english.t('actions:layoutBigPicture'));
      assert(
        host.querySelector('.workspace')?.getAttribute('data-preset') ===
          'bigPicture',
        'Subsequent preset switch works after native failure',
      );
      passed(
        `Layout ${failure} failure reports its error and recovers native visibility and workspace gates`,
      );
    }
    await choose('Timing');
    const splitter = host.querySelector<HTMLButtonElement>(
      '[data-splitter="waveform"]',
    )!;
    // Synthetic pointer events cannot take OS capture in a browser fixture.
    splitter.setPointerCapture = () => {};
    for (const release of ['pointercancel', 'lostpointercapture']) {
      splitter.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          isPrimary: true,
          button: 0,
          pointerId: 9,
        }),
      );
      await until(() => occluded);
      splitter.dispatchEvent(
        new PointerEvent(release, { bubbles: true, pointerId: 9 }),
      );
      await until(
        () =>
          !occluded &&
          host.querySelector('main')?.getAttribute('aria-busy') === 'false',
      );
    }
    const width = video!.getBoundingClientRect().width;
    delayHide = true;
    splitter.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowLeft',
        bubbles: true,
        cancelable: true,
      }),
    );
    await until(() => holdHide !== null);
    assert(
      video!.getBoundingClientRect().width === width,
      'No layout mutation before native hide acknowledgment',
    );
    delayHide = false;
    holdHide!();
    holdHide = null;
    await until(
      () =>
        video!.getBoundingClientRect().width > width &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await until(() => stored.timing.wavePct === 63 && saves > 0);
    await choose(english.t('actions:layoutBigPicture'));
    assert(stored.timing.wavePct === 63, 'Other preset retains timing sizes');
    await choose('Timing');
    assert(
      Math.abs(video!.getBoundingClientRect().width - width) > 1,
      'Timing restores its resized pane',
    );
    await until(() => stored.active === 'timing');
    passed(
      'splitter waits for hiding and sizes persist independently for each preset',
    );
    await unmount(app);
    app = mount(App, { target: host });
    await until(
      () =>
        !!host.querySelector('main') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
        !occluded,
    );
    const reloaded = host
      .querySelector('.video-space')!
      .getBoundingClientRect().width;
    assert(reloaded > width, 'Saved size restored after workspace remount');
    passed(
      'saved layout restores through startup without changing accepted subtitles',
    );
    callbacks.get(listener)!({ payload: 'resetLayout' });
    await until(
      () =>
        stored.timing.wavePct === 65 &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(stored.active === 'timing', 'Reset keeps the active preset');
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Move editor above list"]',
      )!
      .click();
    await until(
      () =>
        host.querySelector('.workspace')?.getAttribute('data-preset') ===
          'editorAbove' &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    passed(
      'reset preserves the active preset and the editor arrow uses protected slot switching',
    );
    await unmount(app);
    snapshot.loaded = false;
    snapshot.cues = [];
    Object.assign(media, { loaded: true, path: '/synthetic.mp4' });
    stored = structuredClone(defaultPreferences.layout);
    stored.active = 'review';
    app = mount(App, { target: host });
    await until(() => !!host.querySelector('.problems'));
    const status = host.querySelector<HTMLElement>(
      '.problems [role="status"]',
    )!;
    assert(
      status.textContent?.trim() === 'Open subtitles to check for issues',
      'Media-only Issues explains the missing subtitles',
    );
    assert(
      button('Check again')!.disabled && button('Pause checking')!.disabled,
      'Media-only checking buttons are disabled',
    );
    const range = document.createRange();
    range.selectNodeContents(status);
    assert(
      range.getClientRects().length === 1,
      'Empty status stays on one line',
    );
    passed(
      'Media-only Issues has a single-line status and disabled checking controls',
    );
    heading.textContent = `PASS: all ${capacity ? 8 : 7} layout preset checks`;
  } finally {
    await unmount(app);
  }
}
run().catch((error) => {
  heading.textContent = 'FAIL: ' + String(error);
  console.error(error);
});
