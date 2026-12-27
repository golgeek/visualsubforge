import { english } from '../../../src/lib/i18n/language';
import { sceneView, waveformView } from '../ipc-contract-samples';
import { ExtractionSession } from '../../../src/lib/extraction/extraction-session.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
import { WorkspaceModal } from '../../../src/lib/dialogs/workspace-modal.svelte';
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
  type ExtractionAction,
  type ExtractionReply,
  type DocumentSnapshot,
  type MediaAction,
  type SceneView,
} from '../../../src/lib/client';

// Browser-only integration fixture: real App/client, modeled IPC, no disk writes.
if (isTauri()) throw new Error('Run this fixture in an ordinary browser.');
const host = document.getElementById('test')!;
const heading = document.getElementById('result')!;
const output = document.getElementById('checks')!;
const preview = new URLSearchParams(location.search).get('preview');
const firstCue = new URLSearchParams(location.search).get('firstCue');
let snapshot: DocumentSnapshot = structuredClone(emptyDocument);
if (firstCue === 'subtitles') {
  snapshot.loaded = true;
  snapshot.path = '/synthetic/video.srt';
  snapshot.cues = [{ id: 1, startMs: 2000, endMs: 3000, text: 'Keep me' }];
}
const destination: string | null = null;
const failSave = false;
let pickers = 0;
let saves = 0;
const media = {
  ...emptyStatus,
  available: true,
  loaded: !firstCue,
  videoStream: firstCue ? 0 : null,
  seeking: firstCue === 'pending',
  audioTrack: 1,
  audioTracks: [{ id: 1, title: 'Audio', audioOrdinal: 0 }],
  session: 1,
  durationSeconds: 100,
  positionSeconds: firstCue ? null : 5,
};
const transport: string[] = [];
function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}
function passed(message: string) {
  const item = document.createElement('li');
  item.textContent = `PASS: ${message}`;
  output.append(item);
}
// Hold one modeled response at a time, without relying on timer ordering.
type Stage = 'ready' | 'accept' | 'committed' | 'cancel' | 'list' | 'focus';
function pause(stage: Stage) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  pauses.set(stage, pending);
  return release;
}
const pauses = new Map<Stage, Promise<void>>();
function waitAt(stage: Stage) {
  const pending = pauses.get(stage);
  if (pending) {
    pauses.delete(stage);
    host.dataset.stage = stage;
  }
  return pending;
}
let cancellations = 0;
let accepts = 0;
const callbacks = new Map<number, (value: unknown) => void>();
let eventHandler = 0;
let scans = 0;
let drop = 0;
const query = new URLSearchParams(location.search);
window.addEventListener('extract-current', () =>
  menuAction('extractCurrentVideo'),
);
window.addEventListener('rescan', () => menuAction('scanScenes'));
window.addEventListener('stop-scan', () => menuAction('cancelSceneScan'));
window.addEventListener('show-diagnostics', () => menuAction('diagnostics'));
window.addEventListener('open-media', () => menuAction('openMedia'));
window.addEventListener('drop-video', () => {
  callbacks.get(drop)!({ payload: { paths: ['/synthetic/Next.mkv'] } });
});
let menuState: Parameters<typeof updateMenu>[0] | undefined;
function menuAction(action: string) {
  callbacks.get(eventHandler)!({ payload: action });
}
function button(label: string) {
  const found = [
    ...host.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    if (performance.now() > deadline)
      throw new Error(
        `UI response timeout: starts=${starts}; ${host.textContent}`,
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
    transformCallback: (callback: (value: unknown) => void) => {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: () => {},
    async invoke(
      command: string,
      args: {
        action?: DocumentAction | MediaAction | ExtractionAction;
        current?: string;
        kind?: string;
        handler?: number;
        event?: string;
        state?: Parameters<typeof updateMenu>[0];
      },
    ) {
      if (command === 'preferences_get') {
        const saved = structuredClone(defaultPreferences);
        if (preview) {
          saved.appearance.uiLanguage = preview;
          saved.automaticUpdates = false;
        }
        if (query.has('hideCues')) {
          saved.layout.custom = {
            version: 1,
            rows: [{ panels: ['waveform', 'video'], weight: 1, split: 55 }],
          };
        }
        return saved;
      }
      switch (command) {
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'quality_read':
          return emptyQuality(args);
        case 'scenes_start':
        case 'scenes_cancel':
          if (host.dataset.sceneFailure === command)
            throw 'Detector · Été <b>東京</b>';
          return 1;
        case 'scenes_view': {
          if (host.dataset.sceneFailure === command)
            throw { detail: 'Read · Été <b>東京</b>' };
          const note = host.dataset.sceneNote;
          const running = !!host.dataset.sceneRunning;
          return {
            ...sceneView,
            error: host.dataset.sceneError || null,
            note: note
              ? ({
                  kind: note,
                  count: Number(host.dataset.sceneCount ?? 1),
                } as SceneView['note'])
              : null,
            snapshot: {
              ...sceneView.snapshot,
              session: media.session,
              coverage: 'complete',
            },
            generation: 1,
            running,
            scanning: running ? 'visual' : null,
            phase: running ? 'full' : null,
            progress: 1,
            total: 0,
            cuts: [],
            previous: null,
            next: null,
            partial: false,
          } satisfies SceneView;
        }
        case 'project_detach':
          return;
        case 'quality_cancel':
          return null;
        case 'plugin:event|listen':
          if (args.event === 'tauri://drag-drop') drop = args.handler!;
          if (args.event !== 'workspace-action') return 2;
          eventHandler = args.handler!;
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'update_menu':
          menuState = args.state;
          host.dataset.canExtract = String(
            menuState?.enabled.includes('extractCurrentVideo'),
          );
          return;
        case 'recovery_status':
          return { entries: [], error: null };
        case 'waveform_start':
          if (host.dataset.wave === 'start') throw 'Audio · Été <b>東京</b>';
          return media.session;
        case 'waveform_view':
          if (host.dataset.wave === 'read')
            throw { detail: 'Read · Été <b>東京</b>' };
          if (host.dataset.wave === 'unknown') throw { code: 'future' };
          if (
            host.dataset.wave === 'analysis' ||
            host.dataset.wave === 'running'
          )
            return {
              ...waveformView,
              generation: media.session,
              durationSeconds: 100,
              running: host.dataset.wave === 'running',
              error:
                host.dataset.wave === 'analysis'
                  ? 'FFmpeg · Été <b>東京</b>'
                  : null,
              peaks: [],
            };
          return {
            ...waveformView,
            generation: media.session,
            durationSeconds: 100,
            peaks: Array.from({ length: 2000 }, (_, i) => {
              const peak = Math.abs(Math.sin(i / 91) * Math.cos(i * 83));
              return [-peak, peak];
            }),
          };
        case 'matching_subtitles': {
          const first = ++scans === 1;
          host.dataset.scans = String(scans);
          if (first && query.has('holdMatch')) {
            await new Promise((resolve) =>
              window.addEventListener('release-match', resolve, { once: true }),
            );
            host.dataset.replied = 'true';
          }
          return first ? query.getAll('match') : ['/synthetic/Next.srt'];
        }
        case 'media_action':
          if (args.action?.kind === 'open' && host.dataset.missingMedia)
            return {
              ...emptyStatus,
              openFailure: 'previousSurvived',
              openReason: 'missing',
              error: 'ENOENT',
            };
          if (firstCue && args.action?.kind === 'open') {
            media.loaded = true;
            media.positionSeconds = 5;
            media.session++;
          }
          if (args.action?.kind !== 'status' && args.action?.kind !== 'layout')
            transport.push(args.action!.kind);
          return structuredClone(media);
        case 'choose_file':
          if (firstCue && (args.kind === 'workspace' || args.kind === 'media'))
            return '/synthetic/Interview.mkv';
          if (firstCue && args.kind === 'subtitles')
            return '/synthetic/Interview.srt';
          if (args.kind === 'extractSubtitles') {
            host.dataset.videoPicker = 'opened';
            return '/synthetic/video.mkv';
          }
          assert(args.kind === 'saveSubtitles', 'Unexpected picker');
          assert(
            args.current === '/synthetic/video.fr.srt',
            'Suggested extraction name missing',
          );
          pickers++;
          return destination;
        case 'extraction_action': {
          const action = args.action as ExtractionAction;
          if (action.kind === 'list') {
            host.dataset.listed = action.path;
            host.dataset.probes = String(Number(host.dataset.probes ?? 0) + 1);
          }
          const kind = host.dataset.extractionFailure;
          if (kind) {
            const error = { kind, detail: 'FFmpeg · Été <b>東京</b>' };
            if (
              action.kind === 'list' &&
              (kind === 'toolsUnavailable' || kind === 'readFailed')
            ) {
              return { ...reply, listing: null, status: 'failed', error };
            }
            if (action.kind === 'start') {
              if (kind === 'extractFailed')
                return { ...reply, listing: null, status: 'failed', error };
              if (kind !== 'documentFailed') throw error;
            }
            if (action.kind === 'accept' && kind === 'documentFailed')
              throw error;
          }
          if (action.kind === 'start') {
            assert(
              action.listingId === reply.id,
              'Chooser used an obsolete listing',
            );
            if (staleSelection) {
              staleSelection = false;
              throw {
                kind: 'sourceChanged',
                detail: 'Changed stream',
              } satisfies NonNullable<ExtractionReply['error']>;
            }
            starts++;
            reply = {
              ...reply,
              id: reply.id + 1,
              listing: null,
              status: hold ? 'running' : 'ready',
              cueCount: 1,
            };
          }
          if (action.kind === 'list') {
            const tracks =
              firstCue === 'switch' && action.path.endsWith('Next.mkv')
                ? []
                : listing.tracks;
            reply = {
              ...reply,
              id: reply.id + 1,
              listing: { ...listing, tracks },
              status: 'ready',
            };
          }
          if (action.kind === 'cancel') {
            cancellations++;
            if (action.id === reply.id)
              reply = { ...reply, status: 'cancelled' };
          }
          if (action.kind === 'accept') {
            if (host.dataset.missingDocument) {
              host.addEventListener('fixture-release', pause('accept'), {
                once: true,
              });
              await waitAt('accept');
              return { ...reply, snapshot: null, status: 'accepted' };
            }
            accepts++;
            await waitAt('accept');
            snapshot = {
              ...emptyDocument,
              generation: snapshot.generation + 1,
              loaded: true,
              dirty: true,
              requiresSaveAs: true,
              suggestedSavePath: '/synthetic/video.fr.srt',
              extractedFrom: reply.provenance!,
              cues: [{ id: 1, startMs: 1000, endMs: 2000, text: 'Extracted' }],
            };
            reply = { ...reply, snapshot, status: 'accepted' };
          }
          const response = structuredClone(reply);
          if (action.kind === 'accept') await waitAt('committed');
          if (action.kind === 'start') await waitAt('ready');
          if (action.kind === 'list' || action.kind === 'cancel')
            await waitAt(action.kind);
          return response;
        }
        case 'document_action': {
          const action = args.action as DocumentAction;
          if (action.kind === 'create') {
            assert(
              !snapshot.loaded && action.afterId === null,
              'Expected first cue',
            );
            snapshot = {
              ...snapshot,
              generation: 1,
              revision: 1,
              loaded: true,
              dirty: true,
              requiresSaveAs: true,
              canUndo: true,
              cues: [
                {
                  id: 1,
                  startMs: action.startMs,
                  endMs: action.endMs,
                  text: action.text,
                },
              ],
            };
          } else if (firstCue && action.kind === 'open') {
            if (query.has('holdOpen')) {
              host.dataset.opening = 'true';
              await new Promise((resolve) =>
                window.addEventListener('release-open', resolve, {
                  once: true,
                }),
              );
            }
            if (query.get('unreadable') === action.path)
              throw new Error('Permission denied reading subtitles');
            snapshot = {
              ...snapshot,
              loaded: true,
              path: action.path,
              generation: 1,
            };
          } else if (action.kind === 'save') {
            saves++;
            if (failSave) throw new Error('Disposable save failure');
            snapshot = {
              ...snapshot,
              path: action.path ?? snapshot.path,
              dirty: false,
              requiresSaveAs: false,
            };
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

let staleSelection = true;
let starts = 0,
  hold = false;
const listing = {
  fonts: [],
  font_count: 1,
  tracks: [
    {
      index: 2,
      codec: 'subrip',
      language: 'fra',
      title: 'French',
      default: true,
      forced: false,
      hearing_impaired: false,
      unavailable: null,
    },
    {
      index: 3,
      codec: 'hdmv_pgs_subtitle',
      language: 'eng',
      title: 'Picture',
      default: false,
      forced: false,
      hearing_impaired: false,
      unavailable: 'Picture-based: needs OCR',
    },
  ],
};
let reply: ExtractionReply = {
  id: 1,
  status: 'ready',
  listing,
  trackRestrictions: { 3: 'picture' },
  error: null,
  snapshot: null,
  provenance: {
    media_path: '/synthetic/video.mkv',
    stream_index: 2,
    codec: 'mov_text',
    language: 'fra',
    title: 'French',
    suggested_name: 'video.fr.srt',
  },
  cueCount: 1,
  fontCount: 1,
  repairedCues: [1],
};
async function delayAcceptance() {
  staleSelection = false;
  for (const stage of ['ready', 'accept', 'committed'] as const) {
    window.addEventListener(stage, pause(stage), { once: true });
  }
  button('Extract').click();
  await new Promise<void>((resolve) => {
    window.addEventListener('committed', () => resolve(), { once: true });
  });
  await until(() => transport.includes('open'));
  assert(cancellations === 0, 'Cancel raced acceptance');
  assert(accepts === 1 && snapshot.generation === 1, 'Duplicate acceptance');
  assert(
    transport.filter((action) => action === 'open').length === 1,
    'Duplicate media open',
  );
  assert(
    host.querySelectorAll('footer .result[role="status"]').length === 1 &&
      !host.querySelector('dialog[open]'),
    'Missing or repeated extraction notice',
  );
  passed('acceptance retains ownership before and after the commit');
}
async function run() {
  const app = mount(App, { target: host });
  if (firstCue) {
    heading.remove();
    output.remove();
    if (firstCue === 'delayed')
      window.addEventListener('show-tracks', pause('list'), { once: true });
    if (firstCue === 'none') listing.tracks.length = 0;
    if (firstCue === 'picture') listing.tracks.shift();
    staleSelection = false;
    hold = true;
    return;
  }
  try {
    await until(() => !!menuState?.enabled.includes('extractSubtitles'));
    menuAction('extractSubtitles');
    await until(() => !!host.querySelector('dialog[open] input[type=radio]'));
    if (new URLSearchParams(location.search).has('delayAcceptance')) {
      await delayAcceptance();
      heading.textContent = 'PASS: all 1 delayed extraction checks';
      return;
    }
    assert(
      host.textContent?.includes(english.t('extraction:picture')) === true,
      'Missing disabled reason',
    );
    assert(
      host.querySelectorAll('input[type=radio]:disabled').length === 1,
      'Picture track enabled',
    );
    passed(
      'chooser preserves stream order, default and unavailable picture reason',
    );
    button('Extract').click();
    await until(
      () =>
        host.textContent?.includes(english.t('extraction:sourceChanged')) ===
        true,
    );
    assert(!snapshot.loaded, 'Stale stream replaced the document');
    button('Extract').click();
    await until(
      () =>
        snapshot.loaded &&
        !host.querySelector('dialog[open]') &&
        !!host.querySelector('footer .result[role="status"]'),
    );
    assert(
      snapshot.dirty && snapshot.requiresSaveAs && snapshot.path === null,
      'Extraction must require Save As',
    );
    assert(
      host
        .querySelector('footer .result[role="status"]')
        ?.textContent?.includes('Extracted 1 cue from track 2') === true,
      'Extraction result must be announced',
    );
    passed(
      'accepted extraction is dirty and requires Save As with provenance notice',
    );
    await until(
      () =>
        transport.includes('open') &&
        !!host
          .querySelector('footer .message')
          ?.textContent?.includes('0 scene changes'),
    );
    const footer = host.querySelector('footer')!.textContent!;
    for (const detail of [
      'Converted from MP4 text',
      '1 font attachment',
      'Repaired missing durations for cues 1',
    ])
      assert(
        footer.includes(detail),
        'Missing result after scene scan: ' + detail,
      );
    passed(
      'media switched and scene scan finished with all extraction details visible',
    );
    menuAction('save');
    await until(
      () => !!host.querySelector('dialog[open] [name="projectName"]'),
    );
    assert(
      host.querySelector<HTMLInputElement>('[name="companionName"]')?.value ===
        'video.fr.srt',
      'Expected extracted companion suggestion',
    );
    button('Save subtitles only…').click();
    await until(() => pickers === 1);
    assert(saves === 0, 'Cancelled Save As wrote the document');
    passed(
      'Save As receives video.fr.srt and cancelled picker preserves document',
    );
    await until(() => !!menuState?.enabled.includes('extractCurrentVideo'));
    menuAction('extractCurrentVideo');
    await until(() => !!host.querySelector('dialog[open] input[type=radio]'));
    button('Extract').click();
    await until(
      () =>
        !!host.querySelector(
          'dialog[open][aria-label="Unsaved subtitle changes"]',
        ),
    );
    assert(starts === 1, 'Extraction ran before unsaved-work protection');
    button('Cancel').click();
    await until(() => !host.querySelector('dialog[open]'));
    assert(
      starts === 1 && snapshot.cues[0]?.text === 'Extracted',
      'Cancel changed document',
    );
    passed(
      'unsaved-work Cancel prevents extraction and preserves accepted document',
    );
    await until(() => !!menuState?.enabled.includes('extractSubtitles'));
    menuAction('extractSubtitles');
    await until(() => !!host.querySelector('dialog[open] input[type=radio]'));
    hold = true;
    button('Extract').click();
    await until(
      () =>
        !!host.querySelector(
          'dialog[open][aria-label="Unsaved subtitle changes"]',
        ),
    );
    button('Discard changes').click();
    await until(() => starts === 2);
    button('Cancel').click();
    await until(() => !host.querySelector('dialog[open]'));
    assert(
      snapshot.generation === 1 && snapshot.dirty,
      'Cancellation adopted partial document',
    );
    passed('mid-extraction Cancel preserves accepted state');
    const owner = new DocumentSession();
    const workspace = new Workspace();
    const modal = new WorkspaceModal(workspace, {
      occlude: async () => {},
      remainingOcclusion: () => false,
      afterRender: async () => {},
      captureFocus: () => () => waitAt('focus'),
    });
    let mediaOpens = 0;
    const session = new ExtractionSession(
      workspace,
      owner,
      modal,
      async () => true,
      async () => {
        mediaOpens++;
      },
      async () => true,
      () => false,
    );
    await session.observe('/synthetic/notice.mkv', false);
    assert(session.notice?.count === 1, 'Usable media notice missing');
    session.dismiss();
    await session.observe('/synthetic/notice.mkv', false);
    assert(session.notice === null, 'Dismissed notice repeated');
    assert(
      session.trackCommand('/synthetic/notice.mkv', 0) === 'enabled',
      'Dismissal disabled the File menu',
    );
    await session.observe('/synthetic/loaded.mkv', true);
    assert(session.notice === null, 'Notice shown with document open');
    passed(
      'Media notice appears without a document and dismissal lasts for this session',
    );
    const reloaded = '/synthetic/reloaded.mkv';
    const releaseProbe = pause('list');
    const oldProbe = session.observe(reloaded, false, 1);
    await until(() => host.dataset.stage === 'list');
    assert(
      session.trackCommand(reloaded, 1) === 'checking',
      'A pending probe should not report an empty list',
    );
    host.dataset.extractionFailure = 'toolsUnavailable';
    await session.observe(reloaded, true, 2);
    delete host.dataset.extractionFailure;
    releaseProbe();
    await oldProbe;
    const probes = host.dataset.probes;
    await session.observe(reloaded, false, 2);
    assert(
      session.trackCommand(reloaded, 2) === 'enabled' &&
        !session.notice &&
        host.dataset.probes === probes,
      'A stale reply or a repeated observation replaced the retry state',
    );
    passed('a failed probe survives late results and only retries on request');

    hold = false;
    const path = '/synthetic/video.mkv';
    await session.open(path);
    const acknowledge = pause('cancel');
    const cancelling = session.cancel();
    await until(() => !modal.active);
    await session.open(path);
    acknowledge();
    await cancelling;
    assert(modal.identity === 'extraction', 'Late cancel closed a new chooser');
    passed('a delayed cancellation leaves the next chooser open');

    staleSelection = true;
    const refresh = pause('list');
    const failed = session.extract();
    await until(() => host.dataset.stage === 'list');
    await session.cancel();
    await session.open(path);
    const listingId = session.view?.id;
    refresh();
    await failed;
    assert(
      modal.identity === 'extraction' &&
        session.view?.id === listingId &&
        !session.error &&
        !session.busy,
      'Retired failure changed a new chooser for the same video',
    );
    passed('stale refresh cannot publish a previous error');

    const commit = pause('accept');
    const closing = session.extract();
    await until(() => host.dataset.stage === 'accept');
    const restore = pause('focus');
    commit();
    await until(() => host.dataset.stage === 'focus');
    await modal.open('settings');
    restore();
    await closing;
    assert(
      modal.identity === 'settings' && !session.result && !mediaOpens,
      'A newer dialog lost ownership during focus restoration',
    );
    passed(
      'opening another dialog during close suppresses notice and playback',
    );

    await modal.close();
    await session.open(path);
    const deliver = pause('committed');
    const accepting = session.extract();
    await until(() => host.dataset.stage === 'committed');
    const previousCancellations = cancellations;
    session.dispose();
    await modal.close();
    await modal.open('settings');
    deliver();
    await accepting;
    assert(
      owner.snapshot.generation === snapshot.generation &&
        owner.snapshot.loaded,
      'Live document owner missed the accepted extraction',
    );
    assert(
      modal.identity === 'settings' &&
        session.result === null &&
        !mediaOpens &&
        cancellations === previousCancellations,
      'Disposed session cancelled acceptance or updated the workspace',
    );
    passed(
      'disposal preserves the commit without notice, dialog or playback effects',
    );
    owner.dispose();
    modal.dispose();
    workspace.dispose();
    heading.textContent = `PASS: all ${output.children.length} extraction checks`;
  } finally {
    await unmount(app);
  }
}
if (preview && !firstCue) {
  heading.hidden = true;
  output.hidden = true;
  staleSelection = false;
  listing.tracks[0]!.title = 'Épisode 02 · 旅の始まり · العربية';
  listing.tracks[0]!.hearing_impaired = true;
  listing.tracks[0]!.forced = true;
  if (query.has('restrictions')) {
    const base = listing.tracks[1]!;
    listing.tracks.push(
      {
        ...base,
        index: 6,
        title: 'Télétexte',
        codec: 'dvb_teletext',
        unavailable: "Teletext isn't supported",
      },
      {
        ...base,
        index: 9,
        title: '東京',
        codec: 'custom_sub',
        unavailable: 'Unsupported subtitle codec: custom_sub',
      },
      {
        ...base,
        index: 12,
        title: 'تجربة',
        codec: 'external',
        unavailable: 'Diagnostic <i>文</i>',
      },
    );
    reply.trackRestrictions = {
      3: 'picture',
      6: 'teletext',
      9: 'unsupportedCodec',
    };
  }
  host.addEventListener('fixture-extract', () =>
    menuAction('extractSubtitles'),
  );
  mount(App, { target: host });
} else
  void run().catch((error) => {
    heading.textContent = `FAIL: ${String(error)}`;
    console.error(error);
  });
