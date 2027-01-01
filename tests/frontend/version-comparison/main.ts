import { english } from '../../../src/lib/i18n/language';
import { modelPlayback } from '../model-playback';
import { DraftSafetyModel } from './draft-safety-model';
import { qualitySettingsData } from '../quality-settings-data';
import { mount, tick, unmount } from 'svelte';
import App from '../../../src/App.svelte';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type DocumentSnapshot,
  type DocumentAction,
  type MediaAction,
  type ReviewAction,
  type ReviewReply,
  type ReviewChange,
  type ReviewThread,
} from '../../../src/lib/client';
import { sceneView, waveformView } from '../ipc-contract-samples';
import { emptyQuality } from '../empty-quality';
import { matchesShortcut } from '../../../src/lib/workspace/action-registry';
import { chooseCommand } from '../command-discovery';
const host = document.querySelector<HTMLElement>('#test')!;
let doc: DocumentSnapshot = structuredClone(emptyDocument);
let storedLayout = structuredClone(defaultPreferences.layout);
let media = { ...emptyStatus, available: true };
let newer = false;
const reviewLayout = new URLSearchParams(location.search).get('reviewLayout');
let renderingNotice: ReviewReply['renderingNotice'];
let exported = false;
let importCase: 'same' | 'new' | 'different' = 'same';
const imports: string[] = [];
const revertReason =
  'Revert needs the same format (working: SRT, original: WebVTT).';
const formatMismatch = { working: 'SRT', other: 'ASS', canConvert: true };
let mixedOriginal = false;
let mixedPackage = false;
let previousCues: typeof doc.cues | null = null;
let starts = 0;
let queryCount = 0;
let discussion: ReviewThread | null = null;
let secondThread: ReviewThread | null = null;
const inclusive = new URLSearchParams(location.search).has('inclusive');
const reviewMetrics = new URLSearchParams(location.search).has('metrics');
const reviewDrafts = new URLSearchParams(location.search).has('reviewDrafts');
let commentedKey = '';
function discussionPage() {
  const c = rows.find((c) => c.key === commentedKey);
  return {
    rows:
      c && discussion
        ? {
            [c.key + '/' + c.original[0]!.source_index]: secondThread
              ? [discussion, secondThread]
              : [discussion],
          }
        : {},
    detached: !c && discussion ? [discussion] : [],
    exported: [],
    blockCounts: blockMode ? { 0: 1 } : {},
    open:
      discussion &&
      ![...discussion.messages]
        .reverse()
        .find((m) => m.type !== 'comment')
        ?.type?.includes('resolve')
        ? 1
        : 0,
  };
}
let epoch = 0;
let savedCopies = 0;
let savedCueText: string | undefined;
let held: Promise<void> | null = null;
let release: () => void = () => {};
const files: string[] = [];
const history: ReviewChange[][] = [];
const options = {
  tolerance_ms: 1,
  ignore_tags: false,
  ignore_line_breaks: false,
  ignore_whitespace: true,
};
function cue(id: number, text: string, start = 1000) {
  return {
    source_index: id - 1,
    cue_id: id,
    start_ms: start,
    end_ms: start + 2000,
    text,
    reading: text,
    style: null,
    actor: null,
    characters: text.length,
    line_lengths: [text.length],
    speed_band: 'a_bit_slow' as const,
    cps: { status: 'finite' as const, value: 5 },
    reading_speed: { status: 'finite' as const, value: 10 },
  };
}
function change(i: number): ReviewChange {
  return {
    key: `change${i}`,
    kind: i === 1 ? 'timing' : 'text',
    original: [cue(i, 'Original')],
    revised: [cue(i, 'Revised', i === 1 ? 1240 : 1000)],
    words: [
      { kind: 'removed', text: 'Original' },
      { kind: 'added', text: 'Revised' },
    ],
    text_changed: i !== 1,
    timing_changed: i === 1,
    style_changed: false,
  };
}
let rows: ReviewChange[] = Array.from({ length: 201 }, (_, i) => change(i + 1));
rows[100] = {
  ...rows[100]!,
  kind: 'split',
  original: [{ ...cue(101, 'Original', 301000), end_ms: 306000 }],
  revised: [cue(101, 'Part one', 301000), cue(102, 'Part two', 304000)],
};
let blockMode = false;
let fetchedRemovals = 0;
const blockRow = {
  row: 0,
  block: {
    first: 0,
    end: 3,
    delta_ms: 400,
    start_ms: 1000,
    end_ms: 9400,
    revised_start_ms: 1400,
    revised_end_ms: 9400,
  },
  firstCue: 1,
  lastCue: 3,
};
type Filter = Extract<ReviewAction, { kind: 'query' }>['filter'];
function filterKey(filter: Filter) {
  return typeof filter === 'object' && filter
    ? JSON.stringify(filter)
    : (filter ?? 'all');
}
function matches(c: ReviewChange, filter: Filter) {
  if (c.kind === 'unchanged') return false;
  if (!filter) return true;
  const kinds = typeof filter === 'string' ? [filter] : filter.kinds;
  const cues = c.revised.length ? c.revised : c.original;
  return (
    (typeof filter === 'string' ||
      cues.some(
        (q) =>
          q.end_ms > (filter.startMs ?? -1) &&
          q.start_ms < (filter.endMs ?? Infinity),
      )) &&
    (!kinds.length ||
      kinds.includes(c.kind) ||
      (c.kind === 'text_and_timing' &&
        (kinds.includes('text') || kinds.includes('timing'))))
  );
}
function displayed(expanded: readonly number[], filter: Filter) {
  const filtered = rows.filter((c) => matches(c, filter));
  return (!filter || typeof filter === 'string') &&
    blockMode &&
    !expanded.includes(0)
    ? filtered.filter((c) => c !== rows[1] && c !== rows[2])
    : filtered;
}
function reply(): ReviewReply {
  return {
    key: { generation: doc.generation, revision: doc.revision, epoch },
    context: doc.review ?? null,
    discussion: structuredClone(discussionPage()),
    document: null,
    working: false,
    ...(renderingNotice && { renderingNotice }),
    matched: rows.length,
    statistics: {
      original_cues: 201,
      changes: rows.length,
      added_cues: 0,
      text_cues: reviewLayout ? Math.max(0, rows.length - 1) : 200,
      timing_cues: 1,
      style_cues: 0,
      changed_cues: 201,
      text_percent: reviewLayout ? (rows.length ? 80.5 : 0) : 99.5,
      timing_percent: reviewLayout ? (rows.length ? 19.5 : 0) : 0.5,
      total_percent: rows.length ? 100 : 0,
      ...(inclusive && {
        original_cues: 201,
        added_cues: 1,
        text_cues: 100,
        timing_cues: 0,
        changed_cues: 100,
        text_percent: 10000 / 201,
        timing_percent: 0,
        total_percent: 10000 / 201,
        including_additions: {
          denominator: 202,
          text_cues: 101,
          timing_cues: 1,
          changed_cues: 101,
          text_percent: 50,
          timing_percent: 100 / 202,
          total_percent: 50,
        },
      }),
    },
    rows: structuredClone(rows),
    total: rows.length,
    error: null,
    newerOriginal: null,
  };
}
function presentation(): NonNullable<ReviewReply['presentation']> {
  const entries = rows.map((c, index) => ({
    key: c.key,
    index,
    occurrence: rows[index - 1]?.key === c.key ? 1 : 0,
    kind: c.kind,
    sourceIndex: (c.revised[0] ?? c.original[0])!.source_index,
    revised: c.revised.map((q) => q.cue_id),
    nextCue:
      c.kind === 'removed'
        ? (rows.slice(index + 1).find((r) => r.revised.length)?.revised[0]
            ?.cue_id ?? null)
        : null,
    hasThreads: !!discussion && c.key === commentedKey,
    open: c.key === commentedKey && discussionPage().open > 0,
    block: blockMode && index < 3 ? 0 : null,
    ...(reviewLayout &&
      c.kind === 'split' && {
        bandChange: {
          original: ['perfect' as const],
          revised: ['too_fast' as const, null],
        },
      }),
    shiftMs: blockMode && index < 3 ? 400 : null,
  }));
  return {
    rows: entries.filter((row) => row.kind !== 'unchanged' || row.hasThreads),
    overview: {
      width_ms: 10000,
      buckets: !entries.length
        ? []
        : reviewLayout
          ? [
              { total: 2, kinds: [0, 0, 0, 0, 0, 2], first: 0 },
              { total: 1, kinds: [0, 0, 0, 0, 0, 1], first: 2 },
              { total: 3, kinds: [0, 0, 3, 0, 0, 0], first: 3 },
            ]
          : [
              {
                total: entries.length,
                kinds: [0, 0, 0, entries.length - 1, 0, 1],
                first: 0,
              },
            ],
    },
  };
}
function loaded(path: string) {
  doc = {
    ...emptyDocument,
    loaded: true,
    generation: doc.generation + 1,
    path,
    cues: Array.from({ length: 201 }, (_, i) => ({
      id: i + 1,
      startMs: (i === 0 ? 1240 : 1000) + i * 3000,
      endMs: 3000 + i * 3000,
      text: 'Revised',
    })),
  };
}
const removalLanguage = new URLSearchParams(location.search).get(
  'removalLanguage',
);
const safety = new URLSearchParams(location.search).has('draftSafety')
  ? new DraftSafetyModel(
      host,
      () => doc,
      () => media,
    )
  : null;
