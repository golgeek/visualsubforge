import { qualitySettingsData } from '../quality-settings-data';
import { visualCheckpoint } from '../visual-checkpoint';
import { emptyQuality } from '../empty-quality';
import { chooseCommand } from '../command-discovery';
import { mount, unmount, tick } from 'svelte';
import App from '../../../src/App.svelte';
import {
  emptyDocument,
  emptyStatus,
  defaultPreferences,
  type DocumentAction,
  type MediaAction,
  type WorkspaceAction,
} from '../../../src/lib/client';
import { statisticsView } from '../ipc-contract-samples';
const host = document.querySelector('#test')!;
const output = document.querySelector('#checks')!;
const heading = document.querySelector('#result')!;
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const row = document.createElement('li');
  row.textContent = `PASS: ${message}`;
  output.append(row);
}
function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function settle() {
  await tick();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
}
async function until(check: () => boolean) {
  const end = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < end, `Timed out: ${host.textContent}`);
    await settle();
  }
  await settle();
  await visualCheckpoint();
}
function button(label: string, root: ParentNode = host) {
  const result = [
    ...root.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find((b) => b.textContent?.trim() === label);
  assert(result, `Missing button: ${label}`);
  return result!;
}
const variants = [
  { name: 'settings', close: 'Close', action: 'settings' },
  { name: 'resync', close: 'Close', action: 'resync' },
  { name: 'statistics', close: 'Close', action: null },
  { name: 'text', close: 'Close text tools', action: null },
] as const;
async function fixture(variant: (typeof variants)[number], above = true) {
  // Discovery has its own lifecycle harness. Delay/count the feature's native
  // hide after the Commands menu closes, preserving the feature boundary tests.
  let discovering = false;
  const calls: string[] = [];

  let occluded = false;
  let hide: ReturnType<typeof deferred> | null = null;
  let restore: ReturnType<typeof deferred> | null = null;

  let handler = 0;
  const callbacks = new Map<number, (event: unknown) => void>();
  let doc = {
    ...emptyDocument,
    loaded: true,
    generation: statisticsView.key.generation,
    revision: statisticsView.key.revision,
    path: '/timing.srt',
    cues: [
      { id: 1, startMs: 1000, endMs: 2000, text: 'First' },
      { id: 2, startMs: 2050, endMs: 3050, text: 'Second' },
    ],
  };
  Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
  Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
    configurable: true,
    value: { unregisterListener: () => {} },
  });
  Object.defineProperty(window, '__TAURI_INTERNALS__', {
    configurable: true,
    value: {
      transformCallback: (callback: (event: unknown) => void) => {
        const id = callbacks.size + 1;
        callbacks.set(id, callback);
        return id;
      },
      unregisterCallback: () => {},
      invoke: async (
        command: string,
        args: {
          action?: DocumentAction | MediaAction;
          handler?: number;
          event?: string;
          id?: number;
        },
      ) => {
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
            handler = args.handler!;
            return 1;
          case 'plugin:event|unlisten':
          case 'update_menu':
            return;
          case 'preferences_get':
            return structuredClone(defaultPreferences);
          case 'recovery_status':
            return { entries: [], error: null };
          case 'media_action': {
            const action = args.action as MediaAction;
            if (action.kind === 'occlude') {
              if (discovering) {
                if (!action.occluded) discovering = false;
              } else {
                calls.push(`occlude:${action.occluded}`);
                await (action.occluded ? hide?.promise : restore?.promise);
              }
              occluded = action.occluded;
            } else if (action.kind !== 'status' && action.kind !== 'layout')
              calls.push(`media:${action.kind}`);
            return {
              ...emptyStatus,
              available: true,
              surfaceAboveWebview: above,
              loaded: true,
            };
          }
          case 'document_action': {
            const action = args.action as DocumentAction;
            if (action.kind !== 'status') {
              calls.push(`document:${action.kind}`);

              if (action.kind === 'edit')
                doc = {
                  ...doc,
                  revision: doc.revision + 1,
                  cues: doc.cues.map((c) =>
                    c.id === action.cueId ? { ...c, text: action.text } : c,
                  ),
                };
            }
            return structuredClone(doc);
          }
        }
        if (command === 'statistics_start') return 999;
        if (command === 'statistics_view')
          return { ...structuredClone(statisticsView), id: 999 };
        if (command === 'statistics_cancel') return;
        if (command === 'quality_settings')
          return qualitySettingsData(
            {
              epoch: 1,
              profile: defaultPreferences.quality,
              timing: defaultPreferences.timing,
            },
            [defaultPreferences.quality],
          );
        if (command === 'language_words')
          return {
            epoch: 1,
            personal: defaultPreferences.personalWords,
            ignored: { englishUs: [], french: [] },
          };
        calls.push(command);
        throw new Error(`Unexpected IPC: ${command}`);
      },
    },
  });
  const app = mount(App, { target: host });
  await until(
    () =>
      !!callbacks.get(handler) &&
      host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  // Media polling has started synchronously on mount; allow its projection to render.
  await settle();
  calls.length = 0;
  const launcher = host.querySelector<HTMLCanvasElement>(
    'canvas[aria-label^="Audio waveform"]',
  )!;
  const dialog = () =>
    host.querySelector<HTMLDialogElement>(
      variant.name === 'statistics'
        ? '[aria-label="Review panel"]'
        : 'dialog[open]:not([aria-labelledby="action-browser-title"])',
    );
  const action = (value: WorkspaceAction) =>
    callbacks.get(handler)!({ payload: value });
  return {
    calls,
    launcher,
    dialog,
    action,
    occluded: () => occluded,
    holdHide: () => (hide = deferred()),
    holdRestore: () => (restore = deferred()),
    begin: () => {
      launcher.focus();
      if (variant.action) action(variant.action);
      else {
        discovering = true;
        void chooseCommand(
          host,
          variant.name === 'statistics' ? 'statistics' : 'textTools',
        );
      }
    },
    open: async () => {
      launcher.focus();
      if (variant.action) action(variant.action);
      else {
        discovering = true;
        void chooseCommand(
          host,
          variant.name === 'statistics' ? 'statistics' : 'textTools',
        );
      }
      await until(() => !!dialog());
    },
    close: async () => {
      button(variant.close, dialog()!).click();
      await until(
        () =>
          !dialog() &&
          !(host.querySelector('main')?.getAttribute('aria-busy') !== 'false'),
      );
    },
    dispose: () => unmount(app),
  };
}
async function run() {
  for (const variant of variants) {
    const f = await fixture(variant);
    if (variant.name === 'statistics') {
      try {
        await f.open();
        assert(
          !f.occluded() && !f.calls.some((call) => call.startsWith('occlude:')),
          'Statistics dock hid native video',
        );
        const dock = f.dialog()!.getBoundingClientRect();
        const video = host
          .querySelector('[aria-label="Native video surface"]')!
          .getBoundingClientRect();
        assert(
          dock.top >= video.bottom ||
            dock.right <= video.left ||
            dock.left >= video.right,
          'Statistics overlaps video',
        );
        await f.close();
        assert(
          document.activeElement === f.launcher,
          'Statistics close lost focus',
        );
        await f.open();
        await f.dispose();
        const count = f.calls.length;
        await settle();
        assert(
          !f.dialog() && f.calls.length === count,
          'Disposed statistics revived presentation',
        );
        passed(
          'statistics: dock preserves video, restores focus and suppresses presentation after disposal',
        );
      } finally {
        if (host.children.length) await f.dispose();
      }
      continue;
    }
    try {
      const hide = f.holdHide();
      f.begin();
      await until(() => f.calls.includes('occlude:true'));
      assert(!f.dialog(), 'Dialog mounted before hide acknowledgment');
      f.action('settings');
      f.action('openProject');
      assert(
        host.querySelector('main')?.getAttribute('aria-busy') !== 'false',
        'Workspace admitted during hide',
      );
      hide.resolve();
      await until(() => !!f.dialog());
      const restore = f.holdRestore();
      button(variant.close, host.querySelector('dialog[open]')!).click();
      await until(() => f.calls.includes('occlude:false'));
      assert(
        !f.dialog() &&
          host.querySelector('main')?.getAttribute('aria-busy') !== 'false',
        `Close released workspace before restoration: ${variant.name}, dialog=${f.dialog()?.outerHTML.slice(0, 300)}, disabled=${host.querySelector('main')?.getAttribute('aria-busy') !== 'false'}, calls=${f.calls.join(',')}`,
      );
      restore.resolve();
      await until(
        () =>
          !(host.querySelector('main')?.getAttribute('aria-busy') !== 'false'),
      );
      assert(document.activeElement === f.launcher, 'Return focus missing');
      passed(`${variant.name}: acknowledged hide/restore and focus ordering`);
    } finally {
      await f.dispose();
    }
    for (const phase of ['hide', 'restore'] as const) {
      const f = await fixture(variant);
      const reply = phase === 'hide' ? f.holdHide() : f.holdRestore();
      if (phase === 'hide') f.begin();
      else {
        await f.open();
        button(variant.close, host.querySelector('dialog[open]')!).click();
      }
      await until(() => f.calls.includes(`occlude:${phase === 'hide'}`));
      await f.dispose();
      const count = f.calls.length;
      reply.resolve();
      await settle();
      assert(
        !f.dialog() && f.calls.length === count,
        'Disposed modal continued',
      );
      passed(`${variant.name}: disposal during ${phase}`);
    }
  }
  heading.textContent = `PASS: all ${output.children.length} feature modal checks`;
}
void run().catch((error) => {
  heading.textContent = `FAIL: ${String(error)}`;
});
