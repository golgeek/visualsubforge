<script lang="ts">
  import TimelineStrip from './TimelineStrip.svelte';
  import { gapMarks } from './timeline-marks';
  import type { IssueSeverity } from '../quality/cue-issues';
  import { rate, rateReason, rating } from '../quality/quality-display';
  import TimingGhosts from '../timing/TimingGhosts.svelte';
  import type { TimingGhost } from '../timing/review-preview';
  import Tooltip from '../ui/Tooltip.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { ComponentProps } from 'svelte';
  import Waveform from './Waveform.svelte';
  import SceneControls from './SceneControls.svelte';
  import CueTiming from '../timing/CueTiming.svelte';
  import type { TimelineView } from './timeline-view.svelte';
  import type { TimingGesture } from '../timing/timing-gesture.svelte';
  import type { TimingSettings } from '../timing/magnetic-timing';
  import type { MarkerStatus, Preferences } from '../client';
  let {
    ghosts = [],
    issues = new Map(),
    qualityTiming,
    timeline,
    gestures,
    subtitles,
    media,
    workspace,
    preferences,
    timingSettings,
    markerStatus = null,
    restoredScenes,
    mediaPath,
    showScenes = $bindable(),
    follow = $bindable(),
    sceneCuts = $bindable(),
    sceneControls = $bindable(),
    waveHost = $bindable(),
    onstate,
    ongesture,
    actions,
  }: {
    ghosts?: TimingGhost[];
    issues?: ReadonlyMap<string, IssueSeverity>;
    qualityTiming?: Pick<
      TimingSettings,
      'cueGapMs' | 'sceneBeforeMs' | 'sceneAfterMs'
    >;
    timeline: TimelineView;
    gestures: TimingGesture;
    subtitles: DocumentSession;
    media: MediaSession;
    workspace: Workspace;
    preferences: Preferences;
    timingSettings: TimingSettings;
    markerStatus?: (MarkerStatus & { session: number }) | null;
    restoredScenes: { session: number; generation: number } | null;
    mediaPath: string;
    showScenes: boolean;
    follow: boolean;
    sceneCuts: number[];
    sceneControls:
      | {
          rescan: () => Promise<void>;
          cancel: () => Promise<void>;
          navigate: (backwards: boolean) => void;
        }
      | undefined;
    waveHost: HTMLDivElement | undefined;
    onstate: NonNullable<ComponentProps<typeof SceneControls>['onstate']>;
    ongesture: (active: boolean) => void;
    actions: {
      seek: (seconds: number) => Promise<void>;
      selectCue: (id: number) => Promise<boolean>;
      openCueMenu: (
        x: number,
        y: number,
        id: number | null,
        inRange: boolean,
        clickedMs: number | null,
      ) => Promise<void>;
    };
  } = $props();
  let overviewCuts = $state.raw<number[]>([]);
  let overviewIncomplete = $state(true);
  const cueNumbers = $derived(
    new Map(subtitles.snapshot.cues.map((cue, index) => [cue.id, index + 1])),
  );
  // Fresh quality polls contain fresh profile objects. Compare scalar thresholds
  // before invalidating canvas geometry while playback is paused.
  const qualityGap = $derived(
    qualityTiming?.cueGapMs ?? timingSettings.cueGapMs,
  );
  const qualityBefore = $derived(
    qualityTiming?.sceneBeforeMs ?? timingSettings.sceneBeforeMs,
  );
  const qualityAfter = $derived(
    qualityTiming?.sceneAfterMs ?? timingSettings.sceneAfterMs,
  );
  const warningTiming = $derived({
    ...timingSettings,
    cueGapMs: qualityGap,
    sceneBeforeMs: qualityBefore,
    sceneAfterMs: qualityAfter,
  });
  const allGaps = $derived(
    gapMarks(subtitles.snapshot.cues, warningTiming.cueGapMs),
  );
  const gaps = $derived(
    allGaps.filter(
      (gap) =>
        gap.toMs >= timeline.start * 1000 &&
        gap.fromMs <= (timeline.start + timeline.span) * 1000,
    ),
  );
  const status = $derived(media.status);
  const mediaPending = $derived(media.pending);
  const busy = $derived(workspace.busy);
  const confirming = $derived(workspace.confirming);
  const ready = $derived(workspace.ready);
  const selected = $derived(subtitles.selected);
  const draftDirty = $derived(subtitles.dirty);
  const timingEdit = $derived(gestures.edit);
  const liveMetrics = $derived(gestures.liveMetrics);
  const gapBefore = $derived(liveMetrics?.value?.previousGapMs ?? null);
  const gapAfter = $derived(liveMetrics?.value?.nextGapMs ?? null);
  const heldTiming = $derived(gestures.held);
  const timingCue = $derived(gestures.edit?.preview ?? subtitles.cue);
  const start = $derived(timeline.start);
  const span = $derived(timeline.span);
  const duration = $derived(timeline.duration);
  const range = $derived(timeline.range);
  const wave = $derived(timeline.wave);
  const waveError = $derived(timeline.error);
  const waveGeneration = $derived(timeline.generation);
  const waveWidth = $derived(timeline.width);
  const waveCues = $derived(timeline.waveCues);
  function gapLabel(ms: number, side: 'before' | 'after') {
    return `${Math.abs(ms)} ms ${ms < 0 ? 'overlap' : 'gap'} ${side}`;
  }
  function zoom(factor: number) {
    if (!busy) timeline.zoom(factor);
  }
  function clearRange() {
    gestures.cancelHeld();
    timeline.clearRange();
  }
  function placePoint(seconds: number) {
    gestures.cancelHeld();
    void media.placePoint(seconds).catch((error) => {
      if (!workspace.disposed) workspace.error = String(error);
    });
  }
