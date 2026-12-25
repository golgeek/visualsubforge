import { textView } from '../ipc-contract-samples';
import { catalogs } from '../../../src/lib/i18n/catalogs';
import { setDateRegion } from '../../../src/lib/ui/date-format';
import { snapshot as sceneSnapshot } from '../provisional-scenes';
import { qualitySettingsData } from '../quality-settings-data';
import { visualCheckpoint } from '../visual-checkpoint';
import { openingCases } from './owners';
import { mount, tick, unmount } from 'svelte';
import App from '../../../src/App.svelte';
import {
  defaultPreferences,
  emptyDocument,
  emptyStatus,
  type CreateProjectResponse,
  type createProject,
  type DocumentAction,
  type DocumentSnapshot,
  type MediaAction,
  type Preferences,
  type TimingSettings,
  type RecentEntry,
  type RecentFailure,
  type RecoveryStatus,
} from '../../../src/lib/client';
import { emptyQuality } from '../empty-quality';
const host = document.querySelector<HTMLElement>('#test')!;
let snapshot: DocumentSnapshot = structuredClone(emptyDocument);
let path: string | null = '/captions.srt';
let opened = 0;
let recovered = 0;
let occluded = false;
const callbacks = new Map<number, (value: unknown) => void>();
const events = new Map<string, number>();
const query = new URLSearchParams(location.search);
const createTrial = query.get('createProject');
const uiLanguage = query.get('language');
if (query.has('partial')) Reflect.deleteProperty(catalogs.fr!.start!, 'new');
if (query.has('region')) setDateRegion(query.get('region'));
const usedAtMs = new Date(2027, 3, 20, 15, 22).getTime();
const samples: RecentEntry[] = [0, 1, 2].map((count) => {
  const path = count
    ? '/work/' + 'Épisode_字幕_'.repeat(6) + count + '.srt'
    : '/work/Été.srt';
  return {
    kind: 'subtitles',
    path,
    subtitlePath: path,
    mediaPath: null,
    usedAtMs,
    summary: {
      cues: count,
      issues: count,
      complete: count === 0,
      sceneSnapshot: count === 1 ? sceneSnapshot('quickEmpty') : null,
      profileName: textView.profileName,
      profileHash: count === 0 ? textView.profileHash : 'a'.repeat(64),
      sourceSha256: 'b'.repeat(64),
      checkedAtMs: usedAtMs,
    },
  };
});
if (createTrial)
  host.addEventListener('fixture-save-project', (event) =>
    callbacks.get(events.get('workspace-action')!)?.({
      payload: (event as CustomEvent).detail || 'saveProject',
    }),
  );
