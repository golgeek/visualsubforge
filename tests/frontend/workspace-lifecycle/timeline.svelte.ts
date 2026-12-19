import { flushSync } from 'svelte';
import { TimingGesture } from '../../../src/lib/timing/timing-gesture.svelte';
import { timingHoldThresholdMs } from '../../../src/lib/timing/hold-timing';
import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { MediaSession } from '../../../src/lib/media/media-session.svelte';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
import { TimelineView } from '../../../src/lib/timeline/timeline-view.svelte';
import {
  emptyStatus,
  type MediaStatus,
  type WaveformView,
} from '../../../src/lib/client';

function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}

async function refusedHeldCreation(timeline: TimelineView) {
  const subtitles = new DocumentSession();
  const workspace = new Workspace();
  let positionSeconds = 1;
  const media = new MediaSession(
    (error) => {
      throw error;
    },
    async () => ({
      ...emptyStatus,
      loaded: true,
      paused: false,
      positionSeconds,
    }),
  );
  let gesture!: TimingGesture;
  let reveals = 0;
  let focuses = 0;
  const stopGesture = $effect.root(() => {
    gesture = new TimingGesture(subtitles, media, timeline, workspace, {
      cuts: () => [],
      settings: () => defaultTiming,
      operationContext: () => ({
        cues: [],
        selected: null,
        loaded: false,
        draftDirty: false,
        positionSeconds: null,
        range: null,
      }),
      command: async () => {
        workspace.error = 'Subtitle document changed';
        workspace.notice = 'Create refused';
        return false;
      },
    });
    gesture.connect(
      {
        suspendFollowing: () => {},
        revealSelection: async () => {
          reveals++;
        },
        focusWaveform: () => {
          focuses++;
        },
      },
      { context: null },
    );
  });
  try {
    await media.poll();
    gesture.mode = true;
    gesture.beginHeld();
    positionSeconds++;
    await media.poll();
    await new Promise((resolve) =>
      setTimeout(resolve, timingHoldThresholdMs + 10),
    );
    await gesture.releaseHeld();
    assert(
      workspace.error === 'Subtitle document changed' &&
        workspace.notice === 'Create refused' &&
        timeline.range === null &&
        reveals === 0 &&
        focuses === 0 &&
        !gesture.active &&
        !gesture.held,
      'Refused held cue creation published success or retained gesture state',
    );
    gesture.beginHeld();
    assert(gesture.held, 'Refusal blocked the next held gesture');
  } finally {
    gesture.dispose();
    stopGesture();
    media.dispose();
    workspace.dispose();
    subtitles.dispose();
  }
}

