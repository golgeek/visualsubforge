<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import { interfaceText } from '../i18n/interface.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'playback'));
  import CueOperationsBar from '../cues/CueOperationsBar.svelte';
  import type { CueEditing } from '../cues/cue-editing.svelte';
  import type { TimingGesture } from '../timing/timing-gesture.svelte';
  import type { CueNavigation } from '../cues/cue-navigation.svelte';
  import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
  import type { WorkspaceScenes } from '../timeline/workspace-scenes.svelte';
  import { setTimingMode } from '../workspace/view-actions';
  import Tooltip from '../ui/Tooltip.svelte';
  import type { WorkspaceAction } from '../client';
  import {
    unavailable,
    type ActionContext,
  } from '../workspace/action-registry';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { MediaSession } from './media-session.svelte';
  import type { TimelineView } from '../timeline/timeline-view.svelte';
  import type { WorkspaceLayout } from '../layout/workspace-layout.svelte';
  let {
    workspace,
    context,
    media,
    timeline,
    layout,
    mediaActions,
    gestures,
    timingHint,
    navigation,
    cueEditing,
    preferences,
    scenes,
  }: {
    gestures: TimingGesture;
    timingHint: string;
    navigation: CueNavigation;
    cueEditing: CueEditing;
    preferences: WorkspacePreferences;
    scenes: WorkspaceScenes;
    workspace: Workspace;
    context: ActionContext;
    media: MediaSession;
    timeline: TimelineView;
    layout: WorkspaceLayout;
    mediaActions: Parameters<typeof selectAudioTrack>[0];
  } = $props();
  import { selectAudioTrack } from './media-actions';
  import { formatTime } from '../timeline/timeline';
  import { getPaneMeasurements } from '../layout/measure-pane-control';
  const measurePaneControl = getPaneMeasurements().observe;
  const status = $derived(media.status);
  let switchingTrack = $state(false);
  const tracks = $derived(
    status.audioTracks.map(({ id, title }) => ({
      id,
      label: title ?? t('unnamedTrack', { id }),
    })),
  );
  const playLabel = $derived(
    status.runState === 'idle'
      ? t('play')
      : status.runState === 'paused'
        ? t('resume')
        : t('pause'),
  );
  const restartLabel = $derived(
    !timeline.hasRange
      ? t('playCursor')
      : timeline.boundCueId === null
        ? t('playRange')
        : t('playCue'),
  );
  const loopLabel = $derived(
    status.loopActive
      ? t('clearLoop')
      : timeline.hasRange
        ? t('loop')
        : t('loopEnd'),
  );
</script>

