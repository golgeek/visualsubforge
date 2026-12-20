import { backToFindings } from './back-to-findings';
import { shortcutPreset } from '../../../src/lib/workspace/shortcut-settings';
import { checkOptIn, timingSnapshot } from '../provisional-scenes';
import { checkRefreshInputs } from './refresh-inputs.svelte';
import { batchTimingStart } from '../../../src/lib/client';
import { formatTime } from '../../../src/lib/timeline/timeline';
import { TimingFixSession } from '../../../src/lib/timing/timing-fix-session.svelte';
import { TimingTickets } from '../timing-tickets';
import episode from './timing-episode.json';
import { emptyQuality } from '../empty-quality';
import { chooseCommand } from '../command-discovery';
import { mount, unmount, tick } from 'svelte';
import App from '../../../src/App.svelte';
import {
  emptyDocument,
  emptyStatus,
  defaultPreferences,
  type DocumentSnapshot,
  type DocumentAction,
  type TimingFixView,
  type TimingFixInput,
  type ReviewSelection,
} from '../../../src/lib/client';
import {
  statisticsView as stats,
  timingFixView as sample,
} from '../ipc-contract-samples';
import { lifecycle } from './lifecycle';
const language = new URLSearchParams(location.search).get('language');
const issueBackTrial = new URLSearchParams(location.search).has('issueBack');
const promotionTrial = new URLSearchParams(location.search).has('promotion');
const activityTrial = new URLSearchParams(location.search).has('activity');
const episodeTrial = new URLSearchParams(location.search).has('episode');
const incompleteTrial = new URLSearchParams(location.search).has('incomplete');
const policyTrial = new URLSearchParams(location.search).has('policy');
const tickets = new TimingTickets();
const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector('#result')!;
const output = document.querySelector('#checks')!;
let doc: DocumentSnapshot = {
  ...emptyDocument,
  loaded: true,
  generation: sample.key.generation,
  revision: sample.key.revision,
  path: '/fixture.srt',
  cues: [
    { id: 1, startMs: 1000, endMs: 3000, text: '{\\i1}First é 😀' },
    { id: 2, startMs: 4050, endMs: 6050, text: 'Second' },
    { id: 3, startMs: 8000, endMs: 10000, text: '{\\k20}Timed' },
  ],
};
if (episodeTrial) doc.cues = structuredClone(episode.cues);
const navDelay = new URLSearchParams(location.search).get('navigation');
const scrollTrial = new URLSearchParams(location.search).has('scroll');
if (navDelay !== null || scrollTrial)
  doc.cues = Array.from({ length: 160 }, (_, i) => ({
    id: i + 1,
    startMs: i * 2000,
    endMs: i * 2000 + 1500,
    text: 'Cue ' + (i + 1),
  }));
const original = structuredClone(doc);
let statisticsRevision = doc.revision;
let activeScope: number[] | null = null;
let view: TimingFixView = structuredClone(sample);
let before = structuredClone(doc);
let accepts = 0,
  starts = 0,
  edits = 0;
let failApply = false,
  failAccept = false;
let heldStart: Promise<number> | null = null;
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
async function until(check: () => boolean) {
  await tick();
  const end = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
}
// Explicitly deliver a same-page read in the scroll/race regressions. A ready
// production dock no longer initiates this request on an idle timer.
if (scrollTrial) {
  host.addEventListener('replace-with-shift', () => {
    void batchTimingStart(1, doc, {
      scope: { kind: 'all' },
      change: { kind: 'shift', earlier: false, amountMs: 125 },
    });
  });
  let readPage: (() => Promise<void>) | undefined;
  const start = TimingFixSession.prototype.start;
  TimingFixSession.prototype.start = function () {
    readPage = () => this.poll();
    return start.call(this);
  };
  host.addEventListener('read-timing-page', () => void readPage?.());
}
async function holdTimingReply(key: string) {
  if (host.dataset.holdReply !== key) return;
  host.dataset.heldReply = key;
  await new Promise<void>((resolve) =>
    host.addEventListener('release-timing-reply', () => resolve(), {
      once: true,
    }),
  );
  delete host.dataset.holdReply;
  delete host.dataset.heldReply;
}
function type(text: string) {
  const input = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Subtitle text"]',
  )!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
