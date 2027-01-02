import { interfaceText } from '../i18n/interface.svelte';
import {
  emptyStatus,
  mediaAction,
  type MediaAction,
  type MediaStatus,
} from '../client';
import { errorMessage } from '../ui/error-message';
import { DesktopFailure } from '../workspace/desktop-failure';
import { LiveLoop } from './live-loop';
import type { TeletextPreview } from './teletext';

// The player may have acted before the reply was lost. Keep the last
// acknowledged state until a fresh status arrives and never replay the command.
function commandFailure(action: MediaAction, cause: unknown): DesktopFailure {
  const keys = {
    open: 'openMediaUnconfirmed',
    close: 'closeMediaUnconfirmed',
    pause: 'playbackChangeUnconfirmed',
    startRun: 'runUnconfirmed',
    stopRun: 'stopUnconfirmed',
    seek: 'seekUnconfirmed',
    step: 'stepUnconfirmed',
    track: 'trackUnconfirmed',
    clearLoop: 'loopUnconfirmed',
    loop: 'loopUnconfirmed',
    retargetRun: 'playbackChangeUnconfirmed',
    playSelection: 'runUnconfirmed',
    clearPlaySelection: 'stopUnconfirmed',
    seekToCue: 'seekUnconfirmed',
    status: 'playbackStatusFailed',
    layout: 'videoLayoutFailed',
    occlude:
      action.kind === 'occlude' && action.occluded
        ? 'hideVideoFailed'
        : 'restoreVideoFailed',
    previewPoint: 'pointFailed',
    teletext: 'playbackChangeUnconfirmed',
    decode: 'playbackChangeUnconfirmed',
  } satisfies Record<MediaAction['kind'], DesktopFailure['key']>;
  return new DesktopFailure(keys[action.kind], cause);
}

function openFailureText(status: MediaStatus, path: string, hadMedia: boolean) {
  const t = interfaceText().getFixedT(null, 'playback');
  let reason: string;
  switch (status.openReason) {
    case 'missing':
      reason = t('openMissing', { path });
      break;
    case 'denied':
      reason = t('openDenied', { path });
      break;
    case 'changed':
      reason = t('changed');
      break;
    case 'timedOut':
      reason = t('timedOut');
      break;
    default:
      reason = t('openFailed', { detail: status.error || path }).trimEnd();
  }
  if (status.openFailure === 'cleared') return t('cleared', { reason });
  return hadMedia ? t('stillOpen', { reason }) : reason;
}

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
export interface MarkerDiscard {
  session: number;
  revision: number;
}

// The regular status poll is 100 ms. Allow four polls while the transport
// continuously reports not seeking; a seeking reply restarts this window.
const pausedSeekFallbackMs = 400;
// Long-GOP steps took about a second including WebView status delivery on macOS.
// Allow slower decoders and polling, but bound publication if mpv never settles.
const frameStepHardCapMs = 5_000;

