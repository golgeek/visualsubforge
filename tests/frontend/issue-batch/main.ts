import { mount } from 'svelte';
import App from '../../../src/App.svelte';
import { qualitySettingsData } from '../quality-settings-data';
import { emptyQuality, fixtureIssueIndex } from '../empty-quality';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type DocumentSnapshot,
  type IssuePlanView,
  type IssueProposal,
  type QualityView,
} from '../../../src/lib/client';

const host = document.querySelector<HTMLElement>('#test')!;
const query = new URLSearchParams(location.search);
const original: DocumentSnapshot = {
  ...emptyDocument,
  loaded: true,
  generation: 1,
  path: '/mixed.srt',
  cues: [
    'Intro',
    'Scene',
    'An incredibly long subtitle needs another line.',
    '“Ready?”',
    '“Go”',
    'Zoë',
    'First',
    'Second',
  ].map((text, index) => ({
    id: index + 1,
    text,
    startMs: 23000 + index * 2000,
    endMs: index === 6 ? 37050 : 24500 + index * 2000,
  })),
};
if (query.has('competing'))
  original.cues[2]!.text = 'An incredibly “long” subtitle needs another line.';
if (query.has('pages')) {
  for (let id = 9; id <= 113; id++) {
    original.cues.push({
      id,
      text: '“Page”',
      startMs: 23000 + id * 2000,
      endMs: 24500 + id * 2000,
    });
  }
}
let doc = structuredClone(original);
let accepted: string[] = [];
let applied: string[] = [];
let serial = 0;