async function showCoverage(coverage: TimingFixView['coverage']) {
  button('Close').click();
  await until(() => !host.querySelector('[aria-label="Live timing review"]'));
  view = {
    ...view,
    coverage,
    sceneSnapshot: timingSnapshot(coverage),
  };
  await open();
  await until(() => !!host.querySelector('.change'));
}
async function open() {
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  await chooseCommand(host, 'snapShots');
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
        options?: TimingFixInput['options'];
        input?: TimingFixInput;
        section?: 'changes' | 'manual';
        id?: number;
        offset?: number;
        limit?: number;
        selection?: ReviewSelection;
        previewIds?: number[];
        acknowledgeNoMedia?: boolean;
      },
    ) => {
      switch (command) {
        case 'timing_proposal_watch':
          return tickets.register(args.id!);
        case 'timing_slot_wait':
          await tickets.wait(args.id!);
          await holdTimingReply('owner-wake');
          return;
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
            ...(language
              ? {
                  appearance: {
                    ...defaultPreferences.appearance,
                    uiLanguage: language,
                  },
                  automaticUpdates: false,
                }
              : {}),
            shortcuts: new URLSearchParams(location.search).has('singleKey')
              ? shortcutPreset('vsfDefault')
              : defaultPreferences.shortcuts,
            timingRepair:
              JSON.parse(
                localStorage.getItem('test-timing-options') ?? 'null',
              ) ?? defaultPreferences.timingRepair,
          };
        case 'timing_repair_options_save':
          if (sessionStorage.getItem('fail-policy')) {
            sessionStorage.setItem(
              'failed-policy-writes',
              String(
                Number(sessionStorage.getItem('failed-policy-writes')) + 1,
              ),
            );
            throw new Error('Injected preference write failure');
          }
          localStorage.setItem(
            'test-timing-options',
            JSON.stringify(args.options),
          );
          return;

        case 'recovery_status':
          return { entries: [], error: null };
        case 'media_action':
          if (activityTrial || navDelay !== null) {
            const action = args.action as { kind: string };
            if (action.kind === 'seek' || action.kind === 'previewPoint') {
              host.dataset.seeks = String(Number(host.dataset.seeks ?? 0) + 1);
              host.dataset.seek = 'pending';
              await new Promise((resolve) =>
                setTimeout(resolve, Number(navDelay ?? host.dataset.delay)),
              );
              host.dataset.seek = 'done';
            }
            if (action.kind === 'status' && host.dataset.sample)
              host.dataset.observed = host.dataset.sample;
            return {
              ...emptyStatus,
              available: true,
              loaded: true,
              paused: host.dataset.paused !== 'false',
              runState: host.dataset.paused === 'false' ? 'running' : 'idle',
              session: 1,
              positionSeconds: Number(host.dataset.position ?? 0),
              durationSeconds: 340,
              videoColorWarning: host.dataset.colorWarning ?? null,
            };
          }
          return structuredClone(emptyStatus);
        case 'statistics_start':
          statisticsRevision = doc.revision;
          return 1;
        case 'statistics_view':
          return {
            ...structuredClone(stats),
            key: {
              ...stats.key,
              generation: doc.generation,
              revision: statisticsRevision,
            },
            phase: 'ready',
            session: 1,
            findings: [{ ...stats.findings[0], cueId: '8', cueIndex: 7 }],
          };
        case 'statistics_cancel':
          return;
        case 'batch_timing_start':
          tickets.release(view.id);
          return ++starts;
        case 'timing_fix_start': {
          starts++;
          if (host.dataset.timingRefusal)
            throw {
              kind: host.dataset.timingRefusal,
              message: 'Timing diagnostic',
            };
          if (host.dataset.nextStartError) {
            const error = JSON.parse(host.dataset.nextStartError);
            delete host.dataset.nextStartError;
            throw error;
          }
          if (host.dataset.failStart)
            throw new Error('Injected preview failure');
          await holdTimingReply('start');
          if (host.dataset.startDelay)
            await new Promise((resolve) =>
              setTimeout(resolve, Number(host.dataset.startDelay)),
            );
          if (promotionTrial) {
            view.coverage = host.dataset.promoted ? 'checked' : 'partial';
            view.sceneSnapshot = timingSnapshot(view.coverage);
            host.dataset.starts = String(starts);
          }
          const input = args.input!;
          if (promotionTrial) {
            host.dataset.clicks = JSON.stringify(input.toggled ?? []);
            if (input.toggled?.length) {
              host.dataset.clickCoverage = input.toggledAgainst?.coverage;
              if (host.dataset.rejectClicks === 'admission')
                throw {
                  kind: 'selectionEvidenceChanged',
                  message: 'Scene evidence changed.',
                  waitId: null,
                };
              if (host.dataset.rejectClicks === 'view') {
                view = {
                  ...view,
                  id: starts,
                  phase: 'failed',
                  error: 'The fixture row is gone',
                  failure: 'unknownTimingUnit',
                };
                return starts;
              }
            }
            delete view.failure;
            view.error = null;
          }
          activeScope = input.scope ?? null;
          if (episodeTrial) {
            const { options } = input;
            const toggled = input.toggled ?? [];
            let key: keyof typeof episode.views;
            if (incompleteTrial) key = 'incomplete';
            else if (toggled.join(',') === '5') key = 'defaultOff';
            else if (toggled.join(',') === '7') key = 'partial';
            else if (toggled.length === 2) key = 'retick';
            else if (toggled.length === 1) key = 'untick';
            else if (options.sceneEdges === 'nearest') key = 'nearest';
            else if (options.startToleranceMs === 300) key = 'starts';
            else if (options.priority === 'spacing') key = 'spacing';
            else key = 'default';
            const snapshot = structuredClone(
              episode.views[key],
            ) as unknown as Pick<
              TimingFixView,
              | 'rows'
              | 'before'
              | 'after'
              | 'manual'
              | 'changed'
              | 'coverage'
              | 'selectionError'
              | 'selectionConflicts'
              | 'withheldAll'
              | 'withoutTradesToggles'
              | 'trades'
            >;
            if (
              (key === 'untick' && toggled.join(',') !== '2') ||
              (key === 'retick' && toggled.join(',') !== '2,2')
            )
              throw new Error(
                'Missing engine snapshot for checkbox actions ' +
                  toggled.join(','),
              );
            view = {
              ...structuredClone(sample),
              ...snapshot,
              sceneSnapshot: timingSnapshot(snapshot.coverage),
              id: starts,
              phase: 'reviewing',
              total: snapshot.rows.length,
              manualCount: snapshot.manual.length,
            };
            return starts;
          }
          if (policyTrial) {
            host.setAttribute('data-timing-request', JSON.stringify(input));
            view = structuredClone(sample);
            if (scrollTrial) {
              view.rows = doc.cues.map((cue, index) => {
                const row = structuredClone(sample.rows[0]!);
                const cueId = String(cue.id);
                const before = { startMs: cue.startMs, endMs: cue.endMs };
                const after = { ...before, startMs: before.startMs + 130 };
                row.ghosts = [{ before, after, cueId }];
                row.unit.index = index;
                row.unit.endpoints = [{ before, after, index }];
                row.unit.cutTimecodes = [formatTime(before.startMs)];
                row.timecodes = [
                  `Start ${formatTime(before.startMs)} → ${formatTime(after.startMs)} · End ${formatTime(before.endMs)} → ${formatTime(after.endMs)}`,
                  `Cut ${formatTime(before.startMs)}`,
                ];
                return { ...row, cueIndex: index, cueId, cueLabel: cueId };
              });
            }
            const row = view.rows[0]!;
            row.unit.tradeOff = input.options.priority === 'spacing';
            if (row.unit.tradeOff)
              row.unit.effects = [
                {
                  index: 0,
                  rule: 'cps_high',
                  before: 18,
                  after: 22,
                  limit: 20,
                },
              ];
            if (input.options.startToleranceMs > 0) {
              row.cueLabel = '1→2';
              row.unit.endpoints.push(
                structuredClone(view.rows[1]!.unit.endpoints[0]!),
              );
            }
          }

          view = {
            ...view,
            id: starts,
            phase: 'reviewing',
            rows: view.rows.map((r) => ({
              ...r,
              selected:
                !(
                  view.coverage === 'partial' ||
                  view.coverage === 'unavailable' ||
                  r.unit.partial ||
                  (input.omitTrades && r.unit.tradeOff)
                ) !==
                ((input.toggled ?? []).filter((index) => index === r.cueIndex)
                  .length %
                  2 ===
                  1),
            })),
          };
          return heldStart ?? starts;
        }
        case 'timing_fix_view': {
          host.dataset.timingReads = String(
            Number(host.dataset.timingReads ?? 0) + 1,
          );
          if (args.section === 'changes' && !args.previewIds)
            await holdTimingReply('changes-' + args.offset);
          if (args.id !== starts && policyTrial)
            throw new Error(
              'Timing proposal was replaced or has a different kind',
            );
          if (
            host.dataset.delayNextView &&
            !args.previewIds &&
            args.section === 'changes'
          ) {
            delete host.dataset.delayNextView;
            host.dataset.reading = 'true';
            await new Promise((resolve) => setTimeout(resolve, 200));
            delete host.dataset.reading;
          }
          const rows = view.rows.filter(
            (r) => !activeScope || activeScope.includes(Number(r.cueId)),
          );
          const manual = view.manual.filter(
            (r) => !activeScope || activeScope.includes(Number(r.cueId)),
          );
          const offset = args.offset ?? 0,
            end = offset + (args.limit ?? 100);
          return {
            ...structuredClone(view),
            ...(host.dataset.linked
              ? {
                  selectionError: 'Timing conflict',
                  selectionConflicts: [rows[0]!.unit.index, 201],
                }
              : {}),
            total: rows.length,
            changed: rows.filter((r) => r.selected).length,
            manualCount: manual.length,
            withoutTradesToggles: episodeTrial
              ? view.withoutTradesToggles
              : rows
                  .filter((r) => r.selected && r.unit.tradeOff)
                  .map((r) => r.cueIndex),
            trades: rows.filter((r) => r.selected && r.unit.tradeOff).length,
            offset,
            rows:
              args.section === 'manual'
                ? []
                : rows
                    .filter(
                      (r) =>
                        !args.previewIds ||
                        args.previewIds.includes(Number(r.cueId)),
                    )
                    .slice(offset, end),
            manual: args.section === 'manual' ? manual.slice(offset, end) : [],
          };
        }
        case 'timing_fix_cancel':
          cancelled.push(args.id!);
          if (view.id === args.id) view = { ...view, phase: 'cancelled' };
          return;
        case 'timing_fix_accept': {
          if (host.dataset.applyRefusal)
            throw {
              kind: host.dataset.applyRefusal,
              message: 'Apply diagnostic',
            };
          if (promotionTrial) {
            host.dataset.requests = String(
              Number(host.dataset.requests ?? 0) + 1,
            );
            host.dataset.selected = view.rows
              .filter((row) => row.selected)
              .map((row) => row.cueId)
              .join(',');
            if (host.dataset.retired)
              throw {
                kind: 'other',
                message:
                  'Timing proposal is no longer available. Review the timing changes again.',
              };
            if (host.dataset.finalRace) {
              delete host.dataset.finalRace;
              throw {
                kind: 'publicationRace',
                message: 'Recheck against the latest publication.',
              };
            }
            if (host.dataset.changed && view.coverage === 'partial')
              throw {
                kind: 'sceneChanged',
                message: 'Scene data changed the fixture outcome.',
              };
          }
          if (failAccept) throw new Error('Injected stale scene proposal');
          accepts++;
          if (promotionTrial) host.dataset.accepts = String(accepts);
          before = structuredClone(doc);
          const ghosts = new Map(
            view.rows
              .filter(
                (row) =>
                  row.selected &&
                  (!activeScope || activeScope.includes(Number(row.cueId))),
              )
              .flatMap((row) =>
                row.ghosts.map((ghost) => [ghost.cueId, ghost.after] as const),
              ),
          );
          doc = {
            ...doc,
            revision: doc.revision + 1,
            dirty: true,
            canUndo: true,
            cues: doc.cues.map((cue) => {
              const after = ghosts.get(String(cue.id));
              return {
                ...cue,
                startMs: after?.startMs ?? cue.startMs,
                endMs: after?.endMs ?? cue.endMs,
              };
            }),
          };
          host.dataset.appliedCueIds = JSON.stringify(
            doc.cues
              .filter(
                (cue, index) =>
                  cue.startMs !== before.cues[index]!.startMs ||
                  cue.endMs !== before.cues[index]!.endMs,
              )
              .map((cue) => cue.id),
          );
          host.dataset.accepts = String(accepts);
          return structuredClone(doc);
        }
        case 'quality_read':
          if (issueBackTrial) return backToFindings(args, doc);
          if (activityTrial) {
            host.dataset.reads = String(Number(host.dataset.reads ?? 0) + 1);
            await new Promise((resolve) =>
              setTimeout(resolve, Number(host.dataset.readDelay ?? 0)),
            );
            return emptyQuality(args);
          }
          if (policyTrial || episodeTrial)
            return {
              ...emptyQuality(args),
              nextCue: navDelay === null ? null : '8',
              findingsCount: 3,
              timingFindingsCount: 3,
            };
          return emptyQuality(args);
        case 'document_action': {
          const action = args.action!;
          if (action.kind === 'edit') {
            if (navDelay !== null) {
              host.dataset.editAttempts = String(
                Number(host.dataset.editAttempts ?? 0) + 1,
              );
              await new Promise((resolve) =>
                setTimeout(resolve, Number(navDelay)),
              );
              if (host.dataset.rejectEdit)
                throw {
                  kind: 'rejected',
                  message: 'Rejected navigation draft',
                };
            }
            if (failApply) throw new Error('Injected draft failure');
            edits++;
            host.dataset.edits = String(edits);
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              cues: doc.cues.map((c) =>
                c.id === action.cueId ? { ...c, text: action.text } : c,
              ),
            };
          } else if (action.kind === 'delete' && activityTrial) {
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              cues: doc.cues.filter((c) => c.id !== action.cueId),
            };
          } else if (action.kind === 'undo') {
            doc = { ...before, revision: doc.revision + 1, canRedo: true };
            host.dataset.restored = String(
              JSON.stringify(doc.cues) === JSON.stringify(original.cues),
            );
          } else
            assert(action.kind === 'status', 'Unexpected document operation');
          return structuredClone(doc);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
