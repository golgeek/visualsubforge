import { interfaceText } from '../../../src/lib/i18n/interface.svelte';
import { blank } from '../../../src/lib/authoring/stl-draft';
import { visualCheckpoint } from '../visual-checkpoint';
import { emptyQuality } from '../empty-quality';
import { chooseCommand } from '../command-discovery';
import type { updateMenu } from '../../../src/lib/client';
import { defaultPreferences } from '../../../src/lib/client';
import type {
  LaunchFailure,
  LegacyImportReview,
  ProjectMediaChoice,
  ProjectReferenceIssue,
  ProjectReferenceOverride,
  TranslationAction,
  TranslationReply,
} from '../../../src/lib/client';
import {
  legacyImportReview,
  recovery,
  sceneView,
} from '../ipc-contract-samples';
import { mount, unmount, tick } from 'svelte';
import { isTauri } from '@tauri-apps/api/core';
import App from '../../../src/App.svelte';
import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';
import {
  emptyDocument,
  emptyStatus,
  type MediaAction,
  type DocumentAction,
  type ProjectData,
  type SceneView,
} from '../../../src/lib/client';
if (isTauri()) throw new Error('Browser fixture only');
const host = document.querySelector('#test')!;
const referenceTrial = new URLSearchParams(location.search).get(
  'referenceTrial',
);
let dropHandler = 0;
const saving = referenceTrial === 'destinations';
let subtitleWrites = 0;
let projectWrites = 0;
let referenceChecks = 0;
let detachedMarkers = false;
let savedSubtitle: string | null = '/captions.srt';
let media = { ...emptyStatus, available: true, surfaceAboveWebview: true };
let doc = structuredClone(emptyDocument);
let failOpen = false;
let restoreFailure: 'readiness' | 'subtitles' | 'scenes' | 'seek' | null = null;
let projectSaveError: string | null = null;
let chosenPath: string | null = '/work.vsfproject';
let occluded = false;
let hideReply: Promise<void> | null = null;
let importView: LegacyImportReview = structuredClone(legacyImportReview);
let openedPath: string | undefined;
let loadingPolls = 0;
let statusPolls = 0;
let holdSceneCompletion = false;
let mediaOpening = false;
let currentAttachment: { path: string; token: number } | null = null;
let referenceIssue: ProjectReferenceIssue | null = null;
let testMediaRelink = referenceTrial?.startsWith('skip') ?? false;
const mediaRequests: ProjectMediaChoice[] = [];
const referenceRequests: (ProjectReferenceOverride | null)[] = [];
const referenceSummary = {
  languages: { source: null, target: null },
  epoch: 1,
  dirty: false,
  reference: {
    path: '/reference.srt',
    format: 'srt',
    sha256: 'a'.repeat(64),
    cues: 201,
    offsetMs: -1500,
    decoding: { codec: 'utf-8', evidence: 'utf8' } as const,
  },
};
let attachReference = false;
let translationJob: TranslationReply['job'] = null;
let translationId = 0;
let memoryJob: { id: number; path: string } | null = null;
let holdReferenceLoad = false;
const query = new URLSearchParams(location.search);
const launch = query.getAll('launch');
const startupFailure = query.get('startupFailure');
const launchOpens: string[] = [];
function recordOpen(path: string) {
  if (launch.length) {
    launchOpens.push(path);
    document.body.dataset.launchOpens = JSON.stringify(launchOpens);
  }
}
let delaySelection = query.has('delaySelection');
let delayRevision = query.has('delayRevision');
window.addEventListener('vsf-test-release-selection', () => {
  delaySelection = delayRevision = false;
});
window.addEventListener('vsf-test-fail-selection', () => {
  if (delaySelection && translationJob?.phase === 'working') {
    translationJob.phase = 'failed';
    translationJob.error = 'Cannot read reference cue';
    delaySelection = false;
  }
});
const referenceRows = Array.from({ length: 201 }, (_, index) => ({
  index,
  startMs: index * 1000 - 500,
  endMs: index * 1000 + 500,
  overlapMs: 500,
  raw:
    index === 0
      ? '{\\an8}<i>Été 世界</i><img src=x onerror=alert(1)>'
      : `Reference ${index + 1}`,
  reading:
    index === 1 && query.has('largeReference')
      ? null
      : index === 0
        ? 'Été 世界'
        : `Reference ${index + 1}`,
  warning:
    index === 0
      ? ({ kind: 'markup', value: 'unsupportedHtml' } as const)
      : index === 1 && query.has('largeReference')
        ? ({ kind: 'tooLong', value: 64 } as const)
        : null,
  timed: false,
  layout: index === 0,
  truncated: index === 0 && query.has('showExcerpt'),
}));
const calls: string[] = [];
const saves: Record<string, unknown>[] = [];
const callbacks = new Map<number, (value: unknown) => void>();
let eventHandler = 0;
const observeAfterSceneCompletion = new URLSearchParams(location.search).has(
  'observeAfterSceneCompletion',
);
// Delay the actual IPC registration response, independent of module loading.
const registration = new URLSearchParams(location.search).has('delayListener')
  ? new Promise<void>((resolve) => {
      window.addEventListener('vsf-test-release-listener', () => resolve(), {
        once: true,
      });
    })
  : Promise.resolve();