export class MediaSession {
  path = $state('');
  hardware = $state(true);
  editCursorSeconds = $state(0);
  private latestPreview: {
    seconds: number;
    session: number;
    request: number;
  } | null = null;
  private previewFlight: Promise<number | null> | null = null;
  private previewing = $state(false);
  private step:
    | 'queued'
    | { previous: number | null; quietSince: number | null; deadline: number }
    | null = null;
  private awaitingFramePoll = $state(false);
  private value = $state.raw<MediaStatus>({ ...emptyStatus });
  private waiting = $state(false);
  private seek = $state.raw<{
    target: number;
    previous: number | null;
    session: number;
    followDisplayed: boolean;
    fallbackMatches?: boolean;
    rangeSeek: 'waiting' | 'seeking' | null;
  } | null>(null);
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private alive = true;
  private revision = 0;
  private waveformRevision: number | null = null;
  // Range replies can supersede a poll, but only point/command intents own revision.
  private rangeRevision = 0;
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
        if (!this.alive) return;
        const request = this.revision;
        const next = await this.send(
          { kind: 'retargetRun', start, end },
          session,
        );
        if (
          this.current(request) &&
          next.session === session &&
          this.loop.active(session) &&
          !this.waiting &&
          !this.previewing
        ) {
          ++this.rangeRevision;
          this.publish(next);
        }
      },
      (error) => {
        if (this.alive)
          failed(
            interfaceText().t('playback:rangeFailed', {
              detail: errorMessage(error),
            }),
          );
      },
    );
  }
  get status() {
    return this.value;
  }
  get playbackError() {
    const { error, openFailure } = this.value;
    if (!error) return '';
    // A failed replacement already has localized recovery guidance. Later
    // player events carry a native diagnostic, preserved on the status itself.
    return openFailure === 'cleared'
      ? error
      : interfaceText().t('playback:playerFailed');
  }
  get colorWarning() {
    const { loaded, videoColorWarning } = this.value;
    if (!loaded || !videoColorWarning) return '';
    const t = interfaceText().getFixedT(null, 'playback');
    switch (videoColorWarning) {
      case 'updateDriver':
      case 'useSdr':
        return t(videoColorWarning);
      case 'useSoftware':
        return t('useSoftware', {
          decoder: t('software'),
          diagnostics: t('diagnostics'),
        });
      default:
        return t('colorUnknown');
    }
  }
  get pending() {
    return this.waiting;
  }
  get settledPosition() {
    return this.value.loaded &&
      !this.pending &&
      !this.previewing &&
      !this.awaitingFramePoll &&
      !this.value.seeking &&
      this.seek === null
      ? this.value.positionSeconds
      : null;
  }
  // Point and transport requests advance this identity. Polls do not.
  get transportRevision() {
    return this.revision;
  }
  // A double-click reuses the first click. A failed preview can leave a
  // perfectly valid older paused frame, but that frame is not its result.
  get waveformPointCurrent() {
    return this.waveformRevision === this.revision;
  }
  get pausedCursorMs() {
    const seconds = this.settledPosition;
    return this.value.paused && seconds !== null
      ? Math.round(seconds * 1000)
      : null;
  }
  get displayedFrameSeconds() {
    return this.value.loaded &&
      this.value.paused &&
      !this.value.seeking &&
      !this.pending &&
      !this.previewing &&
      !this.awaitingFramePoll &&
      !this.seek
      ? this.value.displayedFrameSeconds
      : null;
  }
  get projectPosition() {
    return this.editCursorSeconds;
  }
  // Only one preview is in IPC. Repeated clicks replace the waiting target.
  // Transport/lifecycle commands drain the in-flight request before dispatch.
  async placePoint(
    seconds: number,
    source: 'waveform' | 'navigation' = 'navigation',
  ): Promise<boolean> {
    this.waveformRevision = null;
    if (!this.alive || !this.value.loaded || !Number.isFinite(seconds))
      return false;
    this.editCursorSeconds = seconds;
    this.step = null;
    if (this.waiting) return false;
    // A paused run keeps its own playhead. Only stopped clicks seek.
    const preview = this.value.runState === 'idle';
    const request = preview ? ++this.revision : this.revision;
    if (source === 'waveform') this.waveformRevision = request;
    if (!preview) return true;
    const previous = this.settledPosition;
    this.clearSeek();
    this.seek = {
      target: seconds,
      previous,
      session: this.value.session,
      followDisplayed: false,
      rangeSeek: 'waiting',
    };
    this.awaitingFramePoll = true;
    this.latestPreview = { seconds, session: this.value.session, request };
    if (!this.previewFlight) {
      this.previewing = true;
      this.previewFlight = this.drainPreviews();
    }
    // Callers may continue a cue/group operation only for their own point.
    return (await this.previewFlight) === request && this.current(request);
  }
  private async drainPreviews() {
    let accepted: number | null = null;
    try {
      while (this.latestPreview) {
        const { seconds, session, request } = this.latestPreview;
        this.latestPreview = null;
        try {
          const next = await this.send(
            { kind: 'previewPoint', seconds },
            session,
          );
          const current = this.current(request);
          // A queued step starts from the native position reached by this flight.
          // Only a current point may continue its own navigation after the drain.
          const feedsStep =
            this.alive &&
            this.step === 'queued' &&
            this.value.session === session;
          if (next.session === session && (current || feedsStep)) {
            this.publish({ ...next, displayedFrameSeconds: null });
            if (current) accepted = request;
          } else if (current) this.waveformRevision = null;
        } catch (error) {
          if (this.current(request)) {
            this.waveformRevision = null;
            this.clearSeek();
            this.awaitingFramePoll = false;
            this.failed(new DesktopFailure('pointFailed', error));
          }
        }
      }
    } finally {
      this.previewing = false;
      this.previewFlight = null;
    }
    return accepted;
  }
  get awaitingSeekPosition() {
    return this.seek !== null && !this.seek.followDisplayed;
  }
  allowFollowingCurrentPosition() {
    // Explicit Follow may select the displayed cue even while an edit or save
    // must still distinguish that stale frame from the requested position.
    if (this.seek) this.seek = { ...this.seek, followDisplayed: true };
  }
  private stopSeekTimer() {
    if (this.seekTimer !== null) clearTimeout(this.seekTimer);
    this.seekTimer = null;
  }
  private clearSeek() {
    this.stopSeekTimer();
    this.seek = null;
  }
  private publish(next: MediaStatus) {
    if (next.session !== this.value.session) {
      this.editCursorSeconds = 0;
      this.step = null;
    }
    // Natural completion can arrive on a poll before a retarget reply. Retire
    // the interval synchronously so the old reply cannot republish the run.
    if (next.runState === 'idle') this.loop.deactivate();
    this.value = next;
    if (this.awaitingFramePoll) return;
    this.adoptStep(next);
    const seek = this.seek;
    if (!seek) return;
    if (next.session !== seek.session || !next.loaded || !next.paused) {
      this.clearSeek();
      return;
    }
    // The bundled player withholds actual VO PTS throughout a deferred seek.
    // When available this sample handles variable frame durations directly.
    if (!next.seeking && next.displayedFrameSeconds != null) {
      this.clearSeek();
      return;
    }
    const position = next.positionSeconds;
    if (next.seeking || position === null) {
      seek.fallbackMatches = false;
      if (next.seeking && seek.rangeSeek === 'waiting')
        seek.rangeSeek = 'seeking';
      this.stopSeekTimer();
      return;
    }
    const rate = next.nominalFrameRate;
    const frame = rate && Number.isFinite(rate) && rate > 0 ? 1 / rate : 1 / 24;
    // Matroska's millisecond time base can round a frame start up by 0.5 ms.
    const rounding = 0.0005;
    const coversTarget =
      position <= seek.target + rounding && seek.target < position + frame;
    // mpv can land on the next frame at an exact seek (e.g. 10.020833
    // requests a 10.042 PTS). An unrelated changed value may be the first
    // seek’s old displayed frame when a second seek overlaps it.
    const landedOnNextFrame =
      seek.previous !== null &&
      (position !== seek.previous || seek.rangeSeek === 'seeking') &&
      position > seek.target &&
      position <= seek.target + frame + rounding;
    const duration = next.durationSeconds;
    // Container duration may include an audio tail beyond the last video PTS.
    const atEnd =
      duration !== null &&
      seek.target >= duration &&
      position >= duration - 2 * frame - rounding;
    // Clearing a range can acknowledge a sub-frame seek at the previous PTS
    // before decoding starts. A seeking → idle transition confirms a repeated
    // frame near the target. A missed transition uses the shared idle deadline.
    const echoedRangeFrame =
      seek.rangeSeek === 'waiting' &&
      (seek.previous === null || position === seek.previous) &&
      position !== seek.target;
    seek.fallbackMatches = coversTarget || landedOnNextFrame || atEnd;
    if (!echoedRangeFrame && seek.fallbackMatches) {
      this.clearSeek();
    } else {
      this.seekTimer ??= setTimeout(() => {
        // Release ordinary playback even when a decoder keeps echoing an
        // unrelated frame. Do not let it authorize an unreviewed edit.
        if (!this.seek?.fallbackMatches) this.waveformRevision = null;
        this.clearSeek();
      }, pausedSeekFallbackMs);
    }
  }
  private adoptStep(next: MediaStatus) {
    const step = this.step;
    if (!step || step === 'queued') return;
    const now = performance.now();
    if (next.seeking || !next.paused) {
      step.quietSince = null;
    } else {
      const clockFallback =
        !next.framePreviewAvailable || next.videoStream === null;
      const time =
        next.displayedFrameSeconds ??
        (clockFallback && next.positionSeconds !== step.previous
          ? next.positionSeconds
          : null);
      if (time !== null) {
        this.editCursorSeconds = time;
        this.step = null;
        return;
      }
      step.quietSince ??= now;
    }
    if (
      now >= step.deadline ||
      (step.quietSince !== null &&
        now - step.quietSince >= pausedSeekFallbackMs)
    ) {
      this.step = null;
    }
  }
  private current(request: number) {
    return this.alive && request === this.revision;
  }

  async command(
    action: MediaAction,
    discard: MarkerDiscard | null = null,
  ): Promise<boolean> {
    if (!this.alive) return false;
    const request = ++this.revision;
    this.latestPreview = null;
    this.awaitingFramePoll = action.kind === 'step';
    this.step = action.kind === 'step' ? 'queued' : null;
    const rangeTarget =
      action.kind === 'clearPlaySelection' ? action.seek : null;
    const target = action.kind === 'seek' ? action.seconds : rangeTarget;
    if (target !== null) {
      this.editCursorSeconds = target;
      this.stopSeekTimer();
      this.seek = {
        target,
        previous: this.settledPosition,
        session: this.value.session,
        followDisplayed: false,
        rangeSeek: rangeTarget === null ? null : 'waiting',
      };
    } else if (action.kind === 'open' || action.kind === 'close') {
      this.clearSeek();
    }
    this.waiting = true;
    try {
      if (this.previewFlight) await this.previewFlight;
      if (!this.current(request)) return false;
      if (['close', 'stopRun', 'startRun', 'clearLoop'].includes(action.kind))
        await this.loop.stop();
      else await this.loop.flush();
      if (!this.current(request)) return false;
      if (this.step === 'queued') {
        this.step = {
          previous: this.value.positionSeconds,
          quietSince: null,
          deadline: performance.now() + frameStepHardCapMs,
        };
      }
      if (discard && this.value.session !== discard.session)
        throw new Error(interfaceText().t('playback:discardChanged'));
      let next: MediaStatus;
      try {
        next = await this.send(
          action,
          this.value.session,
          discard?.revision ?? null,
        );
      } catch (error) {
        throw commandFailure(action, error);
      }
      if (!this.current(request)) return false;
      if (next.openFailure === 'superseded') return false;
      if (next.openFailure === 'previousSurvived')
        throw new Error(
          openFailureText(
            next,
            action.kind === 'open' ? action.path : '',
            this.value.loaded,
          ),
        );
      if (action.kind === 'open') {
        await this.loop.stop();
        if (!this.current(request)) return false;
      }
      if (next.openFailure === 'cleared') {
        const error = openFailureText(
          next,
          action.kind === 'open' ? action.path : '',
          this.value.loaded,
        );
        this.publish({ ...next, error });
        this.path = '';
        throw new ClearedMediaError(error);
      }
      this.publish(
        action.kind === 'step' || action.kind === 'seek'
          ? { ...next, displayedFrameSeconds: null }
          : next,
      );
      if (
        next.runState !== 'idle' &&
        (action.kind === 'loop' ||
          (action.kind === 'startRun' && action.end !== null))
      )
        this.loop.activate(next.session);
      return true;
    } catch (error) {
      if (this.current(request)) {
        this.step = null;
        this.awaitingFramePoll = false;
        if (target !== null) this.clearSeek();
        throw error;
      }
      return false;
    } finally {
      if (this.current(request)) this.waiting = false;
    }
  }
  async poll() {
    if (!this.alive || this.polling || this.waiting || this.previewing) return;
    this.polling = true;
    const rangeRevision = this.rangeRevision;
    const request = this.revision;
    try {
      const next = await this.send({ kind: 'status' }, this.value.session);
      if (
        this.current(request) &&
        rangeRevision === this.rangeRevision &&
        (this.step !== null ||
          this.awaitingFramePoll ||
          !sameStatus(this.value, next))
      ) {
        this.awaitingFramePoll = false;
        this.publish(next);
      }
    } catch (error) {
      if (this.current(request))
        this.failed(new DesktopFailure('playbackStatusFailed', error));
    } finally {
      this.polling = false;
    }
  }
  startPolling() {
    if (!this.alive || this.timer !== null) return;
    this.timer = setInterval(() => void this.poll(), 100);
    return this.poll();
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
        throw new Error(interfaceText().t('playback:timedOut'));
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
    if (!this.alive || this.value.session !== session)
      throw new Error(interfaceText().t('playback:changed'));
    if (this.value.error) {
      const detail = this.value.error;
      throw new Error(
        this.value.openFailure === 'cleared'
          ? detail
          : interfaceText().t('playback:openFailed', { detail }),
      );
    }
  }
  async teletext(session: number, preview: TeletextPreview | null) {
    if (!this.alive || this.value.session !== session) return;
    // Never adopt a track reply as a transport update; a newer seek may
    // already be in progress. The normal poll publishes preview diagnostics.
    await this.send({ kind: 'teletext', preview }, session);
  }
  async occlude(occluded: boolean) {
    if (!this.alive || !this.value.available || !this.value.surfaceAboveWebview)
      return;
    try {
      await this.send({ kind: 'occlude', occluded }, this.value.session);
    } catch (error) {
      throw new DesktopFailure(
        occluded ? 'hideVideoFailed' : 'restoreVideoFailed',
        error,
      );
    }
  }
  async layout(action: Extract<MediaAction, { kind: 'layout' }>) {
    if (!this.alive) return;
    try {
      await this.send(action, this.value.session);
    } catch (error) {
      throw new DesktopFailure('videoLayoutFailed', error);
    }
  }
  dispose() {
    this.alive = false;
    this.latestPreview = null;
    this.clearSeek();
    ++this.revision;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    void this.loop.stop();
  }
}
