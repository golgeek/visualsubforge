import { mount, unmount, tick } from 'svelte';
import { isTauri } from '@tauri-apps/api/core';
import Harness from './Harness.svelte';
if (isTauri()) throw new Error('Browser fixture only');
let generation = 0;
let revision = 0;
let coverage:
  'pending' | 'quick' | 'quickEmpty' | 'quickUnsupported' | 'complete' =
  'pending';
let running = false;
let mode: 'keyframes' | 'visual' | null = null;
let scanning: 'keyframes' | 'visual' | null = null;
let cuts: number[] = [];
const starts: string[] = [];
const details: string[] = [];
const automatic: (boolean | undefined)[] = [];
let phase = 'candidates';
let progress = 0;
let cancelled = 0;
let note: { kind: 'rescanStopped' } | null = null;
let fail = false;
let delay = false;
let release: (() => void) | null = null;
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    async invoke(
      command: string,
      args: {
        position?: number;
        mode?: 'keyframes' | 'visual';
        generation?: number;
        detail?: string;
        automatic?: boolean;
      },
    ) {
      if (command === 'scenes_start') {
        if (delay)
          await new Promise<void>((r) => {
            release = r;
          });
        if (fail) throw new Error('Detector unavailable');
        note = null;
        starts.push(args.mode!);
        details.push(args.detail!);
        automatic.push(args.automatic);
        scanning = args.mode!;
        running = true;
        return ++generation;
      }
      if (command === 'scenes_cancel') {
        cancelled++;
        cuts = [1, 2];
        note = { kind: 'rescanStopped' };
        running = false;
        scanning = null;
        return ++generation;
      }
      if (command === 'scenes_view') {
        if (args.generation !== generation)
          throw new Error('Scene analysis was replaced');
        return {
          generation,
          snapshot: {
            session: 1,
            revision,
            analysisVersion: 2,
            coverage,
            videoStream: 0,
            identity: null,
          },
          olderScan: generation === 40 && !running,
          running,
          mode,
          scanning,
          phase,
          progress,
          partial: coverage !== 'complete',
          note,
          error: null,
          total: cuts.length,
          truncated: false,
          cuts,
          previous: mode === 'visual' && (args.position ?? 0) > 1 ? 1 : null,
          next: mode === 'visual' && (args.position ?? 0) < 2 ? 2 : null,
        };
      }
      throw new Error(command);
    },
  },
});
const host = document.querySelector('#test')!;
function button(text: string) {
  const b = [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text,
  );
  if (!b) throw new Error('Missing ' + text);
  return b;
}
async function until(check: () => boolean) {
  const end = performance.now() + 5000;
  await tick();
  while (!check()) {
    if (performance.now() > end) throw new Error('UI timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
}
function assert(ok: boolean, text: string) {
  if (!ok) throw new Error(text);
  const row = document.createElement('li');
  row.textContent = 'PASS: ' + text;
  document.querySelector('#checks')!.append(row);
}
async function run() {
  const app = mount(Harness, { target: host });
  try {
    await tick();
    await new Promise((r) => setTimeout(r, 200));
    await until(() => starts.length === 1);
    assert(
      starts[0] === 'visual' &&
        details[0] === 'standard' &&
        automatic[0] === true,
      'Opening media requests reuse of a matching completed visual scan',
    );
    mode = 'visual';
    phase = 'full';
    for (const [source, label] of [
      ['quickUnsupported', 'Quick analysis unsupported'],
      ['quickEmpty', 'Quick found no cuts'],
    ] as const) {
      coverage = source;
      ++revision;
      await until(() => !!host.textContent?.includes(label));
      assert(
        host.textContent!.includes('0 scene changes'),
        label + ' reports its own empty coverage',
      );
    }
    coverage = 'complete';
    ++revision;
    running = false;
    await until(
      () =>
        !!host
          .querySelector('[role=status]')
          ?.textContent?.includes('Completed Standard scan · 0 scene changes'),
    );
    running = true;
    mode = 'visual';
    cuts = [1];
    coverage = 'quick';
    ++revision;
    phase = 'full';
    progress = 0.42;
    await until(() => !!host.textContent?.includes('Full scan 42%'));
    assert(
      host.querySelector('#cuts')?.textContent === '[]' &&
        !host.querySelector<HTMLInputElement>('input')!.checked,
      'Automatic scan preserves hidden scene preference',
    );
    host.querySelector<HTMLInputElement>('input')!.click();
    await tick();
    assert(
      host.querySelector('progress')?.value === 0.42 &&
        host.querySelector('#cuts')?.textContent === '[1]',
      'Full scan shows progress alongside the finalized Quick cuts',
    );
    const quickKey = host.querySelector('#quality-key')!.textContent;
    progress = 0.6;
    await until(() => !!host.textContent?.includes('Full scan 60%'));
    assert(
      host.querySelector('#quality-key')!.textContent === quickKey &&
        host.textContent!.includes('Quick results'),
      'Quick review context survives progress ticks',
    );
    coverage = 'complete';
    ++revision;
    running = false;
    mode = 'visual';
    scanning = null;
    cuts = [1, 2];
    await until(
      () =>
        host.querySelector('#running')?.textContent === 'false' &&
        host.querySelector('#cuts')?.textContent === '[1,2]',
    );
    assert(
      host.querySelector('#cuts')?.textContent === '[1,2]',
      'Completed cuts reach waveform overlay',
    );
    await until(
      () =>
        host.querySelector('#overview')?.textContent === '[1,2]' &&
        host.querySelector('#incomplete')?.textContent === 'false',
    );
    assert(
      true,
      'Completed visual scan supplies an independent whole-file minimap projection',
    );
    host.querySelector<HTMLInputElement>('input')!.click();
    await tick();
    assert(
      host.querySelector('#cuts')?.textContent === '[]',
      'Visibility toggle hides scene overlay',
    );
    host
      .querySelector<HTMLButtonElement>('[aria-label="Next scene change"]')!
      .click();
    await until(() => host.querySelector('#position')?.textContent === '2');
    await until(
      () =>
        !host.querySelector<HTMLButtonElement>(
          '[aria-label="Previous scene change"]',
        )!.disabled,
    );
    host
      .querySelector<HTMLButtonElement>('[aria-label="Previous scene change"]')!
      .click();
    await tick();
    assert(
      host.querySelector('#position')?.textContent === '1',
      'Scene navigation seeks to neighboring cut',
    );
    host.querySelector<HTMLInputElement>('input')!.click();
    await tick();
    const baseline = host.querySelector('#quality-key')!.textContent;
    button('Rescan scenes').click();
    await until(() => !!host.textContent?.includes('Full scan'));
    assert(
      automatic.at(-1) === false &&
        host.querySelector('#cuts')?.textContent === '[1,2]',
      'Rescan bypasses the cache and keeps completed scene changes visible',
    );
    assert(
      host.querySelector('#quality-key')!.textContent === baseline &&
        host.textContent!.includes('Completed Standard scan'),
      'Rescan keeps the completed evidence identity',
    );
    button('Cancel scan').click();
    await until(
      () =>
        host.querySelector('#running')?.textContent === 'false' &&
        host.querySelector('#cuts')?.textContent === '[1,2]',
    );
    await until(
      () =>
        !!host
          .querySelector('[role=status]')
          ?.textContent?.includes('showing the previous scan'),
    );
    assert(
      cancelled === 1 && host.querySelector('#cuts')?.textContent === '[1,2]',
      'Cancellation preserves completed results',
    );
    await new Promise((r) => setTimeout(r, 300));
    assert(starts.length === 2, 'Cancel does not restart automatic analysis');
    fail = true;
    button('Rescan scenes').click();
    await until(
      () => !!host.textContent?.includes('Cannot start the scene scan.'),
    );
    assert(
      host
        .querySelector('[role=status]')
        ?.getAttribute('title')
        ?.includes('Detector unavailable') === true,
      'Keep the detector diagnostic on hover',
    );
    assert(
      !button('Rescan scenes').disabled &&
        host.querySelector('#cuts')?.textContent === '[1,2]',
      'Failure keeps markers and remains retryable',
    );
    fail = false;
    button('Rescan scenes').click();
    await until(() => !!host.textContent?.includes('Full scan'));
    running = false;
    mode = 'visual';
    scanning = null;
    cuts = [3];
    ++revision;
    await until(() => host.querySelector('#cuts')?.textContent === '[3]');
    assert(
      host.querySelector('#cuts')?.textContent === '[3]',
      'Completed rescan replaces scene changes',
    );
    mode = 'keyframes';
    cuts = [1, 2];
    await until(() => host.querySelector('#cuts')?.textContent === '[]');
    assert(
      host.querySelector<HTMLButtonElement>('[aria-label="Next scene change"]')!
        .disabled,
      'Legacy keyframes never become overlay, snapping or navigation targets',
    );
    generation = 40;
    mode = 'visual';
    cuts = [4];
    button('Restore scenes').click();
    await until(() => host.querySelector('#cuts')?.textContent === '[4]');
    assert(
      !!host.textContent?.includes('Older scan'),
      'Restored older scan supplies usable cached scene changes',
    );
    const detailSelect = host.querySelector<HTMLSelectElement>(
      '[aria-label="Scene scan detail"]',
    )!;
    detailSelect.value = 'reduced';
    detailSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    button('Rescan').click();
    await until(() => generation === 41);
    assert(
      details.at(-1) === 'reduced',
      'Reduced detail reaches the typed scan command',
    );
    running = false;
    scanning = null;
    cuts = [5];
    await until(() => host.querySelector('#cuts')?.textContent === '[5]');
    await new Promise((r) => setTimeout(r, 350));
    assert(
      host.querySelector('#cuts')?.textContent === '[5]' &&
        !host.textContent?.includes('Older scan') &&
        !host.textContent?.includes('Scene analysis was replaced'),
      'Media status polling cannot rewind a rescan to the restored generation',
    );
    delay = true;
    button('Rescan scenes').click();
    await until(() => release !== null);
    const oldRelease = release!;
    delay = false;
    mode = null;
    cuts = [];
    button('Replace media').click();
    await tick();
    oldRelease();
    await new Promise((r) => setTimeout(r, 250));
    assert(
      host.querySelector('#cuts')?.textContent === '[]',
      'Replacement clears previous media markers',
    );
    host.querySelectorAll<HTMLInputElement>('input')[1]!.click();
    await tick();
    const beforeOpen = starts.length;
    button('Replace media').click();
    await new Promise((r) => setTimeout(r, 300));
    assert(
      starts.length === beforeOpen,
      'Automatic scanning can be disabled for newly opened media',
    );
    button('Rescan scenes').click();
    await until(() => starts.length === beforeOpen + 1);
    assert(
      automatic.at(-1) === false,
      'Manual scan requests fresh detection with automatic scanning disabled',
    );
    document.querySelector('#result')!.textContent =
      `PASS: all ${document.querySelector('#checks')!.children.length} scene checks`;
  } catch (e) {
    document.querySelector('#result')!.textContent = 'FAIL: ' + String(e);
  } finally {
    await unmount(app);
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
  }
}
void run();
