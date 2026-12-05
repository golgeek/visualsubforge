<script lang="ts">
  import { onMount } from 'svelte';
  import Waveform from '../../../src/lib/timeline/Waveform.svelte';
  import CueTiming from '../../../src/lib/timing/CueTiming.svelte';
  import { TimingGesture } from '../../../src/lib/timing/timing-gesture.svelte';
  import { TimelineView } from '../../../src/lib/timeline/timeline-view.svelte';
  import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
  import { MediaSession } from '../../../src/lib/media/media-session.svelte';
  import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
  import { emptyDocument, emptyStatus } from '../../../src/lib/client';
  import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';
  import { gapMarks } from '../../../src/lib/timeline/timeline-marks';
  import { durationMs, cuts, makeCues } from './corpus';

  const count = Number(new URLSearchParams(location.search).get('count'));
  const cues = makeCues(count);
  const duration = durationMs / 1000;
  const selected = cues[Math.floor(count / 2)]!;
  const timing = { ...defaultTiming, enabled: true };
  const gaps = gapMarks(cues, timing.cueGapMs);
  const numbers = new Map(cues.map((cue, index) => [cue.id, index + 1]));
  const subtitles = new DocumentSession({
    chooseFile: async () => null,
    resyncAccept: async () => {
      throw new Error('Unexpected resync');
    },
    documentAction: async () => ({
      ...emptyDocument,
      loaded: true,
      generation: 1,
      path: 'large.ass',
      format: { name: 'ass', timeStepMs: 10, styles: [], scriptInfo: [] },
      cues,
    }),
  });
  const media = new MediaSession(
    (error) => {
      throw error;
    },
    async () => ({
      ...emptyStatus,
      available: true,
      loaded: true,
      paused: true,
      session: 1,
      durationSeconds: duration,
    }),
  );
  const workspace = new Workspace();
  const timeline = new TimelineView({
    status: () => media.status,
    settledPosition: () => media.settledPosition,
    mediaPath: () => '',
    pending: () => false,
    cues: () => subtitles.snapshot.cues,
    gap: () => timing.cueGapMs,
    selectRange: (session, range) => media.loop.update(session, range),
  });
  const gestures = new TimingGesture(subtitles, media, timeline, workspace, {
    cuts: () => cuts,
    settings: () => timing,
    operationContext: () => {
      throw new Error('Unexpected cue operation');
    },
    command: async () => false,
  });
  gestures.connect(
    {
      suspendFollowing: () => {
        timeline.suspended = true;
      },
      revealSelection: async () => {},
      focusWaveform: () => {},
    },
    { context: null },
  );
  timeline.connectPreview(() => gestures.edit?.preview ?? null);
  onMount(() => {
    void (async () => {
      await media.command({ kind: 'open', path: 'synthetic', hardware: false });
      await subtitles.command({
        kind: 'open',
        path: 'large.ass',
        discard: true,
      });
      subtitles.select(selected.id);
      timeline.restore(0, duration);
      workspace.ready = true;
    })();
  });
</script>

{#if workspace.ready}
  <div class="wave">
    <Waveform
      view={null}
      start={0}
      span={duration}
      {duration}
      position={null}
      cues={timeline.waveCues}
      {gaps}
      sceneCuts={cuts}
      {timing}
      timeStepMs={10}
      selected={selected.id}
      cueNumbers={numbers}
      externalGuide={gestures.snap}
      editingCueId={gestures.edit?.original.id ?? null}
      range={timeline.range}
      onpoint={() => {}}
      onrange={(range) => timeline.selectRange(range)}
      onwidth={(w) => (timeline.width = w)}
    />
    <CueTiming
      cue={gestures.edit?.preview ?? selected}
      start={0}
      span={duration}
      {duration}
      enabled
      onbegin={() => gestures.beginBoundary()}
      onpreview={(...args) => gestures.preview(...args)}
      onfinish={(commit) => void gestures.finish(commit)}
    />
  </div>
{/if}

<style>
  .wave {
    position: relative;
    width: 1000px;
    height: 160px;
  }
</style>
