import { TimingTickets } from '../timing-tickets';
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
  type BatchTimingRequest,
  type ReviewSelection,
  type BatchTimingView,
} from '../../../src/lib/client';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import {
  timingFixView,
  batchTimingView as sample,
} from '../ipc-contract-samples';
const tickets = new TimingTickets();
const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector<HTMLElement>('#result')!;
const output = document.querySelector<HTMLElement>('#checks')!;
const language = new URLSearchParams(location.search).get('language');
if (language) {
  heading.hidden = true;
  output.hidden = true;
}
const pagedCueCount =
  new URLSearchParams(location.search).get('cues') === '250' ? 250 : 104;
let doc = {
  ...emptyDocument,
  loaded: true,
  generation: 1,
  revision: 0,
  path: '/fixture.srt',
  cues: Array.from(
    { length: location.search.includes('paged') ? pagedCueCount : 6 },
    (_, i) => ({
      id: i + 1,
      startMs: 1000 + i * 2000,
      endMs: 2000 + i * 2000,
      text: `Cue ${i + 1} {\\k20}é😀`,
    }),
  ),
};
let before = structuredClone(doc),
  after = structuredClone(doc);
let view: BatchTimingView = structuredClone(sample);
let fixId = 1000;
let preparingFix = false;
let fixRevision = 0;
let request: BatchTimingRequest | null = null;
let failEdit = false,
  failAccept = false;
let positionSeconds = 5.015;
let mediaSession = emptyStatus.session;
let starts = 0,
  accepts = 0;
