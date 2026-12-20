import { interfaceText } from '../i18n/interface.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import {
  ClearedMediaError,
  type MarkerDiscard,
  type MediaSession,
} from './media-session.svelte';
import type { ProjectWorkflow } from '../project/project-workflow.svelte';
import type { TimingGesture } from '../timing/timing-gesture.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import { chooseFile, type MediaAction } from '../client';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
import type { WorkspaceScenes } from '../timeline/workspace-scenes.svelte';

export type MediaWorkspaceAction =
  | 'openMedia'
  | 'closeMedia'
  | 'restartPlayback'
  | 'stopPlayback'
  | 'playSelectionStart'
  | 'playSelectionEnd'
  | 'play'
  | 'previousFrame'
  | 'nextFrame'
  | 'playRange'
  | 'clearLoop';
interface Owners {
  workspace: Workspace;
  media: MediaSession;
  projects: ProjectWorkflow;
  gestures: Pick<TimingGesture, 'cancelHeld'>;
  timeline: Pick<
    TimelineView,
    'reset' | 'invalidateTrack' | 'range' | 'hasRange' | 'resumeFollowing'
  >;
  preferences: WorkspacePreferences;
  scenes: WorkspaceScenes;
}

export async function runMediaAction(
  action: MediaWorkspaceAction,
  owners: Owners & { onVideoOpen: () => void },
) {
  const {
    workspace,
    media,
    projects,
    gestures,
    timeline,
    preferences,
    scenes,
  } = owners;
  gestures.cancelHeld();
  workspace.notice = '';
  await workspace.task(async () => {
    switch (action) {
      case 'openMedia': {
        const path = await chooseFile('media', media.path || null);
        const standalone = !projects.path;
        if (path && (await openMediaPath(owners, path)) && standalone)
          owners.onVideoOpen();
        break;
      }
      case 'closeMedia': {
        const approval = await projects.protectMediaChanges();
        if (!approval) return;
        if (!(await commandMedia(owners, { kind: 'close' }, approval.discard)))
          return;
        media.path = '';
        await projects.detach();
        preferences.resetTiming();
        scenes.clearRestored();
        timeline.reset();
        break;
      }
      case 'play':
      case 'restartPlayback':
      case 'playRange':
      case 'playSelectionStart':
      case 'playSelectionEnd': {
        if (!media.status.loaded) return;
        if (action === 'play' && media.status.runState !== 'idle') {
          await commandMedia(owners, {
            kind: 'pause',
            paused: !media.status.paused,
          });
          return;
        }
        const range = timeline.hasRange ? timeline.range : null;
        if (
          !range &&
          (action === 'playSelectionStart' || action === 'playSelectionEnd')
        )
          return;
        if (
          await commandMedia(owners, {
            kind: 'startRun',
            start: range?.[0] ?? media.editCursorSeconds,
            end: range?.[1] ?? null,
            looping: action === 'playRange',
            audition:
              action === 'playSelectionStart'
                ? 'start'
                : action === 'playSelectionEnd'
                  ? 'end'
                  : 'whole',
          })
        )
          timeline.resumeFollowing();
        break;
      }
      case 'stopPlayback':
        if (media.status.loaded)
          await commandMedia(owners, { kind: 'stopRun' });
        break;
      case 'previousFrame':
      case 'nextFrame':
        if (media.status.loaded)
          await commandMedia(owners, {
            kind: 'step',
            backwards: action === 'previousFrame',
          });
        break;
      case 'clearLoop':
        if (media.status.loaded && media.status.loopActive)
          await commandMedia(owners, { kind: 'clearLoop' });
        break;
    }
  });
}

// Used by workspace actions and direct seek/track interactions alike.
export function commandMedia(
  owners: Pick<Owners, 'media' | 'gestures'>,
  action: MediaAction,
  discard: MarkerDiscard | null = null,
) {
  owners.gestures.cancelHeld();
  return owners.media.command(action, discard);
}

export async function seekMedia(
  owners: Pick<Owners, 'workspace' | 'media' | 'gestures'>,
  time: number,
) {
  const { workspace, media, gestures } = owners;
  if (!media.status.loaded || media.pending || workspace.busy) return;
  try {
    if (
      await commandMedia({ media, gestures }, { kind: 'seek', seconds: time })
    )
      workspace.clearDesktopFailure('seekUnconfirmed');
  } catch (e) {
    workspace.report(e);
  }
}
export async function selectAudioTrack(
  owners: Pick<Owners, 'workspace' | 'media' | 'gestures' | 'timeline'>,
  id: number,
) {
  const { workspace, media, gestures, timeline } = owners;
  if (workspace.busy) return;
  await workspace.task(
    async () => {
      if (!(await commandMedia({ media, gestures }, { kind: 'track', id })))
        return;
      workspace.clearDesktopFailure('trackUnconfirmed');
      timeline.invalidateTrack();
    },
    { clearError: false },
  );
}

/** Reuse the media owner and detach policy for picker/drop/recent entry points. */
export async function openMediaPath(
  owners: Omit<Owners, 'timeline'> & { timeline: Pick<TimelineView, 'reset'> },
  path: string,
  keepProject = false,
) {
  const { workspace, media, timeline, projects, scenes, preferences } = owners;
  if (workspace.disposed) return false;
  if (!media.status.available)
    throw new Error(interfaceText().t('playback:nativeRequired'));
  const approval = await projects.protectMediaChanges();
  if (!approval) return false;
  try {
    if (
      !(await commandMedia(
        owners,
        {
          kind: 'open',
          path,
          hardware: media.hardware,
        },
        approval.discard,
      )) ||
      workspace.disposed
    )
      return false;
  } catch (error) {
    if (error instanceof ClearedMediaError && !workspace.disposed) {
      timeline.reset();
      scenes.clearRestored();
      preferences.resetTiming();
      if (keepProject) await projects.refreshMediaHistory();
      else await projects.detach();
    }
    throw error;
  }
  timeline.reset(true);
  media.path = path;
  if (keepProject) {
    await projects.restoreMediaMarkers();
    return true;
  }
  await projects.detach();
  if (workspace.disposed) return false;
  scenes.clearRestored();
  preferences.resetTiming();
  return true;
}
