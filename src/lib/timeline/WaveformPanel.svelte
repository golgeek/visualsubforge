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
  import type { ComponentProps, Snippet } from 'svelte';
  import Waveform from './Waveform.svelte';
  import SceneControls from './SceneControls.svelte';
  import CueTiming from '../timing/CueTiming.svelte';
  import {
    formatLiveDuration,
    formatLiveRate,
    formatLiveSpacing,
    type SpacingSide,
  } from '../timing/live-metric-format';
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
    mediaPrompt,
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
    edgeActions,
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
    mediaPrompt: Snippet<[boolean]>;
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
    edgeActions?: {
      start: string | undefined;
      end: string | undefined;
      preview: (boundary: 'start' | 'end', id: number) => void;
    };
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
  const spacingBefore = $derived(
    liveMetrics?.boundary === 'start' &&
      gapBefore !== null &&
      (gapBefore < 0 || gapAfter === null || gapAfter >= 0)
      ? gapBefore
      : null,
  );
  const spacingAfter = $derived(
    gapAfter !== null && (liveMetrics?.boundary === 'end' || gapAfter < 0)
      ? gapAfter
      : null,
  );
  const fitPreview = $derived(gestures.fitPreview);
  const fitCue = $derived(
    fitPreview?.document.cues.find((cue) => cue.id === fitPreview.cueId),
  );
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
    void media.placePoint(seconds, 'waveform').catch((error) => {
      if (!workspace.disposed) workspace.error = String(error);
    });
  }
</script>

<section class="wave panel" aria-label="Waveform">
  <div class="panelbar">
    <strong>Audio waveform</strong><span class="spacer"></span>
    {#if !status.loaded}
      {@render mediaPrompt(false)}
    {:else}
      <!-- Keep zoom controls and the waveform still when playback resumes. -->
      <button
        class="jump"
        class:inactive={!follow || !timeline.suspended}
        aria-label="Jump to waveform playhead"
        title="Jump to waveform playhead"
        onclick={() => timeline.resumeFollowing()}
        >Jump <span>to waveform playhead</span></button
      >
    {/if}
    <label class="follow"
      ><input
        type="checkbox"
        bind:checked={follow}
        onchange={() => timeline.resumeFollowing()}
      /> Follow playhead</label
    >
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
      {edgeActions}
      onfit={(id, restoreBoundRange) =>
        void gestures.fitEnd(id, restoreBoundRange)}
      onfitcancel={fitPreview && !busy
        ? () => gestures.cancelFitEnd()
        : undefined}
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
    {#snippet spacingLabel(milliseconds: number, side: SpacingSide)}
      {@const label = formatLiveSpacing(milliseconds, side)}
      <span class="timing-spacing"
        ><span class="timing-spacing-word">{label.side + ' '}</span><span
          class="timing-spacing-marker">{label.marker + ' '}</span
        >{label.value}</span
      >
    {/snippet}
    {#if liveMetrics}
      {@const elapsed = liveMetrics.durationMs / 1000}
      {@const measurement = liveMetrics.value}
      <output
        class="timing-metrics"
        aria-label="Timing preview"
        aria-live="off"
      >
        <span
          class="timing-display"
          class:measured={!!measurement}
          aria-hidden="true"
        >
          <span class="timing-duration"
            >{formatLiveDuration(liveMetrics.durationMs)}</span
          >
          {#if measurement}
            <span class="timing-readings" class:updating={liveMetrics.updating}>
              <span class="timing-rs" title={rateReason(measurement.rs)}
                >RS {formatLiveRate(
                  measurement.rs,
                )}{#if measurement.rating}<span class="timing-rating">
                    {' · ' + rating(measurement.rating)}</span
                  >{/if}</span
              >
              <span class="timing-cps" title={rateReason(measurement.cps)}
                >{formatLiveRate(measurement.cps)} CPS</span
              >
              {#if spacingBefore !== null}
                {@render spacingLabel(spacingBefore, 'before')}
              {/if}
              {#if spacingAfter !== null}
                {@render spacingLabel(spacingAfter, 'after')}
              {/if}
            </span>
          {/if}
        </span>
        <span class="timing-announcement">
          Duration {elapsed.toFixed(3)} s.
          {#if measurement}
            Reading speed {rate(measurement.rs)}{measurement.rating
              ? ', ' + rating(measurement.rating)
              : ''}.
            {rate(measurement.cps)} characters per second.
            {#if spacingBefore !== null}{gapLabel(
                spacingBefore,
                'before',
              )}.{/if}
            {#if spacingAfter !== null}{gapLabel(spacingAfter, 'after')}.{/if}
            {#if liveMetrics.updating}Updating…{/if}
          {:else}
            Measuring…
          {/if}
        </span>
      </output>
    {/if}
    {#if fitPreview && fitCue}
      <TimingGhosts
        {start}
        {span}
        ghosts={[
          {
            id: fitCue.id,
            startMs: fitCue.startMs,
            endMs: fitPreview.confirmation.endMs,
            oldStartMs: fitCue.startMs,
            oldEndMs: fitCue.endMs,
          },
        ]}
      />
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
    {#if status.loaded && !wave?.peaks.length}<div class="wave-message">
        {waveError ||
          wave?.error ||
          (wave?.running || waveGeneration !== null
            ? 'Analyzing audio…'
            : 'No mapped audio track')}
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
    container-type: inline-size;
    flex-wrap: wrap;
    height: auto;
    min-height: 32px;
  }

  .jump.inactive {
    visibility: hidden;
  }

  /* Leave room for scene progress and all three zoom controls without
     taking an extra row from the waveform on compact timing layouts. */
  @container (width < 830px) {
    .jump span {
      display: none;
    }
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
    container-type: inline-size;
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
    right: 4px;
    padding: 1px 4px;
    white-space: nowrap;
    border-radius: var(--radius-sm);
    background: var(--surface-panel);
    color: var(--text);
    font-size: 11px;
    line-height: 16px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  .timing-display {
    display: flex;
    column-gap: 6px;
  }

  .timing-readings {
    display: contents;
  }

  .timing-readings.updating > span {
    opacity: 0.55;
  }

  .timing-spacing-marker {
    display: none;
  }

  .timing-announcement {
    position: absolute;
    top: 0;
    left: 0;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  @container (width < 460px) {
    .timing-cps {
      display: none;
    }
  }

  @container (width < 400px) {
    .timing-rating {
      display: none;
    }
  }

  @container (width < 312px) {
    .timing-display.measured .timing-duration {
      display: none;
    }
  }

  @container (width < 245px) {
    .timing-metrics {
      right: 2px;
      padding-inline: 2px;
      font-size: clamp(9px, 4.5cqi, 11px);
    }

    .timing-display {
      column-gap: 3px;
    }

    .timing-spacing-word {
      display: none;
    }

    .timing-spacing-marker {
      display: inline;
    }
  }

  .follow {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    white-space: nowrap;
  }
</style>