let releaseStart: ((id: number) => void) | null = null;
let holdStart = false;
const cancelled: number[] = [];
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const row = document.createElement('li');
  row.textContent = `PASS: ${message}`;
  output.append(row);
}
function button(text: string) {
  const b = [
    ...host.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find((b) => b.textContent?.trim() === text);
  if (!b) throw new Error(`Missing ${text}`);
  return b;
}
function field(label: string) {
  const f = host.querySelector<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >(`[aria-label="${label}"]`);
  if (!f) throw new Error(`Missing ${label}`);
  return f;
}
function input(label: string, value: string) {
  const f = field(label);
  f.value = value;
  f.dispatchEvent(
    new Event(f instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  );
}
function row(id: number) {
  const r = host.querySelector<HTMLButtonElement>(`[data-cue-id="${id}"]`);
  if (!r) throw new Error(`Missing cue ${id}`);
  return r;
}
const selected = () =>
  [
    ...host.querySelectorAll<HTMLButtonElement>(
      '.cue-row[aria-pressed="true"]',
    ),
  ].map((r) => Number(r.dataset.cueId));
async function until(check: () => boolean) {
  await tick();
  const end = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
}
const toggleModifier: MouseEventInit = navigator.platform.startsWith('Mac')
  ? { metaKey: true }
  : { ctrlKey: true };
async function clickCue(id: number, modifiers: MouseEventInit = {}) {
  await until(() => row(id).getAttribute('aria-disabled') === 'false');
  row(id).dispatchEvent(
    new MouseEvent('click', { bubbles: true, ...modifiers }),
  );
  await until(() => row(id).getAttribute('aria-disabled') === 'false');
}
async function open() {
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  await chooseCommand(host, 'shiftCues');
  await until(() => !!host.querySelector('dialog.timing-review[open]'));
}
function applyButton() {
  return host.querySelector<HTMLButtonElement>('.timing-review .apply')!;
}
async function preview() {
  await until(() => !!applyButton() && !applyButton().disabled);
}

Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    invoke: async (
      command: string,
      args: {
        action?: DocumentAction;
        id?: number;
        session?: number;
        revision?: number;
        signal?: 'finished' | 'released';
        offset?: number;
        limit?: number;
        cueId?: number;
        request?: BatchTimingRequest;
        selection?: ReviewSelection;
        previewIds?: number[];
      },
    ) => {
      switch (command) {
        case 'timing_proposal_watch':
          // Finished workers still own their review until a separate release.
          return tickets.register(
            args.signal === 'finished' ? -args.id! : args.id!,
          );
        case 'timing_slot_wait':
          return tickets.wait(args.id!);
        case 'timing_slot_cancel_wait':
          return tickets.withdraw(args.id!);
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
        case 'update_menu':
          return;
        case 'preferences_get':
          return {
            ...structuredClone(defaultPreferences),
            ...(language && {
              appearance: {
                ...defaultPreferences.appearance,
                uiLanguage: language,
              },
              automaticUpdates: false,
            }),
          };
        case 'recovery_status':
          return { entries: [], error: null };
        case 'media_action': {
          const action = args.action as MediaAction;
          if (action.kind === 'seek') positionSeconds = action.seconds;
          return {
            ...emptyStatus,
            loaded: true,
            session: mediaSession,
            paused: true,
            positionSeconds,
          };
        }
        case 'quality_read':
          return emptyQuality(args);
        case 'quality_cancel':
          return null;
        case 'choose_file':
          return null;
        case 'cue_group_actions':
          return {
            mergeRun: {
              problem: { kind: 'nonAdjacent', first: 1, second: 10 },
              detail: 'Nonadjacent cues',
            },
            mergeAsDialog: {
              problem: { kind: 'nonAdjacent', first: 1, second: 10 },
              detail: 'Nonadjacent cues',
            },
            deleteMany: null,
          };
        case 'cue_split_midpoint': {
          const cue = doc.cues.find((c) => c.id === args.cueId)!;
          return (cue.startMs + cue.endMs) / 2;
        }
        case 'timing_fix_start':
          preparingFix = true;
          assert(
            args.revision === doc.revision,
            'Fix requested a stale revision',
          );
          fixRevision = args.revision!;
          host.dataset.fixRevision = String(fixRevision);
          return ++fixId;
        case 'timing_fix_view':
          host.dataset.fixPhase = preparingFix ? 'preparing' : 'reviewing';
          return {
            ...structuredClone(timingFixView),
            id: fixId,
            phase: host.dataset.fixPhase,
            key: { ...timingFixView.key, revision: fixRevision },
          };
        case 'timing_fix_cancel':
          host.dataset.cancelledFix = String(args.id);
          return;
        case 'batch_timing_start': {
          if (host.dataset.timingRefusal)
            throw {
              kind: host.dataset.timingRefusal,
              message: 'Shift diagnostic',
            };
          if (preparingFix) {
            host.dataset.shiftWaiting = 'true';
            throw { kind: 'workerBusy', message: 'Fix worker is draining' };
          }
          request = structuredClone(args.request!);
          host.dataset.starts = String(++starts);
          host.dataset.startSession = String(args.session);
          host.dataset.lastRequest = JSON.stringify(request);
          const scope = request.scope;
          const cues = doc.cues.filter(
            (c) =>
              scope.kind === 'all' ||
              (scope.kind === 'selected' && scope.cueIds.includes(c.id)) ||
              (scope.kind === 'following' && c.id >= scope.cueId) ||
              (scope.kind === 'atOrAfter' && c.startMs >= scope.positionMs),
          );
          const delta =
            request.change.kind === 'shift'
              ? request.change.amountMs * (request.change.earlier ? -1 : 1)
              : request.change.playheadMs -
                Math.min(...cues.map((c) => c.startMs));
          view = {
            ...sample,
            id: starts,
            key: {
              ...sample.key,
              generation: doc.generation,
              revision: doc.revision,
            },
            total: cues.length,
            changed: cues.length,
            offsetMs: String(delta),
            alignedMs:
              request.change.kind === 'align'
                ? request.change.playheadMs
                : null,
            rows: cues.map((c) => ({
              cueId: String(c.id),
              selected: !args.selection?.excluded.includes(c.id),
              cueIndex: c.id - 1,
              oldStartMs: c.startMs,
              oldEndMs: c.endMs,
              newStartMs: c.startMs + delta,
              newEndMs: c.endMs + delta,
            })),
          };
          view.changed = view.rows.filter((row) => row.selected).length;
          return holdStart
            ? new Promise<number>((r) => {
                releaseStart = r;
              })
            : starts;
        }
        case 'batch_timing_view':
          host.dataset.timingReads = String(
            Number(host.dataset.timingReads ?? 0) + 1,
          );
          if (!args.previewIds && host.dataset.holdPage === 'true')
            await new Promise<void>((resolve) =>
              host.addEventListener('release-page', () => resolve(), {
                once: true,
              }),
            );
          return {
            ...structuredClone(view),
            ...(host.dataset.linked
              ? { selectionError: 'Coupled changes' }
              : {}),
            offset: args.offset ?? 0,
            rows: view.rows
              .filter(
                (row) =>
                  !args.previewIds ||
                  args.previewIds.includes(Number(row.cueId)),
              )
              .slice(
                args.offset ?? 0,
                (args.offset ?? 0) + (args.limit ?? 100),
              ),
          };
        case 'batch_timing_cancel':
          cancelled.push(args.id!);
          host.dataset.cancelled = String(args.id);
          if (view.id === args.id) view = { ...view, phase: 'cancelled' };
          return;
        case 'batch_timing_accept': {
          if (host.dataset.failShift) throw new Error('Shift failed');
          if (failAccept) throw new Error('Subtitles changed; preview again');
          accepts++;
          before = structuredClone(doc);
          doc = {
            ...doc,
            revision: doc.revision + 1,
            dirty: true,
            canUndo: true,
            canRedo: false,
            cues: doc.cues.map((c) => {
              const r = view.rows.find(
                (r) => r.selected && r.cueId === String(c.id),
              );
              return r ? { ...c, startMs: r.newStartMs, endMs: r.newEndMs } : c;
            }),
          };
          host.dataset.acceptedStarts = JSON.stringify(
            doc.cues.map((c) => c.startMs),
          );
          after = structuredClone(doc);
          return structuredClone(doc);
        }
        case 'document_action': {
          const a = args.action!;
          if (a.kind === 'edit') {
            if (failEdit) throw new Error('Invalid cue draft');
            doc = {
              ...doc,
              revision: doc.revision + 1,
              cues: doc.cues.map((c) =>
                c.id === a.cueId
                  ? { ...c, startMs: a.startMs, endMs: a.endMs, text: a.text }
                  : c,
              ),
            };
          } else if (a.kind === 'undo')
            doc = { ...before, revision: doc.revision + 1, canRedo: true };
          else if (a.kind === 'redo')
            doc = { ...after, revision: doc.revision + 1 };
          else assert(a.kind === 'status', `Unexpected action ${a.kind}`);
          return structuredClone(doc);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
if (location.search.includes('first-open')) {
  // Deliver an external owner's replacement through the normal status reconciliation.
  const command = DocumentSession.prototype.command;
  DocumentSession.prototype.command = function (action, options) {
    DocumentSession.prototype.command = command;
    host.addEventListener('replace-document', () => {
      doc = { ...doc, generation: doc.generation + 1 };
      void this.command({ kind: 'status' });
    });
    return command.call(this, action, options);
  };
}
const app = mount(App, { target: host });
async function run() {
  try {
    await until(() => host.querySelectorAll('.cue-row').length === 6);
    await clickCue(2);
    await clickCue(4, { shiftKey: true });
    assert(
      JSON.stringify(selected()) === '[2,3,4]',
      'Shift click did not select contiguous range',
    );
    await clickCue(6, toggleModifier);
    assert(
      JSON.stringify(selected()) === '[2,3,4,6]',
      'Toggle did not add disjoint cue',
    );
    await clickCue(3, toggleModifier);
    assert(
      JSON.stringify(selected()) === '[2,4,6]',
      'Selection toggle did not remove cue',
    );
    passed('Mouse ranges and Ctrl/Cmd disjoint selection share stable cue IDs');

    // Focus within the disjoint group keeps its membership and range anchor.
    // Start this independent keyboard range from a fresh single selection.
    await clickCue(1);
    await clickCue(2);
    row(2).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        shiftKey: true,
        bubbles: true,
      }),
    );
    await until(() => JSON.stringify(selected()) === '[2,3]');
    await until(() => document.activeElement === row(3));
    row(3).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await until(() => document.activeElement === row(4));
    assert(
      JSON.stringify(selected()) === '[2,3]',
      'Ctrl arrow changed membership',
    );
    row(4).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await until(() => JSON.stringify(selected()) === '[2,3,4]');
    row(4).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true }),
    );
    await until(() => selected().length === 6);
    passed('Keyboard range, focus-only movement, toggle and Select All work');

    input('Subtitle text', 'unapplied');
    failEdit = true;
    await clickCue(1);
    assert(
      selected().length === 6 && field('Subtitle text').value === 'unapplied',
      'Failed draft application changed selection',
    );
    await open();
    assert(
      applyButton().disabled && starts === 0,
      'Draft did not protect preview',
    );
    button('Close').click();
    await until(() => !applyButton() && !button('Discard draft').disabled);
    button('Discard draft').click();
    await until(() => field('Subtitle text').value !== 'unapplied');
    failEdit = false;
    await open();
    await preview();
    assert(
      request?.scope.kind === 'selected' && request.scope.cueIds.length === 6,
      'Selection not captured in proposal',
    );
    assert(
      host.querySelectorAll('.change').length === 6 && !doc.dirty,
      'Preview changed document or missing review',
    );
    input('Shift offset in milliseconds', '200');
    await tick();
    assert(applyButton().disabled, 'Changed offset retained acceptance');
    await preview();
    failAccept = true;
    applyButton().click();
    await until(
      () =>
        host
          .querySelector('.timing-review [role="alert"]')
          ?.textContent?.includes('Timings unconfirmed.') ?? false,
    );
    assert(
      accepts === 0 && selected().length === 6,
      'Rejected acceptance mutated state',
    );
    failAccept = false;
    button('Retry preview').click();
    await preview();
    applyButton().click();
    await until(() => accepts === 1);
    await until(() => !applyButton());
    assert(
      doc.cues[0]!.startMs === 1200 && accepts === 1 && selected().length === 6,
      'Batch not reconciled with selection',
    );
    await until(() => !button('Undo').disabled);
    button('Undo').click();
    await until(() => doc.cues[0]!.startMs === 1000);
    assert(selected().length === 6, 'Undo discarded selection');
    await until(() => !button('Redo').disabled);
    button('Redo').click();
    await until(() => doc.cues[0]!.startMs === 1200);
    passed(
      'Draft/error guards, immutable review, one-step history and selection reconciliation',
    );

    // All six are still members after Undo/Redo. Deselect cue 2 so its
    // next unmodified click explicitly starts a new group.
    await clickCue(2, toggleModifier);
    await clickCue(2);
    await clickCue(4, toggleModifier);
    positionSeconds = 6.5;
    await until(
      () =>
        host.querySelector('.transport output')?.textContent?.trim() ===
        '00:00:06,500',
    );
    await open();
    const capturedPosition = positionSeconds;
    input('Review scope', 'following');
    await preview();
    assert(
      request?.scope.kind === 'selected' &&
        request.scope.cueIds.join(',') === '4,5,6',
      'Following scope not based on current cue',
    );
    input('Review scope', 'playhead');
    await preview();
    assert(
      request?.scope.kind === 'selected' &&
        request.scope.cueIds.join(',') === '4,5,6',
      'Temporal scope did not capture paused playhead',
    );
    const capturedScope = JSON.stringify(request?.scope);
    positionSeconds = 5.015;
    await until(
      () =>
        host.querySelector('.transport output')?.textContent?.trim() ===
        '00:00:05,015',
    );
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert(
      JSON.stringify(request?.scope) === capturedScope,
      'Captured temporal scope chased later playback',
    );
    input('Review scope', 'selected');
    input('Batch operation', 'align');
    await preview();
    const expectedOffset =
      Math.round(capturedPosition * 1000) - doc.cues[1]!.startMs;
    const prefix = expectedOffset > 0 ? '+' : '';
    assert(
      request?.change.kind === 'align' &&
        request.change.playheadMs === Math.round(capturedPosition * 1000) &&
        host
          .querySelector('dialog [role="status"]')
          ?.textContent?.includes(`(${prefix}${expectedOffset} ms)`),
      'Default alignment lost its launch-time target or signed offset',
    );

    button('Capture paused playhead').click();
    await tick();
    assert(applyButton().disabled, 'Changed operation retained acceptance');
    await preview();
    assert(
      request?.change.kind === 'align' &&
        request.change.playheadMs === 5015 &&
        request.scope.kind === 'selected' &&
        request.scope.cueIds.length === 2,
      'Alignment lost captured playhead or disjoint selection',
    );
    button('Close').click();
    await until(() => !applyButton());
    passed(
      'Following rows and playhead alignment capture explicit scope and displayed target',
    );

    holdStart = true;
    await open();
    await until(() => releaseStart !== null);
    button('Close').click();
    await until(() => !applyButton());
    releaseStart!(starts);
    await until(() => cancelled.includes(starts));
    assert(accepts === 1, 'Closed dialog accepted a late start');
    passed('Closing during delayed admission cancels the late proposal');
    heading.textContent = `PASS: all ${output.children.length} batch timing checks`;
  } catch (e) {
    heading.textContent = `FAIL: starts=${starts} accepts=${accepts} ${e instanceof Error ? `${e.message} ${e.stack}` : String(e)}`;
  } finally {
    await unmount(app);
  }
}
if (
  location.search.includes('first-open') ||
  location.search.includes('paged')
) {
  host.addEventListener('open-shift', () => void open());
  host.addEventListener('open-fix', () => void chooseCommand(host, 'fixGaps'));
  host.addEventListener('finish-fix', () => {
    preparingFix = false;
    tickets.release(-fixId);
  });
  host.addEventListener('replace-media', () => ++mediaSession);
} else if (location.search.includes('idle')) {
  void open().then(() => input('Shift offset in milliseconds', '200'));
} else void run();
