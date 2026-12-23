import { modelPlayback } from '../model-playback';
import { emptyQuality } from '../empty-quality';
import type { updateMenu } from '../../../src/lib/client';
import { defaultPreferences } from '../../../src/lib/client';
import { mount, tick, unmount } from 'svelte';
import { isTauri } from '@tauri-apps/api/core';
import App from '../../../src/App.svelte';
import {
  emptyDocument,
  emptyStatus,
  type DocumentAction,
  type DocumentSnapshot,
  type MediaAction,
  type MediaStatus,
} from '../../../src/lib/client';

// Browser-only integration fixture: real App/client, modeled IPC, no disk writes.
if (isTauri()) throw new Error('Run this fixture in an ordinary browser.');
const host = document.getElementById('test')!;
const heading = document.getElementById('result')!;
const output = document.getElementById('checks')!;
let snapshot: DocumentSnapshot = structuredClone(emptyDocument);
const params = new URLSearchParams(location.search);
const preview = params.get('preview');
let failInitialStatus = params.has('videoFailures');
const media: MediaStatus = {
  ...emptyStatus,
  available: true,
  surfaceAboveWebview: true,
  loaded: true,
  session: 1,
  durationSeconds: 100,
  positionSeconds: 5,
  paused: false,
  runState: 'running' as MediaStatus['runState'],
};
let occluded = false;
let holdDelete = false;
let releaseDelete: (() => void) | undefined;
const transport: string[] = [];
const loops: [number, number][] = [];
function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}
function passed(message: string) {
  const item = document.createElement('li');
  item.textContent = `PASS: ${message}`;
  output.append(item);
}
let menuState: Parameters<typeof updateMenu>[0] | undefined;
function button(label: string) {
  const found = [
    ...host.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find(
    (b) =>
      b.getAttribute('aria-label') === label || b.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}
function transportGeometry() {
  return JSON.stringify(
    [
      ...host.querySelectorAll(
        '.transport button, .transport output, .transport input, .transport select',
      ),
    ].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height];
    }),
  );
}
async function until(condition: () => boolean) {
  await tick();
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline)
      throw new Error(
        'UI response timeout: ' +
          host.querySelector('[role=status]')?.textContent +
          ' cues=' +
          snapshot.cues.length +
          ' waiting=' +
          String(condition) +
          ' occluded=' +
          occluded +
          ' menu=' +
          !!host.querySelector('.cue-menu[role=menu]'),
      );
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await tick();
}
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    async invoke(
      command: string,
      args: {
        action?: DocumentAction | MediaAction;
        kind?: string;
        state?: Parameters<typeof updateMenu>[0];
      },
    ) {
      if (command === 'preferences_get' && params.has('videoFailures'))
        await new Promise((resolve) => setTimeout(resolve, 200));
      if (command === 'preferences_get')
        return structuredClone({
          ...defaultPreferences,
          ...(preview
            ? {
                appearance: {
                  ...defaultPreferences.appearance,
                  uiLanguage: preview,
                },
                automaticUpdates: false,
              }
            : {}),
          zoomWaveformToCue: false,
        });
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
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'update_menu':
          menuState = args.state;
          return;
        case 'recovery_status':
          return { entries: [], error: null };
        case 'scene_marker_status':
          return { generation: 1, revision: 1, dirty: false };
        case 'choose_file':
          if (params.has('commandFailures') && args.kind === 'media')
            return '/東京/Été.mkv';
          throw new Error('Unexpected picker');
        case 'media_action': {
          if (
            params.has('commandFailures') &&
            args.action &&
            !['layout', 'status', 'occlude'].includes(args.action.kind)
          ) {
            host.dataset.commands =
              (host.dataset.commands ?? '') + args.action.kind + ' ';
          }
          if (args.action?.kind === 'status' && failInitialStatus) {
            failInitialStatus = false;
            throw new Error('Status · 東京');
          }
          if (args.action && args.action.kind === host.dataset.rejectVideo) {
            delete host.dataset.rejectVideo;
            if (args.action.kind === 'track')
              await new Promise<void>((resolve) =>
                host.addEventListener('release-track', () => resolve(), {
                  once: true,
                }),
              );
            throw { detail: args.action.kind + ' · Été <b>東京</b>' };
          }
          if (args.action?.kind === 'occlude') occluded = args.action.occluded;
          const action = args.action as MediaAction;
          modelPlayback(media, action);
          if (action.kind === 'track') media.audioTrack = action.id;
          if (action.kind === 'startRun' || action.kind === 'retargetRun') {
            if (action.end !== null) loops.push([action.start, action.end]);
          }
          if (args.action?.kind !== 'status' && args.action?.kind !== 'layout')
            transport.push(args.action!.kind);
          if (args.action?.kind === 'pause') media.paused = args.action.paused;
          if (args.action?.kind === 'playSelection') {
            media.paused = false;
            media.positionSeconds = args.action.start;
          }
          if (args.action?.kind === 'seekToCue')
            media.positionSeconds = args.action.start;
          if (
            args.action?.kind === 'clearPlaySelection' &&
            args.action.seek != null
          )
            media.positionSeconds = args.action.seek;
          if (args.action?.kind === 'seek')
            media.positionSeconds = args.action.seconds;
          return structuredClone(media);
        }
        case 'document_action': {
          const action = args.action as DocumentAction;
          if (action.kind === 'create') {
            const id = Math.max(0, ...snapshot.cues.map((c) => c.id)) + 1;
            const at =
              snapshot.cues.findIndex((c) => c.id === action.afterId) + 1;
            snapshot.cues.splice(at, 0, {
              id,
              startMs: action.startMs,
              endMs: action.endMs,
              text: action.text,
            });
            snapshot = {
              ...snapshot,
              loaded: true,
              generation: 1,
              revision: snapshot.revision + 1,
              dirty: true,
              canUndo: true,
            };
          } else if (action.kind === 'edit') {
            snapshot.cues = snapshot.cues.map((c) =>
              c.id === action.cueId
                ? {
                    ...c,
                    startMs: action.startMs,
                    endMs: action.endMs,
                    text: action.text,
                  }
                : c,
            );
            snapshot.revision++;
          } else if (action.kind === 'delete') {
            if (holdDelete) {
              await new Promise<void>((resolve) => {
                releaseDelete = resolve;
              });
              throw new Error('Test rejected deletion');
            }
            snapshot.cues = snapshot.cues.filter((c) => c.id !== action.cueId);
            snapshot.revision++;
          } else
            assert(
              action.kind === 'status',
              `Unexpected document action: ${action.kind}`,
            );
          return structuredClone(snapshot);
        }
        default:
          throw new Error(`Unexpected IPC: ${command}`);
      }
    },
  },
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 180));
function key(
  target: EventTarget,
  name: string,
  options: KeyboardEventInit = {},
  type = 'keydown',
) {
  target.dispatchEvent(
    new KeyboardEvent(type, {
      key: name,
      code: name === ' ' ? 'Space' : name,
      bubbles: true,
      cancelable: true,
      ...options,
    }),
  );
}
async function run() {
  const app = mount(App, { target: host });
  try {
    await until(
      () => !(!menuState || !menuState!.enabled.includes('settings')),
    );
    const canvas = host.querySelector<HTMLCanvasElement>(
      'canvas[aria-label^="Audio waveform:"]',
    )!;
    const editor = host.querySelector('textarea')!;
    const mode = host.querySelector<HTMLInputElement>(
      '[aria-label="Tap-to-time · hold Space"]',
    )!;
    button('Create cue').click();
    await until(() => document.activeElement === editor && !editor.readOnly);
    assert(
      !media.paused && !transport.includes('seek'),
      'Creation moved playback',
    );
    passed(
      'Create selects new cue and focuses text without interrupting playback',
    );
    editor.value = 'First draft';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    button('Create cue').click();
    await until(() => snapshot.cues.length === 2 && !editor.readOnly);
    assert(
      snapshot.cues[0]?.text === 'First draft' &&
        document.activeElement === editor,
      'Draft lost/focus lost',
    );
    passed(
      'Create applies previous text draft before creating and focusing the next cue',
    );
    const playingGeometry = transportGeometry();
    assert(
      button('Pause').textContent?.trim() === 'Pause',
      'Pause must be visible',
    );
    key(editor, ' ', { altKey: true });
    await until(
      () =>
        media.paused &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      transportGeometry() === playingGeometry,
      'Play/Pause moved a transport control',
    );
    assert(document.activeElement === editor, 'Transport stole text focus');
    key(editor, ' ', { altKey: true });
    await until(
      () =>
        !media.paused &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    passed('Modified Space controls playback while text remains focused');
    const revision = snapshot.revision;
    editor.value = 'Quick edit';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    key(editor, 'Escape');
    await until(() => document.activeElement === canvas);
    assert(
      snapshot.cues[1]?.text === 'Quick edit' &&
        snapshot.revision === revision + 1,
      'Escape did not commit the quick edit before returning to the waveform',
    );
    key(canvas, 'Enter');
    await until(() => document.activeElement === editor);
    assert(editor.value === 'Quick edit', 'Enter lost the committed edit');
    passed(
      'Escape / Enter switch between waveform and text without losing drafts',
    );
    mode.click();
    await tick();
    assert(
      document.activeElement === canvas,
      'Timing mode did not focus waveform',
    );
    key(canvas, ' ');
    key(canvas, ' ', { repeat: true });
    media.positionSeconds = 6.25;
    await new Promise((resolve) => setTimeout(resolve, 450));
    key(canvas, ' ', {}, 'keyup');
    await until(
      () =>
        snapshot.cues.length === 3 &&
        !editor.readOnly &&
        !!host.querySelector('footer')?.textContent?.includes('Cue created ·'),
    );
    assert(
      host.querySelector('.cue-row.selected')?.getAttribute('data-cue-id') ===
        String(snapshot.cues[2]?.id),
      'Held creation did not select the new cue',
    );
    assert(
      snapshot.cues[2]?.startMs === 5000 &&
        snapshot.cues[2]?.endMs === 6250 &&
        document.activeElement === canvas &&
        !media.paused,
      'Wrong marked interval/focus/playback',
    );
    passed(
      'Held Space creates one source-clock interval on release, ignores repeat, and retains waveform focus',
    );
    key(editor, 'Escape');
    key(canvas, ' ');
    media.positionSeconds = 7;
    await settle();
    key(canvas, 'Escape');
    key(canvas, ' ', {}, 'keyup');
    await settle();
    assert(snapshot.cues.length === 3, 'Cancelled hold created cue');
    passed('Escape cancels a held timing gesture');
    key(canvas, ' ');
    window.dispatchEvent(new Event('blur'));
    media.positionSeconds = 8;
    await settle();
    key(canvas, ' ', {}, 'keyup');
    await settle();
    assert(snapshot.cues.length === 3, 'Blur created cue');
    passed('Window blur cancels held timing');
    // The marked interval is the accepted waveform selection, overlapping cues.
    function rightClickWaveform(seconds: number) {
      const bounds = canvas.getBoundingClientRect();
      const point = {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: bounds.left + (bounds.width * seconds) / 20,
        clientY: bounds.top + 35,
      };
      canvas.dispatchEvent(
        new PointerEvent('pointerdown', { ...point, isPrimary: true }),
      );
      canvas.dispatchEvent(new MouseEvent('contextmenu', point));
      canvas.dispatchEvent(
        new PointerEvent('pointerup', { ...point, isPrimary: true }),
      );
    }
    rightClickWaveform(5.5);
    await until(() => !!host.querySelector('.cue-menu[role=menu]'));
    assert(
      !!host.textContent?.includes('Create cue from selection'),
      'Selection menu missing creation',
    );
    button('Create cue from selection').click();
    await until(() => snapshot.cues.length === 4 && !editor.readOnly);
    assert(
      snapshot.cues[3]?.startMs === 5000 && snapshot.cues[3]?.endMs === 6250,
      'Selection range changed',
    );
    passed('Waveform selection context menu creates its exact interval');
    // Structural commands retain selected IDs. Start this single-target trial
    // with only the newly created cue selected, then right-click outside it.
    host.querySelector<HTMLButtonElement>('[data-cue-id="4"]')!.click();
    await until(
      () =>
        host.querySelectorAll('.cue-row[aria-pressed="true"]').length === 1 &&
        !!menuState?.enabled.includes('settings'),
    );
    const before = transport.filter(
      (k) => k === 'seek' || k === 'seekToCue',
    ).length;
    const row = host.querySelector<HTMLButtonElement>('.cue-row')!;
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 80,
        clientY: 200,
      }),
    );
    await until(() => !!host.querySelector('.cue-menu[role=menu]'));
    [...host.querySelectorAll<HTMLButtonElement>('.cue-menu [role=menuitem]')]
      .find((b) => b.textContent?.trim() === 'Delete cue')!
      .click();
    await until(
      () =>
        snapshot.cues.length === 3 &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      !snapshot.cues.some((c) => c.id === 1) &&
        transport.filter((k) => k === 'seek' || k === 'seekToCue').length ===
          before,
      'Wrong cue deleted / video sought',
    );
    passed('Row context deletion targets the clicked cue without seeking');
    canvas.focus();
    rightClickWaveform(5.5);
    await until(() => !!host.querySelector('.cue-menu[role=menu]'));
    assert(!!button('Edit cue text'), 'Existing cue menu missing');
    key(document.activeElement!, 'ArrowDown');
    key(document.activeElement!, 'Escape');
    await until(
      () =>
        !host.querySelector('.cue-menu[role=menu]') &&
        !!menuState?.enabled.includes('settings'),
    );
    assert(
      snapshot.cues.length === 3 && document.activeElement === canvas,
      'Menu cancellation mutated / failed focus',
    );
    passed(
      'Existing waveform cues expose actions; menu keyboard cancellation restores focus',
    );

    const anchor = host.querySelector<HTMLElement>(
      '[data-tooltip-action="splitCue"]',
    )!;
    const video = host.querySelector('.video-space')!.getBoundingClientRect();
    // At opposite edges only the anchor or only the rendered label crosses.
    const anchorHeight = anchor.getBoundingClientRect().height;
    for (const top of [video.top - anchorHeight - 2, video.bottom - 2]) {
      anchor.style.position = 'fixed';
      anchor.style.left = video.left + 12 + 'px';
      anchor.style.top = top + 'px';
      anchor.dispatchEvent(new PointerEvent('pointerenter'));
      await until(() => !!host.querySelector('[role=tooltip]') && occluded);
      anchor.dispatchEvent(new PointerEvent('pointerleave'));
      await until(() => !host.querySelector('[role=tooltip]') && !occluded);
    }
    anchor.style.removeProperty('position');
    anchor.style.removeProperty('left');
    anchor.style.removeProperty('top');
    const menuRow = host.querySelector<HTMLButtonElement>('[data-cue-id="4"]')!;
    const openMenu = (overlapping: boolean) => {
      menuRow.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: overlapping ? video.left + 8 : 12,
          clientY: overlapping ? video.top + 8 : innerHeight - 12,
        }),
      );
    };
    // Close before the hover delay expires: admission must have cancelled it.
    anchor.dispatchEvent(new PointerEvent('pointerenter'));
    openMenu(false);
    await until(() => !!host.querySelector('.cue-menu'));
    key(document.activeElement!, 'Escape');
    await until(() => !host.querySelector('.cue-menu'));
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert(
      !host.querySelector('[role=tooltip]'),
      'A retired hover must not reappear',
    );
    for (const overlapping of [true, false]) {
      if (!overlapping) {
        anchor.dispatchEvent(new PointerEvent('pointerenter'));
        await until(() => !!host.querySelector('[role=tooltip]'));
      }
      openMenu(overlapping);
      await until(
        () => !!host.querySelector('.cue-menu') && occluded === overlapping,
      );
      assert(
        !host.querySelector('[role=tooltip]'),
        'Opening a cue menu must retire the visible tooltip even away from video',
      );
      anchor.dispatchEvent(new PointerEvent('pointerenter'));
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert(
        !host.querySelector('[role=tooltip]'),
        'An open cue menu must block hover even away from video',
      );
      anchor.dispatchEvent(new PointerEvent('pointerleave'));
      await settle();
      assert(
        occluded === overlapping,
        'Tooltip dismissal preserves the menu overlap',
      );
      holdDelete = true;
      host
        .querySelector<HTMLButtonElement>(
          '.cue-menu [aria-label="Delete cue"]',
        )!
        .click();
      await until(() => !!releaseDelete);
      assert(
        !host.querySelector('.cue-menu') && occluded === overlapping,
        'Pending commit retains its menu geometry',
      );
      releaseDelete!();
      releaseDelete = undefined;
      holdDelete = false;
      await until(() => !occluded && !!menuState?.enabled.includes('settings'));
    }
    canvas.focus();

    const count = snapshot.cues.length;
    key(canvas, ' ');
    key(canvas, ' ', {}, 'keyup');
    await until(
      () =>
        media.paused &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      snapshot.cues.length === count && document.activeElement === canvas,
      'Tap created cue or lost timing focus',
    );
    passed(
      'Short Space pauses between source-clock samples without creating a cue',
    );
    key(canvas, ' ');
    await until(
      () =>
        !media.paused &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    key(canvas, ' ', { repeat: true });
    key(canvas, ' ', {}, 'keyup');
    await settle();
    assert(
      snapshot.cues.length === count && !media.paused,
      'Playback-start release created a cue or paused',
    );
    passed(
      'Space starts paused playback; its repeats and release cannot mark a cue',
    );
    for (const end of [9.25, 10.5]) {
      key(document.activeElement!, ' ');
      media.positionSeconds = end;
      await new Promise((resolve) => setTimeout(resolve, 450));
      key(document.activeElement!, ' ', {}, 'keyup');
      await until(
        () =>
          snapshot.cues.some((c) => c.endMs === end * 1000) &&
          !(!menuState || !menuState!.enabled.includes('settings')),
      );
      assert(
        document.activeElement === canvas && mode.checked && !media.paused,
        'Continuous timing lost mode/focus/playback',
      );
    }
    assert(
      snapshot.cues.length === count + 2,
      'Repeated holds did not create two cues',
    );
    passed(
      'Consecutive Space holds create separate cues without refocusing or leaving timing mode',
    );
    key(canvas, 'Enter');
    await until(() => document.activeElement === editor);
    const space = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    editor.dispatchEvent(space);
    key(editor, ' ', {}, 'keyup');
    await settle();
    assert(
      !space.defaultPrevented &&
        snapshot.cues.length === count + 2 &&
        !media.paused,
      'Explicit text editing intercepted a space',
    );
    key(editor, 'Escape');
    await until(() => document.activeElement === canvas);
    assert(
      document.activeElement === canvas,
      'Escape did not return to timing',
    );
    passed(
      'Enter explicitly edits text with ordinary spaces; Escape returns to continuous timing',
    );
    const pan = host.querySelector<HTMLCanvasElement>(
      '[aria-label="Timeline minimap"]',
    )!;
    const follow = [...host.querySelectorAll('label')]
      .find((l) => l.textContent?.trim() === 'Follow playhead')!
      .querySelector('input')!;
    media.positionSeconds = 18;
    await settle();
    assert(
      Number(pan.getAttribute('aria-valuenow')) === 0,
      'Follow must keep the current page',
    );
    key(canvas, ' ');
    media.positionSeconds = 19;
    await settle();
    assert(
      Number(pan.getAttribute('aria-valuenow')) === 0,
      'Follow moved before page exit',
    );
    media.positionSeconds = 21;
    await until(() => Number(pan.getAttribute('aria-valuenow')) === 18.5);
    await new Promise((resolve) => setTimeout(resolve, 450));
    key(canvas, ' ', {}, 'keyup');
    await until(
      () =>
        snapshot.cues.some((c) => c.startMs === 18000 && c.endMs === 21000) &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      follow.checked && document.activeElement === canvas && !media.paused,
      'Follow or timing focus lost',
    );
    passed(
      'Follow keeps the current page until exit and places the playhead one-eighth into the next page',
    );
    key(canvas, 'ArrowUp', { altKey: true });
    await until(() => document.activeElement === editor && !editor.readOnly);
    key(editor, 'Escape');
    await tick();
    let capture: number | null = null;
    canvas.setPointerCapture = (id) => {
      capture = id;
    };
    canvas.hasPointerCapture = (id) => capture === id;
    canvas.releasePointerCapture = () => {
      capture = null;
    };
    function clickInsideCue() {
      const rect = canvas.getBoundingClientRect();
      const start = Number(pan.getAttribute('aria-valuenow'));
      const point = {
        pointerId: 1,
        isPrimary: true,
        button: 0,
        bubbles: true,
        cancelable: true,
        clientX: rect.left + (rect.width * (19 - start)) / 20,
        clientY: rect.top + 40,
      };
      const release = new PointerEvent('pointerup', point);
      canvas.dispatchEvent(new PointerEvent('pointerdown', point));
      canvas.dispatchEvent(release);
      return start + ((release.clientX - rect.left) / rect.width) * 20;
    }
    const selectedBefore = host
      .querySelector('.cue-row.selected')
      ?.getAttribute('data-cue-id');
    const beforePoint = transport.length;
    clickInsideCue();
    await settle();
    assert(
      transport.length === beforePoint &&
        media.positionSeconds === 21 &&
        !media.paused &&
        host.querySelector('.cue-row.selected')?.getAttribute('data-cue-id') ===
          selectedBefore,
      'Running point placement must keep transport and the focused row',
    );
    passed(
      'A running waveform point moves the edit cursor and keeps the playback clock and row',
    );
    const lastRow = host.querySelector<HTMLButtonElement>(
      `[data-cue-id="${snapshot.cues.at(-1)!.id}"]`,
    )!;
    const activate = async () => {
      lastRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await until(
        () =>
          host.textContent!.includes('Range 18.000–21.000 s') &&
          !!menuState?.enabled.includes('settings'),
      );
    };
    await activate();
    const loop = button('Loop range');
    const beforeLoop = transportGeometry();
    loop.click();
    await until(
      () => media.loopActive && !!menuState?.enabled.includes('settings'),
    );
    const bounds = loops.at(-1);
    assert(
      bounds?.[0] === 18 && bounds[1] === 21,
      `Expected loop from 18 to 21 seconds, received ${JSON.stringify(bounds)}`,
    );
    const afterLoop = transportGeometry();
    assert(
      beforeLoop === afterLoop,
      `Loop moved a transport control: ${beforeLoop} to ${afterLoop}`,
    );
    media.positionSeconds = 19.25;
    await settle();
    button('Pause').click();
    await until(
      () =>
        media.runState === 'paused' &&
        !!menuState?.enabled.includes('settings'),
    );
    const beforePaused = transport.length;
    clickInsideCue();
    await settle();
    assert(
      media.positionSeconds === 19.25 &&
        media.loopActive &&
        media.paused &&
        host.querySelector('footer')?.textContent?.includes('Range ') ===
          true &&
        transport.length === beforePaused,
      'Paused loop point disturbed the resume clock',
    );
    button('Resume').click();
    await until(
      () => !media.paused && !!menuState?.enabled.includes('settings'),
    );
    assert(
      media.positionSeconds === 19.25 && media.loopActive,
      'Resume lost the paused loop',
    );
    passed(
      'A point during a paused loop keeps the editing range and preserves loop/resume position',
    );
    await activate();
    loop.click();
    await until(
      () => !media.loopActive && !!menuState?.enabled.includes('settings'),
    );
    loop.click();
    await until(
      () =>
        media.positionSeconds === 18 &&
        !!menuState?.enabled.includes('settings'),
    );
    const edge = host.querySelector<HTMLButtonElement>(
      '[aria-label^="Cue end boundary"]',
    )!;
    const editRevision = snapshot.revision;
    key(edge, 'ArrowRight', { shiftKey: true });
    await until(() => loops.at(-1)?.[1] === 21.1);
    assert(
      snapshot.revision === editRevision,
      'Preview committed before release',
    );
    key(edge, 'Escape');
    await until(
      () =>
        loops.at(-1)?.[1] === 21 &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      snapshot.revision === editRevision &&
        host.textContent?.includes('Range 18.000–21.000 s') === true,
      'Cancellation failed to restore range/history',
    );
    passed(
      'Timing preview updates enabled loop before commit; Escape restores range and loop',
    );
    key(edge, 'ArrowRight', { shiftKey: true });
    await until(() => loops.at(-1)?.[1] === 21.1);
    key(edge, 'ArrowRight', {}, 'keyup');
    await until(
      () =>
        snapshot.revision === editRevision + 1 &&
        !(!menuState || !menuState!.enabled.includes('settings')),
    );
    assert(
      host.textContent?.includes('Range 18.000–21.100 s') === true,
      'Committed range did not follow timing',
    );
    passed(
      'Boundary release commits one edit and keeps the live loop at accepted bounds',
    );
    button('Stop').click();
    await until(
      () =>
        media.runState === 'idle' &&
        !media.loopActive &&
        !!menuState?.enabled.includes('settings'),
    );
    assert(
      !menuState!.enabled.includes('stopPlayback') &&
        !menuState!.enabled.includes('clearLoop') &&
        menuState!.enabled.includes('play') &&
        button('Stop').disabled &&
        !button('Play').disabled,
      'Idle menu and toolbar must agree on Stop, Clear Loop and Pause / Resume',
    );
    const loopsBefore = loops.length;
    key(edge, 'ArrowRight');
    key(edge, 'ArrowRight', {}, 'keyup');
    await until(
      () =>
        snapshot.revision === editRevision + 2 &&
        !!menuState?.enabled.includes('settings'),
    );
    assert(loops.length === loopsBefore, 'Idle boundary edit restarted a run');
    passed('Stop ends the run; subsequent edge edits leave playback stopped');
    const firstRow = host.querySelector<HTMLButtonElement>('.cue-row')!;
    const prior = media.positionSeconds;
    firstRow.click();
    await until(
      () =>
        firstRow.classList.contains('selected') &&
        !!menuState?.enabled.includes('settings'),
    );
    assert(media.positionSeconds === prior, 'Focusing a list row sought media');
    passed('Single list click focuses a row without a transport seek');
    const target = clickInsideCue();
    await until(() => transport.at(-1) === 'previewPoint');
    const requested = media.positionSeconds;
    assert(
      Math.abs(requested - target) < 0.04 && media.paused,
      'Stopped click did not request a nearby preview',
    );
    button('Play').click();
    await until(
      () =>
        media.runState === 'running' &&
        !!menuState?.enabled.includes('settings'),
    );
    assert(
      media.positionSeconds === requested && !media.loopActive,
      'Play missed the edit cursor',
    );
    media.positionSeconds += 1;
    button('Stop').click();
    await until(
      () =>
        media.runState === 'idle' && !!menuState?.enabled.includes('settings'),
    );
    loop.click();
    await until(
      () => media.loopActive && !!menuState?.enabled.includes('settings'),
    );
    assert(
      media.positionSeconds === requested,
      'Stop moved the edit cursor or loop requires a range',
    );
    passed(
      'Idle point previews; Play and cursor-to-EOF Loop restart from that point across Stop',
    );
    heading.textContent = `PASS: all ${output.childElementCount} fast-editing checks`;
  } catch (error) {
    heading.textContent = `FAIL: ${String(error)}`;
  } finally {
    await unmount(app);
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    Reflect.deleteProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__');
    Reflect.deleteProperty(window, 'isTauri');
  }
}
if (preview) {
  if (params.has('videoFailures')) {
    media.runState = 'idle';
    media.paused = true;
  }
  host.addEventListener('playback-warning', (event) => {
    const detail = (
      event as CustomEvent<
        Pick<
          MediaStatus,
          'videoColorWarning' | 'subtitlePreviewError' | 'error'
        >
      >
    ).detail;
    media.videoColorWarning = detail.videoColorWarning;
    media.subtitlePreviewError = detail.subtitlePreviewError;
    media.error = detail.error;
  });
  host.addEventListener('playback-position', (event) => {
    media.positionSeconds = (event as CustomEvent<number>).detail;
  });
  heading.hidden = true;
  output.hidden = true;
  if (params.has('empty')) {
    media.loaded = false;
    media.runState = 'idle';
    media.available = !params.has('unavailable');
    snapshot = { ...snapshot, loaded: true, generation: 1 };
  } else {
    media.audioTrack = 1;
    media.audioTracks = [
      {
        id: 1,
        audioOrdinal: 0,
        title: params.has('unnamed') ? null : 'Français',
      },
      {
        id: 2,
        audioOrdinal: 1,
        title: params.has('unnamed') ? 'Audio 2' : '日本語',
      },
    ];
  }
  mount(App, { target: host });
} else void run();