const recovery: RecoveryStatus = {
  entries: [
    {
      id: 'recover-1',
      suggestedName: null,
      videoFilename: null,
      sourcePath: '/original.srt',
      capturedMs: query.has('holdPreferences') ? usedAtMs : null,
      revision: 1,
      error: null,
    },
  ],
  error: null,
};
if (query.has('damaged')) {
  if (!query.has('mixed')) recovery.entries = [];
  recovery.entries.push({
    id: 'session-damaged',
    suggestedName: null,
    videoFilename: null,
    sourcePath: null,
    capturedMs: null,
    revision: null,
    error: { kind: 'unreadable', detail: 'Été <b>東京</b> • JSON 1' },
  });
}
function accepted(source: string | null, dirty = false): DocumentSnapshot {
  return {
    ...emptyDocument,
    loaded: true,
    generation: snapshot.generation + 1,
    revision: 0,
    path: source,
    dirty,
    cues: [{ id: 1, startMs: 0, endMs: 2000, text: 'Accepted text' }],
  };
}
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    metadata: { currentWindow: { label: 'main' } },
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
        handler?: number;
        event?: string;
        enabled?: boolean;
        draft?: Preferences;
        startup?: boolean;
        token?: string;
        takeBeta?: string[];
        epoch?: number;
        timing?: TimingSettings;
        version?: string;
        manual?: boolean;
        kind?: string;
        id?: string;
        request?: Parameters<typeof createProject>[0];
      },
    ) {
      switch (command) {
        case 'recent_list':
          if (query.has('brokenHistory') && !host.dataset.retried) {
            host.dataset.retried = '1';
            throw { kind: 'unsupportedVersion' } satisfies RecentFailure;
          }
          if (query.has('recentError')) throw new Error('EIO');
          return query.has('recent') ? samples : [];
        case 'recent_capture':
          return [];
        case 'recent_forget':
          if (query.has('brokenHistory'))
            throw {
              kind: 'detail',
              detail: 'Été <b>東京</b> • EACCES',
            } satisfies RecentFailure;
          return [];
        case 'plugin:event|listen':
          events.set(args.event!, args.handler!);
          return args.handler;
        case 'plugin:window|set_decorations':
          if (query.has('windowFailure')) {
            host.dataset.attempts = String(
              Number(host.dataset.attempts ?? 0) + 1,
            );
            throw new Error('Decoration · 東京');
          }
          return;
        case 'plugin:window|is_decorated':
          throw new Error('Window state unavailable');
        case 'plugin:window|start_dragging':
        case 'plugin:window|minimize':
        case 'plugin:window|toggle_maximize':
          if (host.dataset.restoreFailure) return;
          if (query.has('windowFailure')) throw { detail: command + ' · 東京' };
          return;
        case 'plugin:event|unlisten':
        case 'update_menu':
          return;
        case 'update_consent':
          if (host.dataset.updateFailure === 'consent') {
            host.dataset.savingConsent = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-consent', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.savingConsent;
            return Promise.reject({ kind: 'detail', detail: 'EACCES • 東京' });
          }
          sessionStorage.setItem(
            'update-consent',
            JSON.stringify(args.enabled),
          );
          return;
        case 'update_dismiss':
        case 'update_open':
          if (host.dataset.updateFailure)
            return Promise.reject({ kind: host.dataset.updateFailure });
          host.dataset[
            command === 'update_open' ? 'openedVersion' : 'dismissedVersion'
          ] = args.version;
          return;
        case 'update_check':
          host.dataset.updateChecks = String(
            Number(host.dataset.updateChecks ?? 0) + 1,
          );
          if (!args.manual) return { kind: 'available', version: '0.2.0' };
          switch (new URLSearchParams(location.search).get('answer')) {
            case 'development':
              return { kind: 'development' };
            case 'failed':
              return { kind: 'failed', reason: 'rateLimit' };
            case 'newer':
              return { kind: 'available', version: '0.2.0' };
            default:
              return { kind: 'current' };
          }
        case 'preferences_resolve':
          if (args.token !== 'tested' || query.has('stale'))
            throw new Error('Settings changed since review');
          host.dataset.resolution = JSON.stringify(args.takeBeta);
          return;
        case 'preferences_get': {
          if (query.has('holdPreferences'))
            await new Promise<void>((resolve) =>
              host.addEventListener('fixture-preferences', () => resolve(), {
                once: true,
              }),
            );
          if (query.has('readFailure'))
            return Promise.reject({ kind: 'detail', detail: 'EACCES • 東京' });
          const saved = structuredClone(defaultPreferences);
          const key = new URLSearchParams(location.search).get('paletteKey');
          if (key !== null) {
            const binding = saved.shortcuts.bindings.find(
              (b) => b.action === 'commandPalette',
            )!;
            binding.key = key;
          }
          return {
            ...saved,
            report:
              args.startup && query.has('problem')
                ? {
                    warnings:
                      query.get('problem') === 'partial'
                        ? ['/appearance/theme', '/shortcuts/nextFrame']
                        : [],
                    problem:
                      query.get('problem') === 'damaged' ? 'damaged' : '',
                    conflicts:
                      query.get('problem') === 'conflict'
                        ? [
                            ['theme', '"light"', '"dark"'],
                            ['reviewName', '"Jane"', '"Sam"'],
                          ]
                        : [],
                    source: '0.3.2',
                    token: 'tested',
                  }
                : undefined,
            automaticUpdates:
              uiLanguage && !query.has('consent')
                ? false
                : JSON.parse(
                    sessionStorage.getItem('update-consent') ?? 'null',
                  ),
            appearance: {
              ...defaultPreferences.appearance,
              uiLanguage,
              customTitleBar: query.has('captions'),
              theme:
                new URLSearchParams(location.search).get('theme') === 'light'
                  ? 'light'
                  : 'dark',
            },
          };
        }
        case 'quality_read':
          return emptyQuality(args);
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
            query.has('projectRules')
              ? {
                  profile: defaultPreferences.quality,
                  timing: defaultPreferences.timing,
                }
              : undefined,
          );
        case 'preferences_save':
          if (!query.has('projectRules'))
            throw new Error('Unexpected settings save');
          host.dataset.reviewer = args.draft!.reviewName ?? '';
          return {
            epoch: args.epoch! + 1,
            preferences: args.draft,
            previous: defaultPreferences,
          };
        case 'project_quality_apply':
          if (!query.has('projectRules')) throw new Error('No project rules');
          host.dataset.ruleGap = String(args.timing!.cueGapMs);
          snapshot = {
            ...snapshot,
            projectRulesDirty:
              args.timing!.cueGapMs !== defaultPreferences.timing.cueGapMs,
          };
          return structuredClone(snapshot);
        case 'language_words':
          return {
            epoch: 1,
            personal: { englishUs: [], french: [] },
            ignored: { englishUs: [], french: [] },
          };
        case 'finish_exit':
          host.dataset.exited = 'yes';
          return;
        case 'plugin:path|resolve_directory':
          return '/home/author/Documents';
        case 'recovery_status':
          return uiLanguage && !query.has('recovery')
            ? { entries: [], error: null }
            : structuredClone(recovery);
        case 'recovery_discard':
          if (query.has('damaged'))
            throw { kind: 'inUse' } satisfies NonNullable<
              RecoveryStatus['error']
            >;
          recovery.entries = recovery.entries.filter(
            (entry) => entry.id !== args.id,
          );
          return;
        case 'create_project': {
          const req = args.request!;
          if (
            req.projectName === 'Changed.vsfproject' &&
            !req.workspace.omitMarkersFor
          )
            return {
              kind: 'markerMediaChanged',
              identity: {
                size: 10,
                modified: 'replacement',
                sampleHash: 'sample',
              },
            };
          host.dataset.createWrites = String(
            Number(host.dataset.createWrites ?? 0) + 1,
          );
          host.dataset.createRequest = JSON.stringify(req);
          await new Promise((resolve) => setTimeout(resolve, 90));
          let result: CreateProjectResponse;
          if (req.projectName === 'ChangedSubtitles.vsfproject') {
            result = {
              kind: 'nothingWritten',
              error: {
                kind: 'document',
                reason: {
                  kind: 'rejected',
                  message: 'Edited elsewhere',
                  reason: { kind: 'saveChangedOnDisk' },
                },
              },
            };
          } else if (req.projectName === 'Taken.vsfproject') {
            result = {
              kind: 'nothingWritten',
              error: {
                kind: 'target',
                reason: {
                  kind: 'exists',
                  path: req.folder + '/Taken.vsfproject',
                },
              },
            };
          } else if (
            req.companionName &&
            req.projectName === 'Blocked.vsfproject'
          ) {
            snapshot.path = req.folder + '/' + req.companionName;
            snapshot.dirty = false;
            snapshot.requiresSaveAs = false;
            result = {
              kind: 'subtitleSavedProjectFailed',
              subtitlePath: snapshot.path,
              error: {
                kind: 'project',
                reason: { kind: 'write', detail: 'EACCES • Été <b>東京</b>' },
              },
            };
          } else {
            if (req.companionName)
              snapshot.path = req.folder + req.companionName;
            snapshot.requiresSaveAs = snapshot.dirty = false;
            result = {
              kind: 'created',
              attachment: {
                path: req.folder + '/' + req.projectName,
                token: 1,
              },
            };
          }
          return result;
        }
        case 'choose_file':
          if (query.has('pickerFailure')) {
            delete host.dataset.picker;
            await new Promise((resolve) => setTimeout(resolve, 180));
            const kind = host.dataset.pickerFailure;
            if (kind) throw { kind, detail: 'EIO · Été <b>東京</b>' };
            host.dataset.picker = args.kind ?? '';
            return null;
          }
          if (query.has('readFailure')) {
            host.dataset.picker = args.kind ?? '';
            return null;
          }
          if (createTrial && args.kind === 'subtitles') return path;
          if (args.kind === 'projectFolder') return '/destination';
          if (args.kind !== 'workspace')
            throw new Error('Expected unified Open picker');
          return path;
        case 'scene_marker_status':
          return { generation: 1, revision: 1, dirty: false };
        case 'project_detach':
          return false;
        case 'media_action':
          if (args.action?.kind === 'open' && host.dataset.mediaFailure) {
            return {
              ...emptyStatus,
              available: true,
              surfaceAboveWebview: true,
              openFailure: host.dataset.mediaFailure,
              openReason: host.dataset.reason,
              error: host.dataset.detail ?? null,
            };
          }
          if (args.action?.kind === 'occlude') {
            occluded = args.action.occluded;
            if (!occluded && host.dataset.restoreFailure)
              throw new Error('Video · 東京');
          }
          return {
            ...emptyStatus,
            available: !query.has('noPlayback'),
            surfaceAboveWebview: true,
          };
        case 'document_action': {
          const action = args.action as DocumentAction;
          if (action.kind === 'create') {
            snapshot = accepted(null, true);
            snapshot.cues[0]!.text = '';
            if (createTrial) {
              snapshot.suggestedSavePath = '/work/Interview.fr.' + createTrial;
              if (createTrial === 'ass')
                snapshot.format = {
                  name: 'ass',
                  timeStepMs: 10,
                  styles: [],
                  scriptInfo: [],
                };
            }
          }
          if (action.kind === 'edit') {
            snapshot.revision++;
            snapshot.cues[0]!.text = action.text;
            snapshot.dirty = true;
          }
          if (action.kind === 'save') {
            host.dataset.subtitleWrites = String(
              Number(host.dataset.subtitleWrites ?? 0) + 1,
            );
            snapshot.path = action.path ?? snapshot.path;
            snapshot.dirty = false;
            snapshot.requiresSaveAs = false;
          }
          if (action.kind === 'open') {
            if (host.dataset.openFailure)
              throw {
                kind: 'rejected',
                message: host.dataset.openDetail ?? 'Raw refusal',
                reason: {
                  kind: host.dataset.openFailure,
                  value: host.dataset.openDetail,
                },
              };
            ++opened;
            snapshot = accepted(action.path);
          }
          if (action.kind === 'close')
            snapshot = {
              ...emptyDocument,
              generation: snapshot.generation + 1,
            };
          if (action.kind === 'recover') {
            ++recovered;
            snapshot = {
              ...accepted(createTrial ? '/original.fr.srt' : null, true),
              requiresSaveAs: true,
            };
          }
          return structuredClone(snapshot);
        }
        default:
          throw new Error('Unexpected command: ' + command);
      }
    },
  },
});
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const item = document.createElement('li');
  item.textContent = 'PASS: ' + message;
  document.querySelector('#checks')!.append(item);
}
function button(label: string) {
  return [...host.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === label,
  )!;
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 5000;
  while (!condition()) {
    assert(
      performance.now() < deadline,
      'Start screen timed out: ' + host.textContent,
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await tick();
  await visualCheckpoint();
}
function drop(paths: string[]) {
  callbacks.get(events.get('tauri://drag-drop')!)!({ payload: { paths } });
}
async function run() {
  await openingCases(passed);
  let app = mount(App, { target: host });
  const reset = async () => {
    await unmount(app);
    snapshot = structuredClone(emptyDocument);
    events.clear();
    app = mount(App, { target: host });
    await until(
      () =>
        !!button('New subtitles') &&
        !button('New subtitles').disabled &&
        events.has('tauri://drag-drop'),
    );
  };
  try {
    await until(
      () =>
        !!button('New subtitles') &&
        !button('New subtitles').disabled &&
        events.has('tauri://drag-drop'),
    );
    assert(
      host.querySelector('.workspace')!.hasAttribute('inert'),
      'Empty editor is inert while its owners remain mounted',
    );
    assert(
      getComputedStyle(host.querySelector('.video-space')!).boxShadow !==
        'none',
      'Mounted placeholder retains the window backdrop',
    );
    const videoPrompt = host.querySelector<HTMLElement>('.video-space p')!;
    assert(
      getComputedStyle(videoPrompt).visibility === 'hidden',
      'Start hides the empty video prompt',
    );
    const editor = host.querySelector('[aria-label="Subtitle text"]');
    button('New subtitles').click();
    await until(() => !host.querySelector('.start-screen'));
    assert(
      snapshot.loaded &&
        snapshot.path === null &&
        snapshot.dirty &&
        snapshot.cues.length === 1,
      'New subtitles uses accepted create command',
    );
    assert(
      host.querySelector('[aria-label="Subtitle text"]') === editor,
      'Editor remains mounted across start transition',
    );
    assert(
      videoPrompt.isConnected &&
        getComputedStyle(videoPrompt).visibility === 'visible',
      'The empty video prompt returns in the subtitle workspace',
    );
    passed(
      'New subtitles leaves Start through the existing Rust-owned create flow without recreating owners',
    );
    await reset();
    button('Open…').click();
    await until(() => opened === 1 && !host.querySelector('.start-screen'));
    assert(
      snapshot.path === '/captions.srt',
      'Unified picker classifies subtitles',
    );
    passed(
      'Open chooses and dispatches a subtitle file through the ordinary owner',
    );
    await reset();
    drop(['/dropped.ASS']);
    await until(() => opened === 2 && snapshot.path === '/dropped.ASS');
    assert(
      !host.querySelector('.start-screen'),
      'Native subtitle drop enters workspace',
    );
    drop(['/one.srt', '/two.srt']);
    await until(() => !!host.textContent?.includes(catalogs.en.start.filePair));
    assert(opened === 2, 'Ambiguous drop does not mutate accepted state');
    passed(
      'Native file drop classifies subtitles and rejects ambiguous groups before opening',
    );
    await reset();
    drop(['/legacy.vssprj']);
    await until(() => !!host.querySelector('#legacy-import-title'));
    assert(
      occluded && host.textContent?.includes('/legacy.vssprj'),
      'Dropped legacy path enters hidden-video review',
    );
    button('Close import').click();
    await until(() => !host.querySelector('dialog[open]'));
    button('Import VisualSubSync project').click();
    await until(() => !!host.querySelector('#legacy-import-title'));
    assert(
      host.textContent?.includes('No project selected'),
      'Import action retains explicit picker review',
    );
    passed(
      'Legacy drops preselect the import review; the start action opens the existing import workflow',
    );
    await reset();
    await until(() => !!button('Recover'));
    button('Recover').click();
    await until(() => recovered === 1 && !host.querySelector('.start-screen'));
    assert(
      snapshot.path === null &&
        snapshot.requiresSaveAs &&
        recovery.entries.length === 1,
      'Recovery is an unsaved copy and retains its original snapshot',
    );
    button('Recovery').click();
    await until(() => !!button('Close recovery'));
    assert(
      occluded &&
        !!host.querySelector('dialog[aria-label="Subtitle recovery"]'),
      'Loaded workspace recovery uses HideVideo',
    );
    button('Discard…').click();
    await tick();
    assert(recovery.entries.length === 1, 'Discard needs confirmation');
    button('Cancel').click();
    await tick();
    button('Close recovery').click();
    await until(() => !host.querySelector('dialog[open]') && !occluded);
    passed(
      'Recovery card opens an unsaved copy and remains available in a protected dialog with discard confirmation',
    );
    await reset();
    path = null;
    button('Open…').click();
    await tick();
    await until(() => !button('Open…').disabled);
    assert(
      !!host.querySelector('.start-screen') && opened === 2,
      'Picker cancellation preserves start',
    );
    const late = callbacks.get(events.get('tauri://drag-drop')!)!;
    await unmount(app);
    late({ payload: { paths: ['/late.srt'] } });
    await tick();
    assert(opened === 2, 'Disposed native listener cannot reopen document');
    passed(
      'Picker cancellation and late native drops leave accepted state unchanged',
    );
    document.querySelector('#result')!.textContent =
      'PASS: all 9 start screen checks';
  } finally {
    if (host.childElementCount) await unmount(app);
  }
}
if (new URLSearchParams(location.search).has('preview')) {
  document.querySelector<HTMLElement>('#result')!.hidden = true;
  document.querySelector<HTMLElement>('#checks')!.hidden = true;
  host.addEventListener('fixture-drop', (event) =>
    drop((event as CustomEvent<string[]>).detail),
  );
  mount(App, { target: host });
} else
  run().catch((error) => {
    document.querySelector('#result')!.textContent = 'FAIL: ' + String(error);
    console.error(error);
  });