function native(
  number: number,
  rule: QualityView['findings'][number]['rule'],
  measured: number | null,
): QualityView['findings'][number] {
  return {
    cueIndex: number - 1,
    cueId: String(number),
    rule,
    severity: 'violation',
    measured,
    expected: 'Sample limit',
    explanation: 'Checker detail',
    relatedCueId: number === 7 ? '8' : null,
    language: null,
  };
}
const findings: IssuePlanView['findings'] = [
  {
    id: 'a',
    native: {
      ...native(2, 'scene_start', 25000),
      expectation: {
        kind: 'scene',
        value: {
          leftMs: '24870',
          rightMs: '25130',
          cutCount: 1,
          timecodes: ['00:00:25,000'],
          provisional: false,
        },
      },
    },
    plugin: null,
  },
  {
    id: 'b',
    native: {
      ...native(3, 'line_length', 47),
      expectation: { kind: 'maximumCharacters', value: 42 },
    },
    plugin: null,
  },
  ...['4', '5'].map((cueId) => ({
    id: cueId,
    native: null,
    plugin: {
      source: '1. Quotes',
      sourceKey: 'pack-a',
      severity: 'advisory' as const,
      cueId,
      message: '<literal> curly quotes',
    },
  })),
  {
    id: 'c',
    native: {
      ...native(6, 'spelling', null),
      language: {
        word: 'Zoë',
        start: 0,
        end: 3,
        replacement: null,
        manualReason: null,
      },
      expectation: { kind: 'language', value: { kind: 'spelling' } },
    },
    plugin: null,
  },
  { id: 'd', native: native(7, 'overlap', -50), plugin: null },
];
function change(
  index: number,
  update: Partial<
    Pick<DocumentSnapshot['cues'][number], 'text' | 'startMs' | 'endMs'>
  >,
) {
  const { text, startMs, endMs } = original.cues[index - 1]!;
  const before = { text, startMs, endMs };
  return { cueId: String(index), before, after: { ...before, ...update } };
}
function proposal(
  id: string,
  kind: IssueProposal['kind'],
  findingIds: string[],
  changes: IssueProposal['changes'],
): IssueProposal {
  return {
    kind,
    id,
    findingIds,
    changes,
    dependsOn: [],
    conflictsWith: [],
    reason: 'eligible',
    unit: null,
  };
}
const proposals = [
  proposal('shot', 'timing', ['a'], [change(2, { startMs: 24870 })]),
  proposal(
    'line',
    'text',
    ['b'],
    [change(3, { text: 'An incredibly long subtitle\nneeds another line.' })],
  ),
  proposal(
    'quotes',
    'plugin',
    ['4', '5'],
    [change(4, { text: '"Ready?"' }), change(5, { text: '"Go"' })],
  ),
  proposal('overlap', 'timing', ['d'], [change(7, { endMs: 36920 })]),
];
if (query.has('pages')) {
  for (let id = 9; id <= 113; id++) {
    const cueId = String(id);
    findings.push({
      id: cueId,
      native: null,
      plugin: {
        cueId,
        severity: 'advisory',
        source: '1. Quotes',
        sourceKey: 'pack-a',
        message: 'Page',
      },
    });
    proposals.push(
      proposal('p' + id, 'plugin', [cueId], [change(id, { text: '"Page"' })]),
    );
  }
}
if (query.has('duplicate')) {
  findings.push({
    id: 'second',
    native: null,
    plugin: {
      source: '2. Quotes',
      sourceKey: 'pack-b',
      severity: 'advisory',
      cueId: '1',
      message: 'Other checker',
    },
  });
  proposals.push(
    proposal('other', 'plugin', ['second'], [change(1, { text: '"Intro"' })]),
  );
}
if (query.has('joint')) {
  findings.splice(3, 1);
  proposals[2]!.findingIds = ['4'];
}
if (query.has('manual')) {
  proposals[0]!.unit = {
    index: 1,
    partial: false,
    tradeOff: false,
    dependsOn: [],
    conflictsWith: [],
    fixed: ['scene_start'],
    cutTimecodes: [],
    endpoints: [],
    effects: [],
    effectsText: [{ text: 'Outdated timing estimate', warning: false }],
  };
  proposals.pop();
}
if (query.has('competing')) {
  const reflow = proposals[1]!;
  const quotes = proposals[2]!;
  if (!query.has('optional')) reflow.reason = 'decision';
  reflow.conflictsWith = [quotes.id];
  quotes.reason = 'decision';
  quotes.conflictsWith = [reflow.id];
  reflow.changes[0] = change(3, {
    text: 'An incredibly “long” subtitle\nneeds another line.',
  });
  quotes.changes.unshift(
    change(3, { text: 'An incredibly "long" subtitle needs another line.' }),
  );
}
if (query.has('blocked')) {
  proposals[0]!.reason = 'unsafe';
  proposals[1]!.reason = 'conflict';
}
function remaining(ids: string[]) {
  const resolved = new Set(
    proposals.filter((p) => ids.includes(p.id)).flatMap((p) => p.findingIds),
  );
  return findings.filter((row) => !resolved.has(row.id));
}
function publish(ids: string[]) {
  applied = ids;
  doc = {
    ...original,
    revision: doc.revision + 1,
    dirty: !!ids.length,
    canUndo: !!ids.length,
    canRedo: !ids.length,
    cues: structuredClone(original.cues),
  };
  for (const p of proposals.filter((p) => ids.includes(p.id)))
    for (const c of p.changes)
      Object.assign(doc.cues[Number(c.cueId) - 1]!, c.after);
  host.dataset.cues = JSON.stringify(doc.cues);
  return structuredClone(doc);
}
host.dataset.cues = JSON.stringify(original.cues);
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener() {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback() {
      return 1;
    },
    unregisterCallback() {},
    async invoke(
      command: string,
      args: {
        action?: { kind: string; cueId?: number; text?: string };
        layout?: typeof defaultPreferences.layout;
        input: { families: { speed: boolean }; scope: number[] | null };
        id: number;
        ids: string[];
      },
    ) {
      switch (command) {
        case 'issue_begin':
          host.dataset.plan = String(++serial);
          return serial;
        case 'issue_cancel':
          return;
        case 'issue_prepare':
          if (query.has('competing') && args.input.scope?.length === 1) {
            proposals[1]!.reason = 'eligible';
            proposals[1]!.conflictsWith = [];
            proposals[2]!.reason = 'outsideScope';
            proposals[2]!.conflictsWith = [];
          }
          if (query.has('replan')) {
            const endMs = args.input.families.speed ? 35100 : 36920;
            proposals[3] = proposal(
              'overlap',
              'timing',
              ['d'],
              [change(7, { endMs })],
            );
          }
          if (host.dataset.order) {
            for (const { plugin } of findings) {
              if (plugin)
                plugin.source =
                  plugin.sourceKey === 'pack-a' ? '2. Quotes' : '1. Quotes';
            }
            if (host.dataset.order === 'removed') {
              findings.splice(2, 2);
              proposals.splice(2, 1);
            }
            delete host.dataset.order;
          }
          if (host.dataset.delayChecker) {
            host.dataset.checker = 'waiting';
            await new Promise((resolve) =>
              host.addEventListener('checker-ready', resolve, { once: true }),
            );
          }
          return {
            id: args.id,
            findings: remaining(applied),
            proposals: proposals
              .filter((p) => !applied.includes(p.id))
              .map((p) => {
                if (
                  p.id !== 'line' ||
                  !applied.includes('quotes') ||
                  !query.has('competing')
                )
                  return p;
                const text = doc.cues[2]!.text;
                const change = p.changes[0]!;
                return {
                  ...p,
                  reason: 'eligible' as const,
                  conflictsWith: [],
                  changes: [
                    {
                      ...change,
                      before: { ...change.before, text },
                      after: {
                        ...change.after,
                        text: text.replace(' needs', '\nneeds'),
                      },
                    },
                  ],
                };
              }),
            manual: query.has('manual')
              ? [
                  {
                    index: 6,
                    rules: ['overlap'],
                    blockingCue: 8,
                    budget: null,
                    lead: 'Outdated timing estimate',
                    facts: ['Outdated timing estimate'],
                    budgetText: 'Outdated timing estimate',
                  },
                ]
              : [],
            failures: query.has('failure')
              ? [
                  {
                    source: 'Unavailable',
                    advice: 'timeout',
                    message: 'Plugin execution exceeded its deadline',
                  },
                ]
              : [],
          } satisfies IssuePlanView;
        case 'issue_preview':
          if (query.has('slow') && args.ids.length === 3) {
            host.dataset.preview = 'pending';
            await new Promise((resolve) => setTimeout(resolve, 700));
            host.dataset.preview = 'returned';
          }
          return {
            before: remaining(applied).length,
            after: remaining([...applied, ...args.ids]).length,
          };
        case 'issue_accept':
          if (args.id !== serial || query.has('stale'))
            throw new Error('Stale plan');
          host.dataset.commits = String(Number(host.dataset.commits ?? 0) + 1);
          accepted = [...applied, ...args.ids];
          host.dataset.accepted = accepted.join(',');
          return publish(accepted);
        case 'quality_read': {
          const rows = remaining(applied).flatMap((f) =>
            f.native ? [f.native] : [],
          );
          return {
            ...emptyQuality(args),
            issueIndex: fixtureIssueIndex(args, rows),
            findings: rows,
            findingsCount: rows.length,
            filteredCount: rows.length,
            timingFindingsCount: 2,
            previousCue: '7',
            nextCue: '2',
          };
        }
        case 'cue_group_actions':
          host.dataset.groupIds = args.ids.join(',');
          return { mergeRun: null, mergeAsDialog: null, deleteMany: null };
        case 'document_action':
          if (args.action?.kind === 'assignGroups')
            host.dataset.assigned = 'true';
          if (args.action?.kind === 'edit') {
            host.dataset.edits = String(Number(host.dataset.edits ?? 0) + 1);
            if (
              query.has('typo') &&
              args.action.cueId === 1 &&
              args.action.text
            ) {
              original.cues[0]!.text = args.action.text;
              return publish(applied);
            }
            throw {
              kind: 'rejected',
              message: 'Review the draft before applying',
            };
          }
          if (args.action?.kind === 'undo') return publish([]);
          if (args.action?.kind === 'redo') return publish(accepted);
          return structuredClone(doc);
        case 'preferences_get':
          return {
            ...structuredClone(defaultPreferences),
            layout: JSON.parse(
              sessionStorage.getItem('reviewLayout') ?? 'null',
            ) ?? { ...defaultPreferences.layout, active: 'review' },
            automaticUpdates: false,
            appearance: {
              ...defaultPreferences.appearance,
              theme: query.get('theme') ?? 'dark',
              uiLanguage: query.get('language'),
            },
          };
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
        case 'recovery_status':
          return { entries: [], error: null };
        case 'plugin_choices':
        case 'automatic_choices':
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
        case 'update_menu':
        case 'quality_cancel':
          return;
        case 'layout_save':
          sessionStorage.setItem('reviewLayout', JSON.stringify(args.layout));
          host.dataset.saved = String(args.layout?.review.cuesPct ?? 58);
          return;
        case 'media_action':
          return structuredClone(emptyStatus);
        default:
          throw new Error('Unexpected test command: ' + command);
      }
    },
  },
});
mount(App, { target: host });