const project: ProjectData = {
  version: 1,
  mediaPath: '/clip.mkv',
  subtitlePath: '/captions.srt',
  mediaIdentity: { size: 10, modified: '1', sampleHash: 'abc' },
  positionSeconds: 12.5,
  options: {
    quality: null,
    waveformStart: 10,
    waveformSpan: 20,
    followPlayback: false,
    followSubtitle: false,
    showScenes: true,
    timing: { ...defaultTiming },
  },
  scenes: {
    version: 1,
    mode: 'visual',
    cuts: [1, 20],
    identity: { size: 10, modified: '1', sampleHash: 'abc' },
  },
};
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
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
        action?: MediaAction | DocumentAction | TranslationAction;
        handler?: number;
        event?: string;
        generation?: number;
        originalGeneration?: number | null;
        discard?: boolean;
        state?: Parameters<typeof updateMenu>[0];
        request?: Record<string, unknown>;
        path?: string;
        kind?: string;
        reference?: ProjectReferenceOverride | null;
        subtitle?: string | null;
        media?: string | ProjectMediaChoice;
      },
    ) {
      calls.push(command);
      if (command === 'preferences_get') {
        if (query.has('holdLanguage')) {
          document.body.dataset.waitingForLanguage = 'true';
          await new Promise<void>((resolve) =>
            window.addEventListener('release-language', () => resolve(), {
              once: true,
            }),
          );
        }
        const preferences = structuredClone(defaultPreferences);
        const language = query.get('language');
        if (language) preferences.appearance.uiLanguage = language;
        return preferences;
      }
      switch (command) {
        case 'matching_subtitles':
          document.body.dataset.scans = String(
            calls.filter((c) => c === command).length,
          );
          return query.getAll('match');
        case 'take_launch_files':
          if (query.get('launchError') === 'invalidUnicode')
            return Promise.reject({
              kind: 'invalidUnicode',
            } satisfies LaunchFailure);
          if (query.has('launchError')) throw new Error('Invalid launch path');
          return launch;
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          if (referenceTrial?.startsWith('recent'))
            return [
              {
                kind: 'subtitles',
                path: '/other.srt',
                mediaPath:
                  referenceTrial === 'recentOther' ? '/other.mkv' : '/clip.mkv',
                subtitlePath: '/other.srt',
                usedAtMs: 1000,
                summary: null,
              },
            ];
          return [];
        case 'quality_read':
          return emptyQuality(args);
        case 'quality_cancel':
          return null;
        case 'plugin:event|listen':
          if (args.event === 'tauri://drag-drop') {
            if (startupFailure === 'drop') throw new Error('Drop • 東京');
            dropHandler = args.handler!;
          }
          if (args.event !== 'workspace-action') return 2;
          if (startupFailure === 'listener') throw new Error('Listener • 東京');
          document.body.dataset.workspaceListener = 'waiting';
          await registration;
          document.body.dataset.workspaceListener = 'registered';
          eventHandler = args.handler!;
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'update_menu':
          menuState = args.state;
          if (startupFailure && menuState?.labels) {
            document.body.dataset.firstFile ??= menuState.labels.File;
            if (startupFailure === 'menu') throw new Error('Menu • 東京');
          }
          return;
        case 'review_action':
          if (referenceTrial === 'compareFiles')
            return {
              key: {
                generation: doc.generation,
                revision: doc.revision,
                epoch: 0,
              },
              newerOriginal: false,
              sameOriginal: false,
            };
          throw new Error(command);
        case 'extraction_action': {
          const kind = args.action?.kind as string;
          if (kind === 'accept') {
            doc = { ...doc, path: null, dirty: true, requiresSaveAs: true };
            document.body.dataset.acceptedExtraction = 'yes';
            document.body.dataset.detachedAtAcceptance =
              document.body.dataset.detached ?? 'no';
          }
          return {
            id: 1,
            status: 'ready',
            listing: { tracks: [{ index: 0, codec: 'subrip', default: true }] },
            snapshot: doc,
            repairedCues: [],
            cueCount: 1,
          };
        }
        case 'recovery_status':
          if (query.has('holdRecovery')) {
            query.delete('holdRecovery');
            await new Promise((resolve) =>
              window.addEventListener('release-recovery', resolve, {
                once: true,
              }),
            );
          }
          if (referenceTrial === 'recover' || query.has('pendingRecovery'))
            return structuredClone(recovery);
          return { entries: [], error: null };
        case 'release_prepare':
          return {
            blocked: false,
            omitted: 0,
            omittedIds: [],
            files: ['ass', 'srt', 'no-tags.srt'].map((ext, index) => ({
              index,
              name: 'Test.' + ext,
              cues: 1,
              bytes: 50,
              sample: 'Project cue',
              errors: [],
              issues: [],
              losses: [],
              lossCount: 0,
              changes: [],
              proposal: null,
              existing: null,
            })),
          };
        case 'release_publish':
          document.body.dataset.published = 'yes';
          return ['ass', 'srt', 'no-tags.srt'].map((ext, index) => ({
            index,
            name: 'Test.' + ext,
            error: null,
          }));
        case 'release_cancel':
          return null;
        case 'choose_file':
          if (
            args.kind === 'translationMemory' ||
            args.kind === 'createTranslationMemory'
          ) {
            document.body.dataset.picker = args.kind;
            if (document.body.dataset.cancelMemoryPicker) return null;
            return args.kind === 'createTranslationMemory'
              ? (document.body.dataset.memoryDestination ?? '/Série.vsftm')
              : '/backup/Série.vsftm';
          }
          if (query.has('releaseTrial')) {
            if (args.kind === 'projectFolder') return '/demo/release';
            if (args.kind === 'subtitles') return '/second.srt';
            if (args.kind === 'project') return '/other.vsfproject';
          }
          if (document.body.dataset.badReference && args.kind === 'subtitles')
            return '/invalid.srt';
          if (
            startupFailure === 'drop' ||
            query.get('launchError') === 'invalidUnicode'
          ) {
            document.body.dataset.picker = args.kind;
            return null;
          }
          if (launch.length) throw new Error('Unexpected picker at launch');
          if (
            saving &&
            (args.kind === 'saveSubtitles' || args.kind === 'saveProject')
          ) {
            document.body.dataset.picker = args.kind;
            return query.has('cancel-' + args.kind)
              ? null
              : args.kind === 'saveProject' || query.has('collision')
                ? '/copy.vsfproject'
                : '/copy.srt';
          }
          if (
            referenceTrial === 'translation' &&
            args.kind === 'subtitles' &&
            doc.translation?.reference
          )
            return '/replacement.srt';
          if (referenceTrial && args.kind === 'reviewOriginal')
            return '/original.srt';
          return chosenPath;
        case 'project_open':
          openedPath = args.path;
          recordOpen(openedPath!);
          if (failOpen)
            throw {
              kind: document.body.dataset.openFailure ?? 'read',
              detail: 'EACCES • Été <b>東京</b>.srt',
            };
          if (referenceTrial === 'fileIssue') {
            const reason = query.get('cause')!;
            const file =
              reason === 'packageUnavailable'
                ? 'final.vsfreview'
                : reason.startsWith('original') ||
                    reason.startsWith('reference')
                  ? 'final.srt'
                  : 'final.mkv';
            const issue = {
              path: '/Révisions/東京/' + 'tournage-'.repeat(12) + file,
              reason,
              message: 'EIO • original 東京.srt',
            };
            const base = { ...structuredClone(project), token: 0 };
            if (reason === 'referenceUnavailable')
              return {
                ...base,
                referenceIssue: { ...issue, canReload: false },
              };
            if (
              reason.startsWith('original') ||
              reason === 'packageUnavailable'
            )
              return { ...base, reviewIssue: { ...issue, canReload: true } };
            return {
              ...base,
              mediaIssue: {
                ...issue,
                identity:
                  reason === 'verificationFailed'
                    ? null
                    : project.mediaIdentity,
              },
            };
          }
          if (testMediaRelink) {
            const choice = typeof args.media === 'object' ? args.media : null;
            mediaRequests.push(choice ?? null);
            if (!choice || choice.kind === 'inspect') {
              return {
                ...structuredClone(project),
                token: 0,
                mediaIssue: {
                  path: choice?.path ?? '/missing.mkv',
                  reason: choice ? 'sampleMatch' : 'mediaUnavailable',
                  message: choice ? 'Possible match' : 'Media unavailable',
                  identity: choice ? project.mediaIdentity : null,
                },
              };
            }
          }
          if (
            testMediaRelink &&
            typeof args.media === 'object' &&
            args.media?.kind === 'skip'
          )
            return {
              ...structuredClone(project),
              token: 41,
              mediaPath: null,
              mediaIdentity: null,
              positionSeconds: 0,
              scenes: null,
            };
          referenceRequests.push(args.reference ?? null);
          if (
            referenceIssue &&
            !args.reference?.reload &&
            !args.reference?.path
          )
            return { ...structuredClone(project), referenceIssue, token: 0 };
          return { ...structuredClone(project), token: 41 };
        case 'project_import_start':
          importView = structuredClone(legacyImportReview);
          return 1;
        case 'project_import_view':
          return structuredClone(importView);
        case 'project_import_publish':
          importView = {
            ...importView,
            phase: 'published',
            outputPath: args.path!,
          };
          return;
        case 'project_import_cancel':
          return;
        case 'project_abort_restore':
          if (args.originalGeneration != null) currentAttachment = null;
          return { session: media.session, attachment: currentAttachment };
        case 'scene_marker_status':
          return {
            generation: referenceTrial === 'detachMarkers' ? 4 : 0,
            revision: referenceTrial === 'detachMarkers' ? 1 : 0,
            dirty: detachedMarkers,
          };
        case 'project_restore_media_markers':
          return null;
        case 'project_attach':
          savedSubtitle = project.subtitlePath;
          if (attachReference)
            doc.translation = structuredClone(referenceSummary);
          if (query.has('legacyReference') && query.has('restoreEstimated'))
            doc.translation = {
              ...referenceSummary,
              reference: {
                ...referenceSummary.reference,
                decoding: { codec: 'windows-1252', evidence: 'likely' },
              },
            };
          currentAttachment = { path: '/work.vsfproject', token: 41 };
          return currentAttachment;
        case 'project_subtitle_reference':
          if (saving && query.has('stale') && ++referenceChecks === 2)
            throw new Error('Attachment changed');
          return {
            from: savedSubtitle,
            changed: savedSubtitle !== args.subtitle,
            hasMedia: !!project.mediaPath,
            differentMedia: !!args.media && args.media !== project.mediaPath,
          };
        case 'project_detach':
          detachedMarkers = referenceTrial === 'detachMarkers';
          document.body.dataset.detached = 'yes';
          currentAttachment = null;
          return true;
        case 'project_save':
          if (
            query.has('releaseTrial') &&
            query.has('retryRelease') &&
            !document.body.dataset.retryRelease
          ) {
            document.body.dataset.retryRelease = 'yes';
            throw { kind: 'busy' };
          }
          if (saving) {
            document.body.dataset.projectWrites = String(++projectWrites);
            if (query.has('partial') && projectWrites === 1) {
              if (query.has('partialConflict')) throw { kind: 'changedOnDisk' };
              if (query.has('busy')) throw { kind: 'busy' };
              if (query.has('writeFailure'))
                throw { kind: 'write', detail: 'Été <b>東京</b> • EACCES' };
              throw new Error('No project write access');
            }
          }
          if (
            referenceTrial === 'changedMarkerMedia' ||
            referenceTrial === 'quitChangedMarkerMedia'
          ) {
            if (!args.request!.omitMarkersFor)
              return {
                kind: 'markerMediaChanged',
                identity: project.mediaIdentity,
              };
            detachedMarkers = true;
            document.body.dataset.omittedMarkers = 'true';
          }
          if (projectSaveError && query.has('diskConflict'))
            throw { kind: 'changedOnDisk' };
          if (projectSaveError) throw new Error(projectSaveError);
          if (
            referenceTrial &&
            args.request!.subtitlePath !== savedSubtitle &&
            !args.request!.updateSubtitleReference
          )
            return {
              kind: 'subtitleReferenceChanged',
              from: savedSubtitle,
              to: args.request!.subtitlePath,
            };
          savedSubtitle = args.request!.subtitlePath as string | null;
          document.body.dataset.savedSubtitle = savedSubtitle ?? '';
          saves.push(args.request!);
          if (referenceTrial === 'stlProject')
            document.body.dataset.savedStudio = JSON.stringify(
              args.request!.stl ?? null,
            );
          if (query.has('releaseTrial'))
            document.body.dataset.savedOptions = JSON.stringify(
              args.request!.options,
            );
          if (referenceTrial === 'recentRefused') {
            document.body.dataset.offlineSave = JSON.stringify([
              args.request!.token,
              args.request!.mediaPath,
              args.request!.positionSeconds,
            ]);
          }
          if (doc.translation) doc.translation.dirty = false;
          if (doc.review) doc.review.dirty = false;
          doc.projectRulesDirty = false;
          return {
            kind: 'saved',
            attachment: (currentAttachment = {
              path: args.request!.path as string,
              token: 42,
            }),
          };
        case 'translation_action': {
          const action = args.action as TranslationAction;
          if (action.kind === 'setOffset' && document.body.dataset.rejectOffset)
            throw new Error('EIO • référence 世界.srt');
          const key = () => ({
            generation: doc.generation,
            revision: doc.revision,
            epoch: doc.translation?.epoch ?? 0,
          });
          let replacement = false;
          if (
            action.kind === 'setOffset' &&
            document.body.dataset.staleOffset
          ) {
            return {
              key: { ...key(), revision: doc.revision + 1 },
              context: null,
              job: null,
              document: null,
            } satisfies TranslationReply;
          }
          const samples = [
            { codec: 'windows-1252', lines: ['Õrült'] },
            { codec: 'windows-1250', lines: ['Őrült'] },
          ] as const;
          if (action.kind === 'createMemory' || action.kind === 'loadMemory') {
            const error = document.body.dataset.memoryError;
            translationJob = {
              id: ++translationId,
              key: key(),
              copy: false,
              phase: error ? 'failed' : 'working',
              reference: null,
              samples: null,
              page: null,
              error: error ?? null,
            };
            memoryJob = { id: translationId, path: action.path };
            document.body.dataset.memoryAction =
              action.kind === 'loadMemory' && action.relocate
                ? 'relocate'
                : action.kind;
          } else if (action.kind === 'detachMemory' && doc.translation) {
            if (document.body.dataset.rejectDetach)
              throw new Error('Rejected detach');
            delete doc.translation.memoryPath;
            doc.translation.dirty = true;
            doc.translation.epoch++;
          } else if (action.kind === 'load') {
            if (action.path === '/invalid.srt')
              throw new Error('Invalid reference file');
            translationJob = {
              id: ++translationId,
              key: key(),
              copy: action.copy,
              phase: 'working',
              reference: { ...referenceSummary.reference, path: action.path },
              ...(query.has('legacyReference')
                ? {
                    reference: {
                      ...referenceSummary.reference,
                      path: action.path,
                      decoding: {
                        codec: 'windows-1252',
                        evidence: 'ambiguous',
                      },
                    },
                    samples: samples.map((s) => ({
                      codec: s.codec,
                      lines: [...s.lines],
                    })),
                  }
                : { samples: null }),
              page: null,
              error: null,
            };
          } else if (
            action.kind === 'encodings' &&
            doc.translation?.reference
          ) {
            translationJob = {
              id: ++translationId,
              key: key(),
              phase: 'ready',
              copy: false,
              page: null,
              error: null,
              reference: doc.translation.reference,
              samples: samples.map((s) => ({
                codec: s.codec,
                lines: [...s.lines],
              })),
            };
          } else if (
            action.kind === 'recode' &&
            translationJob?.reference &&
            action.id === translationJob.id
          ) {
            translationJob = {
              ...translationJob,
              id: ++translationId,
              samples: null,
              reference: {
                ...translationJob.reference,
                decoding: { codec: action.codec, evidence: 'confirmed' },
              },
            };
          } else if (action.kind === 'query') {
            const rows =
              action.targetCueId === null
                ? referenceRows
                : action.targetCueId === 1
                  ? referenceRows.slice(0, 2)
                  : [];
            translationJob = {
              id: ++translationId,
              key: key(),
              copy: false,
              phase:
                (delaySelection && action.selected === 1) ||
                (delayRevision && action.key.revision > 0)
                  ? 'working'
                  : 'ready',
              reference: null,
              samples: null,
              page: {
                total: rows.length,
                offset: action.offset,
                rows: rows.slice(action.offset, action.offset + action.limit),
                selected:
                  action.selected === null
                    ? null
                    : (referenceRows[action.selected] ?? null),
              },
              error: null,
            };
          } else if (
            action.kind === 'cancel' &&
            translationJob?.id === action.id
          ) {
            if (translationJob.phase !== 'accepted')
              translationJob.phase =
                translationJob.phase === 'accepting'
                  ? 'cancelling'
                  : 'cancelled';
            document.dispatchEvent(
              new Event('cancel-translation-' + action.id),
            );
          } else if (
            action.kind === 'view' &&
            translationJob?.id === action.id &&
            translationJob.phase === 'working' &&
            !holdReferenceLoad &&
            !(
              memoryJob?.id === action.id && document.body.dataset.holdMemory
            ) &&
            !((delaySelection || delayRevision) && translationJob.page)
          )
            translationJob.phase = 'ready';
          else if (
            action.kind === 'accept' &&
            translationJob?.id === action.id &&
            memoryJob?.id === action.id
          ) {
            if (translationJob.phase !== 'ready')
              throw new Error('Memory is not ready');
            const waitForCancel = () =>
              new Promise<void>((resolve) =>
                document.addEventListener(
                  'cancel-translation-' + action.id,
                  () => resolve(),
                  { once: true },
                ),
              );
            const stage = document.body.dataset.pauseAcceptance;
            if (stage === 'failure') {
              translationJob.phase = 'cancelled';
              document.body.dataset.publicationFailed = '1';
              throw new Error('Destination occupied');
            }
            if (stage === 'before') {
              translationJob.phase = 'accepting';
              document.body.dataset.acceptancePaused = stage;
              await waitForCancel();
              translationJob.phase = 'cancelled';
              throw new Error('Memory acceptance stopped');
            }
            doc.translation = {
              reference: null,
              languages: { source: null, target: null },
              ...doc.translation,
              epoch: key().epoch + 1,
              dirty: true,
              memoryPath: memoryJob.path,
            };
            translationJob.phase = 'accepted';
            if (stage === 'after') {
              document.body.dataset.acceptancePaused = stage;
              await waitForCancel();
              throw new Error('Lost acceptance reply');
            }
          } else if (
            action.kind === 'accept' &&
            translationJob?.id === action.id
          ) {
            if (translationJob.phase !== 'ready' || !translationJob.reference)
              throw new Error('Reference is not ready');
            doc.translation = {
              epoch: key().epoch + 1,
              dirty: true,
              reference: translationJob.reference,
              ...(!translationJob.copy && doc.translation?.memoryPath
                ? { memoryPath: doc.translation.memoryPath }
                : {}),
              languages: {
                source: null,
                target: translationJob.copy
                  ? null
                  : (doc.translation?.languages.target ?? null),
              },
            };
            if (translationJob.copy) {
              replacement = true;
              doc = {
                ...doc,
                generation: doc.generation + 1,
                revision: 0,
                path: null,
                loaded: true,
                requiresSaveAs: true,
                dirty: false,
                canUndo: false,
                canRedo: false,
                cues: [
                  {
                    id: 1,
                    startMs: 1000,
                    endMs: 2000,
                    text: 'Copied original text',
                  },
                ],
              };
            }
            translationJob.phase = 'accepted';
          } else if (action.kind === 'setLanguages') {
            if (document.body.dataset.rejectLanguages)
              throw new Error('Rejected language update');
            if (action.languages.source && !doc.translation?.reference)
              throw new Error('Attach a reference first');
            const before = doc.translation?.languages;
            if (
              action.languages.source?.toLowerCase() !==
                before?.source?.toLowerCase() ||
              action.languages.target?.toLowerCase() !==
                before?.target?.toLowerCase()
            )
              doc.translation = {
                ...doc.translation,
                reference: doc.translation?.reference ?? null,
                epoch: key().epoch + 1,
                dirty: true,
                languages: action.languages,
              };
          } else if (action.kind === 'setOffset' && doc.translation?.reference)
            doc.translation = {
              ...doc.translation,
              epoch: key().epoch + 1,
              dirty: true,
              reference: {
                ...doc.translation.reference,
                offsetMs: action.offsetMs,
              },
            };
          else if (action.kind === 'detach')
            doc.translation = {
              ...doc.translation,
              languages: {
                source: null,
                target: doc.translation?.languages.target ?? null,
              },
              epoch: key().epoch + 1,
              dirty: true,
              reference: null,
            };
          return structuredClone({
            key: key(),
            context: doc.translation ?? null,
            job: translationJob,
            document: replacement ? doc : null,
          } satisfies TranslationReply);
        }
        case 'scenes_restore':
          if (restoreFailure === 'scenes')
            throw new Error('Injected scenes failure');
          if (!media.loaded)
            throw new Error('Scene restore before video loaded');
          return 4;
        case 'scenes_view':
          return {
            ...sceneView,
            generation: args.generation!,
            snapshot: {
              ...sceneView.snapshot,
              session: media.session,
              identity: project.mediaIdentity,
              coverage: holdSceneCompletion ? 'pending' : 'complete',
            },
            partial: holdSceneCompletion,
            phase: holdSceneCompletion ? 'candidates' : null,
            progress: holdSceneCompletion ? 0 : 1,
            mode: holdSceneCompletion ? null : 'visual',
            scanning: holdSceneCompletion ? 'visual' : null,
            running: holdSceneCompletion,
            error: null,
            total: holdSceneCompletion ? 0 : 2,
            truncated: false,
            cuts: holdSceneCompletion ? [] : [1, 20],
            previous: holdSceneCompletion ? null : 1,
            next: holdSceneCompletion ? null : 20,
          } satisfies SceneView;
        case 'scenes_start':
          return 99;
        case 'media_action': {
          const action = args.action as MediaAction;
          if (action.kind === 'status') {
            statusPolls++;
            if (statusPolls === 1 && query.has('holdMedia')) {
              document.body.dataset.waitingForMedia = 'true';
              await new Promise((resolve) =>
                window.addEventListener('release-media', resolve, {
                  once: true,
                }),
              );
            }
          }
          if (action.kind === 'occlude') {
            if (action.occluded) await hideReply;
            occluded = action.occluded;
          }
          if (action.kind === 'open') {
            recordOpen(action.path);
            document.body.dataset.openMedia = action.path;
            if (
              referenceTrial === 'recentRefused' &&
              calls.includes('project_attach')
            ) {
              mediaOpening = false;
              media = {
                ...emptyStatus,
                available: true,
                surfaceAboveWebview: true,
                session: media.session + 1,
              };
              return {
                ...media,
                openFailure: 'cleared',
                error: 'Decoder refused project video',
              };
            }
            loadingPolls = 0;
            mediaOpening = true;
            media = {
              ...media,
              session: media.session + 1,
              videoStream:
                launch.length && action.path.endsWith('.mkv') ? 0 : null,
              loaded: false,
              paused: true,
              error: null,
              durationSeconds: 100,
              positionSeconds: 0,
            };
          }
          if (action.kind === 'close') {
            mediaOpening = false;
            media = {
              ...emptyStatus,
              available: media.available,
              session: media.session + 1,
            };
          }
          if (action.kind === 'status' && mediaOpening && ++loadingPolls >= 2) {
            if (restoreFailure === 'readiness')
              media.error = 'Injected readiness failure';
            else {
              media.loaded = true;
              mediaOpening = false;
            }
          }
          if (action.kind === 'seek') {
            if (restoreFailure === 'seek')
              throw new Error('Injected seek failure');
            if (!media.loaded) throw new Error('Seek before video loaded');
            media.positionSeconds = action.seconds;
            if (launch.length)
              document.body.dataset.seek = String(action.seconds);
          }
          return structuredClone(media);
        }
        case 'encoding_samples':
          return [{ codec: 'windows-1252', lines: ['Café'] }];
        case 'document_action': {
          const action = args.action as DocumentAction;
          if (
            action.kind === 'status' &&
            document.body.dataset.publicationFailed
          ) {
            delete document.body.dataset.publicationFailed;
            document.body.dataset.acceptancePaused = 'failure';
            await new Promise<void>((resolve) =>
              document.addEventListener(
                'cancel-translation-' + translationId,
                () => resolve(),
                { once: true },
              ),
            );
          }
          if (action.kind === 'status' && startupFailure === 'status')
            throw new Error('Status • 東京');
          if (action.kind === 'open') {
            recordOpen(action.path);
            if (restoreFailure === 'subtitles')
              throw new Error('Injected subtitles failure');
            doc = {
              ...doc,
              translation: null,
              loaded: true,
              path: action.path,
              generation: doc.generation + 1,
              cues: [
                { id: 1, startMs: 1000, endMs: 2000, text: 'Project cue' },
              ],
            };
          }
          if (referenceTrial === 'stlProject' && action.kind === 'open') {
            doc.cues[0]!.id = 77;
            if (query.has('replace') && action.path !== '/other.srt') {
              doc.dirty = true;
              doc.revision = 1;
              doc.cues[0]!.text = 'Edited text';
            }
          }
          if (query.has('legacyTrial')) {
            if (action.kind === 'open') {
              doc.decoding = { codec: 'windows-1252', evidence: 'likely' };
              doc.dirty = true;
            }
            if (action.kind === 'changeEncoding')
              doc.decoding = { codec: 'windows-1252', evidence: 'confirmed' };
            if (action.kind === 'save')
              document.body.dataset.legacyWritten = 'yes';
          }
          if (saving && action.kind === 'open') {
            doc.dirty = true;
            doc.requiresSaveAs = query.has('protected');
            doc.projectRulesDirty = query.has('rules');
            if (query.has('review'))
              doc.review = {
                epoch: 2,
                path: null,
                dirty: true,
                options: {
                  tolerance_ms: 100,
                  ignore_tags: false,
                  ignore_line_breaks: false,
                  ignore_whitespace: false,
                },
              };
          }
          if (
            (saving || referenceTrial === 'stlProject') &&
            action.kind === 'save'
          ) {
            document.body.dataset.subtitleWrites = String(++subtitleWrites);
            const { saveError, saveDetail } = document.body.dataset;
            if (saveError)
              throw {
                kind: 'rejected',
                reason: {
                  kind: saveError,
                  value: saveError === 'saveFormat' ? 'srt' : saveDetail,
                },
                message: saveDetail ?? 'Legacy diagnostic',
              };
            if (query.has('conflict'))
              throw new Error('Subtitle file changed on disk');
            doc.saveWarning = document.body.dataset.tagWarning
              ? { kind: 'finderTags', detail: document.body.dataset.tagWarning }
              : null;
            doc.requiresSaveAs = doc.dirty = false;
          }
          if (referenceTrial === 'translation' && action.kind === 'edit') {
            doc.revision++;
            doc.dirty = true;
            const cue = doc.cues.find((row) => row.id === action.cueId)!;
            cue.text = action.text;
            cue.startMs = action.startMs;
            cue.endMs = action.endMs;
          }
          if (referenceTrial === 'translation' && action.kind === 'open')
            doc.cues.push({
              id: 2,
              startMs: 3000,
              endMs: 4000,
              text: 'No overlap',
            });
          if (referenceTrial) {
            if (action.kind === 'save' && action.path) doc.path = action.path;
            if (action.kind === 'close') doc = structuredClone(emptyDocument);
            document.body.dataset.workingSubtitle = doc.path ?? '';
          }
          return structuredClone(doc);
        }
        case 'finish_exit':
          document.body.dataset.quitDiscard = String(args.discard);
          document.body.dataset.exited = 'yes';
          return;
        default:
          throw new Error(command);
      }
    },
  },
});
let menuState: Parameters<typeof updateMenu>[0] | undefined;
function workspaceReady() {
  return (
    callbacks.has(eventHandler) &&
    !!menuState &&
    !!menuState!.enabled.includes('settings')
  );
}
if (query.has('releaseTrial'))
  window.addEventListener('trial-action', (e) =>
    menuAction((e as CustomEvent<string>).detail),
  );
