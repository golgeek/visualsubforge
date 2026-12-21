import { diagnosticDetail } from '../ui/error-message';
import {
  waveformStart,
  waveformView,
  type WaveformView,
  type MediaStatus,
  type Cue,
} from '../client';
import { viewport } from './timeline';
import {
  playbackViewportStart,
  waveformRequestWindow,
} from './waveform-navigation';

interface TimelineEffects {
  status: () => MediaStatus;
  settledPosition: () => number | null;
  mediaPath: () => string;
  preview?: () => Cue | null;
  pending: () => boolean;
  cues: () => Cue[];
  gap: () => number;
  selectRange: (session: number, range: [number, number]) => void;
}

// Construct during component initialization: the effects share its lifetime.
export class TimelineView {
  follow = $state(true);
  interacting = $state(false);
  suspended = $state(false);
  start = $state(0);
  span = $state(20);
  range = $state<[number, number] | null>(null);
  boundCueId = $state<number | null>(null);
  wave = $state<WaveformView | null>(null);
  generation = $state<number | null>(null);
  private requestFailure = $state.raw<{
    key: 'startFailed' | 'readFailed';
    detail: string;
  } | null>(null);
  get failure() {
    return (
      this.requestFailure ??
      (this.wave?.error
        ? { key: 'analysisFailed' as const, detail: this.wave.error }
        : null)
    );
  }
  width = $state(600);
  private preview = $state.raw<TimelineEffects['preview']>();
  private alive = true;
  private waveKey = '';
  private waveRequest = 0;
  private polling = false;
  private lastWave = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(
    private effects: TimelineEffects,
    private startWave = waveformStart,
    private readWave = waveformView,
  ) {
    this.preview = effects.preview;
    $effect(() => {
      if (!this.alive) return;
      const next = viewport(this.start, this.span, this.duration || 20);
      if (next.start !== this.start) this.start = next.start;
      if (next.span !== this.span) this.span = next.span;
    });
    $effect(() => {
      if (!this.alive) return;
      const track = this.effects
        .status()
        .audioTracks.find((t) => t.id === this.effects.status().audioTrack);
      const key =
        this.effects.status().loaded && this.effects.mediaPath() && track
          ? `${this.effects.status().session}:${track.id}:${this.effects.mediaPath()}`
          : '';
      if (key === this.waveKey) return;
      this.waveKey = key;
      const request = ++this.waveRequest;
      this.wave = null;
      this.requestFailure = null;
      this.generation = null;
      if (!key || !track) return;
      void this.startWave(
        this.effects.mediaPath(),
        track.audioOrdinal,
        this.effects.status().session,
      )
        .then((generation) => {
          if (this.alive && request === this.waveRequest)
            this.generation = generation;
        })
        .catch((e) => {
          if (this.alive && request === this.waveRequest)
            this.requestFailure = {
              key: 'startFailed',
              detail: diagnosticDetail(e),
            };
        });
    });
    $effect(() => {
      if (!this.alive) return;
      const position = this.effects.settledPosition();
      if (
        !this.effects.status().paused &&
        this.follow &&
        !this.suspended &&
        !this.preview?.() &&
        !this.interacting &&
        !this.effects.pending() &&
        !this.effects.status().seeking &&
        this.effects.status().loaded &&
        position !== null
      ) {
        this.start = playbackViewportStart(
          this.start,
          position,
          this.span,
          this.duration,
        );
      }
    });
  }
  connectPreview(read: () => Cue | null) {
    this.preview = read;
  }
  get duration() {
    return Math.max(
      this.effects.status().durationSeconds ?? 0,
      this.wave?.durationSeconds ?? 0,
    );
  }
  get hasRange() {
    return !!this.range && this.range[1] > this.range[0];
  }
  readonly waveCues = $derived.by(() => {
    const preview = this.preview?.();
    return this.effects
      .cues()
      .map((c) => (c.id === preview?.id ? preview : c))
      .filter(
        (c) =>
          (c.endMs + this.effects.gap()) / 1000 >= this.start &&
          (c.startMs - this.effects.gap()) / 1000 <= this.start + this.span,
      );
  });
  clearRange() {
    this.range = null;
    this.boundCueId = null;
  }
  selectRange(next: [number, number], boundCueId: number | null = null) {
    if (!this.alive) return;
    if (
      this.boundCueId === boundCueId &&
      this.range?.[0] === next[0] &&
      this.range[1] === next[1]
    )
      return;
    this.boundCueId = boundCueId;
    this.range = next;
    if (this.hasRange)
      this.effects.selectRange(this.effects.status().session, next);
  }
  invalidateTrack() {
    this.waveKey = '';
  }
  reset(rewind = false) {
    this.suspended = false;
    ++this.waveRequest;
    this.wave = null;
    this.requestFailure = null;
    this.generation = null;
    this.clearRange();
    if (rewind) this.start = 0;
  }
  restore(start: number, span: number) {
    if (!this.alive) return;
    const next = viewport(start, span, this.duration || 20);
    this.start = next.start;
    this.span = next.span;
  }
  frameCue(cue: Cue, zoom = true) {
    if (!this.alive) return;
    const span = zoom
      ? 1.2 * Math.max(10, (cue.endMs - cue.startMs) / 1000)
      : this.span;
    const next = viewport(
      (cue.startMs + cue.endMs) / 2000 - span / 2,
      span,
      this.duration || 20,
    );
    this.suspended = true;
    this.start = next.start;
    this.span = next.span;
  }
  resumeFollowing() {
    this.suspended = false;
    const position = this.effects.settledPosition();
    if (this.follow && !this.interacting && position !== null)
      this.start = playbackViewportStart(
        this.start,
        position,
        this.span,
        this.duration,
      );
  }
  navigate(next: { start: number; span: number }) {
    if (!this.alive) return;
    this.suspended = true;
    this.restore(next.start, next.span);
  }
  zoom(factor: number) {
    if (!this.alive) return;
    const seconds = this.effects.settledPosition();
    if (
      this.follow &&
      !this.suspended &&
      seconds === null &&
      this.effects.status().loaded
    )
      return;
    const center =
      this.follow && !this.suspended
        ? (seconds ?? this.start + this.span / 2)
        : this.start + this.span / 2;
    const next = viewport(
      center - (this.span * factor) / 2,
      this.span * factor,
      this.duration || 20,
    );
    this.start = next.start;
    this.span = next.span;
  }
  async poll() {
    if (!this.alive || this.polling || this.generation === null) return;
    const generation = this.generation;
    const bounds = waveformRequestWindow(
      this.start,
      this.span,
      this.duration,
      this.width,
    );
    const key = JSON.stringify([generation, bounds]);
    if (key === this.lastWave && !this.wave?.running) {
      // Returning to a cached window retires a failed read of a different one.
      if (this.requestFailure?.key === 'readFailed') this.requestFailure = null;
      return;
    }
    const current = () =>
      this.alive &&
      generation === this.generation &&
      key ===
        JSON.stringify([
          this.generation,
          waveformRequestWindow(
            this.start,
            this.span,
            this.duration,
            this.width,
          ),
        ]);
    this.polling = true;
    try {
      const next = await this.readWave(
        generation,
        bounds.start,
        bounds.end,
        bounds.pixels,
      );
      if (current()) {
        this.requestFailure = null;
        this.wave = next;
        this.lastWave = key;
      }
    } catch (e) {
      if (current())
        this.requestFailure = {
          key: 'readFailed',
          detail: diagnosticDetail(e),
        };
    } finally {
      this.polling = false;
    }
  }

  startPolling() {
    if (!this.alive || this.timer !== null) return;
    this.timer = setInterval(() => void this.poll(), 100);
  }
  dispose() {
    this.alive = false;
    ++this.waveRequest;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