const app = promotionTrial
  ? await (await import('./promotion.svelte')).mountPromotion(host)
  : mount(App, { target: host });
async function run() {
  try {
    await until(() => host.querySelectorAll('.cue-row').length === 3);
    failApply = true;
    type('Keep this draft');
    await tick();
    await open();
    await until(() => !!host.querySelector('[aria-label="Review panel"]'));
    await until(() => host.textContent!.includes('Injected draft failure'));
    assert(
      starts === 0 && edits === 0,
      'Failed draft commit bypassed preview protection',
    );
    button('Close').click();
    await until(() => !host.querySelector('[aria-label="Review panel"]'));
    const editor = host.querySelector<HTMLTextAreaElement>(
      '[aria-label="Subtitle text"]',
    )!;
    assert(
      editor.value === 'Keep this draft' && edits === 0,
      'Closing review lost failed draft',
    );
    passed(
      'Opening and closing the dock preserves a rejected draft and cannot admit a timing preview over it',
    );
    button('Discard draft').click();
    await until(() => editor.value === original.cues[0]!.text);
    failApply = false;
    await open();
    await until(() =>
      [...host.querySelectorAll<HTMLButtonElement>('button')].some(
        (b) => b.textContent?.trim() === 'Apply 2 changes' && !b.disabled,
      ),
    );
    assert(
      JSON.stringify(doc) === JSON.stringify(original),
      'Preview changed document',
    );
    assert(
      !host.querySelector('dialog[open]'),
      'Scene review still occludes video',
    );
    await until(() => host.querySelectorAll('.ghosts .ghost').length === 2);
    passed(
      'Completed scene preview projects both changed endpoints without changing accepted subtitles',
    );
    await showCoverage('noMedia');
    await until(() => button('Apply 2 changes').disabled);
    await checkOptIn(host, button, until, showCoverage);
    assert(accepts === 0, 'Provisional preview committed changes');
    await showCoverage('reduced');
    await until(() =>
      host.textContent!.includes('Reduced detection can miss cuts'),
    );
    assert(
      !button('Apply 2 changes').disabled,
      'Completed Reduced scan unnecessarily disabled',
    );
    passed(
      'Provisional units require explicit selection and preview that subset. Reduced detection carries its heuristic limitation',
    );
    failAccept = true;
    button('Apply 2 changes').click();
    await until(() => host.textContent!.includes('Timings unconfirmed.'));
    assert(
      accepts === 0 && JSON.stringify(doc) === JSON.stringify(original),
      'Failed acceptance mutated document',
    );
    failAccept = false;
    button('Retry preview').click();
    await until(() =>
      [...host.querySelectorAll<HTMLButtonElement>('button')].some(
        (b) => b.textContent?.trim() === 'Apply 2 changes' && !b.disabled,
      ),
    );
    button('Apply 2 changes').click();
    await until(() => accepts === 1);
    await until(() => !button('Close').disabled);
    assert(
      doc.revision === original.revision + 1 &&
        doc.cues[0]!.startMs === 1130 &&
        doc.cues[1]!.endMs === 5870,
      'Accepted timing mismatch',
    );
    button('Close').click();
    editor.focus();
    button('Undo').click();
    await until(() => doc.cues[0]!.startMs === 1000);
    assert(
      JSON.stringify(doc.cues) === JSON.stringify(original.cues),
      'Undo did not restore all cues',
    );
    passed(
      'Failed acceptance preserves state; explicit acceptance reconciles one revision and one Undo restores all timings',
    );
    view = {
      ...structuredClone(sample),
      total: 0,
      changed: 0,
      rows: [],
      manualCount: 205,
      manual: Array.from({ length: 205 }, (_, i) => ({
        cueId: String(i + 1),
        cueNumber: i + 1,
        detail: {
          index: i,
          lead: 'Would violate minimum duration.',
          facts: [],
          blockingCue: null,
          budgetText: null,
          rules: [],
          budget: null,
        },
      })),
    };
    await open();
    await until(() => host.querySelectorAll('.manual').length === 100);
    assert(
      button('Apply 0 changes').disabled,
      'All-skipped proposal was acceptable',
    );
    button('Next').click();
    await until(() => host.textContent!.includes('101–200 / 205'));
    assert(
      host.querySelectorAll('.manual').length === 100,
      'Unbounded proposal rows',
    );
    passed(
      'Skipped reasons and 100-row proposal paging stay reviewable without enabling an empty acceptance',
    );
    view = { ...view, phase: 'stale' };
    tickets.release(view.id);
    await until(() =>
      host
        .querySelector('[aria-label="Live timing review"]')!
        .textContent!.includes('stale'),
    );
    assert(
      button('Apply 0 changes').disabled,
      'Stale proposal remains acceptable',
    );
    button('Close').click();
    await until(() => !host.querySelector('[aria-label="Review panel"]'));
    passed(
      'Background stale context detection retires an already displayed preview',
    );
    let release!: (id: number) => void;
    heldStart = new Promise((resolve) => (release = resolve));
    const prior = starts;
    await open();
    await until(() => starts > prior);
    button('Close').click();
    await until(() => !host.querySelector('[aria-label="Review panel"]'));
    release(999);
    heldStart = null;
    await until(() => cancelled.includes(999));
    passed(
      'Closing during admission cancels the late returned proposal identity',
    );
    await unmount(app);
    await lifecycle(sample, original, passed);
    heading.textContent = `PASS: all ${output.children.length} scene review checks`;
  } catch (error) {
    heading.textContent = `FAIL: ${String(error)}`;
    await unmount(app);
  }
}
if (location.search.includes('refreshInputs')) {
  void checkRefreshInputs(original, sample).then(
    () => {
      heading.textContent = 'PASS: refresh inputs';
    },
    (error) => {
      heading.textContent = String(error);
    },
  );
} else if (policyTrial || episodeTrial) {
  void until(() =>
    navDelay !== null || scrollTrial
      ? !!host.querySelector('.cue-row')
      : host.querySelectorAll('.cue-row').length === doc.cues.length,
  ).then(() => chooseCommand(host, 'fixAllTiming'));
} else if (!activityTrial && !promotionTrial) void run();