{#snippet control(
  action: WorkspaceAction,
  label: string,
  width: number,
  pressed?: boolean,
  reserved: string[] = [],
)}
  {const reason = $derived(unavailable(action, context, interfaceText()))}
  <Tooltip {action}>
    <button
      style:min-width={`${width}px`}
      aria-label={label}
      aria-pressed={pressed}
      aria-describedby={reason ? `transport-${action}` : 'workspace-tooltip'}
      disabled={!status.loaded ||
        (action === 'stopPlayback' && status.runState === 'idle')}
      aria-disabled={!!reason}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => !reason && workspace.run(action)}
    >
      <span>{label}</span>
      {#each reserved as value, i (i)}<span
          class="reserve"
          aria-hidden="true"
          data-size={value}
        ></span>{/each}
    </button>
    {#if reason}<span id={`transport-${action}`} hidden>{reason}</span>{/if}
  </Tooltip>
{/snippet}

<div class="transport">
  <div
    class="strip"
    {@attach fromAction(
      measurePaneControl,
      () => (height) => (layout.transportHeight = height),
    )}
  >
    <div class="controls" role="group" aria-label={t('playback')}>
      {@render control('play', playLabel, 56, undefined, [
        t('play'),
        t('resume'),
        t('pause'),
      ])}
      {@render control('restartPlayback', restartLabel, 98, undefined, [
        t('playCursor'),
        t('playRange'),
        t('playCue'),
      ])}
      {@render control('stopPlayback', t('stop'), 37)}
      {@render control(
        status.loopActive ? 'clearLoop' : 'playRange',
        loopLabel,
        72,
        status.loopActive,
        [t('loop'), t('loopEnd'), t('clearLoop')],
      )}
    </div>
    <div class="controls" role="group" aria-label={t('auditions')}>
      {@render control('playSelectionStart', t('first'), 73)}
      {@render control('playSelectionEnd', t('last'), 73)}
      {@render control('replay', t('repeat'), 65)}
    </div>
    <div class="clocks">
      <span class="play-state">
        {#each ['pausedLabel', 'playing', 'stopped'] as key (key)}
          <span
            class="reserve"
            aria-hidden="true"
            data-size={t(key as 'pausedLabel' | 'playing' | 'stopped')}
          ></span>
        {/each}
        <span>
          {status.runState === 'paused'
            ? t('pausedLabel')
            : status.runState === 'running'
              ? t('playing')
              : t('stopped')}
        </span>
      </span>
      <output aria-live="off">
        {status.positionSeconds === null
          ? '—'
          : formatTime(status.positionSeconds * 1000)}
      </output>
      <span>{t('cursorLabel')}</span>
      <b>{status.loaded ? formatTime(media.editCursorSeconds * 1000) : '—'}</b>
    </div>
    {#if status.audioTracks.length > 1}
      <select
        aria-label={t('track')}
        title={tracks.find((track) => track.id === status.audioTrack)?.label}
        value={status.audioTrack ?? ''}
        disabled={!status.loaded || (workspace.busy && !switchingTrack)}
        aria-disabled={switchingTrack || undefined}
        onmousedown={(e) => {
          if (switchingTrack) e.preventDefault();
        }}
        onkeydown={(e) => {
          if (
            switchingTrack &&
            e.key !== 'Tab' &&
            e.key !== 'Escape' &&
            !e.ctrlKey &&
            !e.metaKey
          )
            e.preventDefault();
        }}
        onchange={async (e) => {
          // A rejected change leaves the status object untouched. Restore the
          // confirmed option now and let the next player reply select the new one.
          const select = e.currentTarget;
          const id = Number(select.value);
          select.value = String(status.audioTrack ?? '');
          if (switchingTrack || workspace.busy) return;
          // Native disabled would drop keyboard focus during the round trip.
          switchingTrack = true;
          try {
            await selectAudioTrack(mediaActions, id);
          } finally {
            switchingTrack = false;
          }
        }}
      >
        {#each tracks as track (track.id)}<option value={track.id}>
            {track.label}
          </option>{/each}
      </select>
    {/if}
    <span class="range" aria-label={t('range')}>
      <span>
        {t('in')}
        <b>{timeline.range ? formatTime(timeline.range[0] * 1000) : '—'}</b>
      </span>
      <span>
        {t('out')}
        <b>{timeline.range ? formatTime(timeline.range[1] * 1000) : '—'}</b>
      </span>
      <span>
        {t('length')}
        <b>
          {timeline.range
            ? formatTime((timeline.range[1] - timeline.range[0]) * 1000)
            : '—'}
        </b>
      </span>
    </span>
    <label title={timingHint}>
      <input
        aria-label={t('hold')}
        aria-describedby="timing-hint"
        type="checkbox"
        checked={gestures.mode}
        disabled={workspace.busy || workspace.confirming}
        onchange={(e) =>
          setTimingMode(gestures, navigation, e.currentTarget.checked)}
      />{t('timing')}<span id="timing-hint" class="sr-only">{timingHint}</span>
    </label>
    <label>
      <input type="checkbox" bind:checked={scenes.showScenes} />{t('changes')}
    </label>
    <label>
      <input
        type="checkbox"
        checked={preferences.timingSettings.enabled}
        disabled={!workspace.canAct}
        onchange={(e) => preferences.setSnapping(e.currentTarget.checked)}
      />{t('snap')}
    </label>
    <span class="spacer"></span>
    <CueOperationsBar {workspace} {cueEditing} />
  </div>
</div>

<style>
  .transport {
    position: relative;
    z-index: 2;
    background: var(--surface-raised);
    min-width: 0;
    container-type: inline-size;
  }
  /* Measure the contents independently of the allocated grid row. */
  .strip {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 8px;
    flex-wrap: wrap;
  }

  /* Leave room for two rows at 720 px including native window chrome.
     Keep button heights and the horizontal gaps unchanged. */
  @media (min-height: 610px) and (max-height: 720px) {
    .strip {
      padding-block: 3px;
      row-gap: 3px;
    }
  }

  .controls button span {
    grid-area: 1/1;
  }
  .reserve {
    visibility: hidden;
  }
  .reserve::before {
    content: attr(data-size);
  }
  .controls {
    display: flex;
    max-width: 100%;
    flex-wrap: wrap;
    gap: 3px;
  }
  .controls button {
    display: grid;
    place-items: center;
    min-height: 27px;
    white-space: normal;
    overflow-wrap: anywhere;
    padding: 0;
    font-size: 11px;
  }
  /* Acknowledgements usually arrive before the workspace activity indicator.
     Gate input immediately without flashing dimmed controls for short commands. */
  .controls button[aria-disabled='true'] {
    transition: opacity 0s 150ms;
  }
  button[aria-pressed='true'] {
    color: var(--accent);
    border-color: currentColor;
  }
  .play-state {
    display: grid;
  }
  .play-state span {
    grid-area: 1/1;
  }

  .clocks {
    display: grid;
    grid-template-columns: minmax(48px, max-content) minmax(88px, max-content);
    column-gap: 4px;
    align-items: center;
    font-size: 11px;
    line-height: 1.2;
    color: var(--text-muted);
  }
  .clocks output,
  .clocks b {
    font: 500 11px/1.2 var(--font-mono);
    color: var(--text);
  }

  .clocks output {
    color: var(--accent-text);
  }
  @container (max-width: 540px) {
    .clocks {
      order: -1;
    }
  }

  .transport label {
    display: flex;
    gap: 5px;
    align-items: center;
  }

  .transport input {
    margin: 0;
  }

  .transport select {
    /* Size to the longest option, independent of the current selection.
       Bound arbitrary track metadata and keep the full title on hover. */
    width: max-content;
    min-width: min(100%, max(90px, 7em));
    max-width: min(100%, 14em);
    height: 27px;
    padding-block: 0;
  }

  .transport label {
    font-size: 11px;
    white-space: nowrap;
  }
  .range {
    display: flex;
    max-width: 100%;
    flex-wrap: wrap;
    gap: 5px;
    font-size: 9px;
    color: var(--text-muted);
  }
  .range > span {
    display: flex;
    flex-direction: column;
  }
  .range b {
    font: 500 10px var(--font-mono);
    color: var(--text);
    /* Reserve HH:MM:SS,mmm even while the range is empty. */
    min-width: max(74px, 12ch + 1px);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
</style>