let menuListener = 0;
const callbacks = new Map<number, (value: unknown) => void>();
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback(callback: (v: unknown) => void) {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback() {},
    async invoke(command: string, args: Record<string, unknown>) {
      if (reviewDrafts && JSON.stringify(args).includes('PRIVATE DRAFT'))
        host.dataset.leak = command;
      if (safety) {
        const result = await safety.invoke(command, args);
        if (result !== undefined) return result;
      }
      switch (command) {
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'plugin:event|listen':
          if (args.event === 'workspace-action')
            menuListener = Number(args.handler);
          return args.handler;
        case 'plugin:event|unlisten':
        case 'update_menu':
          return;
        case 'layout_save':
          storedLayout = structuredClone(args.layout as typeof storedLayout);
          return;
        case 'copy_review_change':
          host.dataset.copyRequest = JSON.stringify(args);
          if (host.dataset.failCopy) throw new Error('Clipboard busy');
          return null;
        case 'preferences_save':
          if (host.dataset.rejectPreference)
            throw { kind: 'detail', detail: 'EIO • Élodie 東京' };
          host.dataset.display = JSON.stringify(
            (args.draft as typeof defaultPreferences).reviewDisplay,
          );
          return { epoch: 2, preferences: args.draft, previous: args.baseline };
        case 'preferences_get':
          return structuredClone({
            ...defaultPreferences,
            ...(removalLanguage && {
              automaticUpdates: false,
              appearance: {
                ...defaultPreferences.appearance,
                uiLanguage: removalLanguage,
              },
            }),
            layout: storedLayout,
          });
        case 'quality_read': {
          const result = emptyQuality(args);
          if (reviewMetrics) result.profile.rules.lines.maximumCharacters = 4;
          return result;
        }
        case 'quality_cancel':
          return null;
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
        case 'choose_file':
          files.push(String(args.kind));
          return args.kind === 'reviewOriginal'
            ? mixedOriginal
              ? '/original.vtt'
              : '/original.srt'
            : args.kind === 'reviewRevised'
              ? '/revised.srt'
              : args.kind === 'comparisonReport'
                ? '/report.html'
                : args.kind === 'saveSubtitles'
                  ? String(args.current)
                  : '/media.mp4';
        case 'media_action': {
          const a = args.action as MediaAction;
          modelPlayback(media, a);
          if (a.kind === 'seek') host.dataset.lastSeek = String(a.seconds);
          if (safety && a.kind === 'seek')
            media = { ...media, positionSeconds: a.seconds };
          if (a.kind === 'open')
            media = {
              ...media,
              loaded: true,
              session: 1,
              durationSeconds: 120,
              nominalFrameRate: 25,
            };
          if (a.kind === 'close') media = { ...emptyStatus, available: true };
          return structuredClone(media);
        }
        case 'document_action': {
          const a = args.action as DocumentAction;
          if (a.kind === 'open') loaded(a.path);
          if (a.kind === 'save') {
            if (host.dataset.rejectSave)
              throw { kind: 'rejected', message: 'Save refused' };
            savedCueText = doc.cues[0]?.text;
            doc.dirty = false;
          }
          if (a.kind === 'edit') {
            doc.canUndo = true;
            doc.revision++;
            doc.dirty = true;
            Object.assign(
              doc.cues.find((c) => c.id === a.cueId)!,
              {
                text: a.text,
                startMs: a.startMs,
                endMs: a.endMs,
              },
            );
          }
          if (a.kind === 'undo') {
            if (previousCues) {
              doc.cues = previousCues;
              previousCues = null;
            }
            rows = history.pop() ?? rows;
            doc.revision++;
          }
          return structuredClone(doc);
        }
        case 'review_action': {
          const a = args.action as ReviewAction;
          if (a.kind === host.dataset.rejectReview)
            throw JSON.parse(host.dataset.reviewFailure!);
          if (a.kind === 'sceneChanges') {
            doc.review = {
              ...doc.review!,
              epoch: ++epoch,
              sceneCount: a.path ? 1 : 0,
            };
            return reply();
          }
          if (a.kind === 'referenceRows') {
            const held = host.dataset.holdReference;
            if (held) {
              host.dataset.waitingReference = 'yes';
              await new Promise<void>((resolve) =>
                host.addEventListener('release-reference', () => resolve(), {
                  once: true,
                }),
              );
            }
            return {
              ...reply(),
              referenceRows: a.indices.map((i) =>
                i === 1
                  ? []
                  : [
                      {
                        number: i + 1,
                        text: held ? 'Old result' : '<b>Source ' + i + '</b>',
                      },
                    ],
              ),
            };
          }
          if (a.kind === 'inspectPackage')
            return {
              ...reply(),
              inspection: {
                case: safety?.inspectionCase ?? importCase,
                digest: safety?.digest ?? 'fixture',
                ...(mixedPackage && { formatMismatch }),
                exportedBy: safety?.digest === 'updated' ? 'Morgan' : 'Sam',
                exportedAtMs: 21,
              },
            };
          if (a.kind === 'importPackage') {
            imports.push(a.choice);
            if (a.choice === 'open') {
              doc = {
                ...doc,
                generation: doc.generation + 1,
                path: null,
                dirty: true,
              };
            }
            if (a.choice === 'useTheirs') {
              previousCues = structuredClone(doc.cues);
              doc.cues = [{ ...doc.cues[0]!, text: 'Incoming' }];
              doc.revision++;
              doc.canUndo = true;
            }
            doc.review = { ...doc.review!, epoch: ++epoch, round: 2 };
            return {
              ...reply(),
              document: structuredClone(doc),
              notice: {
                added: Number(host.dataset.added ?? 1),
                resolved: Number(host.dataset.resolved ?? 0),
              },
            };
          }
          if (a.kind === 'comment') {
            const edit = a.edit;
            host.dataset.edit = JSON.stringify(edit);
            if (host.dataset.commentFailure)
              throw JSON.parse(host.dataset.commentFailure);
            if (edit.kind === 'post') {
              if (edit.text.includes('REJECT'))
                throw new Error('Refused comment');
              commentedKey = edit.changeKey;
              const c = rows.find((c) => c.key === commentedKey)!;
              discussion = {
                id: 'thread',
                first_message_id: 'first',
                anchor: {
                  kind: 'change',
                  change_key: c.key,
                  change_kind: c.kind,
                  original: c.original,
                  revised: c.revised,
                },
                messages: [
                  {
                    id: 'first',
                    author: a.author,
                    at_ms: Date.now(),
                    type: 'comment',
                    text: edit.text,
                  },
                ],
              };
            } else if (edit.kind === 'reply' && discussion) {
              const thread =
                secondThread?.id === edit.threadId ? secondThread : discussion;
              thread.messages.push({
                id: 'm' + thread.messages.length,
                author: a.author,
                at_ms: Date.now(),
                type: edit.event,
                ...(edit.text ? { text: edit.text } : {}),
              });
            }
            doc.review = { ...doc.review!, epoch: ++epoch, dirty: true };
            return reply();
          }
          if (a.kind === 'threads' || a.kind === 'navigateThread') {
            const r = reply();
            r.rows = rows.filter((c) => c.key === commentedKey);
            r.total = r.rows.length + (r.discussion?.detached.length ?? 0);
            r.position = 1;
            r.threadId = discussion?.id ?? null;
            if (
              a.kind === 'navigateThread' &&
              host.dataset.delayThread &&
              discussion &&
              r.discussion
            ) {
              const delayed = host.dataset.delayThread;
              delete host.dataset.delayThread;
              host.dataset.waitingThread = delayed;
              await new Promise<void>((resolve) =>
                host.addEventListener('release-thread', () => resolve(), {
                  once: true,
                }),
              );
              host.dataset.finishedThread = delayed;
              if (delayed === 'error')
                throw new Error('Old thread lookup failed');
              r.position = 201;
              r.rows = [];
              r.threadId = 'older';
              const detached = structuredClone(discussion);
              detached.id = 'older';
              detached.anchor.revised[0]!.start_ms = 17000;
              r.discussion.detached = [detached];
            }
            return r;
          }
          if (a.kind === 'inspect') return { ...reply(), newerOriginal: newer };
          if (a.kind === 'attach') {
            if (host.dataset.rejectAttach)
              throw new Error('Original unavailable');
            doc.review = {
              epoch: ++epoch,
              dirty: true,
              path: a.path,
              options,
              ...(mixedOriginal && {
                revertMismatch: {
                  working: 'SRT',
                  other: 'WebVTT',
                  canConvert: false,
                },
              }),
            };
            return { ...reply(), document: structuredClone(doc) };
          }
          if (a.kind === 'start') {
            savedCopies++;
            doc.path = a.path;
            doc.generation++;
            doc.review = {
              epoch: ++epoch,
              dirty: true,
              path: doc.review?.path ?? '/revised.srt',
              options,
            };
            return { ...reply(), document: structuredClone(doc) };
          }
          if (a.kind === 'detach') {
            doc.review = { epoch: ++epoch, dirty: true, path: null, options };
            return { ...reply(), document: structuredClone(doc) };
          }
          if (a.kind === 'options') {
            if (host.dataset.staleReview) {
              const stale = reply();
              return {
                ...stale,
                key: { ...stale.key, revision: doc.revision + 1 },
              };
            }
            doc.review = { ...doc.review!, options: a.options, epoch: ++epoch };
            return { ...reply(), document: structuredClone(doc) };
          }
          if (a.kind === 'query') {
            const captured = reply();
            const filter = filterKey(a.filter);
            if (host.dataset.holdFilter === filter) {
              host.dataset.waitingFilter = filter;
              await new Promise<void>((resolve) =>
                host.addEventListener('release-' + filter, () => resolve(), {
                  once: true,
                }),
              );
            }
            if (host.dataset.rejectFilter === filter) {
              host.dataset.rejectedFilter = filter;
              throw new Error('Comparison page read failed');
            }
            queryCount++;
            starts++;
            if (held) await held;
            if (
              new URLSearchParams(location.search).get('mode') === 'heldPage' &&
              a.key.revision === 1 &&
              !rows.some((row) => row.kind === 'added')
            ) {
              host.dataset.waitingPage = 'true';
              await new Promise<void>((resolve) =>
                host.addEventListener('fixture-release-page', () => resolve(), {
                  once: true,
                }),
              );
              rows.push({ ...change(1), kind: 'added', original: [] });
            }
            const filtered = displayed(a.expanded ?? [], a.filter);
            return {
              ...captured,
              ...(doc.review?.sceneCount && {
                sceneWindows: filtered.map(() => ({
                  total: 1,
                  markers: [{ ms: 1100, original: true, revised: false }],
                })),
              }),
              presentation: a.presentation ? presentation() : undefined,
              blocks:
                (!a.filter || typeof a.filter === 'string') &&
                blockMode &&
                a.offset === 0 &&
                filtered[0] === rows[0]
                  ? [blockRow]
                  : [],
              rows: filtered.slice(a.offset, a.offset + a.limit),
              total: filtered.length,
              matched: filtered.length,
              visibleIndices: filtered.map((c) => rows.indexOf(c)),
            };
          }
          if (a.kind === 'projectRemovals') {
            fetchedRemovals += a.indices.length;
            return { ...reply(), rows: a.indices.map((i) => rows[i]!) };
          }
          if (a.kind === 'projection')
            return {
              ...reply(),
              rows: rows
                .filter((c) =>
                  c.revised.some((cue) => a.ids.includes(cue.cue_id)),
                )
                .slice(0, 200)
                .map((c) =>
                  c.revised[0]?.cue_id === 8 ? { ...c, kind: 'unchanged' } : c,
                ),
            };
          if (a.kind === 'navigate') {
            const stops = displayed(a.expanded ?? [], a.filter);
            const insideCollapsed =
              blockMode &&
              !(a.expanded ?? []).includes(0) &&
              a.cueId !== null &&
              a.cueId <= 3;
            const index = insideCollapsed
              ? 0
              : stops.findIndex((c) =>
                  a.from
                    ? c.key === a.from.changeKey
                    : c.revised.some((cue) => cue.cue_id === a.cueId),
                );
            const next = Math.max(
              0,
              Math.min(stops.length - 1, index + (a.forward ? 1 : -1)),
            );
            return {
              ...reply(),
              blocks: blockMode && next === 0 ? [blockRow] : [],
              rows: stops[next] ? [stops[next]!] : [],
              position: next + 1,
            };
          }
          if (a.kind === 'revert') {
            host.dataset.revertedFilter = filterKey(a.filter);
            const before = rows.length;
            history.push(structuredClone(rows));
            rows = a.changeKey
              ? rows.filter((c) => c.key !== a.changeKey)
              : rows.filter((c) => !matches(c, a.filter));
            host.dataset.reverted = String(before - rows.length);
            doc.revision++;
            doc.dirty = true;
            doc.canUndo = true;
            return { ...reply(), document: structuredClone(doc) };
          }
          if (a.kind === 'export') {
            exported = true;
            host.dataset.referenceEpoch = String(a.referenceEpoch ?? 'omitted');
            host.dataset.export = a.output ?? 'report';
            return reply();
          }
          return reply();
        }
        case 'waveform_view':
          return { ...waveformView, generation: 0, peaks: [] };
        case 'scenes_start':
        case 'scenes_cancel':
        case 'scenes_view':
          return { ...sceneView, generation: 0, cuts: [] };
        default:
          throw new Error('Unexpected command ' + command);
      }
    },
  },
});
function assert(v: unknown, m: string) {
  if (!v) throw new Error(m);
}
function passed(m: string) {
  const li = document.createElement('li');
  li.textContent = 'PASS: ' + m;
  document.querySelector('#checks')!.append(li);
}
function button(text: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )!;
}
function timingFilter() {
  return host.querySelector<HTMLButtonElement>(
    '[aria-label="Change filters"] button[aria-label="Timing"]',
  )!;
}
async function until(fn: () => boolean) {
  await tick();
  const end = performance.now() + 8000;
  while (!fn()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
}
async function run() {
  let app = mount(App, { target: host });
  try {
    await until(
      () => !!button('New subtitles') && !button('New subtitles').disabled,
    );
    await chooseCommand(host, 'compareFiles');
    await until(() => !!host.querySelector('[aria-label="Changes"] article'));
    assert(
      files.slice(0, 2).join(',') === 'reviewOriginal,reviewRevised',
      'Picker roles are distinct',
    );
    assert(doc.path === '/revised.srt', 'Revised is working');
    assert(!media.loaded, 'No media opened');
    passed(
      'Compare Files from an empty workspace opens an editable review without media',
    );
    assert(host.textContent?.includes('+0.240 s'), 'Numeric timing delta');
    assert(
      button('Ignore timing changes under one frame').disabled,
      'Frame option disabled',
    );
    passed('No-media review shows numeric timing and disables frame tolerance');
    const segment = (label: string) =>
      [
        ...host.querySelectorAll<HTMLButtonElement>(
          '[aria-label="Review cues"] button',
        ),
      ].find((b) => b.textContent?.includes(label))!;
    await until(
      () =>
        !!host.querySelector(
          '[data-cue-id="1"] [data-cell="start"][title*="+0.240 s"]',
        ),
    );
    assert(
      !!host.querySelector('[data-column="original"]'),
      'New review shows Original',
    );
    segment('With threads').click();
    await until(() => !host.querySelector('[data-cue-id]'));
    segment('Changed only').click();
    await until(() => !!host.querySelector('[data-cue-id]'));
    host
      .querySelector<HTMLButtonElement>('[aria-label="Next table change"]')!
      .click();
    await until(() => !!host.querySelector('[aria-label="Original"]'));
    segment('All cues').click();
    passed(
      'Table filters, changed-time tooltip, Original column and change stepper',
    );
    button('Next page').click();
    await until(
      () =>
        (host.querySelectorAll('[aria-label="Changes"] article').length ===
          100 &&
          host.textContent?.includes('change') === false) ||
        !!host.querySelector('[aria-label="Changes"] article button'),
    );
    await new Promise((r) => setTimeout(r, 400));
    assert(
      host.querySelectorAll('[aria-label="Changes"] article').length === 100,
      'Second bounded page',
    );
    const groupRow = host.querySelector('[aria-label="Changes"] article')!;
    groupRow.querySelector<HTMLButtonElement>('button')!.click();
    await until(
      () =>
        host.querySelectorAll('[data-cue-id][aria-pressed="true"]').length ===
        2,
    );
    assert(
      host.textContent?.includes('00:00:05,000'),
      'Group range spans both revised cues',
    );
    passed(
      'Split selection includes both working cues and frames the whole group',
    );
    const last = [
      ...host.querySelectorAll('[aria-label="Changes"] article'),
    ].at(-1)!;
    last.querySelector<HTMLButtonElement>('button')!.click();
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await chooseCommand(host, 'nextChange');
    await until(
      () =>
        host.querySelectorAll('[aria-label="Changes"] article').length === 1,
    );
    assert(
      host.textContent?.includes('Stop 201 of 201'),
      'Navigation publishes absolute position',
    );
    passed(
      'Next Change crosses a page boundary and shows its absolute position',
    );
    passed('Changes are paged in bounded 100-row pages');
    timingFilter().click();
    await until(
      () =>
        host.querySelectorAll('[aria-label="Changes"] article').length === 1 &&
        host.textContent?.includes('+0.240 s') === true,
    );
    passed('Timing filter resets paging and keeps the matching row');
    const article = host.querySelector('[aria-label="Changes"] article')!;
    article.querySelector<HTMLButtonElement>('button')!.click();
    await until(
      () =>
        !!host.querySelector('[aria-label="Original"]') &&
        !button('Revert')?.disabled,
    );
    passed('Selecting a change selects its cue and shows the Original diff');
    [...article.querySelectorAll('button')]
      .find((b) => b.textContent === 'Revert')!
      .click();
    await until(
      () =>
        rows.length === 200 &&
        !host.querySelector('[aria-label="Changes"] article'),
    );
    assert(doc.canUndo, 'Revert retained Undo');
    passed('Revert removes a change while retaining ordinary Undo');
    button('All').click();
    await until(
      () =>
        host.querySelectorAll('[aria-label="Changes"] article').length === 100,
    );
    await chooseCommand(host, 'nextChange');
    await until(
      () =>
        !!host.querySelector('[aria-label="Original"]') &&
        !button('Revert')?.disabled,
    );
    passed('Next Change navigates in a subtitles-only review');
    const done = host.querySelector<HTMLInputElement>(
      'input[aria-label="Checked change"]',
    )!;
    done.click();
    await tick();
    await chooseCommand(host, 'exportComparisonReport');
    await until(
      () =>
        host
          .querySelector('dialog[open]')
          ?.textContent?.includes(`You checked 1 of ${rows.length}`) ?? false,
    );
    button(`Review the ${rows.length - 1} unchecked`).click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        segment('Changed only').getAttribute('aria-pressed') === 'true',
    );
    await until(
      () =>
        host
          .querySelector(`[data-cue-id="${rows[1]!.revised[0]!.cue_id}"]`)
          ?.getAttribute('aria-pressed') === 'true',
    );
    passed('Export check returns to the first unchecked change without saving');
    await chooseCommand(host, 'exportComparisonReport');
    await until(() => !!button('Export anyway'));
    host
      .querySelector<HTMLInputElement>('dialog[open] input[type="checkbox"]')!
      .click();
    await tick();
    assert(
      !button('Export anyway').disabled &&
        !host.querySelector('dialog[open] input[maxlength]'),
      'Readable only needs no exporter name',
    );
    button('Export anyway').click();
    await until(() => exported);
    passed('Comparison report export works with no media');
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await chooseCommand(host, 'endReview');
    await until(
      () => button('Discard changes')?.closest('dialog')?.open === true,
    );
    button('Cancel').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(doc.review?.path, 'Cancel keeps the attached review');
    await chooseCommand(host, 'endReview');
    await until(
      () => button('Discard changes')?.closest('dialog')?.open === true,
    );
    button('Discard changes').click();
    await until(() => !doc.review?.path);
    assert(doc.canUndo, 'End Review preserves history');
    passed('End Review preserves subtitle history');
    // Saving the draft before Start is modeled through the existing protected save flow.
    doc.dirty = false;
    await chooseCommand(host, 'startReview');
    await until(() => !!host.querySelector('dialog[open]') || savedCopies > 0);
    if (button('Discard changes')) button('Discard changes').click();
    await until(() => savedCopies === 1);
    assert(doc.path === '/revised.reviewed.srt', 'Reviewed filename');
    assert(
      host.querySelector('.workspace')?.getAttribute('data-preset') ===
        defaultPreferences.layout.active,
      'Start Review preserves the non-Review preset',
    );
    passed('Start Review writes a reviewed copy and opens Changes');
    const beforeAttach = structuredClone(doc.review);
    await chooseCommand(host, 'compareOriginal');
    await until(
      () => button('Discard changes')?.closest('dialog')?.open === true,
    );
    button('Cancel').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(
      JSON.stringify(doc.review) === JSON.stringify(beforeAttach),
      'Cancel sends no replacing attach and preserves the review',
    );
    newer = true;
    await chooseCommand(host, 'compareOriginal');
    await until(() => !!button('Swap'));
    button('Keep').click();
    await until(
      () => button('Discard changes')?.closest('dialog')?.open === true,
    );
    button('Discard changes').click();
    await until(() => doc.review?.path === '/original.srt');
    passed('Newer-original prompt supports keeping the current direction');
    held = new Promise<void>((resolve) => (release = resolve));
    timingFilter().click();
    await until(() => starts > 0);
    button('All').click();
    held = null;
    release();
    await until(
      () =>
        host.querySelectorAll('[aria-label="Changes"] article').length === 100,
    );
    passed('Latest filter wins after a delayed comparison reply');
    held = new Promise<void>((resolve) => (release = resolve));
    const beforeHeld = starts;
    timingFilter().click();
    await until(() => starts > beforeHeld);
    const editor = host.querySelector<HTMLTextAreaElement>(
      '[aria-label="Subtitle text"]',
    )!;
    editor.value = 'Typed while comparison is pending';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    await chooseCommand(host, 'apply');
    await until(() => doc.dirty);
    held = null;
    release();
    await until(
      () =>
        host.textContent
          ?.replace(/\s+/gu, ' ')
          .includes('Revert 0 Timing Changes') === true,
    );
    button('All').click();
    await until(() => !!host.querySelector('[aria-label="Changes"] article'));
    assert(
      editor.value === 'Typed while comparison is pending',
      'Old result cannot replace edited text',
    );
    passed(
      'Typing and committing while a comparison is pending rejects the old revision',
    );
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await chooseCommand(host, 'compareOriginal');
    await until(() => !!button('Swap'));
    button('Swap').click();
    await until(
      () =>
        button('Discard changes')?.closest('dialog')?.open === true &&
        !button('Discard changes').disabled,
    );
    assert(
      doc.path === '/revised.reviewed.srt',
      'Swap protects current unsaved work before opening another document',
    );
    button('Discard changes').click();
    await until(
      () =>
        doc.path === '/original.srt' &&
        doc.review?.path === '/revised.reviewed.srt',
    );
    passed(
      'Swap goes through unsaved protection and reverses the working and original files',
    );
    await until(
      () =>
        host.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
        !!host.querySelector('[aria-label="Changes"] article'),
    );
    const beforeMedia = queryCount;
    await chooseCommand(host, 'openMedia');
    await until(
      () => media.loaded && !!host.querySelector('[data-preview-cue]'),
    );
    assert(
      queryCount === beforeMedia,
      'Opening media does not request a comparison',
    );
    passed(
      'Opening media mid-review adds original timing ghosts without recomputing',
    );
    rows = [];
    renderingNotice = { kind: 'changed', categories: ['cue_layout'] };
    const refreshOptions = () =>
      host
        .querySelector<HTMLInputElement>(
          '[aria-label="Changes"] details input[type="checkbox"]',
        )!
        .click();
    refreshOptions();
    const changesPanel = () =>
      host.querySelector('section[aria-label="Changes"]');
    await until(
      () =>
        changesPanel()?.textContent?.includes(
          'Rendering changed: cue layout',
        ) === true,
    );
    assert(
      changesPanel()?.textContent?.includes('No cue changes') &&
        !changesPanel()?.querySelector('article'),
      'Zero cue changes with a rendering notice',
    );
    passed('Changes shows the cue-layout notice with zero cue changes');
    renderingNotice = undefined;
    blockMode = true;
    rows = Array.from({ length: 201 }, (_, i) => change(i + 1));
    for (const c of rows.slice(0, 3)) c.kind = 'timing';
    // Publish the replacement fixture as a new comparison capture.
    const oldEpoch = epoch;
    refreshOptions();
    await until(
      () =>
        epoch > oldEpoch &&
        host.textContent?.includes('0/201 checked') === true,
    );
    timingFilter().click();
    await until(
      () =>
        !!button('Expand') &&
        host.querySelectorAll('[aria-label="Changes"] article').length === 1,
    );
    assert(
      [
        ...host.querySelectorAll('section[aria-label="Changes"] article span'),
      ].some(
        (el) => el.textContent?.trim().replace(/\s+/g, ' ') === '1 thread',
      ),
      'Singular block badge',
    );
    assert(
      host.querySelectorAll('[aria-label="Changes"] article').length === 1,
      'Collapsed block occupies one stop',
    );
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Changes"] article button',
      )!
      .click();
    await until(
      () =>
        host.querySelectorAll('[data-cue-id][aria-pressed="true"]').length ===
        3,
    );
    button('Expand').click();
    await until(
      () =>
        host.querySelectorAll('[aria-label="Changes"] article').length === 3,
    );
    button('Next Change').click();
    await until(() => host.textContent?.includes('Stop 2 of 3') ?? false);
    assert(
      !!button('Shifted 3 cues by +0.400 s (00:00:01,400 – 00:00:09,400)'),
      'Block label uses the revised timeline',
    );
    button('Collapse').click();
    await until(() => !!button('Expand'));
    button('All').click();
    await until(() => host.textContent?.includes('of 199') ?? false);
    button('Next Change').click();
    await until(() => host.textContent?.includes('Stop 2 of 199') ?? false);
    host.querySelector<HTMLElement>('[data-cue-id="9"]')!.click();
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await until(
      () => !!host.querySelector('[data-cue-id="9"][aria-pressed="true"]'),
    );
    await until(
      () =>
        host
          .querySelector('.stepper')
          ?.textContent?.includes('Stop 7 of 199') ?? false,
    );
    button('Previous Change').click();
    await until(() => host.textContent?.includes('Stop 6 of 199') ?? false);
    passed(
      'Block selection, collapsed paging, expanded navigation and Previous Change after selecting another cue',
    );
    // Pin the app viewport above the harness receipt while testing pointer geometry.
    host.style.cssText = 'position: fixed; inset: 0; background: white';
    for (const [cueId, changed] of [
      [7, true],
      [8, false],
    ] as const) {
      host.querySelector<HTMLElement>(`[data-cue-id="${cueId}"]`)!.click();
      const pane = () =>
        host.querySelector<HTMLElement>('[aria-label="Original"]');
      await until(
        () =>
          !!pane() &&
          !!pane()!.querySelector('.compare') === changed &&
          !!host.querySelector(`[data-cue-id="${cueId}"][aria-pressed="true"]`),
      );
      const control = (name: string) =>
        [...pane()!.querySelectorAll('button')].find(
          (b) => b.textContent?.trim() === name,
        )!;
      control('Comment').click();
      await until(() => {
        const post = control('Post');
        if (!post) return false;
        const box = post.getBoundingClientRect();
        return (
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          ) === post
        );
      });
      control('Cancel').click();
    }
    host.style.cssText = '';
    passed(
      'Changed and unchanged cue editor composers expose a pointer-hittable Post button',
    );
    const changes = host.querySelector('section[aria-label="Changes"]')!;
    const inPanel = (label: string) =>
      [...changes.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === label,
      );
    const fill = (selector: string, value: string) => {
      const input = changes.querySelector<
        HTMLInputElement | HTMLTextAreaElement
      >(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const retainedRow = changes.querySelector('article')!;
    let scrollPane: HTMLElement | null = retainedRow.parentElement;
    while (
      scrollPane &&
      !(
        scrollPane.scrollHeight > scrollPane.clientHeight &&
        ['auto', 'scroll'].includes(getComputedStyle(scrollPane).overflowY)
      )
    )
      scrollPane = scrollPane.parentElement;
    assert(!!scrollPane, 'Changes has a scroll container');
    scrollPane!.scrollTop = 20;
    const scroll = scrollPane!.scrollTop;
    const retained = () =>
      assert(
        scroll > 0 &&
          scrollPane!.scrollTop === scroll &&
          retainedRow === changes.querySelector('article'),
        'Discussion retained the Changes row and scroll',
      );
    inPanel('Comment')!.click();
    await tick();
    assert(
      changes.textContent?.includes('Name visible to recipients'),
      'Inline name disclosure',
    );
    fill('form input', 'Ana');
    fill('form textarea', 'REJECT this draft');
    await tick();
    inPanel('Post')!.click();
    await until(
      () =>
        !!changes
          .querySelector('[role="alert"]')
          ?.textContent?.includes(english.t('comments:unconfirmed')),
    );
    assert(
      changes.querySelector<HTMLTextAreaElement>('form textarea')?.value ===
        'REJECT this draft',
      'Refused comment stays editable',
    );
    fill('form textarea', '<img> Check');
    await tick();
    inPanel('Post')!.click();
    await until(() => !!inPanel('Reply'));
    assert(
      changes.textContent?.includes('<img> Check') &&
        !changes.querySelector('img'),
      'Literal comment',
    );
    retained();
    inPanel('Reply')!.click();
    await tick();
    fill('form textarea', 'Agreed');
    await tick();
    inPanel('Post')!.click();
    await until(
      () => !!inPanel('Resolve') && !!changes.textContent?.includes('Agreed'),
    );
    retained();
    inPanel('Resolve')!.click();
    await until(() => !!inPanel('Reopen'));
    retained();
    inPanel('Reopen')!.click();
    await until(() => !!inPanel('Resolve'));
    inPanel('Commented')!.click();
    await until(() => changes.querySelectorAll('article').length === 1);
    await chooseCommand(host, 'nextOpenThread');
    await until(
      () => inPanel('Open threads')?.getAttribute('aria-pressed') === 'true',
    );
    await until(() => !!inPanel('Revert') && !inPanel('Revert')!.disabled);
    inPanel('Revert')!.click();
    await until(() => !!changes.querySelector('[aria-label="Detached"]'));
    assert(
      changes.textContent?.includes('Showing 1–1 of 1'),
      'Detached threads count in the displayed page range',
    );
    inPanel('Reply')!.click();
    await tick();
    fill('form textarea', 'Still visible');
    await tick();
    inPanel('Post')!.click();
    await until(() => !!changes.textContent?.includes('Still visible'));
    passed(
      'Name prompt, literal comments, replies, status events, comment filters, navigation and detached replies',
    );
    const exchangeCommand = async (
      id: 'openReviewPackage' | 'exportReviewPackage',
    ) => {
      await until(
        () =>
          !host.querySelector('dialog[open]') &&
          host.querySelector('main')?.getAttribute('aria-busy') === 'false',
      );
      await chooseCommand(host, id);
    };
    await exchangeCommand('exportReviewPackage');
    await until(() => !!button('Export anyway'));
    assert(
      host
        .querySelector('dialog[open]')
        ?.textContent?.includes('The package includes your unsaved changes'),
      'Unsaved package disclosure',
    );
    [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
      .find((b) => b.textContent?.trim() === 'Cancel')!
      .click();
    inPanel('All')!.click();
    await until(() => !inPanel('Next page')!.disabled);
    inPanel('Next page')!.click();
    await until(
      () =>
        !inPanel('Previous page')!.disabled &&
        changes.querySelectorAll('article').length < 100,
    );
    const secondPage = changes.querySelector('article');
    await exchangeCommand('openReviewPackage');
    await until(
      () =>
        imports.includes('merge') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(
      !inPanel('Previous page')!.disabled &&
        secondPage === changes.querySelector('article'),
      'Merging a discussion preserves the current page',
    );
    importCase = 'different';
    await exchangeCommand('openReviewPackage');
    await until(() => !!button('Keep Mine'));
    button('Keep Mine')!.click();
    await until(() => imports.includes('keep'));
    await exchangeCommand('openReviewPackage');
    await until(() => !!button('Use Their Version'));
    [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
      .find((b) => b.textContent?.trim() === 'Cancel')!
      .click();
    assert(imports.length === 2, 'Cancel does not adopt');
    const before = doc.cues[0]!.text;
    await exchangeCommand('openReviewPackage');
    await until(() => !!button('Use Their Version'));
    button('Use Their Version')!.click();
    await until(() => doc.cues[0]?.text === 'Incoming');
    await until(
      () =>
        !button('Undo')?.disabled &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    // Model the macOS menu bridge from the configured global accelerator to its Tauri event.
    const shortcut = new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      metaKey: true,
      bubbles: true,
    });
    const binding = defaultPreferences.shortcuts.bindings.find(
      (b) => b.mode === 'global' && matchesShortcut(b.key, shortcut),
    );
    assert(binding?.action === 'undo', 'Command-Z is bound to Undo');
    callbacks.get(menuListener)!({ payload: binding!.action });
    await until(() => doc.cues[0]?.text === before);
    importCase = 'new';
    await exchangeCommand('openReviewPackage');
    await until(() => !!button('Discard changes'));
    button('Discard changes')!.click();
    await until(() => imports.includes('open') && doc.path === null);
    passed(
      'Export disclosure, new and same package opens, different-version choices and one-step Undo',
    );
    await until(
      () => !!host.querySelector('[aria-label="Resize Original column"]'),
    );
    host
      .querySelector('[aria-label="Resize Original column"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    await until(
      () =>
        storedLayout[storedLayout.active].columns.items.find(
          (c) => c.id === 'original',
        )?.width === 248,
    );
    await unmount(app);
    app = mount(App, { target: host });
    await until(
      () => !!host.querySelector('.column-heading[data-column="original"]'),
    );
    assert(
      host
        .querySelector('.column-heading[data-column="original"]')!
        .getBoundingClientRect().width === 248,
      'Original width survives restart',
    );
    passed('Original column persists across workspace restart');
    await unmount(app);
    const removed = {
      ...change(1),
      key: 'removed',
      kind: 'removed' as const,
      revised: [],
      words: [{ kind: 'removed' as const, text: 'Original' }],
    };
    const successor: ReviewChange = {
      ...change(3),
      kind: 'unchanged',
      text_changed: false,
      original: [cue(4, 'Revised')],
      words: [{ kind: 'equal', text: 'Revised' }],
    };
    rows = [
      removed,
      successor,
      { ...change(4), original: [cue(5, 'Original')] },
    ];
    blockMode = false;
    discussion = null;
    app = mount(App, { target: host });
    const selector = 'input[aria-label="Checked removed cue 1"]';
    await until(() => !!host.querySelector(selector));
    host.querySelector<HTMLElement>('[data-cue-id="3"]')!.click();
    const removedBox = () =>
      [...host.querySelectorAll('[aria-label="Original"] .compare')].find(
        (el) =>
          el.querySelector('[data-kind="removed"]') ||
          el.querySelector('header')?.textContent?.includes('Removed'),
      );
    await until(() => removedBox()?.textContent?.includes('Original') ?? false);
    assert(
      host
        .querySelector('[data-cue-id="3"] .removed-tag')
        ?.getAttribute('title')
        ?.includes('#1 Original'),
      'Tooltip includes removed text',
    );
    host.querySelector<HTMLInputElement>(selector)!.click();
    await until(
      () => !!removedBox()?.querySelector<HTMLInputElement>('input:checked'),
    );
    assert(
      !!removedBox()?.querySelector('button')?.textContent?.includes('Revert'),
      'Removed cue has Revert',
    );
    await chooseCommand(host, 'exportComparisonReport');
    await until(
      () =>
        host
          .querySelector('dialog[open]')
          ?.textContent?.includes('You checked 1 of 2') ?? false,
    );
    assert(
      host.querySelector('dialog[open] li')?.textContent?.includes('#4 · Text'),
      'Unchecked change uses revised number',
    );
    [...host.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
      .find((b) => b.textContent?.trim() === 'Cancel')!
      .click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    removedBox()!.querySelector<HTMLInputElement>('input')!.click();
    await chooseCommand(host, 'exportComparisonReport');
    await until(
      () =>
        host
          .querySelector('dialog[open] li')
          ?.textContent?.includes('was #1') ?? false,
    );
    passed(
      'Selecting the successor exposes removed text, independent checks and Revert; export tracks the marked removal and revised cue numbers',
    );
    await unmount(app);
    // One survivor with a long run of preceding removals. The mock projection
    // omits off-screen originals, so every requested detail is counted here.
    const many = Array.from({ length: 401 }, (_, i) => ({
      ...removed,
      key: 'omitted-' + i,
      original: [cue(i + 1, 'Opening ' + i)],
      words: [{ kind: 'removed' as const, text: 'Opening ' + i }],
    }));
    rows = [...many, successor];
    fetchedRemovals = 0;
    app = mount(App, { target: host });
    await until(() => !!host.querySelector('[data-cue-id="3"] .removed-tag'));
    host.querySelector<HTMLElement>('[data-cue-id="3"]')!.click();
    await until(
      () => removedBox()?.textContent?.includes('Opening 0') ?? false,
    );
    const bounded = () => {
      assert(
        host.querySelectorAll('[aria-label="Original"] .compare').length <= 3,
        'Bound mounted removal panels',
      );
      assert(
        host.querySelectorAll('input[aria-label^="Checked removed cue"]')
          .length <= 3,
        'Bound mounted table controls',
      );
      assert(fetchedRemovals < 50, 'Bound fetched removal details');
    };
    bounded();
    const pageButton = (label: string) =>
      host.querySelector<HTMLButtonElement>(
        `[aria-label="${label} removed cue"]`,
      )!;
    pageButton('Last').click();
    await until(
      () => removedBox()?.textContent?.includes('Opening 400') ?? false,
    );
    bounded();
    removedBox()!.querySelector<HTMLInputElement>('input')!.click();
    pageButton('First').click();
    await until(
      () => removedBox()?.textContent?.includes('Opening 0') ?? false,
    );
    assert(
      !removedBox()?.querySelector('input:checked'),
      'First removal keeps its own check',
    );
    pageButton('Last').click();
    await until(() => !!removedBox()?.querySelector('input:checked'));
    bounded();
    passed(
      'Bounded removed-cue projection and navigation retain occurrence identity',
    );
    await unmount(app);
    loaded('/before-compare.srt');
    epoch = 0;
    newer = false;
    app = mount(App, { target: host });
    const draftField = () =>
      host.querySelector<HTMLTextAreaElement>('[aria-label="Subtitle text"]');
    await until(
      () => draftField()?.value === 'Revised' && !draftField()!.disabled,
    );
    mixedOriginal = true;
    const pendingText = 'Save this cue before comparing files';
    draftField()!.value = pendingText;
    draftField()!.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    await chooseCommand(host, 'compareFiles');
    await until(() => button('Save changes')?.closest('dialog')?.open === true);
    assert(
      doc.cues[0]?.text === 'Revised',
      'Cue draft is still uncommitted at the prompt',
    );
    button('Save changes').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(
      savedCueText === pendingText,
      'Save committed and persisted the pending cue',
    );
    const error = host
      .querySelector('[role="status"].message')
      ?.getAttribute('title');
    assert(!error, 'Compare Files reported ' + error);
    assert(
      doc.path === '/revised.srt' && doc.review?.path === '/original.vtt',
      'Save opens the revised file and attaches the original',
    );
    passed('Compare Files continues after saving an uncommitted cue draft');
    await until(() => !!button('Revert'));
    const reverts = [
      ...host.querySelectorAll<HTMLButtonElement>('button'),
    ].filter((b) => b.textContent?.trim().startsWith('Revert'));
    assert(
      reverts.length > 0 &&
        reverts.every((b) => b.disabled && b.title === revertReason),
      'Mixed-format revert controls explain the restriction',
    );
    passed(
      'A cross-format comparison displays the reason for disabled Revert controls',
    );
    mixedPackage = true;
    importCase = 'different';
    await exchangeCommand('openReviewPackage');
    await until(() => !!button('Use Their Version'));
    assert(
      button('Use Their Version')!.disabled &&
        ['SRT', 'ASS', 'Export Subtitles'].every((part) =>
          button('Use Their Version')!.title.includes(part),
        ),
      'Mixed-format Use Their Version explains the restriction',
    );
    assert(
      !button('Keep Mine')!.disabled && !button('Open Their Version')!.disabled,
      'Can keep mine or open the incoming document',
    );
    button('Open Their Version')!.click();
    await until(
      () => button('Discard changes')?.closest('dialog')?.open === true,
    );
    button('Discard changes')!.click();
    await until(() => doc.path === null);
    passed('Cross-format packages can open as a separate working document');
    assert(queryCount > 0, 'Comparison exercised');
    document.querySelector('#result')!.textContent =
      `PASS: all ${document.querySelectorAll('#checks li').length} version comparison checks`;
  } catch (e) {
    document.querySelector('#result')!.textContent = 'FAIL: ' + String(e);
    console.error(e);
  } finally {
    await unmount(app);
  }
}
if (safety) {
  loaded('/working.srt');
  doc.cues = doc.cues.slice(0, 8);
  doc.cues[4]!.text = 'Local reference';
  doc.review = { path: '/original.srt', dirty: false, epoch: ++epoch, options };
  media = {
    ...media,
    session: 1,
    loaded: true,
    paused: true,
    positionSeconds: 0,
    durationSeconds: 30,
    nominalFrameRate: 25,
  };
  blockMode = true;
  blockRow.firstCue = 3;
  blockRow.lastCue = 5;
  rows = [
    change(3),
    change(4),
    change(5),
    {
      ...change(6),
      kind: 'split',
      revised: [cue(6, 'Part A'), cue(7, 'Part B')],
    },
    {
      ...change(8),
      kind: 'merged',
      original: [cue(7, 'Part A'), cue(8, 'Part B')],
    },
  ];
  if (reviewLayout) {
    for (const c of rows.slice(0, 3)) {
      c.kind = 'timing';
      c.text_changed = false;
      c.timing_changed = true;
      c.original = [cue(c.original[0]!.cue_id, 'Bonjour, Camille !', 1000)];
      c.revised = [cue(c.original[0]!.cue_id, 'Bonjour, Camille !', 1400)];
      c.words = [{ kind: 'equal', text: 'Bonjour, Camille !' }];
    }
    rows[3]!.words = [
      { kind: 'removed', text: 'Original' },
      { kind: 'added', text: 'Part A\nPart B' },
    ];
    rows[4]!.words = [
      { kind: 'removed', text: 'Part A\nPart B' },
      { kind: 'added', text: 'Revised' },
    ];
  }
  if (reviewLayout === 'mixed' || reviewLayout === 'vtt') {
    doc.review.revertMismatch = {
      working: 'SRT',
      other: reviewLayout === 'mixed' ? 'ASS' : 'WebVTT',
      canConvert: reviewLayout === 'mixed',
    };
    renderingNotice = { kind: 'across_formats' };
  } else if (reviewLayout === 'style') {
    renderingNotice = {
      kind: 'changed',
      categories: ['style_definitions', 'cue_layout', 'region_blocks'],
    };
    rows = [];
    blockMode = false;
  }
  if (reviewDrafts) {
    if (new URLSearchParams(location.search).has('context'))
      doc.translation = {
        languages: { source: 'en', target: 'fr-CA' },
        epoch: 42,
        dirty: false,
        reference: {
          path: '/third.srt',
          format: 'srt',
          sha256: 'abcd',
          offsetMs: 450,
          cues: 5,
          decoding: { codec: 'utf-8', evidence: 'utf8' },
        },
      };
    blockMode = false;
    rows = [change(1), change(2), { ...change(3), key: 'change2' }];
    if (reviewMetrics) {
      const c = rows[0]!;
      c.original = [
        {
          ...c.original[0]!,
          srt_label: '42',
          line_lengths: [4, 5],
          characters: 11,
          reading_speed: { status: 'unavailable', reason: 'reading_allowance' },
          speed_band: null,
        },
      ];
      c.revised = [
        {
          ...c.revised[0]!,
          srt_label: '87',
          line_lengths: [5, 4],
          characters: 11,
          reading_speed: { status: 'finite', value: 14.985 },
          speed_band: 'good_slow',
        },
      ];
    }
    if (inclusive) {
      rows = Array.from({ length: 100 }, (_, i) => change(i + 2));
      rows.push({ ...change(102), kind: 'added', original: [] });
    }
    if (new URLSearchParams(location.search).has('threads')) {
      const c = rows[0]!;
      commentedKey = c.key;
      discussion = {
        id: 'threadA',
        first_message_id: 'a',
        anchor: {
          kind: 'change',
          change_key: c.key,
          change_kind: c.kind,
          original: c.original,
          revised: c.revised,
        },
        messages: [
          {
            id: 'a',
            author: 'Ana',
            at_ms: 1,
            type: 'comment',
            text: 'First comment',
          },
        ],
      };
      secondThread = {
        ...discussion,
        id: 'threadB',
        first_message_id: 'b',
        messages: [
          {
            id: 'b',
            author: 'Sam',
            at_ms: 2,
            type: 'comment',
            text: 'Second comment',
          },
          { id: 'c', author: 'Sam', at_ms: 3, type: 'resolve' },
        ],
      };
      doc.review.hasDiscussion = true;
    }
  }
  importCase = 'different';
  host.addEventListener('fixture-change-review', () => {
    doc.review = { ...doc.review!, epoch: ++epoch };
  });
  host.addEventListener('fixture-change-media', () => {
    media = { ...media, session: media.session + 1, positionSeconds: 24 };
  });
  host.addEventListener('fixture-command', (e) =>
    callbacks.get(menuListener)!({
      payload: (e as CustomEvent<string>).detail,
    }),
  );
  mount(App, { target: host });
} else if (removalLanguage) {
  document.querySelector<HTMLElement>('#result')!.hidden = true;
  document.querySelector<HTMLElement>('#checks')!.hidden = true;
  loaded('/working.srt');
  doc.review = { path: '/original.srt', dirty: false, epoch: ++epoch, options };
  rows = [
    ...Array.from({ length: 3 }, (_, i) => ({
      ...change(i + 1),
      kind: 'removed' as const,
      revised: [],
      words: [{ kind: 'removed' as const, text: 'Original' }],
    })),
    {
      ...change(4),
      kind: 'unchanged',
      text_changed: false,
      original: [cue(4, 'Revised')],
      words: [{ kind: 'equal', text: 'Revised' }],
    },
  ];
  mount(App, { target: host });
} else if (new URLSearchParams(location.search).has('bulkRevert')) {
  mount(App, { target: host });
  await until(
    () => !!button('New subtitles') && !button('New subtitles').disabled,
  );
  await chooseCommand(host, 'compareFiles');
  host.addEventListener(
    'end-review',
    () => void chooseCommand(host, 'endReview'),
  );
} else void run();