function menuAction(action: string) {
  callbacks.get(eventHandler)!({ payload: action });
}
async function until(check: () => boolean) {
  const deadline = performance.now() + 5000;
  await tick();
  while (!check()) {
    if (performance.now() > deadline)
      throw new Error('UI timeout: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
  await visualCheckpoint();
}
function assert(ok: boolean, text: string) {
  if (!ok) throw new Error(text);
  const row = document.createElement('li');
  row.textContent = 'PASS: ' + text;
  document.querySelector('#checks')!.append(row);
}
async function run() {
  let app = mount(App, { target: host });
  function button(text: string) {
    const button = [
      ...host.querySelectorAll<HTMLButtonElement>(
        'button:not(dialog:not([open]) button):not(:disabled)',
      ),
    ].find((button) => button.textContent?.trim() === text);
    if (!button) throw new Error(`Missing button: ${text}`);
    button.click();
  }
  function exitDialog() {
    return host.querySelector<HTMLDialogElement>(
      'dialog[aria-labelledby="project-save-failure-title"][open]',
    );
  }
  async function restoreProject() {
    const attachments = calls.filter(
      (call) => call === 'project_attach',
    ).length;
    menuAction('openProject');
    if (
      observeAfterSceneCompletion &&
      project.scenes?.mode === 'keyframes' &&
      !holdSceneCompletion
    ) {
      // Model a busy event loop: the new scan can replace the restoration
      // notice before the harness gets its next turn to observe the UI.
      await until(
        () =>
          host.querySelector('footer [role="status"]')?.textContent ===
          'Completed Standard scan · 2 scene changes',
      );
    }
    // Status notices can be replaced by background analysis. Attachment plus
    // an idle workspace proves this open completed, even after that message.
    await until(
      () =>
        calls.filter((call) => call === 'project_attach').length >
          attachments && workspaceReady(),
    );
  }
  async function freshProject(available = true) {
    await unmount(app);
    menuState = undefined;
    eventHandler = 0;
    media = { ...emptyStatus, available, surfaceAboveWebview: true };
    mediaOpening = false;
    doc = structuredClone(emptyDocument);
    chosenPath = '/work.vsfproject';
    projectSaveError = null;
    restoreFailure = null;
    calls.length = 0;
    saves.length = 0;
    app = mount(App, { target: host });
    await until(workspaceReady);
    await restoreProject();
  }
  try {
    if (
      referenceTrial?.startsWith('recent') ||
      referenceTrial === 'skipSaveOnly'
    )
      project.subtitlePath = null;
    if (saving && query.has('windows'))
      project.subtitlePath = 'C:\\Temp\\' + 'Interview'.repeat(15) + '.srt';
    if (referenceTrial === 'closeOnly' || referenceTrial === 'extractEmpty') {
      project.mediaPath = null;
      project.mediaIdentity = null;
      project.scenes = null;
      project.positionSeconds = 0;
    }
    if (referenceTrial === 'stlProject') {
      project.version = 12;
      project.stl = {
        sha256: 'a'.repeat(64),
        profile: '{"schema_version":1,"fps":25,"min_tail_frames":2}',
        lastPicture: '00:00:05:00',
        settings: {
          ...blank().settings,
          originalTitle: 'Title',
          placements: [{ cueId: '1', row: 4, align: 0, offsets: [7] }],
        },
      };
    }
    if (referenceTrial === 'changedReference') {
      project.version = query.has('tagged') ? 10 : 2;
      project.translation = {
        reference: referenceSummary.reference,
        copiedFrom: null,
        ...(query.has('tagged') && {
          languages: { source: 'es', target: 'fr-CA' },
        }),
      };
      referenceIssue = {
        path: '/Révisions/東京/' + 'tournage-'.repeat(12) + 'final.srt',
        reason: 'referenceChanged',
        message: 'Reference content changed',
        canReload: true,
      };
    }
    await until(workspaceReady);
    // The file issue trial cancels before attachment, so it cannot wait for
    // restoreProject's successful attachment signal.
    if (referenceTrial === 'fileIssue') menuAction('openProject');
    else await restoreProject();
    if (referenceTrial) {
      chosenPath = '/other.srt';
      switch (referenceTrial) {
        case 'failedOpen':
          document.querySelector('#result')!.remove();
          document.querySelector('#checks')!.remove();
          chosenPath = '/work.vsfproject';
          failOpen = true;
          window.addEventListener('vsf-test-failed-open', () =>
            menuAction('openProject'),
          );
          document.body.dataset.readyForOpen = 'yes';
          break;
        case 'failedQuit':
          projectSaveError = 'Cannot save project: permission denied';
          menuAction('quit');
          break;
        case 'fileIssue':
        case 'changedReference':
        case 'skipRelink':
        case 'stlProject':
        case 'destinations':
          document.querySelector('#result')!.remove();
          document.querySelector('#checks')!.remove();
          if (query.has('quit')) menuAction('quit');
          if (referenceTrial === 'stlProject' && query.has('replace'))
            menuAction('openSubtitles');
          break;
        case 'translation':
          document.querySelector('#result')!.remove();
          document.querySelector('#checks')!.remove();
          chosenPath =
            '/production/' + 'long-reference-name-'.repeat(8) + 'original.srt';
          menuAction('translationReference');
          break;
        case 'recentRefused':
        case 'recentOwn':
        case 'recentOther': {
          // The attached media-only project's playback ended. Start now shows Recent.
          media.loaded = false;
          await until(
            () => !!host.querySelector('.recent .open:not(:disabled)'),
          );
          host.querySelector<HTMLButtonElement>('.recent .open')!.click();
          if (referenceTrial === 'recentRefused') {
            await until(
              () =>
                !!host.textContent?.includes('Decoder refused project video') &&
                workspaceReady(),
            );
            menuAction('saveProject');
          }
          break;
        }
        case 'dropOwn':
        case 'dropOther':
          callbacks.get(dropHandler)!({
            payload: {
              paths: [
                chosenPath,
                referenceTrial === 'dropOwn' ? '/clip.mkv' : '/other.mkv',
              ],
            },
          });
          break;
        case 'closeOnly':
        case 'close':
          menuAction('closeSubtitles');
          break;
        case 'recover':
          button('Recovery');
          await until(
            () =>
              !!host.querySelector(
                'dialog[aria-label="Subtitle recovery"][open]',
              ),
          );
          button('Recover');
          break;
        case 'skipExtractOther':
        case 'skipExtractOwn':
        case 'extractEmpty':
        case 'extractOwn':
        case 'extractOther':
          chosenPath = referenceTrial.endsWith('Own')
            ? '/clip.mkv'
            : '/other.mkv';
          menuAction('extractSubtitles');
          await until(
            () =>
              !!host.querySelector('dialog[open] input[type=radio]:checked'),
          );
          button('Extract');
          break;
        case 'startReview':
          chosenPath = '/captions.reviewed.srt';
          menuAction('startReview');
          break;
        case 'compareFiles':
          menuAction('compareFiles');
          break;
        case 'changedMarkerMedia':
        case 'skipSaveOnly':
          menuAction('saveProject');
          await until(() => calls.includes('project_save'));
          break;
        case 'quitChangedMarkerMedia':
        case 'skipQuit':
          menuAction('quit');
          await until(() => calls.includes('finish_exit'));
          break;
        case 'discardQuit':
        case 'save':
        case 'quit':
          menuAction('saveAs');
          await until(() => doc.path === '/other.srt' && workspaceReady());
          if (referenceTrial === 'discardQuit') {
            const draft = host.querySelector<HTMLTextAreaElement>(
              '[aria-label="Subtitle text"]',
            )!;
            draft.value = 'Discard this draft';
            draft.dispatchEvent(new Event('input', { bubbles: true }));
            await tick();
          }
          menuAction(referenceTrial === 'save' ? 'saveProject' : 'quit');
          break;
        default:
          menuAction('openSubtitles');
      }
      // Leave the interactive trial mounted for Playwright and manual checks.
      await new Promise<void>(() => {});
    }
    chosenPath = '/other.srt';
    menuAction('openSubtitles');
    await until(
      () =>
        !!host.querySelector('dialog[aria-label="Project subtitles"][open]'),
    );
    button('Cancel');
    await until(workspaceReady);
    assert(
      doc.path === '/captions.srt' && !calls.includes('project_detach'),
      'Cancelling replacement preserves document and attachment',
    );
    chosenPath = '/work.vsfproject';
    const pluginDialog = () =>
      host.querySelector<HTMLDialogElement>(
        'dialog[aria-labelledby="plugin-title"][open]',
      );
    const launcher = host.querySelector<HTMLCanvasElement>(
      'canvas[aria-label^="Audio waveform"]',
    )!;
    const authoringDraft = host.querySelector<HTMLTextAreaElement>(
      '[aria-label="Subtitle text"]',
    )!;
    authoringDraft.value = 'Keep authoring draft';
    authoringDraft.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    for (const route of ['toolbar', 'menu']) {
      launcher.focus();
      let release!: () => void;
      hideReply = new Promise<void>((resolve) => {
        release = resolve;
      });
      if (route === 'toolbar') void chooseCommand(host, 'plugins');
      else menuAction('plugins');
      await until(() => !menuState?.enabled.includes('settings'));
      assert(
        !pluginDialog(),
        `${route} waits for native hide before mounting authoring content`,
      );
      release();
      hideReply = null;
      await until(() => !!pluginDialog());
      assert(
        occluded && authoringDraft.value === 'Keep authoring draft',
        `${route} preserves the draft behind occluded authoring content`,
      );
      pluginDialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
      await until(
        () => workspaceReady() && document.activeElement === launcher,
      );
      assert(
        !occluded && !pluginDialog(),
        `${route} Escape restores native video and launcher focus`,
      );
    }
    host
      .querySelector('[aria-label="Subtitle text"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    await until(
      () =>
        (
          host.querySelector(
            '[aria-label="Subtitle text"]',
          ) as HTMLTextAreaElement
        ).value === doc.cues[0]!.text,
    );
    await until(() => calls.includes('scenes_view'));
    assert(
      media.positionSeconds === 12.5 &&
        media.paused &&
        doc.cues[0]?.text === 'Project cue',
      'Open waits for video readiness before restoring position and subtitles',
    );
    assert(
      !calls.includes('scenes_start'),
      'Saved visual results restore without rescanning',
    );
    // Status replies are fresh objects even when paused playback is unchanged.
    // Count actual canvas redraws, with a moved playhead as the positive control.
    const canvas = host.querySelector<HTMLCanvasElement>(
      'canvas[aria-label^="Audio waveform:"]',
    )!;
    const context = canvas.getContext('2d')!;
    const present = context.drawImage;
    let redraws = 0;
    const redrawDetails: unknown[] = [];
    let canvasSize = { width: 0, height: 0 };
    const sizes = new ResizeObserver(([entry]) => {
      if (entry)
        canvasSize = {
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        };
    });
    sizes.observe(canvas);
    let fontEvents = 0;
    const fontLoaded = () => {
      fontEvents++;
    };
    document.fonts.addEventListener('loadingdone', fontLoaded);
    context.drawImage = (...args: unknown[]) => {
      redraws++;
      redrawDetails.push({
        ...canvasSize,
        fontEvents,
        fonts: document.fonts.status,
        position: media.positionSeconds,
        polls: statusPolls,
      });
      Reflect.apply(present, context, args);
    };
    try {
      // Bundled fonts legitimately repaint canvas labels and can resize the
      // layout. Finish that startup work before measuring status-only polls.
      await document.fonts.ready;
      // Allow project restoration, scene queries and layout to settle first.
      let baselinePolls = statusPolls;
      await until(() => statusPolls >= baselinePolls + 3);
      // Timer polls can run ahead of WebKit's rendering opportunity under CI
      // load. Let the restored layout's ResizeObserver delivery and resulting
      // canvas effect finish before measuring a status-only interval.
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      await tick();
      redraws = 0;
      redrawDetails.length = 0;
      baselinePolls = statusPolls;
      await until(() => statusPolls >= baselinePolls + 3);
      assert(
        redraws === 0,
        'Unchanged paused status polls do not repaint the waveform: ' +
          JSON.stringify(redrawDetails),
      );
      const waitForPlayhead = (position: string) =>
        until(
          () =>
            redraws > 0 &&
            host.querySelector('.transport output')?.textContent === position,
        );
      media.paused = false;
      media.runState = 'running';
      media.positionSeconds = 13.5;
      await waitForPlayhead('00:00:13,500');
      assert(
        redraws > 0,
        'A changed playback position repaints the waveform playhead',
      );
      media.positionSeconds = 14.5;
      redraws = 0;
      await waitForPlayhead('00:00:14,500');
      media.paused = true;
      media.runState = 'paused';
    } finally {
      sizes.disconnect();
      document.fonts.removeEventListener('loadingdone', fontLoaded);
      context.drawImage = present;
    }
    menuAction('saveProject');
    await until(
      () =>
        saves.length === 1 &&
        !(
          !menuState ||
          !menuState!.enabled.includes('settings') ||
          !menuState!.enabled.includes('play')
        ),
    );
    const saved = saves[0]!;
    assert(
      saved.path === '/work.vsfproject' &&
        saved.token === 41 &&
        media.positionSeconds === 14.5 &&
        saved.positionSeconds === 12.5 &&
        saved.subtitlePath === '/captions.srt',
      'Save uses attached path and token with the edit cursor even after the playhead advances',
    );
    assert(
      Object.entries(project.options)
        .filter(([key]) => key !== 'quality')
        .every(
          ([key, value]) =>
            JSON.stringify((saved.options as Record<string, unknown>)[key]) ===
            JSON.stringify(value),
        ) && !('quality' in (saved.options as Record<string, unknown>)),
      'Waveform and follow options roundtrip',
    );
    media.positionSeconds = 12.5;
    media.runState = 'idle';
    projectSaveError =
      'Project changed on disk. Reopen it or use Save Project As to preserve both versions';
    menuAction('saveProject');
    await until(() => !!host.textContent?.includes(projectSaveError!));
    assert(
      saves.length === 1 && doc.loaded,
      'Conflicting project save reports failure without replacing the workspace',
    );
    await until(() => !!menuState?.enabled.includes('settings'));
    projectSaveError = null;
    chosenPath = '/copy.vsfproject';
    menuAction('saveProjectAs');
    await until(
      () =>
        !!host.querySelector('dialog[open][aria-label="Project subtitles"]'),
    );
    button('Save project copy');
    await until(
      () => saves.length === 2 && !!menuState?.enabled.includes('settings'),
    );
    assert(
      saves[1]?.path === chosenPath && saves[1]?.token === 42,
      'Save As retains the current Rust save token after a conflict',
    );
    chosenPath = '/work.vsfproject';
    failOpen = true;
    const session = media.session;
    menuAction('openProject');
    await until(
      () => !!host.textContent?.includes(interfaceText().t('project:openRead')),
    );
    assert(
      media.session === session && media.positionSeconds === 12.5 && doc.loaded,
      'Invalid project leaves current workspace intact',
    );
    failOpen = false;
    project.scenes!.mode = 'keyframes';
    // Keep the new visual scan incomplete while asserting that old keyframes
    // are hidden. Fast polling must not turn this into a check of fresh cuts.
    holdSceneCompletion = true;
    const restores = calls.filter((c) => c === 'scenes_restore').length;
    await restoreProject();
    await until(() => !!menuState?.enabled.includes('cancelSceneScan'));
    assert(
      calls.filter((c) => c === 'scenes_restore').length === restores &&
        calls.includes('scenes_start') &&
        !host.querySelector('[aria-label="Next scene change"]') &&
        media.positionSeconds === 12.5 &&
        doc.loaded,
      'Legacy project ignores cached keyframes and starts fresh visual analysis',
    );
    holdSceneCompletion = false;
    callbacks.get(eventHandler)!({ payload: 'quit' });
    await until(() => calls.includes('finish_exit'));
    assert(
      saves.length === 3 &&
        calls.lastIndexOf('project_save') < calls.lastIndexOf('finish_exit'),
      'Normal exit saves project before shutdown',
    );

    await freshProject();
    projectSaveError = 'Cannot save project: permission denied';
    menuAction('quit');
    await until(() => !!exitDialog());
    assert(
      occluded && !calls.includes('finish_exit'),
      'Failed quit save opens choices above occluded native video',
    );
    assert(
      document.activeElement?.textContent === 'Cancel Quit',
      'Quit failure defaults keyboard focus to Cancel Quit',
    );
    exitDialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
    await until(() => !!menuState?.enabled.includes('settings'));
    assert(
      !exitDialog() && !occluded && !calls.includes('finish_exit'),
      'Escape cancels quitting and restores native video',
    );

    menuAction('quit');
    await until(() => !!exitDialog());
    chosenPath = null;
    button('Save Project As…');
    await until(() => !!menuState?.enabled.includes('settings'));
    assert(
      !calls.includes('finish_exit') && !exitDialog(),
      'Cancelling Save As cancels quit without discarding the workspace',
    );

    menuAction('quit');
    await until(() => !!exitDialog());
    const failedAttempts = calls.filter(
      (call) => call === 'project_save',
    ).length;
    button('Retry');
    await until(
      () =>
        calls.filter((call) => call === 'project_save').length >
          failedAttempts && !!exitDialog(),
    );
    assert(
      !calls.includes('finish_exit'),
      'A failed retry returns to the quit choices',
    );
    projectSaveError = null;
    button('Retry');
    await until(() => calls.includes('finish_exit'));
    assert(
      saves.length === 1 && !exitDialog() && !occluded,
      'Successful retry saves the project before normal shutdown',
    );

    await freshProject();
    projectSaveError = 'Project changed on disk';
    menuAction('quit');
    await until(() => !!exitDialog());
    projectSaveError = null;
    chosenPath = '/quit-copy.vsfproject';
    button('Save Project As…');
    await until(
      () =>
        !!host.querySelector('dialog[open][aria-label="Project subtitles"]'),
    );
    button('Save project copy');
    await until(() => calls.includes('finish_exit'));
    assert(
      saves[0]?.path === chosenPath,
      'Quit can save a separate project copy after a conflict',
    );

    await freshProject();
    const draft = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Subtitle text"]',
    )!;
    draft.value = 'Unapplied draft';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    projectSaveError = 'Cannot save project: permission denied';
    menuAction('quit');
    await until(
      () =>
        !!host.querySelector(
          'dialog[aria-label="Unsaved subtitle changes"][open]',
        ),
    );
    button('Discard changes');
    await until(() => !!exitDialog());
    button('Quit Without Saving Project');
    await until(() => calls.includes('finish_exit'));
    assert(
      saves.length === 0 && draft.value === 'Unapplied draft',
      'Explicit quit without project save preserves the earlier subtitle discard decision',
    );

    await freshProject();
    projectSaveError = 'Cannot save project';
    menuAction('quit');
    await until(() => !!exitDialog());
    // Teardown resolves the pending decision as cancellation, never as permission to exit.
    await unmount(app);
    await tick();
    assert(
      !calls.includes('finish_exit'),
      'Unmount cancels the pending quit decision',
    );
    app = mount(App, { target: host });
    project.scenes!.mode = 'visual';
    for (const stage of ['readiness', 'subtitles', 'scenes', 'seek'] as const) {
      await freshProject();
      const previousSession = media.session;
      calls.length = 0;
      restoreFailure = stage;
      menuAction('openProject');
      await until(() => {
        const detail = `Injected ${stage} failure`;
        if (stage !== 'seek') return !!host.textContent?.includes(detail);
        const message = host.querySelector('footer .message');
        return (
          message?.textContent?.trim() ===
            interfaceText().t('workspace:seekUnconfirmed') &&
          message.getAttribute('title') === detail
        );
      });
      await until(() => !!menuState?.enabled.includes('settings'));
      menuAction('quit');
      await until(() => calls.includes('finish_exit'));
      assert(
        media.session > previousSession &&
          !calls.includes('project_attach') &&
          !calls.includes('project_save'),
        `Failed ${stage} restore leaves no attachment to autosave on quit`,
      );
      restoreFailure = null;
      await until(() => !!menuState?.enabled.includes('settings'));
      await restoreProject();
      assert(
        calls.includes('project_attach') &&
          media.positionSeconds === 12.5 &&
          doc.loaded,
        `Project restoration can retry after ${stage} failure`,
      );
    }
    await freshProject();
    const importDraft = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Subtitle text"]',
    )!;
    importDraft.focus();
    importDraft.value = 'Keep this translation draft';
    importDraft.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    for (const decision of ['Cancel', 'Discard changes']) {
      const before = JSON.stringify(doc);
      const session = media.session;
      menuAction('importLegacyProject');
      await until(
        () =>
          !!host.querySelector(
            'dialog[aria-labelledby="legacy-import-title"][open]',
          ),
      );
      assert(
        occluded && !menuState?.enabled.includes('settings'),
        'Legacy import occludes native video and gates workspace commands',
      );
      chosenPath = '/old.vssprj';
      button('Choose legacy project…');
      await until(() => host.textContent!.includes('/old.vssprj'));
      button('Review import');
      await until(
        () => !!host.querySelector('[aria-label="Legacy import review"]'),
      );
      chosenPath = '/imported.vsfproject';
      button('Create new VSF project…');
      await until(() => !!host.querySelector('[aria-label="Project created"]'));
      assert(
        JSON.stringify(doc) === before &&
          media.session === session &&
          importDraft.value === 'Keep this translation draft',
        'Creating an import preserves the active document, media and unapplied draft',
      );
      const picks = calls.filter((call) => call === 'choose_file').length;
      button('Open created project');
      await until(
        () =>
          !!host.querySelector(
            'dialog[aria-label="Unsaved subtitle changes"][open]',
          ),
      );
      assert(
        openedPath === '/imported.vsfproject' &&
          calls.filter((call) => call === 'choose_file').length === picks,
        'Open created project preflights the exact output path without a second picker',
      );
      button(decision);
      await until(workspaceReady);
      assert(
        !occluded &&
          !host.querySelector('dialog[aria-labelledby="legacy-import-title"]'),
        'Closing import restores video and releases its workspace gate',
      );
      assert(
        decision === 'Cancel'
          ? media.session === session &&
              importDraft.value === 'Keep this translation draft'
          : media.session > session && doc.cues[0]?.text === 'Project cue',
        `Explicit ${decision} protects or restores the imported project through the existing workflow`,
      );
    }
    await freshProject();
    const referenceDraft = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Subtitle text"]',
    )!;
    referenceDraft.value = 'Protect this draft while choosing a reference';
    referenceDraft.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    referenceIssue = {
      path: '/reference.srt',
      reason: 'referenceChanged',
      message: 'Reference content changed',
      canReload: true,
    };
    const beforeReferenceSession = media.session;
    const referenceDialog = () =>
      host.querySelector<HTMLDialogElement>(
        'dialog[aria-labelledby="project-reference-title"][open]',
      );
    menuAction('openProject');
    await until(() => !!referenceDialog());
    assert(
      occluded &&
        media.session === beforeReferenceSession &&
        referenceDraft.value.startsWith('Protect this draft'),
      'Reference preflight asks before replacing media or the unapplied draft',
    );
    assert(
      document.activeElement?.textContent?.trim() === 'Cancel Open',
      'Reference resolution defaults focus to Cancel Open',
    );
    referenceDialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
    await until(workspaceReady);
    assert(
      !occluded &&
        media.session === beforeReferenceSession &&
        referenceDraft.value.startsWith('Protect this draft'),
      'Cancelling reference resolution leaves the active workspace intact',
    );

    menuAction('openProject');
    await until(() => !!referenceDialog());
    button('Reload Changed Reference');
    await until(
      () =>
        !!host.querySelector(
          'dialog[aria-label="Unsaved subtitle changes"][open]',
        ),
    );
    assert(
      referenceRequests.at(-1)?.reload === true &&
        media.session === beforeReferenceSession,
      'Explicit reload revalidates the reference before asking to replace the draft',
    );
    button('Cancel');
    await until(workspaceReady);
    referenceIssue = {
      ...referenceIssue,
      canReload: false,
      reason: 'referenceUnavailable',
      message: 'Reference unavailable',
    };
    menuAction('openProject');
    await until(() => !!referenceDialog());
    assert(
      !referenceDialog()!.textContent?.includes('Reload Changed Reference'),
      'An unavailable reference offers relocation without an invalid reload choice',
    );
    chosenPath = '/relocated.srt';
    button('Choose Reference…');
    await until(
      () =>
        !!host.querySelector(
          'dialog[aria-label="Unsaved subtitle changes"][open]',
        ),
    );
    assert(
      referenceRequests.at(-1)?.path === chosenPath &&
        referenceRequests.at(-1)?.reload === false,
      'Choosing a reference preserves identity checking instead of implicitly accepting changed contents',
    );
    button('Cancel');
    await until(workspaceReady);
    referenceIssue = null;

    testMediaRelink = true;
    menuAction('openProject');
    await until(() => !!referenceDialog());
    assert(
      !referenceDialog()!.textContent?.includes('Use This Media'),
      'Missing media requires a candidate',
    );
    chosenPath = '/relocated.mkv';
    button('Choose Media…');
    await until(
      () => !!referenceDialog()?.textContent?.includes('Use This Media'),
    );
    assert(
      mediaRequests.at(-1)?.kind === 'inspect' &&
        media.session === beforeReferenceSession,
      'Choosing a file only inspects it',
    );
    button('Use This Media');
    const dirtyDialog = () =>
      !!host.querySelector(
        'dialog[aria-label="Unsaved subtitle changes"][open]',
      );
    await until(dirtyDialog);
    const confirmed = mediaRequests.at(-1);
    assert(
      confirmed?.kind === 'confirm' &&
        confirmed.path === chosenPath &&
        confirmed.identity.modified === project.mediaIdentity?.modified,
      'Confirmation carries the displayed media version',
    );
    button('Cancel');
    await until(workspaceReady);
    menuAction('openProject');
    await until(() => !!referenceDialog());
    button('Open Without Media');
    await until(dirtyDialog);
    assert(
      mediaRequests.at(-1)?.kind === 'skip' &&
        media.session === beforeReferenceSession,
      'Skipping missing media proceeds with normal project protection',
    );
    button('Cancel');
    await until(workspaceReady);
    testMediaRelink = false;

    attachReference = true;
    referenceSummary.dirty = true;
    await freshProject();
    const unsavedProject = () =>
      host.querySelector('dialog[aria-label="Unsaved project changes"][open]');
    menuAction('quit');
    await until(() => !!unsavedProject());
    button('Cancel');
    await until(workspaceReady);
    assert(
      !calls.includes('finish_exit') && doc.translation?.dirty === true,
      'Reference-only changes require an explicit save or discard before quitting',
    );
    menuAction('quit');
    await until(() => !!unsavedProject());
    button('Discard changes');
    await until(() => calls.includes('finish_exit'));
    assert(
      saves.length === 0,
      'Discarding reference changes on quit does not autosave those changes',
    );

    await freshProject();
    menuAction('quit');
    await until(() => !!unsavedProject());
    button('Save project');
    await until(() => calls.includes('finish_exit'));
    assert(
      saves.length === 1 && doc.translation?.dirty === false,
      'Saving reference changes refreshes accepted state and saves once before quitting',
    );

    await freshProject();
    const beforeOpens = calls.filter((call) => call === 'project_open').length;
    const beforeAttachments = calls.filter(
      (call) => call === 'project_attach',
    ).length;
    menuAction('openProject');
    await until(() => !!unsavedProject());
    button('Save project');
    await until(
      () =>
        calls.filter((call) => call === 'project_attach').length >
          beforeAttachments && workspaceReady(),
    );
    assert(
      saves.length === 1 &&
        calls.filter((call) => call === 'project_open').length ===
          beforeOpens + 2,
      'Saving the current context restages the next project before replacing the workspace',
    );

    referenceSummary.dirty = false;
    project.version = 2;
    project.mediaPath = null;
    project.mediaIdentity = null;
    project.positionSeconds = 0;
    project.scenes = null;
    for (const available of [true, false]) {
      await freshProject(available);
      assert(
        doc.loaded &&
          !media.loaded &&
          !calls.includes('scenes_restore') &&
          doc.translation?.reference?.offsetMs === -1500,
        `Subtitle-only project restores its target and reference with playback available=${available}`,
      );
      menuAction('saveProject');
      await until(() => saves.length === 1 && workspaceReady());
      assert(
        saves[0]?.mediaPath === null && saves[0]?.positionSeconds === 0,
        `Subtitle-only save omits media and position with playback available=${available}`,
      );
    }
    attachReference = false;
    await freshProject();
    menuAction('translationReference');
    await until(
      () => !!host.querySelector('[aria-label="Translation reference"]'),
    );
    const targetDraft = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="Subtitle text"]',
    )!;
    targetDraft.value = 'Keep my translated draft';
    targetDraft.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    chosenPath = '/reference.ass';
    button('Attach reference…');
    await until(() => !!doc.translation?.reference && workspaceReady());
    await until(
      () => !!host.querySelector('[aria-label="Reference cues"] button'),
    );
    assert(
      targetDraft.value === 'Keep my translated draft' &&
        host.textContent!.includes('unapplied draft'),
      'Attaching a reference preserves the target draft and labels accepted-timing matches',
    );
    host
      .querySelector<HTMLButtonElement>('[aria-label="Reference cues"] button')!
      .click();
    await until(
      () => !!host.querySelector('[aria-label="Selected reference cue"]'),
    );
    const selectedReference = host.querySelector(
      '[aria-label="Selected reference cue"]',
    )!;
    assert(
      selectedReference.textContent!.includes('{\\an8}<i>Été 世界</i><img') &&
        !selectedReference.querySelector('img'),
      'Reference raw markup is literal text alongside its reading projection',
    );
    button('Options');
    await tick();
    const offsetInput = host.querySelector<HTMLInputElement>(
      '[aria-label="Reference offset in milliseconds"]',
    )!;
    offsetInput.value = '-2500';
    offsetInput.dispatchEvent(new Event('input', { bubbles: true }));
    button('Apply offset');
    await until(
      () => doc.translation?.reference?.offsetMs === -2500 && workspaceReady(),
    );
    assert(
      targetDraft.value === 'Keep my translated draft' &&
        doc.cues[0]?.startMs === 1000,
      'Signed reference offsets preserve target timing and its unapplied draft',
    );
    const referenceView = host.querySelector<HTMLSelectElement>(
      '[aria-label="Reference view"]',
    )!;
    referenceView.selectedIndex = 1;
    referenceView.dispatchEvent(new Event('change', { bubbles: true }));
    await until(() => host.textContent!.includes('201 reference cues'));
    button('Next reference page');
    await until(
      () =>
        host
          .querySelector('[aria-label="Reference cues"] button')
          ?.textContent?.includes('#101') === true,
    );
    assert(
      host.querySelectorAll('[aria-label="Reference cues"] button').length ===
        100,
      'Reference browsing pages bounded rows independently of the selected target',
    );
    button('Close reference panel');
    await until(
      () => !host.querySelector('[aria-label="Translation reference"]'),
    );
    assert(
      !!doc.translation?.reference &&
        targetDraft.value === 'Keep my translated draft',
      'Closing the reference panel preserves accepted context and the target draft',
    );
    menuAction('translationReference');
    await until(
      () => !!host.querySelector('[aria-label="Translation reference"]'),
    );
    chosenPath = '/invalid.srt';
    button('Options');
    await tick();
    button('Replace reference…');
    await until(
      () =>
        !!host.querySelector(
          '.translation [role=alert] [title="Invalid reference file"]',
        ) && workspaceReady(),
    );
    assert(
      doc.translation?.reference?.path === '/reference.ass' &&
        targetDraft.value === 'Keep my translated draft',
      'Failed reference replacement preserves the original context and draft',
    );
    holdReferenceLoad = true;
    chosenPath = '/cancelled.srt';
    button('Replace reference…');
    await until(() => translationJob?.phase === 'working');
    button('Cancel reference operation');
    await until(workspaceReady);
    holdReferenceLoad = false;
    assert(
      doc.translation?.reference?.path === '/reference.ass' &&
        targetDraft.value === 'Keep my translated draft',
      'Cancelling reference preparation does not attach it or replace the draft',
    );
    button('Detach reference');
    await until(() => !doc.translation?.reference && workspaceReady());
    assert(
      targetDraft.value === 'Keep my translated draft',
      'Reference detachment preserves the target draft',
    );
    chosenPath = '/original.srt';
    button('Start target copy…');
    await until(() => !!unsavedProject());
    button('Cancel');
    await until(workspaceReady);
    assert(
      targetDraft.value === 'Keep my translated draft',
      'Cancelling target replacement retains the current translation',
    );
    button('Start target copy…');
    await until(() => !!unsavedProject());
    button('Discard changes');
    await until(() => doc.requiresSaveAs && workspaceReady());
    assert(
      targetDraft.value === 'Copied original text' &&
        doc.path === null &&
        doc.translation?.reference?.path === '/original.srt',
      'An authorized independent target copy requires Save As and retains its original as reference',
    );
    document.querySelector('#result')!.textContent =
      `PASS: all ${document.querySelectorAll('#checks li').length} project checks`;
  } catch (e) {
    document.querySelector('#result')!.textContent = 'FAIL: ' + String(e);
  } finally {
    await unmount(app);
    for (const key of [
      'isTauri',
      '__TAURI_INTERNALS__',
      '__TAURI_EVENT_PLUGIN_INTERNALS__',
    ])
      Reflect.deleteProperty(window, key);
  }
}
if (launch.length || startupFailure) {
  // Exercise the real pre-mount IPC handshake rather than passing props by hand.
  document.querySelector('#result')!.remove();
  document.querySelector('#checks')!.remove();
  host.id = 'app';
  void import('../../../src/main');
} else void run();
