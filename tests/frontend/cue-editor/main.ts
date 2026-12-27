import { hookSample } from '../plugins/hook-sample';
import {
  qualityView,
  styledDocument,
  styleReview,
  styleForm,
  pluginReview,
  fontReview,
  fontInventory,
} from '../ipc-contract-samples';
import { inspectorProjection } from './inspector';
import { chooseCommand } from '../command-discovery';
import { modelPlayback } from '../model-playback';
import { snapshot as sceneSnapshot } from '../provisional-scenes';
import { visualCheckpoint } from '../visual-checkpoint';
import { mount, tick, unmount } from 'svelte';
import App from '../../../src/App.svelte';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type ClipboardPlacement,
  type MarkerTarget,
  type DocumentAction,
  type DocumentSnapshot,
  type MediaAction,
  type QualityRequest,
  type QualityView,
  type TimingMetric,
  type readTimingMetric,
  type updateMenu,
} from '../../../src/lib/client';
import { emptyQuality, fixtureIssueIndex } from '../empty-quality';
function fixtureElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element)
    throw new Error('Missing cue editor fixture element: ' + selector);
  return element;
}
const host = fixtureElement<HTMLDivElement>('#test');
const heading = fixtureElement<HTMLHeadingElement>('#result');
const output = fixtureElement<HTMLOListElement>('#checks');
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${message}`;
  output.append(li);
}
async function until(check: () => boolean) {
  const deadline = performance.now() + 6000;
  while (!check()) {
    if (performance.now() > deadline)
      throw new Error(
        `UI response timeout (${stage}): selected ${selectedForChecks}; editor ${editor()?.value}; chips ${host.querySelectorAll('.issue-strip [aria-pressed]').length}; busy ${!menuState?.enabled.includes('settings')}; text ${host.querySelector('.issue-strip')?.textContent}`,
      );
    await new Promise((r) => setTimeout(r, 15));
  }
  await tick();
  await visualCheckpoint();
}
function button(label: string) {
  const found = [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}
function editor() {
  return host.querySelector<HTMLTextAreaElement>(
    '[aria-label="Subtitle text"]',
  )!;
}
function type(text: string) {
  editor().focus();
  editor().value = text;
  editor().dispatchEvent(new Event('input', { bubbles: true }));
}
function escape() {
  editor().dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
}
const authoringTrial = new URLSearchParams(location.search).has('authoring');
const original: DocumentSnapshot = {
  ...emptyDocument,
  loaded: true,
  generation: 1,
  revision: 0,
  cues: [
    { id: 1, startMs: 1000, endMs: 4000, text: 'One issue' },
    { id: 2, startMs: 5000, endMs: 8000, text: 'Three issues' },
    { id: 3, startMs: 9000, endMs: 12000, text: 'Five issues' },
  ],
};
if (authoringTrial)
  Object.assign(original, structuredClone(styledDocument), { dirty: false });
if (new URLSearchParams(location.search).has('midpoint')) {
  original.cues[0]!.endMs = 4001;
  original.cues[1]!.endMs = 5001;
}
const inspectorTrial = new URLSearchParams(location.search).has('inspector');
const clipboardTrial = new URLSearchParams(location.search).has('clipboard');
let clipboardCalls = 0;
let statusReads = 0;
const snapPreviewTrial = new URLSearchParams(location.search).has(
  'snapPreview',
);
if (snapPreviewTrial) original.cues[0]!.endMs = 2100;
const systemMpvTrial = new URLSearchParams(location.search).has('systemMpv');
let stepPolls = 0;
const editorTrial = new URLSearchParams(location.search).has('editorMetrics');
const language = new URLSearchParams(location.search).get('language');
if (language) {
  heading.hidden = true;
  output.hidden = true;
}
const auditionTrial = new URLSearchParams(location.search).has('assAudition');
if (auditionTrial)
  original.format = { name: 'ass', timeStepMs: 10, styles: [], scriptInfo: [] };
if (new URLSearchParams(location.search).has('editorVtt'))
  original.format = { name: 'vtt', timeStepMs: 1, styles: [], scriptInfo: [] };
const metricLayoutTrial = new URLSearchParams(location.search).get(
  'metricLayout',
);
if (metricLayoutTrial === 'minimum') {
  original.cues[0]!.endMs = 1_028_390;
  original.cues[1]!.endMs = 5540;
  original.cues[1]!.text = 'Dialogue for timing. '.repeat(3);
  original.cues[2]!.startMs = 5200;
} else if (metricLayoutTrial) {
  original.cues[0]!.endMs = 7500;
  original.cues[1]!.endMs = 12000;
  original.cues[1]!.text = 'Dialogue for timing. '.repeat(10);
}
const missingIndex = new URLSearchParams(location.search).has('missingIndex');
const groupTrial = new URLSearchParams(location.search).has('groupMenu');
const fitTrial = new URLSearchParams(location.search).get('fitEnd');
let fitCalls = 0;
const sameFrameTrial = new URLSearchParams(location.search).has('sameFrame');
const explanationsTrial = new URLSearchParams(location.search).has(
  'explanations',
);
const coupledTrial = new URLSearchParams(location.search).has('coupled');
const provisionalTrial = new URLSearchParams(location.search).has(
  'provisional',
);
const readDelay = new URLSearchParams(location.search).get('readDelay');
if (readDelay !== null) {
  // The desktop shell fills the window. Keep the fixture's checklist out of
  // this geometry trial so caret tracking cannot scroll the document.
  heading.hidden = true;
  output.hidden = true;
  Object.assign(host.style, {
    position: 'fixed',
    inset: '0',
    overflow: 'hidden',
  });
}
if (inspectorTrial) {
  original.cues = Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    startMs: i * 15000,
    endMs: i * 15000 + 1600,
    text: i === 9 ? 'Wrd .<i>.</i>.' : 'Cue ' + (i + 1),
  }));
  Object.assign(original.cues[8]!, { startMs: 138000, endMs: 142200 });
}
if (explanationsTrial) original.cues[2]!.id = 35;
if (coupledTrial) {
  original.cues[2]!.text =
    'If the train leaves early we will miss the stop at Rivenwolde.';
  original.cues[2]!.endMs = 11700;
}
const markerTrial = new URLSearchParams(location.search).has('markers');
let markerRevision = 0;
let markerLookups = 0;
let manualAt: number | null = null;
let previousMarker: number | null = null;
let snapshot = structuredClone(
  new URLSearchParams(location.search).has('mediaOnly')
    ? emptyDocument
    : original,
);
if (new URLSearchParams(location.search).has('dirtySubtitle')) {
  snapshot.dirty = true;
  snapshot.path = '/temp/captions.srt';
}
let stage = 'start';
const history: DocumentSnapshot[] = [];
const commands: string[] = [];
let editCount = 0;
let metricCount = 0;
let fixCount = 0;
let rejectEdit = false;
let fixId = 0;
let cueRefusal: 'reviewOpen' | 'rejected' | null = null;
const previewStarts: number[] = [];
let nextWait = 0;
const releaseWaits = new Map<number, () => void>();
const reviewInUse = 'The fixture timing review owns the slot';
const plans = new Map<number, { cue: number; version: number }>();
let selectedForChecks = 1;
let menuState: Parameters<typeof updateMenu>[0] | undefined;
const callbacks = new Map<number, (value: unknown) => void>();
let handler = 0;
const multipleTracks = new URLSearchParams(location.search).has('tracks');
const media = {
  ...emptyStatus,
  session: 1,
  available: true,
  surfaceAboveWebview: true,
  loaded: !new URLSearchParams(location.search).has('noMedia'),
  seeking: new URLSearchParams(location.search).has('seeking'),
  audioTrack: multipleTracks ? 1 : null,
  audioTracks: multipleTracks
    ? [
        { id: 1, audioOrdinal: 0, title: 'Original soundtrack' },
        { id: 2, audioOrdinal: 1, title: 'Commentary' },
      ]
    : [],
  paused: !new URLSearchParams(location.search).has('playing'),
  runState: new URLSearchParams(location.search).has('playing')
    ? 'running'
    : new URLSearchParams(location.search).has('pausedRun')
      ? 'paused'
      : 'idle',
  durationSeconds:
    metricLayoutTrial === 'minimum' ? 1030 : inspectorTrial ? 150 : 20,
  displayedFrameSeconds: new URLSearchParams(location.search).has('markerFrame')
    ? 2.017235
    : null,
  positionSeconds: Number(
    new URLSearchParams(location.search).get('echo') ?? 2,
  ),
  nominalFrameRate: sameFrameTrial ? 24 : 25,
};
function fitSceneSnapshot(revision: number) {
  return {
    ...sceneSnapshot('quick'),
    session: media.session,
    videoStream: 0,
    analysisVersion: 1,
    revision,
  };
}
function issueProjection(
  cueId: number,
): NonNullable<QualityView['selectedIssues']> {
  if (editorTrial && language && cueId === 3) {
    // Exercise the generated comparison payloads in a five-group layout.
    const groups = qualityView.selectedIssues.issues;
    const extras = qualityView.findings.filter(
      (row) => row.rule === 'duration_short' || row.rule === 'overlap',
    );
    const issues = [
      ...groups,
      ...extras.map((row) => ({ rule: row.rule, findings: [row] })),
    ].map((issue) => ({
      rule: issue.rule,
      findings: issue.findings.map((row) => ({
        ...row,
        cueId: String(cueId),
        cueIndex: cueId - 1,
        relatedCueId: row.relatedCueId ? '2' : null,
      })),
    }));
    return { cueId: String(cueId), count: issues.length, offset: 0, issues };
  }
  if (inspectorTrial)
    return inspectorProjection(cueId, snapshot.cues[8]!.startMs === 138255);
  if (coupledTrial && cueId === 35) {
    const cue = snapshot.cues[2]!;
    const issues: NonNullable<QualityView['selectedIssues']>['issues'] = [];
    const base = {
      cueId: '35',
      cueIndex: 2,
      relatedCueId: null,
      severity: 'violation',
      language: null,
    } as const;
    if (cue.endMs === 11700)
      issues.push({
        rule: 'rs_high',
        findings: [
          {
            ...base,
            rule: 'cps_high',
            measured: 22.96,
            expected: 'At most 20 CPS',
            explanation: 'CPS counts characters per second.',
          },
          {
            ...base,
            rule: 'rs_high',
            measured: 28.18,
            expected: 'Below 27 RS',
            explanation: 'Reading speed after the 500 ms allowance.',
          },
        ],
      });
    if (!cue.text.includes('\n') && cue.text.length > 40)
      issues.push({
        rule: 'line_length',
        findings: [
          {
            ...base,
            rule: 'line_length',
            measured: cue.text.length,
            expected: 'At most 40 UTF-16 units per line',
            explanation: 'The longest line exceeds the limit.',
          },
        ],
      });
    if (cue.text.includes('Rivenwolde'))
      issues.push({
        rule: 'spelling',
        findings: [
          {
            ...base,
            rule: 'spelling',
            expectation: { kind: 'language', value: { kind: 'spelling' } },
            measured: null,
            expected: 'Review spelling',
            explanation: 'Unknown word.',
            language: {
              word: 'Rivenwolde',
              start: cue.text.indexOf('Rivenwolde'),
              end: cue.text.indexOf('Rivenwolde') + 10,
              replacement: null,
              manualReason: null,
            },
          },
        ],
      });
    return { cueId: '35', count: issues.length, offset: 0, issues };
  }
  const rules =
    cueId === 35
      ? (['scene_start', 'scene_end', 'gap', 'line_length'] as const)
      : (['rs_high', 'line_length', 'cps_high', 'gap', 'scene_end'] as const);
  const count = cueId === 35 ? 4 : cueId === 1 ? 1 : cueId === 2 ? 3 : 5;
  const provisional: Partial<
    Record<
      (typeof rules)[number],
      QualityView['findings'][number]['expectation']
    >
  > = {
    scene_start: {
      kind: 'scene',
      value: {
        leftMs: '8870',
        rightMs: '9320',
        cutCount: 20,
        timecodes: ['00:00:09,000', '00:00:09,190'],
        provisional: true,
      },
    },
    scene_end: {
      kind: 'scene',
      value: {
        leftMs: '11820',
        rightMs: '12180',
        cutCount: 2,
        timecodes: ['00:00:11,950', '00:00:12,050'],
        provisional: true,
      },
    },
    gap: { kind: 'minimumMs', value: 80 },
    line_length: { kind: 'maximumCharacters', value: 42 },
  };
  return {
    cueId: String(cueId),
    count,
    offset: 0,
    issues: rules.slice(0, count).map((rule) => ({
      rule,
      findings: [
        {
          rule,
          cueId: String(cueId),
          cueIndex: cueId - 1,
          relatedCueId: null,
          severity: 'violation',
          measured: 50,
          ...(provisionalTrial && cueId === 35
            ? {
                measured:
                  rule === 'scene_start'
                    ? 9000
                    : rule === 'scene_end'
                      ? 12000
                      : 50,
                expectation: provisional[rule]!,
              }
            : {}),
          expected: 'Review the active profile',
          explanation: `${rule} detail for cue ${cueId}`,
          language: null,
        },
      ],
    })),
  };
}
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener() {} },
});
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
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
        action?: DocumentAction | MediaAction;
        operation?: { kind: string };
        kind?: string;
        request?: QualityRequest;
        state?: Parameters<typeof updateMenu>[0];
        handler?: number;
        event?: string;
        cueId?: number;
        confirmation?: unknown;
        origin?: string;
        id?: number;
        revision?: number;
        generation?: number;
        ids?: number[];
        placement?: ClipboardPlacement;
        anchorMs?: number;
        snapMs?: number;
        source?: string;
        session?: number;
        target?: MarkerTarget;
        discard?: boolean;
        discardMarkerRevision?: number | null;
      },
    ) {
      switch (command) {
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'build_identity':
          return 'Development · 1a15ed9 · modified';
        case 'style_form':
          return structuredClone(styleForm);
        case 'style_start':
          return styleReview.id;
        case 'style_view':
          return structuredClone(styleReview);
        case 'font_start':
          return args.operation!.kind === 'inspect' ? 1 : 2;
        case 'font_view':
          return {
            ...structuredClone(args.id === 1 ? fontInventory : fontReview),
            id: args.id,
          };
        case 'style_cancel':
        case 'font_cancel':
          return null;
        case 'plugin_accept':
        case 'style_accept':
        case 'font_accept': {
          history.push(structuredClone(snapshot));
          snapshot = {
            ...snapshot,
            dirty: true,
            canUndo: true,
            revision: snapshot.revision + 1,
          };
          if (command === 'plugin_accept')
            snapshot.cues = snapshot.cues.map((cue) => ({
              ...cue,
              text: cue.text + '!',
            }));
          if (command === 'style_accept') {
            const title = snapshot.format!.styles.find(
              (style) => style.name === 'Title',
            )!;
            title.fields.find(([name]) => name === 'Fontsize')![1] = '42';
          }
          host.dataset.accepted = command;
          return structuredClone(snapshot);
        }
        case 'automatic_choices':
          return [];
        case 'plugin_choices':
          if (!new URLSearchParams(location.search).has('directEdge'))
            return [];
          return [
            {
              trust: {
                root: '/fixture',
                entry: 'general/general_plugin.js',
                fingerprint: hookSample.fingerprint,
              },
              path: '/fixture/general/general_plugin.js',
              name: hookSample.name,
              parameters: [],
              description: '',
              enabled: true,
              settings: [],
              cps: '',
              rs: '',
              filter: '0',
              shortcuts: {},
              gestures: { OnRangeStartDblClick: 'direct' },
            },
          ];
        case 'plugin_choices_save':
        case 'plugin_cancel':
          return null;
        case 'plugin_start':
          if (authoringTrial) return pluginReview.id;
          host.dataset.gestureStarts = String(
            Number(host.dataset.gestureStarts ?? 0) + 1,
          );
          if (host.dataset.gesture === 'rejected')
            throw new Error('Été & Tools — <b>東京</b>');
          return hookSample.id;
        case 'plugin_view':
          if (authoringTrial) return structuredClone(pluginReview);
          return {
            ...hookSample,
            mode: 'fix',
            phase: host.dataset.gesture === 'hold' ? 'preparing' : 'reviewing',
            general:
              host.dataset.gesture === 'unavailable'
                ? null
                : hookSample.general,
            error:
              host.dataset.gesture === 'error'
                ? 'Été & Tools — <b>東京</b>'
                : null,
            changesTotal: 0,
          };
        case 'preferences_get': {
          const preferences = structuredClone(defaultPreferences);
          if (language) {
            preferences.appearance.uiLanguage = language;
            preferences.automaticUpdates = false;
          }
          if (metricLayoutTrial === 'narrow')
            preferences.layout.timing.wavePct = 38;
          if (metricLayoutTrial === 'minimum')
            preferences.layout.timing.wavePct = 20;
          return {
            ...preferences,
            showQualityMetrics:
              editorTrial ||
              readDelay !== null ||
              defaultPreferences.showQualityMetrics,
          };
        }
        case 'recovery_status':
          return { entries: [], error: null };
        case 'plugin:event|listen':
          if (args.event !== 'workspace-action') return 2;
          handler = args.handler!;
          return 1;
        case 'plugin:event|unlisten':
          return null;
        case 'update_menu':
          menuState = args.state;
          if (clipboardTrial)
            host.dataset.cursorPasteEnabled = String(
              menuState?.enabled.includes('pasteCuesAtCursor'),
            );
          if (groupTrial) {
            host.dataset.midpointEnabled = String(
              menuState?.enabled.includes('splitInHalf'),
            );
            host.dataset.midpointReason = menuState?.splitInHalfReason ?? '';
            host.dataset.dialogueEnabled = String(
              menuState?.enabled.includes('mergeAsDialog'),
            );
          }
          return null;
        case 'quality_cancel':
          if (host.dataset.pauseFault === 'late') {
            host.dataset.pausing = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-pause', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.pausing;
            throw new Error('Late cancellation failure');
          }
          if (host.dataset.pauseFault) throw new Error('Worker still running');
          return null;
        case 'timing_metric': {
          const request = args.request as unknown as Parameters<
            typeof readTimingMetric
          >[0];
          const { cueId, startMs, endMs } = request;
          const cues = snapshot.cues
            .map((cue) => (cue.id === cueId ? { ...cue, startMs, endMs } : cue))
            .sort((a, b) => a.startMs - b.startMs);
          const index = cues.findIndex((cue) => cue.id === cueId);
          const cue = cues[index]!;
          const previous = cues[index - 1];
          const next = cues[index + 1];
          const latestEnd = Math.max(
            0,
            ...cues.slice(0, index).map((cue) => cue.endMs),
          );
          const milliseconds = endMs - startMs;
          const count = cue.text.length;
          host.dataset.metricRequests = String(++metricCount);
          host.dataset.lastMetric = JSON.stringify(request);
          if (host.dataset.holdMetric)
            await new Promise<void>((resolve) => {
              host.addEventListener('release-timing-metric', () => resolve(), {
                once: true,
              });
            });
          return {
            cps: { status: 'finite', value: (count * 1000) / milliseconds },
            rs: {
              status: 'finite',
              value: (count * 1000) / (milliseconds - 500),
            },
            rating: metricLayoutTrial ? 'fast_acceptable' : 'too_slow',
            previousGapMs: previous
              ? startMs - (latestEnd > startMs ? latestEnd : previous.endMs)
              : null,
            nextGapMs: next ? next.startMs - endMs : null,
          } satisfies TimingMetric;
        }
        case 'quality_read': {
          if (missingIndex && !host.dataset.indexPending) {
            host.dataset.indexPending = 'true';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-index', () => resolve(), {
                once: true,
              }),
            );
          }
          if (
            (inspectorTrial || coupledTrial) &&
            args.request?.revision &&
            host.dataset.holdRecheck
          ) {
            host.dataset.rechecking = 'true';
            await new Promise<void>((resolve) =>
              host.addEventListener(
                'release-recheck',
                () => {
                  delete host.dataset.holdRecheck;
                  resolve();
                },
                { once: true },
              ),
            );
          }
          if (explanationsTrial)
            await new Promise((resolve) =>
              setTimeout(resolve, Number(readDelay ?? 90)),
            );
          const view = emptyQuality(args);
          const fault =
            host.dataset.checkFault ??
            new URLSearchParams(location.search).get('checkFault');
          if (fault === 'read') throw { detail: 'Diagnostic: read timed out' };
          if (fault === 'worker')
            return { ...view, phase: 'failed', error: 'Worker failed' };
          if (fault === 'future') throw { kind: 'unknown' };
          if (fitTrial === 'provisional') {
            view.key.epoch = Number(host.dataset.fitProfileEpoch ?? 0);
            view.sceneSnapshot = fitSceneSnapshot(
              Number(host.dataset.fitSceneRevision ?? 7),
            );
            host.dataset.fitObserved = `${view.key.epoch}/${view.sceneSnapshot.revision}`;
          }
          const request = args.request!;
          if (
            host.dataset.textRefusal &&
            (request.draft?.kind === 'update' || request.draft === null)
          ) {
            view.draftError = 'Original draft diagnostic';
            view.draftProblem = host.dataset.textRefusal as NonNullable<
              QualityView['draftProblem']
            >;
          }
          if (request.draft?.kind === 'update')
            host.dataset.checkedText = request.draft.value.text;
          if (request.selected !== null) selectedForChecks = request.selected;
          const projection =
            request.selected === null
              ? null
              : issueProjection(request.selected);
          if (editorTrial && request.selected !== null) {
            const cue = snapshot.cues.find((c) => c.id === request.selected)!;
            const metric = structuredClone(qualityView.selected);
            const size = cue.text.length;
            const duration = cue.endMs - cue.startMs;
            Object.assign(metric.data, {
              cueId: String(cue.id),
              characters: size,
              lineCharacters: [size],
              durationMs: duration,
              rs: { status: 'finite', value: (size * 1000) / (duration - 500) },
              cps: { status: 'finite', value: (size * 1000) / duration },
            });
            metric.longestLine = size;
            view.selected = metric;
          }
          const findings = snapshot.cues
            .map((c) => c.id)
            .flatMap((id) =>
              issueProjection(id).issues.flatMap((issue) => issue.findings),
            );
          return {
            ...view,
            ...(provisionalTrial
              ? {
                  sceneSnapshot: sceneSnapshot('quick'),
                  sceneCoverage: 'partial',
                  scenePendingCues: snapshot.cues.length,
                }
              : {}),
            issueIndex: missingIndex ? null : fixtureIssueIndex(args, findings),
            selectedIssues: projection,
            findingsCount: findings.length,
            timingFindingsCount: findings.filter(
              (row) => row.rule === 'scene_start',
            ).length,
            affectedCues: new Set(findings.map((row) => row.cueId)).size,
            filteredCount: findings.length,
            filteredCues: new Set(findings.map((row) => row.cueId)).size,
            findings,
          };
        }
        case 'cue_fixes_start': {
          previewStarts.push(args.cueId!);
          const failure = host.dataset.cueFailure;
          if (failure === 'workerBusy') {
            host.dataset.retryPending = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-retry', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.retryPending;
          }
          if (failure === 'reviewOpen' && args.cueId === 35)
            throw { kind: failure, message: reviewInUse, waitId: ++nextWait };
          if (
            failure &&
            failure !== 'preview' &&
            failure !== 'accept' &&
            failure !== 'race'
          )
            throw { kind: failure, message: reviewInUse, waitId: null };
          if (cueRefusal && args.origin !== 'user')
            throw {
              kind: cueRefusal,
              message: reviewInUse,
              waitId: cueRefusal === 'reviewOpen' ? ++nextWait : null,
            };
          const id = ++fixId;
          plans.set(id, { cue: args.cueId!, version: args.revision! });
          return id;
        }
        case 'timing_slot_wait':
          if (host.dataset.cueFailure === 'reviewOpen') {
            await new Promise<void>((resolve) =>
              host.addEventListener('release-review', () => resolve(), {
                once: true,
              }),
            );
            return null;
          }
          if (cueRefusal === 'reviewOpen')
            await new Promise<void>((resolve) =>
              releaseWaits.set(args.id!, resolve),
            );
          return null;
        case 'timing_slot_cancel_wait':
          releaseWaits.get(args.id!)?.();
          releaseWaits.delete(args.id!);
          return null;
        case 'cue_fixes_view': {
          const plan = plans.get(args.id!)!;
          const coupled = coupledTrial && plan.cue === 35;
          const issues = issueProjection(plan.cue);
          const fixed = coupled
            ? issues.issues.filter((issue) => issue.rule !== 'spelling').length
            : inspectorTrial
              ? Number(plan.cue === 9)
              : plan.cue === 3
                ? 2
                : 1;
          return {
            id: args.id,
            key: {
              generation: 1,
              revision: plan.version,
              epoch: Number(host.dataset.planEpoch ?? 0),
              loaded: true,
            },
            cueId: String(plan.cue),
            phase:
              host.dataset.cueFailure === 'preview' ? 'failed' : 'reviewing',
            error:
              host.dataset.cueFailure === 'preview' ? 'Worker / 東京' : null,
            fixed,
            reflowed: coupled
              ? issues.issues.some((issue) => issue.rule === 'line_length')
              : !inspectorTrial && fixed > 0,
            languageCorrections: 0,
            startDeltaMs: inspectorTrial && fixed ? 255 : 0,
            endDeltaMs: inspectorTrial || !fixed ? 0 : coupled ? 500 : 100,
            provisional: provisionalTrial,
            sceneSnapshot: sceneSnapshot(
              provisionalTrial ? 'quick' : 'complete',
            ),
            remaining: Math.max(0, issues.count - fixed),
          };
        }
        case 'cue_fixes_cancel':
          return null;
        case 'cue_fixes_accept': {
          if (
            host.dataset.cueFailure === 'accept' ||
            host.dataset.cueFailure === 'race'
          )
            throw {
              kind:
                host.dataset.cueFailure === 'race'
                  ? 'publicationRace'
                  : 'other',
              message: 'Unconfirmed edit / 東京',
            };
          const plan = plans.get(args.id!)!;
          assert(plan.version === snapshot.revision, 'Stale fix accepted');
          history.push(structuredClone(snapshot));
          fixCount++;
          commands.push('fix');
          snapshot = {
            ...snapshot,
            revision: snapshot.revision + 1,
            canUndo: true,
            dirty: true,
            cues: snapshot.cues.map((c) =>
              c.id === plan.cue
                ? inspectorTrial
                  ? { ...c, startMs: 138255 }
                  : coupledTrial
                    ? {
                        ...c,
                        text: c.text.replace('early we', 'early\nwe'),
                        endMs: c.endMs + 500,
                      }
                    : { ...c, text: 'Fixed\ntext', endMs: c.endMs + 100 }
                : c,
            ),
          };
          return structuredClone(snapshot);
        }
        case 'scene_marker_target': {
          host.dataset.markerLookups = String(++markerLookups);
          host.dataset.markerAnchor = String(args.anchorMs);
          host.dataset.markerSource = args.source;
          if (host.dataset.holdMarker)
            await new Promise<void>((resolve) =>
              host.addEventListener('release-marker', () => resolve(), {
                once: true,
              }),
            );
          if (host.dataset.markerFailure) throw new Error('Frame • 東京');
          const atUs = Math.round(args.anchorMs! * 1000);
          return {
            session: media.session,
            stream: 0,
            revision: markerRevision,
            anchorMs: args.anchorMs,
            atUs,
            measured: args.source !== 'cursor',
            toleranceUs: 0,
            snapMs: args.snapMs,
            remove:
              manualAt !== null
                ? { atUs: manualAt, source: 'manual', measured: true }
                : null,
          };
        }
        case 'scene_marker_edit':
          assert(
            args.revision === snapshot.revision,
            'Marker edit used an obsolete document revision',
          );
          assert(
            args.target!.revision === markerRevision,
            'Marker edit used an obsolete scene target',
          );
          previousMarker = manualAt;
          manualAt = String(args.action) === 'add' ? args.target!.atUs : null;
          host.dataset.manualAt = String(manualAt);
          markerRevision++;
          snapshot = {
            ...snapshot,
            canUndo: true,
            canRedo: false,
            revision: snapshot.revision + 1,
          };
          return {
            generation: 1,
            revision: markerRevision,
            dirty: manualAt !== null,
          };
        case 'scene_marker_status':
          return {
            generation: 1,
            revision: markerRevision,
            dirty: manualAt !== null,
          };
        case 'scenes_view':
          return {
            snapshot: {
              ...sceneSnapshot(manualAt === null ? 'unavailable' : 'manual'),
              session: media.session,
              revision: markerRevision,
            },
            generation: 1,
            mode: 'visual',
            running: false,
            partial: true,
            cuts: manualAt === null ? [] : [manualAt / 1e6],
            total: manualAt === null ? 0 : 1,
          };
        case 'choose_file':
          if (authoringTrial)
            return args.kind === 'font'
              ? '/fixture/Fixture.ttf'
              : pluginReview.path;
          return '/temp/markers.vsfproject';
        case 'project_detach':
          return false;
        case 'create_project':
        case 'project_save':
          throw new Error('Modeled project save failure');
        case 'finish_exit':
          host.dataset.quitDiscard = String(args.discard);
          return null;
        case 'media_action': {
          const action = args.action as MediaAction;
          if (action.kind === 'status' && media.error)
            host.dataset.errorPolled = 'true';
          if (
            (action.kind === 'close' ||
              (action.kind === 'open' && media.error)) &&
            markerTrial
          ) {
            host.dataset.closeDiscard = String(args.discardMarkerRevision);
            if (args.discardMarkerRevision !== markerRevision)
              throw new Error('Stale marker discard');
            media.loaded = false;
            media.session++;
            snapshot = {
              ...snapshot,
              canUndo: false,
              canRedo: false,
              revision: snapshot.revision + 1,
            };
            return structuredClone(media);
          }
          // VFR sample with a boundary at 2.100 s. Distinguish an exact
          // seek to that new shot from the preceding 2.000 s frame.
          if (snapPreviewTrial && action.kind === 'previewPoint') {
            modelPlayback(
              media as typeof emptyStatus,
              action,
              [0, 1, 2, 2.1, 3, 5],
            );
          }
          if (systemMpvTrial) {
            if (
              action.kind === 'previewPoint' &&
              host.dataset.hold === 'previewPoint'
            ) {
              host.dataset.heldPreview = String(action.seconds);
              await new Promise<void>((resolve) =>
                host.addEventListener('release-previewPoint', () => resolve(), {
                  once: true,
                }),
              );
              // An exact seek on the modeled 10 fps player lands on a frame boundary.
              media.positionSeconds = Math.ceil(action.seconds * 10) / 10;
              return { ...media };
            }
            if (action.kind === 'step') stepPolls = 2;
            if (
              action.kind === 'status' &&
              stepPolls > 0 &&
              --stepPolls === 0
            ) {
              // The UI has rendered a poll at the pre-step position. Capture
              // that cursor before the next poll reports the completed step.
              host.dataset.intermediateCursor =
                host
                  .querySelector('[aria-label="Playback diagnostics"]')
                  ?.textContent?.match(/Edit cursor ([\d.]+) s/)?.[1] ?? '';
              media.positionSeconds =
                Math.round(media.positionSeconds * 10 + 1) / 10;
            }
            if (action.kind === 'startRun') {
              host.dataset.startRun = String(action.start);
              modelPlayback(media as typeof emptyStatus, action);
            }
          }
          if (auditionTrial) {
            if (action.kind === 'retargetRun')
              host.dataset.retargets = String(
                Number(host.dataset.retargets ?? 0) + 1,
              );
            modelPlayback(
              media as typeof emptyStatus,
              action,
              [0, 1, 2, 3, 4, 5, 8, 9, 12],
            );
            if (action.kind === 'status' && host.dataset.finishedRun) {
              media.runState = 'idle';
              media.paused = true;
              host.dataset.observedIdle = 'true';
            }
            host.dataset.run = media.runState;
            if (
              (action.kind === 'retargetRun' ||
                action.kind === 'pause' ||
                action.kind === 'previewPoint') &&
              host.dataset.hold === action.kind
            ) {
              const reply = structuredClone(media);
              host.dataset.waitingFor = action.kind;
              await new Promise<void>((resolve) =>
                host.addEventListener(
                  'release-' + action.kind,
                  () => resolve(),
                  { once: true },
                ),
              );
              return reply;
            }
            if (action.kind === 'clearLoop') host.dataset.clearedLoop = 'true';
          }
          if (auditionTrial && action.kind === 'startRun') {
            host.dataset.audition = JSON.stringify(action);
            media.paused = false;
            media.runState = 'running';
            // Keep the modeled play cursor inside both overlapping auditions.
            if (action.audition === 'end') media.positionSeconds = 3.8;
          }
          if (auditionTrial && action.kind === 'retargetRun')
            host.dataset.retarget = JSON.stringify(action);

          if (
            action.kind === 'status' &&
            host.dataset.lastRangeSeek &&
            sameFrameTrial
          ) {
            const sample = host.dataset.rangeSeekSample;
            host.dataset.observedRangeSample = sample ?? 'idle';
            if (sample === 'seeking')
              return {
                ...media,
                seeking: true,
                positionSeconds: Number(host.dataset.lastRangeSeek),
              };
          }
          if (action.kind === 'status' && host.dataset.settled) {
            media.seeking = false;
            media.positionSeconds = Number(host.dataset.settled);
            host.dataset.observed = host.dataset.settled;
          }
          if (action.kind === 'seek' || action.kind === 'previewPoint') {
            if (
              !(snapPreviewTrial && action.kind === 'previewPoint') &&
              !new URLSearchParams(location.search).has('echo')
            )
              media.positionSeconds = sameFrameTrial
                ? Math.round(action.seconds * media.nominalFrameRate) /
                  media.nominalFrameRate
                : action.seconds;
            host.dataset.lastSeek = String(action.seconds);
            host.dataset.seekCount = String(
              Number(host.dataset.seekCount ?? 0) + 1,
            );
          }
          if (action.kind === 'clearPlaySelection' && action.seek !== null) {
            host.dataset.lastRangeSeek = String(action.seek);
            host.dataset.seekCount = String(
              Number(host.dataset.seekCount ?? 0) + 1,
            );
            // The native command can acknowledge a close target at the old,
            // idle frame before the next poll sees decoding start.
          }
          if (snapPreviewTrial && action.kind === 'previewPoint')
            return { ...media, displayedFrameSeconds: null };
          return structuredClone(media);
        }
        case 'cue_split_midpoint': {
          assert(
            args.generation === snapshot.generation &&
              args.revision === snapshot.revision,
            'Midpoint query used stale version',
          );
          const cue = snapshot.cues.find((cue) => cue.id === args.cueId)!;
          if (cue.endMs - cue.startMs < 2)
            throw {
              problem: { kind: 'short', step: 1 },
              detail: 'Midpoint • 東京',
            };
          return Math.round((cue.startMs + cue.endMs) / 2);
        }
        case 'cue_group_actions': {
          await new Promise((resolve) => setTimeout(resolve, 60));
          assert(
            args.generation === snapshot.generation &&
              args.revision === snapshot.revision,
            'Group query used stale version',
          );
          const scenario = new URLSearchParams(location.search).get(
            'groupReply',
          );
          if (scenario === 'failure')
            throw new Error('Cannot read accepted cue selection');
          const reason =
            scenario === 'webvtt'
              ? { problem: { kind: 'webVttMarkup' }, detail: 'WebVTT • 東京' }
              : null;
          const empty = snapshot.cues.some(
            (cue) => args.ids?.includes(cue.id) && !cue.text,
          );
          return {
            mergeRun: reason,
            mergeAsDialog:
              reason ??
              (empty
                ? { problem: { kind: 'emptySpeaker' }, detail: 'Empty cue' }
                : null),
            deleteMany: null,
          };
        }
        case 'copy_cues':
        case 'paste_cues': {
          host.dataset.transfer = JSON.stringify({
            command,
            ids: args.ids,
            placement: args.placement,
            revision: args.revision,
          });
          host.dataset.clipboardCalls = String(++clipboardCalls);
          const failure =
            host.dataset.clipboardError ??
            new URLSearchParams(location.search).get('clipboardError');
          if (failure?.startsWith('clipboard'))
            throw {
              kind: 'rejected',
              message: 'Raw refusal',
              reason: { kind: failure, value: host.dataset.clipboardDetail },
            };
          if (command === 'copy_cues' && failure === 'outcomeUnknown')
            throw { kind: failure, message: 'Lost clipboard reply' };
          if (command === 'copy_cues')
            return {
              loss: null,
              count: args.ids!.length,
              startMs: 1000,
              endMs: 12000,
            };
          if (failure === 'staleRevision' || failure === 'documentReplaced')
            throw { kind: failure, message: 'Stale subtitle revision' };
          const start =
            args.placement?.kind === 'atCursor'
              ? args.placement.cursorMs
              : 2000;
          history.push(structuredClone(snapshot));
          const next = Math.max(...snapshot.cues.map((c) => c.id)) + 1;
          const added = [
            {
              id: next,
              startMs: start,
              endMs: start + 500,
              text: 'Inserted one',
            },
            {
              id: next + 1,
              startMs: start + 6000,
              endMs: start + 6500,
              text: 'Inserted two',
            },
          ];
          snapshot = {
            ...snapshot,
            revision: snapshot.revision + 1,
            cues: [...snapshot.cues, ...added].sort(
              (a, b) => a.startMs - b.startMs,
            ),
            dirty: true,
            canUndo: true,
          };
          if (failure === 'outcomeUnknown')
            throw { kind: failure, message: 'Lost paste reply' };
          return {
            document: structuredClone(snapshot),
            insertedIds: added.map((c) => c.id),
            loss: null,
            count: 2,
            startMs: start,
            endMs: start + 6500,
          };
        }
        case 'fit_cue_end': {
          assert(fitTrial, 'Unexpected cue-end fit');
          assert(
            args.generation === snapshot.generation &&
              args.revision === snapshot.revision,
            'Fit used a stale document version',
          );
          assert(
            args.cueId === 1 || args.cueId === 2,
            'Unexpected cue-end fit target',
          );
          const cue = snapshot.cues.find((cue) => cue.id === args.cueId)!;
          const endMs = cue.id === 1 ? 1950 : 8400;
          const message =
            cue.id === 1
              ? 'End −2050 ms · RS 3.6 → 20.0'
              : 'End +400 ms · RS 24.2 → 20.0';
          const confirmation = {
            cueId: cue.id,
            profileEpoch: 0,
            sceneSnapshot: fitSceneSnapshot(7),
            endMs,
          };
          host.dataset.fitCalls = String(++fitCalls);
          if (fitTrial === 'provisional' && !args.confirmation)
            return { document: null, confirmation, message };
          if (fitTrial === 'provisional') {
            assert(
              JSON.stringify(args.confirmation) ===
                JSON.stringify(confirmation),
              'Fit confirmation did not use the reviewed evidence',
            );
            if (host.dataset.sceneChanged)
              throw {
                kind: 'rejected',
                message: 'Scene evidence changed. Fit the cue end again.',
              };
          }
          if (cue.endMs === endMs)
            return {
              document: null,
              confirmation: null,
              message: 'Cue end held',
            };
          history.push(structuredClone(snapshot));
          snapshot = {
            ...snapshot,
            revision: snapshot.revision + 1,
            dirty: true,
            canUndo: true,
            cues: snapshot.cues.map((item) =>
              item.id === cue.id ? { ...item, endMs } : item,
            ),
          };
          return {
            document: structuredClone(snapshot),
            confirmation: null,
            message,
          };
        }
        case 'document_action': {
          const action = args.action as DocumentAction;
          if (action.kind === 'status') {
            if (clipboardTrial)
              host.dataset.statusReads = String(++statusReads);
            if (host.dataset.offline) throw new Error('Offline');
            return structuredClone(snapshot);
          }
          commands.push(action.kind);
          if (markerTrial && action.kind === 'save') {
            snapshot = { ...snapshot, dirty: false };
            host.dataset.savedSubtitle = snapshot.path ?? '';
          } else if (action.kind === 'edit') {
            if (groupTrial)
              await new Promise((resolve) => setTimeout(resolve, 120));
            editCount++;
            if (auditionTrial) host.dataset.acceptedEdits = String(editCount);
            if (host.dataset.editFailure) {
              host.dataset.editRequests = String(editCount);
              if (host.dataset.editFailure === 'staleRevision') {
                snapshot = { ...snapshot, revision: snapshot.revision + 1 };
                throw {
                  kind: 'staleRevision',
                  message: 'Refused a stale edit',
                };
              }
            }
            if (host.dataset.textRefusal) {
              host.dataset.editRequests = String(editCount);
              if (editCount > 1)
                await new Promise<void>((resolve) =>
                  host.addEventListener('release-edit', () => resolve(), {
                    once: true,
                  }),
                );
              throw {
                kind: 'rejected',
                message: 'Original edit diagnostic',
                reason: { kind: 'cueText', value: host.dataset.textRefusal },
              };
            }
            if (rejectEdit)
              throw { kind: 'rejected', message: 'Modeled invalid timing' };
            assert(
              args.revision === snapshot.revision,
              'Edit used stale version',
            );
            history.push(structuredClone(snapshot));
            snapshot = {
              ...snapshot,
              revision: snapshot.revision + 1,
              canUndo: true,
              dirty: true,
              cues: snapshot.cues.map((c) =>
                c.id === action.cueId
                  ? {
                      ...c,
                      text: action.text,
                      startMs: action.startMs,
                      endMs: action.endMs,
                    }
                  : c,
              ),
            };
            if (host.dataset.editFailure === 'outcomeUnknown')
              throw { kind: 'outcomeUnknown', message: 'Lost edit reply' };
          } else if (snapPreviewTrial && action.kind === 'create') {
            host.dataset.createdStart = String(action.startMs);
            snapshot = {
              ...snapshot,
              revision: snapshot.revision + 1,
              cues: [
                ...snapshot.cues,
                {
                  id: 99,
                  startMs: action.startMs,
                  endMs: action.endMs,
                  text: action.text,
                },
              ],
            };
          } else if (groupTrial && action.kind === 'mergeRun') {
            // The Rust parity test verifies serialization. This records the two UI routes' IPC.
            host.dataset.groupRequest = JSON.stringify({
              action,
              revision: args.revision,
            });
            history.push(structuredClone(snapshot));
            snapshot = {
              ...snapshot,
              revision: snapshot.revision + 1,
              canUndo: true,
              cues: [
                {
                  ...snapshot.cues[0]!,
                  endMs: 8000,
                  text: '- One issue\n- Three issues',
                },
                snapshot.cues[2]!,
              ],
            };
          } else if (groupTrial && action.kind === 'delete') {
            history.push(structuredClone(snapshot));
            snapshot = {
              ...snapshot,
              revision: snapshot.revision + 1,
              canUndo: true,
              cues: snapshot.cues.filter((cue) => cue.id !== action.cueId),
            };
          } else if (
            markerTrial &&
            (action.kind === 'undo' || action.kind === 'redo')
          ) {
            [previousMarker, manualAt] = [manualAt, previousMarker];
            host.dataset.manualAt = String(manualAt);
            markerRevision++;
            snapshot = {
              ...snapshot,
              canUndo: action.kind === 'redo',
              canRedo: action.kind === 'undo',
              revision: snapshot.revision + 1,
            };
          } else if (action.kind === 'undo') {
            const previous = history.pop()!;
            if (auditionTrial)
              host.dataset.remainingUndo = String(history.length);
            snapshot = {
              ...previous,
              revision: snapshot.revision + 1,
              canRedo: true,
            };
          } else if (action.kind === 'split') {
            if (groupTrial)
              host.dataset.splitRequest = JSON.stringify({
                action,
                revision: args.revision,
              });
            const cue = snapshot.cues.find((c) => c.id === action.cueId)!;
            history.push(structuredClone(snapshot));
            snapshot = {
              ...snapshot,
              revision: snapshot.revision + 1,
              canUndo: true,
              cues: snapshot.cues.flatMap((c) =>
                c === cue
                  ? [
                      { ...c, endMs: action.atMs },
                      { ...c, id: 4, startMs: action.atMs },
                    ]
                  : [c],
              ),
            };
          } else throw new Error(`Unexpected document action ${action.kind}`);
          return structuredClone(snapshot);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
async function select(id: number) {
  await until(() => !!menuState && !!menuState!.enabled.includes('settings'));
  host.querySelector<HTMLButtonElement>(`[data-cue-id="${id}"]`)!.click();
  await until(
    () =>
      selectedForChecks === id &&
      !!menuState?.enabled.includes('settings') &&
      editor().value === snapshot.cues.find((c) => c.id === id)!.text,
  );
}
async function run() {
  const app = mount(App, { target: host });
  if (groupTrial) {
    host.addEventListener('fixture-playback-error', () => {
      media.loaded = false;
      media.error = 'Fixture playback failed';
    });
    if (snapPreviewTrial)
      host.addEventListener('fixture-show-diagnostics', () =>
        callbacks.get(handler)?.({ payload: 'diagnostics' }),
      );
    if (auditionTrial)
      host.addEventListener('fixture-audition-action', (e) =>
        callbacks.get(handler)?.({
          payload: (e as CustomEvent<string>).detail,
        }),
      );
    host.addEventListener('fixture-native-clipboard', (e) =>
      callbacks.get(handler)?.({ payload: (e as CustomEvent<string>).detail }),
    );
    host.addEventListener('fixture-native-midpoint', () =>
      callbacks.get(handler)?.({ payload: 'splitInHalf' }),
    );
    host.addEventListener('fixture-native-dialogue', () =>
      callbacks.get(handler)?.({ payload: 'mergeAsDialog' }),
    );
    return;
  }
  if (inspectorTrial) {
    host.addEventListener('fixture-native-action', (e) =>
      callbacks.get(handler)?.({ payload: (e as CustomEvent<string>).detail }),
    );
    await until(() => !!menuState?.enabled.includes('problems'));
    await chooseCommand(host, 'problems');
    return;
  }
  if (explanationsTrial) return;
  try {
    await until(
      () =>
        !!menuState && !!menuState!.enabled.includes('settings') && !!editor(),
    );
    assert(
      ![...host.querySelectorAll('.editor button')].some((b) =>
        ['Apply', 'Revert'].includes(b.textContent!.trim()),
      ),
      'Explicit draft controls remain',
    );
    type('Pause commit');
    await until(() => snapshot.cues[0]!.text === 'Pause commit');
    assert(
      editCount === 1 && !editor().readOnly,
      'Pause did not commit exactly once',
    );
    type('Blur commit');
    editor().blur();
    await until(() => snapshot.cues[0]!.text === 'Blur commit');
    assert(editCount === 2, 'Blur duplicated commit');
    type('Discard unsent');
    await until(() => !button('Discard draft').disabled);
    button('Discard draft').click();
    await until(
      () =>
        editor().value === 'Blur commit' &&
        document.activeElement?.tagName === 'CANVAS',
    );
    assert(editCount === 2, 'Discard sent an unsent draft');
    passed(
      'Editor has no Apply/Revert; pause and blur commit, Discard draft restores accepted text',
    );

    type('Before selection');
    await select(2);
    assert(
      snapshot.cues[0]!.text === 'Before selection' && editCount === 3,
      'Selection lost latest typing',
    );
    passed('Moving to another cue commits the previous text first');
    const heights: number[] = [];
    for (const id of [1, 2, 3]) {
      stage = `select ${id}`;
      await select(id);
      stage = `chips ${id}`;
      await until(
        () =>
          host.querySelectorAll('.issue-strip [aria-pressed]').length ===
          Math.min(id === 1 ? 1 : id === 2 ? 3 : 5, 3),
      );
      assert(
        host
          .querySelector('.issue-strip .detail')!
          .textContent!.includes('Reading speed 50') &&
          !host
            .querySelector('.issue-strip .detail')!
            .textContent!.includes('Reflow'),
        'Only the selected speed group should be explained',
      );
      heights.push(
        host.querySelector('.issue-strip')!.getBoundingClientRect().height,
      );
    }
    assert(
      host.querySelector('.toolbar')!.textContent!.includes('9 issues'),
      'Toolbar counts all findings, not the three affected cues',
    );
    assert(
      heights.every((height) => height === heights[0]),
      'Issue count changed strip height',
    );
    const previousPreset = host
      .querySelector('.workspace')
      ?.getAttribute('data-preset');
    button('+2').click();
    await until(
      () =>
        host.querySelectorAll('dialog[aria-label="All cue issues"][open] li')
          .length === 5,
    );
    button('Show all issues in file').click();
    await until(() => {
      const findings = host.querySelectorAll(
        '[aria-label="Subtitle issues and fixes"] .finding',
      );
      return (
        [...findings].filter((finding) =>
          finding.querySelector('button')?.textContent?.startsWith('Cue 3 ·'),
        ).length === 5
      );
    });
    const listedIssues = [
      ...host.querySelectorAll(
        '[aria-label="Subtitle issues and fixes"] .finding',
      ),
    ]
      .filter((finding) =>
        finding.querySelector('button')?.textContent?.startsWith('Cue 3 ·'),
      )
      .map((finding) => finding.querySelector('small')?.textContent);
    assert(
      issueProjection(3).issues.every((issue) =>
        listedIssues.includes(issue.findings[0]!.explanation),
      ),
      'Issues dock lists all five findings for the selected cue',
    );
    assert(
      host.querySelector('.workspace')?.getAttribute('data-preset') ===
        previousPreset,
      'Issue overflow keeps the current layout',
    );
    host
      .querySelector<HTMLButtonElement>('[aria-label="Close review panel"]')!
      .click();
    await until(() => !host.querySelector('[aria-label="Review panel"]'));
    passed(
      'One, three and five issues keep fixed height; overflow lists all five groups in the cue dialog before opening Issues',
    );

    stage = 'waiting for cue preview reason';
    cueRefusal = 'reviewOpen';
    await select(2);
    await select(3);
    await until(
      () =>
        host.querySelector('.fix-reason')?.getAttribute('title') ===
          reviewInUse &&
        host.querySelector('.fix-reason')?.textContent?.trim() ===
          'Finish the timing review first.',
    );
    const strip = host.querySelector('.issue-strip')!;
    assert(
      strip.getBoundingClientRect().height === heights[0],
      'A waiting cue fix shifted the issue strip',
    );
    assert(
      !strip.querySelector('[role="alert"]') &&
        !host.querySelector('.activity-slot.visible'),
      'A background cue request announced activity',
    );
    assert(
      ![...strip.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'Retry fixes',
      ),
      'An automatic cue preview offered to replace the open review',
    );
    const attempts = previewStarts.length;
    await new Promise((resolve) => setTimeout(resolve, 2100));
    assert(
      previewStarts.length === attempts,
      'Open review polled cue_fixes_start',
    );
    const oldWait = nextWait;
    await select(2);
    await until(() => releaseWaits.has(nextWait) && nextWait !== oldWait);
    assert(!releaseWaits.has(oldWait), 'Selection kept the old cue waiting');
    await select(3);
    await until(
      () =>
        releaseWaits.size === 1 &&
        previewStarts.at(-1) === 3 &&
        !!host.querySelector('.fix-reason'),
    );
    assert(
      previewStarts.slice(attempts).join(',') === '2,3',
      'A selection change retried a stale cue preview',
    );
    const beforeRelease = previewStarts.length;
    // Cancel releases the slot without changing the selected cue or document.
    const reviewRevision = snapshot.revision;
    cueRefusal = null;
    for (const resolve of releaseWaits.values()) resolve();
    releaseWaits.clear();
    stage = 'automatic cue preview after Cancel';
    await until(() =>
      [...host.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'Fix 2 issues',
      ),
    );
    assert(
      previewStarts.slice(beforeRelease).join(',') === '3',
      'Slot release must retry exactly once for the current cue',
    );
    assert(
      snapshot.revision === reviewRevision,
      'Cancel changed the document revision',
    );
    // Identical wording from a different kind must still permit an explicit retry.
    cueRefusal = 'rejected';
    await select(2);
    await select(3);
    await until(() =>
      [...strip.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'Retry fixes' && !b.disabled,
      ),
    );
    button('Retry fixes').click();
    await until(() =>
      [...strip.querySelectorAll('button')].some(
        (b) => b.textContent?.trim() === 'Fix 2 issues',
      ),
    );
    cueRefusal = null;
    const before = structuredClone(snapshot);
    button('Fix 2 issues').click();
    await until(() => fixCount === 1 && editor().value === 'Fixed\ntext');
    assert(
      snapshot.revision === before.revision + 1,
      'Fix dispatched multiple accepted edits',
    );
    button('Undo').click();
    await until(() => editor().value === before.cues[2]!.text);
    assert(
      JSON.stringify(snapshot.cues) === JSON.stringify(before.cues),
      'One Undo failed to restore full modeled fix',
    );
    passed(
      'Fix N sends one acceptance and one Undo restores text and timing (modeled IPC)',
    );

    const oldStart = snapshot.cues[2]!.startMs;
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Start forward one frame"]',
      )!
      .click();
    await until(() => snapshot.cues[2]!.startMs === oldStart + 40);
    passed(
      'Frame nudge uses supplied cadence while exact fields remain editable',
    );
    rejectEdit = true;
    type('Retain rejected edit');
    escape();
    await until(() => !!host.querySelector('#cue-commit-error'));
    assert(
      editor().value === 'Retain rejected edit' &&
        document.activeElement === editor() &&
        editor().getAttribute('aria-invalid') === 'true' &&
        host
          .querySelector('#cue-commit-error')!
          .textContent!.includes('Modeled invalid timing'),
      'Rejection erased text or omitted error',
    );
    const rejectedCount = editCount;
    await new Promise((r) => setTimeout(r, 850));
    assert(editCount === rejectedCount, 'Rejected edit retried automatically');
    button('Discard draft').click();
    await until(() => editor().value === snapshot.cues[2]!.text);
    rejectEdit = false;
    passed(
      'Rejected Escape keeps focus and an inline reason until explicit discard',
    );
    await select(1);
    media.positionSeconds = 2;
    await new Promise((r) => setTimeout(r, 250));
    type('Split mid-draft');
    const firstCommand = commands.length;
    callbacks.get(handler)!({ payload: 'splitCue' });
    await until(() => snapshot.cues.length === 4);
    assert(
      commands.slice(firstCommand).join(',') === 'edit,split',
      'Split did not commit text first',
    );
    assert(
      snapshot.cues.filter((c) => c.text === 'Split mid-draft').length === 2,
      'Split used old text',
    );
    passed(
      'Split remains available mid-draft and executes after the text commit',
    );
    heading.textContent = `PASS: all ${output.children.length} cue editor checks`;
  } finally {
    await unmount(app);
  }
}
void run().catch((error) => (heading.textContent = `FAIL: ${String(error)}`));