export async function timelineCases(passed: (message: string) => void) {
  let status = $state<MediaStatus>({
    ...emptyStatus,
    loaded: true,
    paused: false,
    durationSeconds: 100,
    positionSeconds: 10,
  });
  let owner!: TimelineView;
  let resolve!: (view: WaveformView) => void;
  const destroy = $effect.root(() => {
    owner = new TimelineView(
      {
        status: () => status,
        settledPosition: () => status.positionSeconds,
        mediaPath: () => '',
        preview: () => null,
        pending: () => false,
        cues: () => [{ id: 1, startMs: 3000, endMs: 4000, text: 'A cue' }],
        gap: () => 0,
        selectRange: () => {},
      },
      async () => 1,
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
  });
  try {
    flushSync();
    const first = owner.waveCues;
    assert(
      owner.waveCues === first,
      'Repeated reads reuse the visible cue projection',
    );
    const preview = { ...first[0]!, endMs: 5000 };
    owner.connectPreview(() => preview);
    assert(
      owner.waveCues[0] === preview,
      'Connecting a preview invalidates the cached cues',
    );
    owner.connectPreview(() => null);
    assert(
      owner.start === 0,
      'Inside the current page the viewport stays fixed',
    );
    status.positionSeconds = 99;
    flushSync();
    assert(
      first.length === 1 && owner.waveCues.length === 0,
      'Panning updates the visible cues',
    );
    assert(owner.start === 80, 'Playback clamps at EOF');
    owner.interacting = true;
    status.positionSeconds = 2;
    flushSync();
    assert(owner.start === 80, 'Gesture suspends following');
    owner.interacting = false;
    flushSync();
    assert(owner.start === 0, 'Loop wrap follows back to the beginning');
    passed(
      'Timeline owner follows playback, clamps EOF and suspends during gestures',
    );
    owner.suspended = true;
    owner.start = 40;
    status.positionSeconds = 20;
    flushSync();
    assert(
      owner.follow && owner.start === 40,
      'Panning suspends without disabling preference',
    );
    owner.zoom(0.5);
    assert(
      owner.follow && owner.span === 10 && owner.start === 45,
      'Suspended button zoom stays centered in the viewed region',
    );
    owner.navigate({ start: 47, span: 5 });
    assert(
      owner.start === 47 && owner.span === 5 && owner.suspended,
      'Suspended wheel zoom retains the pointer-anchored view away from the playhead',
    );
    owner.follow = false;
    owner.suspended = false;
    owner.navigate({ start: 48, span: 2.5 });
    assert(
      owner.start === 48 && owner.span === 2.5 && !owner.follow,
      'Explicitly disabled following retains the wheel anchor',
    );
    owner.follow = true;
    owner.suspended = true;
    owner.resumeFollowing();
    flushSync();
    assert(
      !owner.suspended && owner.follow,
      'Explicitly starting playback resumes temporary suspension',
    );
    owner.navigate({ start: 48, span: 10 });
    assert(
      owner.start === 48 && owner.span === 10,
      'Pointer zoom preserves the anchor even while following',
    );
    flushSync();
    owner.suspended = true;
    owner.start = 40;
    status = { ...status, positionSeconds: 21 };
    flushSync();
    assert(
      owner.suspended && owner.start === 40,
      'Playing status polls do not resume a user pan',
    );
    status.paused = true;
    owner.frameCue({ id: 1, startMs: 50000, endMs: 56000, text: '' });
    flushSync();
    assert(
      owner.span === 12 && owner.start === 47,
      'Short cue is centered in a twelve-second view',
    );
    owner.frameCue({ id: 2, startMs: 80000, endMs: 81000, text: '' }, false);
    flushSync();
    assert(
      owner.span === 12 && owner.start === 74.5,
      'Disabling cue zoom still centers without changing scale',
    );
    owner.frameCue({ id: 3, startMs: 80000, endMs: 81000, text: '' });
    flushSync();
    assert(
      owner.span === 12 && owner.start === 74.5,
      'Short cues retain twelve seconds of context',
    );
    owner.frameCue({ id: 4, startMs: 0, endMs: 1000, text: '' });
    flushSync();
    assert(
      owner.span === 12 && owner.start === 0,
      'Cue framing clamps at media start',
    );
    owner.frameCue({ id: 5, startMs: 99000, endMs: 100000, text: '' });
    flushSync();
    assert(
      owner.span === 12 && owner.start === 88,
      'Cue framing clamps at media end',
    );
    owner.resumeFollowing();
    flushSync();
    assert(!owner.suspended, 'Jump resumes following');
    passed(
      'Panning, playback resume and optional cue framing preserve explicit following',
    );
    owner.follow = false;
    flushSync();
    owner.zoom(100);
    assert(owner.span === 100 && owner.start === 0, 'Zoom out clamps to media');
    owner.zoom(0.00001);
    assert(
      owner.span === 0.1 && owner.start >= 0,
      'Zoom in clamps to minimum span',
    );
    passed('Timeline owner clamps zoom at media and minimum span');
    status.durationSeconds = null;
    owner.restore(30, 5);
    assert(
      owner.start === 15 && owner.span === 5,
      'Restore uses the twenty-second fallback before duration is known',
    );
    owner.wave = {
      generation: 1,
      running: false,
      error: null,
      durationSeconds: 80,
      containerOriginSeconds: 0,
      audioStreamIndex: 0,
      startSeconds: 0,
      secondsPerPeak: 1,
      peaks: [],
    };
    owner.navigate({ start: 60, span: 10 });
    flushSync();
    assert(
      owner.start === 60 && owner.span === 10,
      'Panning with only waveform coverage preserves the requested start',
    );
    owner.zoom(0.5);
    assert(
      owner.start === 62.5 && owner.span === 5,
      'Zoom stays centered on the waveform-only view',
    );
    status.durationSeconds = 40;
    owner.restore(90, 10);
    assert(
      owner.start === 70 && owner.span === 10,
      'Restore clamps at the waveform end when playback is shorter',
    );
    status.durationSeconds = 100;
    flushSync();
    assert(
      owner.start === 70 && owner.span === 10,
      'Longer playback duration preserves a valid viewport',
    );
    owner.navigate({ start: 110, span: 0.01 });
    assert(
      owner.start === 99.9 && owner.span === 0.1,
      'Navigation uses the longer playback duration and minimum zoom span',
    );
    passed('Timeline navigation and restore use the effective media duration');
    await refusedHeldCreation(owner);
    passed('Refused held cue creation preserves feedback, range and focus');
    owner.generation = 1;
    const old = owner.poll();
    owner.reset();
    resolve({} as WaveformView);
    await old;
    assert(owner.wave === null, 'Reset drops a stale waveform reply');
    owner.generation = 2;
    const disposed = owner.poll();
    owner.dispose();
    resolve({} as WaveformView);
    await disposed;
    assert(owner.wave === null, 'Disposal drops a stale waveform reply');
    passed('Timeline owner drops waveform replies after reset and disposal');
  } finally {
    owner.dispose();
    destroy();
  }
}
