import {
  emptyStatus,
  mediaAction,
  type MediaAction,
  type MediaStatus,
} from '../client';
import { LiveLoop } from './live-loop';

function sameStatus(current: MediaStatus, next: MediaStatus) {
  return (Object.keys(next) as (keyof MediaStatus)[]).every((key) => {
    if (current[key] === next[key]) return true;
    if (key === 'audioTracks')
      return (
        current.audioTracks.length === next.audioTracks.length &&
        next.audioTracks.every((track, i) => {
          const previous = current.audioTracks[i]!;
          return (
            track.id === previous.id &&
            track.title === previous.title &&
            track.audioOrdinal === previous.audioOrdinal
          );
        })
      );
    if (key === 'subtitleFontDiagnostics')
      return (
        current[key].length === next[key].length &&
        next[key].every((message, i) => current[key][i] === message)
      );
    return false;
  });
}

// The native engine owns playback. This owner publishes only current responses
// and owns the polling/loop lifetimes, chosen path and hardware preference.
// Native layout and waveform gestures have their own workspace/timeline owners.
export class ClearedMediaError extends Error {}

export class MediaSession {
  path = $state('');
  hardware = $state(true);
  private value = $state.raw<MediaStatus>({ ...emptyStatus });
  private waiting = $state(false);
  private preSeekPosition = $state<number | null>(null);
  private followEcho = $state(false);
  private alive = true;
  private revision = 0;
  private polling = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private send: typeof mediaAction;
  private failed: (error: unknown) => void;
  readonly loop: LiveLoop;

  constructor(failed: (error: unknown) => void, send = mediaAction) {
    this.send = send;
    this.failed = failed;
    this.loop = new LiveLoop(
      async (session, [start, end]) => {
        if (this.alive) await this.send({ kind: 'loop', start, end }, session);
      },
      (error) => {
        if (this.alive) failed(`Loop preview: ${String(error)}`);
      },
    );
  }
  get status() {
    return this.value;
  }
  get pending() {
    return this.waiting;
  }
  get settledPosition() {
    return this.value.loaded &&
      !this.pending &&
      !this.value.seeking &&
      this.preSeekPosition === null
      ? this.value.positionSeconds
      : null;
  }
  get pausedCursorMs() {
    const seconds = this.settledPosition;
    return this.value.paused && seconds !== null
      ? Math.round(seconds * 1000)
      : null;
  }
  get awaitingSeekPosition() {
    return this.preSeekPosition !== null && !this.followEcho;
  }
  allowFollowingCurrentPosition() {
    // An explicit Follow can select the displayed frame without making it an edit anchor.
    this.followEcho = true;
  }
  private publish(next: MediaStatus) {
    if (
      next.session !== this.value.session ||
      !next.paused ||
      (next.positionSeconds !== null &&
        next.positionSeconds !== this.preSeekPosition)
    )
      this.preSeekPosition = null;
    this.value = next;
  }
  private current(request: number) {
    return this.alive && request === this.revision;
  }

  async command(action: MediaAction): Promise<boolean> {
    if (!this.alive) return false;
    const request = ++this.revision;
    this.waiting = true;
    try {
      if (['close', 'clearLoop'].includes(action.kind)) await this.loop.stop();
      else await this.loop.flush();
      if (!this.current(request)) return false;
      const next = await this.send(action, this.value.session);
      if (!this.current(request)) return false;
      if (next.openFailure === 'superseded') return false;
      if (next.openFailure === 'previousSurvived')
        throw new Error(next.error ?? 'Cannot open media');
      if (action.kind === 'open') {
        await this.loop.stop();
        if (!this.current(request)) return false;
      }
      if (action.kind === 'seek' && this.value.paused) {
        // A paused seek may echo the previous frame even with seeking=false.
        // Keep publishing the raw transport status while cue following waits.
        const previous = this.value.positionSeconds ?? this.preSeekPosition;
        this.followEcho = false;
        this.preSeekPosition = action.seconds === previous ? null : previous;
      }
      this.publish(next);
      if (next.openFailure === 'cleared') {
        this.path = '';
        throw new ClearedMediaError(next.error ?? 'Cannot load media');
      }
      if (action.kind === 'loop') this.loop.activate(next.session);
      return true;
    } catch (error) {
      if (this.current(request)) throw error;
      return false;
    } finally {
      if (this.current(request)) this.waiting = false;
    }
  }
  async poll() {
    if (!this.alive || this.polling || this.waiting) return;
    this.polling = true;
    const request = this.revision;
    try {
      const next = await this.send({ kind: 'status' }, this.value.session);
      if (this.current(request) && !sameStatus(this.value, next))
        this.publish(next);
    } catch (error) {
      if (this.current(request)) this.failed(error);
    } finally {
      this.polling = false;
    }
  }
  startPolling() {
    if (!this.alive || this.timer !== null) return;
    this.timer = setInterval(() => void this.poll(), 100);
    void this.poll();
  }
  async waitUntilLoaded(session: number, timeout = 15_000) {
    // loadfile ACK precedes FILE_LOADED. Normal polling advances readiness;
    // replacement/disposal stop this wait and never authorize a later seek.
    const deadline = performance.now() + timeout;
    while (
      this.alive &&
      this.value.session === session &&
      !this.value.loaded &&
      !this.value.error
    ) {
      if (performance.now() >= deadline)
        throw new Error('Timed out waiting for project video to load');
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
    if (!this.alive || this.value.session !== session)
      throw new Error('Media changed while opening project');
    if (this.value.error) throw new Error(this.value.error);
  }
  async occlude(occluded: boolean) {
    if (this.alive && this.value.available && this.value.surfaceAboveWebview)
      await this.send({ kind: 'occlude', occluded }, this.value.session);
  }
  async layout(action: Extract<MediaAction, { kind: 'layout' }>) {
    if (this.alive) await this.send(action, this.value.session);
  }
  dispose() {
    this.alive = false;
    ++this.revision;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    void this.loop.stop();
  }
}
