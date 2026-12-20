import { interfaceText } from '../../../src/lib/i18n/interface.svelte';
import { snapshot } from '../provisional-scenes';
import { fixtureIssueIndex } from '../empty-quality';
import { chooseCommand } from '../command-discovery';
import { mount, unmount, tick } from 'svelte';
import App from '../../../src/App.svelte';
import {
  emptyDocument,
  emptyStatus,
  defaultPreferences,
  type DocumentSnapshot,
  type DocumentAction,
  type StatisticsView,
  type StatisticsSelection,
} from '../../../src/lib/client';
import {
  builtinQualityProfiles,
  statisticsView as sample,
  qualityView as qualitySample,
} from '../ipc-contract-samples';
import { lifecycle } from './lifecycle';
const language = new URLSearchParams(location.search).get('language');
const host = document.querySelector('#test')!;
const heading = document.querySelector('#result')!;
const output = document.querySelector('#checks')!;
const original: DocumentSnapshot = {
  ...emptyDocument,
  loaded: true,
  generation: sample.key.generation,
  revision: sample.key.revision,
  path: '/fixture.srt',
  cues: [
    { id: 1, startMs: 0, endMs: 2500, text: '{\\i1}A😀' },
    { id: 2, startMs: 2000, endMs: 2400, text: '0' },
    { id: 3, startMs: 4000, endMs: 6000, text: '<i>Other text</i>' },
  ],
};
let doc = structuredClone(original);
let view: StatisticsView = structuredClone(sample);
let starts = 0,
  edits = 0;