</script>

<section class="wave panel" aria-label="Waveform">
  <div class="panelbar">
    <strong>Audio waveform</strong><span class="spacer"></span>
    <label class="follow"
      ><input
        type="checkbox"
        bind:checked={follow}
        onchange={() => timeline.resumeFollowing()}
      /> Follow playhead</label
    >
    {#if follow && timeline.suspended}<button
        onclick={() => timeline.resumeFollowing()}
        >Jump to waveform playhead</button
      >{/if}
    <SceneControls
      bind:this={sceneControls}
      autoScan={preferences.autoScanScenes}
      detail={preferences.sceneDetail}
      {onstate}
      onfinish={(message) => (workspace.notice = message)}
      padding={Math.max(
        timingSettings.sceneBeforeMs,
        timingSettings.sceneAfterMs,
      ) /
        1000 +
        (span * timingSettings.snapDistancePx) / Math.max(1, waveWidth)}
      {markerStatus}
      restored={restoredScenes}
      bind:shown={showScenes}
      path={mediaPath}
      session={status.session}
      loaded={status.loaded}
      {start}
      {span}
      {duration}
      onoverview={(cuts, incomplete) => {
        overviewCuts = cuts;
        overviewIncomplete = incomplete;
      }}
      position={status.positionSeconds}
      disabled={busy || confirming || mediaPending || !ready}
      oncuts={(cuts) => (sceneCuts = cuts)}
      onseek={(seconds) => void actions.seek(seconds)}
    />
    <Tooltip action="zoomIn"
      ><button
        aria-describedby="workspace-tooltip"
        disabled={!status.loaded || busy}
        onclick={() => zoom(0.5)}
        aria-label="Zoom in waveform">+</button
      ></Tooltip
    ><Tooltip action="zoomOut"
      ><button
        aria-describedby="workspace-tooltip"
        disabled={!status.loaded || busy}
        onclick={() => zoom(2)}
        aria-label="Zoom out waveform">−</button
      ></Tooltip
    ><button
      disabled={!status.loaded || busy}
      onclick={() => {
        timeline.start = 0;
        timeline.span = duration;
      }}>Fit</button
    >
  </div>
  <TimelineStrip
    overview
    cues={subtitles.snapshot.cues}
    {issues}
    cuts={overviewCuts}
    {start}
    {span}
    {duration}
    position={status.positionSeconds}
    {selected}
    mediaKey={status.session}
    incomplete={status.loaded && showScenes && overviewIncomplete}
    enabled={!busy && !confirming && !mediaPending && status.loaded}
    onmove={(seconds) => {
      gestures.cancelHeld();
      timeline.suspended = true;
      timeline.start = seconds;
    }}
    ongesture={(active) => {
      timeline.interacting = active;
    }}
  />
  <div class="wavecanvas" bind:this={waveHost}>
    <Waveform
      view={wave}
      {sceneCuts}
      {issues}
      {cueNumbers}
      {gaps}
      {warningTiming}
      externalGuide={gestures.snap}
      timing={timingSettings}
      timeStepMs={subtitles.snapshot.format?.timeStepMs ?? 1}
      editingCueId={timingEdit?.original.id ?? null}
      enabled={!busy && !confirming && !mediaPending && status.loaded}
      {start}
      {span}
      position={status.runState === 'idle' ? null : media.settledPosition}
      editCursor={media.editCursorSeconds}
      boundCueId={timeline.boundCueId}
      {duration}
      cues={waveCues}
      documentCues={subtitles.snapshot.cues}
      {range}
      {selected}
      previewRange={heldTiming
        ? [heldTiming.start, heldTiming.last]
        : timingEdit
          ? [timingEdit.preview.startMs / 1000, timingEdit.preview.endMs / 1000]
          : null}
      oncontext={(x, y, cueId, inRange, clickedMs) =>
        void actions.openCueMenu(x, y, cueId, inRange, clickedMs)}
      keepRangeOnPoint={media.status.loopActive &&
        media.loop.active(media.status.session)}
      onpoint={placePoint}
      onclearrange={clearRange}
      onselect={(id) => void actions.selectCue(id)}
      {ongesture}
      onedge={{
        begin: async (id, current) => {
          const generation = subtitles.snapshot.generation;
          const session = media.status.session;
          let applied = false;
          await workspace.task(async () => {
            applied = await subtitles.apply();
          });
          if (
            !applied ||
            !current() ||
            subtitles.snapshot.generation !== generation ||
            media.status.session !== session ||
            !workspace.canAct
          )
            return false;
          if (id !== subtitles.selected) subtitles.select(id, 'focus');
          timeline.suspended = true;
          return gestures.beginBoundary();
        },
        preview: (boundary, milliseconds, pointer) =>
          gestures.preview(boundary, milliseconds, pointer),
        finish: (commit) => {
          void gestures.finish(commit);
        },
      }}
      onrange={(r) => {
        if (!busy) {
          gestures.cancelHeld();
          timeline.selectRange(r);
        }
      }}
      onwidth={(w) => (timeline.width = w)}
      onnavigate={(next) => {
        gestures.cancelHeld();
        timeline.navigate(next);
      }}
    />
    <TimingGhosts {ghosts} {start} {span} />
    {#if liveMetrics}
      <output
        class="timing-metrics"
        aria-label="Timing preview"
        aria-live="off"
      >
        <span>{(liveMetrics.durationMs / 1000).toFixed(3)} s</span>
        {#if liveMetrics.value}
          <span class="timing-readings" class:updating={liveMetrics.updating}>
            <span title={rateReason(liveMetrics.value.rs)}
              >RS {rate(liveMetrics.value.rs)}{liveMetrics.value.rating
                ? ' · ' + rating(liveMetrics.value.rating)
                : ''}</span
            >
            <span title={rateReason(liveMetrics.value.cps)}
              >{rate(liveMetrics.value.cps)} CPS</span
            >
            {#if liveMetrics.boundary === 'start' && gapBefore !== null && (gapBefore < 0 || gapAfter === null || gapAfter >= 0)}
              <span>{gapLabel(gapBefore, 'before')}</span>
            {/if}
            {#if gapAfter !== null && (liveMetrics.boundary === 'end' || gapAfter < 0)}
              <span>{gapLabel(gapAfter, 'after')}</span>
            {/if}
          </span>
          {#if liveMetrics.updating}
            <span class="timing-metric-status">Updating…</span>
          {/if}
        {:else}
          <span class="timing-metric-status">Measuring…</span>
        {/if}
      </output>
    {/if}
    {#if timingCue && status.loaded}
      <CueTiming
        keyboardOnly
        cue={timingCue}
        {start}
        {span}
        {duration}
        enabled={!busy && !draftDirty && !confirming && ready && !mediaPending}
        onbegin={() => gestures.beginBoundary()}
        onpreview={(boundary, milliseconds, pointer) =>
          gestures.preview(boundary, milliseconds, pointer)}
        onfinish={(commit) => void gestures.finish(commit)}
      />
    {/if}
    {#if !wave?.peaks.length}<div class="wave-message">
        {waveError ||
          wave?.error ||
          (wave?.running || waveGeneration !== null
            ? 'Analyzing audio…'
            : status.loaded
              ? 'No mapped audio track'
              : 'Open media to display its audio waveform')}
      </div>{/if}
  </div>
</section>

<style>
  .panel {
    background: var(--surface-panel);
    position: relative;
    z-index: 2;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .panelbar {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 4px 8px;
    background: var(--surface-raised);
    flex-shrink: 0;
  }

  .wave .panelbar {
    flex-wrap: wrap;
    height: auto;
    min-height: 32px;
  }

  .panelbar strong {
    font-size: 12px;
  }

  .panelbar button {
    padding: 1px 8px;
  }

  .spacer {
    flex: 1;
  }

  .wave {
    display: flex;
    flex-direction: column;
  }

  .wavecanvas {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  .wave-message {
    position: absolute;
    top: 36%;
    left: 12px;
    right: 12px;
    pointer-events: none;
    color: var(--text-muted);
    text-align: center;
  }

  .timing-metrics {
    position: absolute;
    top: 1px;
    right: 6px;
    width: min(62ch, calc(100% - 12px));
    box-sizing: border-box;
    display: flex;
    flex-wrap: wrap;
    column-gap: 10px;
    padding: 1px 6px;
    overflow-wrap: anywhere;
    border-radius: var(--radius-sm);
    background: var(--surface-panel);
    color: var(--text);
    font-size: 11px;
    line-height: 16px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  .timing-readings {
    display: contents;
  }

  .timing-readings.updating > span {
    opacity: 0.55;
  }

  .timing-metric-status {
    color: var(--text-muted);
  }

  .follow {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    white-space: nowrap;
  }
</style>