let publicationRace = false;
let failApply = false;
let rejectedEdits = 0;
const trial = new URLSearchParams(location.search).get('failure');
let failScope = trial === 'scope';
let heldStart: Promise<number> | null = null;
const cancelled: number[] = [];
const selections: StatisticsSelection[] = [];
function assert(v: unknown, m: string) {
  if (!v) throw new Error(m);
}
function passed(m: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${m}`;
  output.append(li);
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
  const end = performance.now() + 7000;
  while (!check()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
}
function input(label: string, text: string) {
  const e = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  )!;
  e.value = text;
  e.dispatchEvent(new Event('input', { bubbles: true }));
}
function select(label: string, value: string) {
  const e = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
  e.value = value;
  e.dispatchEvent(new Event('change', { bubbles: true }));
}
async function open() {
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  if (!host.querySelector('[aria-labelledby="statistics-title"]'))
    await chooseCommand(host, 'statistics');
  await until(
    () => !!host.querySelector('[aria-labelledby="statistics-title"]'),
  );
}
async function report() {
  await until(() => !!host.querySelector('[aria-label="Metric summaries"]'));
}
async function close() {
  button('Close').click();
  await until(
    () => !host.querySelector('[aria-labelledby="statistics-title"]'),
  );
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  assert(
    document.activeElement ===
      host.querySelector<HTMLCanvasElement>(
        'canvas[aria-label^="Audio waveform"]',
      )!,
    'Statistics launcher focus restored',
  );
}
async function navigate(cue: number) {
  const b = host.querySelector<HTMLButtonElement>(
    `button[title="Go to cue ${cue}"]`,
  )!;
  assert(b, 'Missing extremum navigation');
  b.click();
  await tick();
  assert(
    host.querySelector('[aria-labelledby="statistics-title"]'),
    'Following a cue closed Statistics',
  );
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
        offset?: number;
        limit?: number;
        selection?: StatisticsSelection;
      },
    ) => {
      switch (command) {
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
        case 'media_action':
          return structuredClone(emptyStatus);
        case 'statistics_start':
          starts++;
          if (trial === 'scope')
            host.setAttribute('data-attempts', String(starts));
          selections.push(structuredClone(args.selection!));
          view = {
            ...view,
            id: starts,
            phase: view.phase === 'cancelled' ? 'ready' : view.phase,
            session: 0,
            key: {
              ...view.key,
              generation: doc.generation,
              revision: doc.revision,
            },
          };
          if (failScope || args.selection?.excluded.includes(99))
            throw {
              kind: 'invalidScope',
              message: 'Excluded cue numbers must be within the selected scope',
            };
          return heldStart ?? starts;
        case 'statistics_view':
          if (trial === 'worker' && starts === 1)
            return {
              ...structuredClone(view),
              phase: 'failed',
              error: 'Worker failed • Été <b>東京</b>',
              summary: null,
              findings: [],
            };
          if (args.offset === 100 && host.hasAttribute('data-refuse'))
            throw { kind: 'other', message: 'Failed to read page 2' };
          if (
            language &&
            args.offset === 100 &&
            host.hasAttribute('data-delay')
          ) {
            host.setAttribute('data-reading', '');
            await new Promise<void>((resolve) =>
              host.addEventListener('resume', () => resolve(), { once: true }),
            );
            host.removeAttribute('data-reading');
            host.removeAttribute('data-delay');
          }
          if (publicationRace) {
            publicationRace = false;
            throw {
              kind: 'sceneSuperseded',
              message: 'Recalculate statistics. Fixture superseded.',
            };
          }
          return {
            ...structuredClone(view),
            offset: args.offset ?? 0,
            findings: view.findings.slice(
              args.offset ?? 0,
              (args.offset ?? 0) + (args.limit ?? 100),
            ),
          };
        case 'statistics_cancel':
          cancelled.push(args.id!);
          if (view.id === args.id) view = { ...view, phase: 'cancelled' };
          return;
        case 'quality_read':
          return {
            ...structuredClone(qualitySample),
            issueIndex: fixtureIssueIndex(args, qualitySample.findings),
            selectedIssues: null,
            key: {
              ...qualitySample.key,
              generation: doc.generation,
              revision: doc.revision,
            },
          };
        case 'quality_cancel':
          return;
        case 'document_action': {
          const action = args.action!;
          if (action.kind === 'edit') {
            if (failApply) {
              rejectedEdits++;
              throw { kind: 'rejected', message: 'Injected draft failure' };
            }
            edits++;
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              canUndo: true,
              cues: doc.cues.map((c) =>
                c.id === action.cueId
                  ? {
                      id: c.id,
                      text: action.text,
                      startMs: action.startMs,
                      endMs: action.endMs,
                    }
                  : c,
              ),
            };
          } else if (action.kind !== 'status')
            throw new Error(`Unexpected document mutation ${action.kind}`);
          return structuredClone(doc);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
let app = mount(App, { target: host });
if (language) {
  host.addEventListener('resolve', () => {
    failScope = false;
  });
  heading.remove();
  output.remove();
  view.findings = Array.from({ length: 205 }, (_, index) => ({
    ...sample.findings[index % sample.findings.length]!,
  }));
  const coverage = {
    ...view.findings[0]!,
    rule: 'language_coverage',
    severity: 'advisory',
    measured: null,
    language: null,
    expected: 'Review the selected language policy',
    explanation: 'Skipped text.',
  } as const;
  view.findings[8] = {
    ...coverage,
    expectation: {
      kind: 'language',
      value: { kind: 'skippedWords', value: 3 },
    },
  };
  view.findings[9] = {
    ...coverage,
    expectation: {
      kind: 'language',
      value: { kind: 'markup', value: 'unbalancedHtml' },
    },
  };
  view.summary!.findingsCount = view.findings.length;
  view.summary!.complete = false;
  view.summary!.profile = structuredClone(
    builtinQualityProfiles.find(
      (profile) => profile.id === 'sw4-us-fr-subset',
    )!,
  );
  view.summary!.languageCoverage = {
    ...view.summary!.languageCoverage,
    enabled: true,
    checkedWords: 24,
    skippedWords: 3,
    skippedCues: 1,
    personalized: true,
  };
  await open();
} else {
  try {
    await runWorkflow();
  } catch (error) {
    heading.textContent = 'FAILED';
    const li = document.createElement('li');
    li.textContent = `FAIL: ${String(error)}`;
    output.append(li);
    console.error(error);
  } finally {
    await unmount(app);
  }
}

async function runWorkflow() {
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  failApply = true;
  input('Subtitle text', 'Keep my statistics draft');
  view = {
    ...view,
    sceneSnapshot: snapshot('quickUnsupported'),
    summary: { ...view.summary!, sceneCoverage: 'partial', complete: false },
  };
  const before = JSON.stringify(doc);
  let staleAlert = false;
  // A slow refresh can cross the editor's idle commit. Only the injected
  // draft rejection is expected, and it belongs to the editor.
  const unexpectedAlert = () =>
    [...host.querySelectorAll('[role="alert"]')].some(
      (el) =>
        el.id !== 'cue-commit-error' ||
        el.textContent?.trim() !== 'Injected draft failure',
    );
  const observer = new MutationObserver(() => {
    staleAlert ||= unexpectedAlert();
  });
  observer.observe(host, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  publicationRace = true;
  await open();
  await report();
  assert(
    !staleAlert && !publicationRace && starts >= 2 && !unexpectedAlert(),
    'Statistics publication race must automatically refresh without an alert',
  );
  observer.disconnect();
  assert(
    host.textContent?.includes('Quick analysis unsupported · provisional'),
    'Statistics lost its captured coverage',
  );
  assert(
    host.textContent
      ?.replace(/\s+/g, ' ')
      .includes('not included in these statistics'),
    'Draft inclusion not labeled',
  );
  assert(
    host.querySelectorAll('[aria-label="Reading-speed distribution"] tbody tr')
      .length === 9,
    'All categories required',
  );
  assert(
    JSON.stringify(doc) === before && edits === 0,
    'Opening stats mutated accepted state',
  );
  await close();
  assert(
    (host.querySelector('[aria-label="Subtitle text"]') as HTMLTextAreaElement)
      .value === 'Keep my statistics draft',
    'Close changed draft',
  );
  passed(
    'Read-only accepted statistics preserve drafts, tags, history and all nine category rows',
  );
  await open();
  await report();
  failApply = true;
  const rejectionsBeforeNavigation = rejectedEdits;
  await navigate(2);
  await until(
    () =>
      rejectedEdits > rejectionsBeforeNavigation &&
      !!host.textContent?.includes('Injected draft failure'),
  );
  assert(
    JSON.stringify(doc) === before,
    'Rejected navigation changed the document',
  );
  failApply = false;
  await navigate(2);
  await until(() => doc.revision === original.revision + 1);
  const editor = host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Subtitle text"]',
  )!;
  await until(() => editor.value === '0');
  assert(
    edits === 1 && doc.cues[0]!.text === 'Keep my statistics draft',
    'Retry did not commit the original cue exactly once',
  );
  input('Subtitle text', 'Explicitly applied draft');
  await report();
  await navigate(1);
  await until(() => editor.value === 'Keep my statistics draft');
  assert(
    edits === 2 && doc.cues[1]!.text === 'Explicitly applied draft',
    'Return link did not commit cue 2 before navigating',
  );
  passed(
    'Statistics links preserve rejected drafts and commit accepted edits before selecting their target',
  );
  await open();
  await report();
  select('Review scope', 'selected');
  await tick();
  assert(
    !host.querySelector('[aria-label="Metric summaries"]'),
    'Changed scope kept results usable',
  );
  await report();
  assert(
    JSON.stringify(selections.at(-1)) ===
      JSON.stringify({ range: null, excluded: [2, 3] }),
    'List selection was not mapped to accepted document positions',
  );
  input('Filter cues by text or number', 'Other');
  select('Review scope', 'filtered');
  await report();
  assert(
    JSON.stringify(selections.at(-1)) ===
      JSON.stringify({ range: null, excluded: [1, 2] }),
    'Filtered list scope not sent intact to Rust',
  );
  failScope = true;
  input('Filter cues by text or number', 'Explicitly');
  await until(
    () =>
      host.textContent?.includes(
        interfaceText().t('statistics:scopeChanged'),
      ) ?? false,
  );
  assert(
    !host.querySelector('[aria-label="Metric summaries"]'),
    'Failed scope retained report',
  );
  failScope = false;
  await close();
  input('Filter cues by text or number', '');
  passed(
    'List selection and filtering retire old statistics; failed scope calculations cannot publish stale metrics',
  );
  view = structuredClone(sample);
  view.findings = Array.from({ length: 205 }, (_, i) => ({
    ...sample.findings[0]!,
    cueIndex: i,
    cueId: String(i + 1),
  }));
  view.summary!.findingsCount = 205;
  await open();
  await report();
  const findings = () => [
    ...host.querySelectorAll('[aria-label="Statistics outliers"] .finding'),
  ];
  assert(
    findings().length === 100,
    `First page not bounded: ${findings().length} statistics rows`,
  );
  button('Next findings').click();
  await until(() => host.textContent?.includes('101–200 of 205') ?? false);
  assert(
    findings().length === 100,
    `Second page not bounded: ${findings().length} statistics rows; ${host.querySelector('[aria-label="Statistics pages"]')?.textContent}`,
  );
  for (const [action, first, last] of [
    ['Next findings', 201, 205],
    ['Previous findings', 101, 200],
    ['Previous findings', 1, 100],
  ] as const) {
    button(action).click();
    await until(
      () => host.textContent?.includes(`${first}–${last} of 205`) ?? false,
    );
    const rows = findings();
    assert(
      rows.length === last - first + 1 &&
        rows.every((finding, i) =>
          finding
            .querySelector('button')
            ?.textContent?.startsWith(`Cue ${first + i} ·`),
        ),
      `Page ${first}–${last} does not contain exactly the requested cues: ${rows.length} statistics rows; ${host.querySelector('[aria-label="Statistics pages"]')?.textContent}`,
    );
    assert(
      button('Next findings').disabled === (last === 205) &&
        button('Previous findings').disabled === (first === 1),
      `Page ${first}–${last} has incorrect navigation bounds`,
    );
  }
  await close();
  passed(
    'Outliers page forward and backward with exact rows and a bounded final page',
  );
  view = {
    ...structuredClone(sample),
    phase: 'stale',
    summary: null,
    findings: [],
  };
  await open();
  await until(
    () => host.textContent?.includes('Document or profile changed') ?? false,
  );
  assert(
    !host.querySelector('[aria-label="Metric summaries"]'),
    'Stale report visible',
  );
  view = structuredClone(sample);
  button('Retry statistics').click();
  await report();
  await close();
  passed(
    'Rust stale results hide metrics and outlier navigation; explicit retry obtains a fresh report',
  );
  view = structuredClone(sample);
  let release!: (id: number) => void;
  heldStart = new Promise((r) => {
    release = r;
  });
  const beforeAdmission = starts;
  await open();
  await until(() => starts > beforeAdmission);
  const pendingId = starts;
  await close();
  release(pendingId);
  await until(() => cancelled.includes(pendingId));
  heldStart = null;
  passed(
    'Closing during admission cancels the eventual job and leaves the workspace usable',
  );
  await unmount(app);
  doc = {
    ...structuredClone(original),
    cues: [],
    generation: original.generation + 1,
  };
  view = structuredClone(sample);
  const s = view.summary!;
  s.totalCues = 0;
  s.scopeCues = 0;
  s.includedCues = 0;
  s.findingsCount = 0;
  s.affectedCues = 0;
  s.rules = [];
  s.ratings = s.ratings.map((r) => ({ ...r, count: 0, percentage: null }));
  for (const key of [
    'durationMs',
    'cps',
    'rs',
    'lineCount',
    'longestLine',
    'gapsMs',
  ] as const)
    s[key] = { count: 0, minimum: null, maximum: null, mean: null };
  view.findings = [];
  app = mount(App, { target: host });
  await open();
  await report();
  assert(
    host.textContent?.includes('Denominator: 0 cues'),
    'Empty denominator not explained',
  );
  assert(
    host.textContent?.includes('unavailable'),
    'Empty means not unavailable',
  );
  await close();
  passed(
    'Empty loaded documents have a usable Statistics view with null summaries',
  );
  await lifecycle(sample, original, passed);
  heading.textContent = `PASS: all ${output.children.length} statistics workflow checks`;
}
