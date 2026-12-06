// Browser IPC fixture. These state transitions let the real UI issue commands
// against a controlled clock. They do not decode frames, present or play audio.
import type { MediaAction, MediaStatus } from '../../src/lib/client';

type StartRun = Extract<MediaAction, { kind: 'startRun' }>;
const runs = new WeakMap<MediaStatus, StartRun>();
function bounds(start: number, end: number, audition: StartRun['audition']) {
  return [
    audition === 'end' ? Math.max(start, end - 0.5) : start,
    audition === 'start' ? Math.min(end, start + 0.5) : end,
  ] as const;
}
export function modelPlayback(
  media: MediaStatus,
  action: MediaAction,
  frames?: readonly number[],
) {
  switch (action.kind) {
    case 'startRun':
      runs.set(media, action);
      media.paused = false;
      media.loopActive = action.looping;
      media.runState = 'running';
      media.positionSeconds =
        action.audition === 'end' && action.end !== null
          ? Math.max(action.start, action.end - 0.5)
          : action.start;
      break;
    case 'retargetRun': {
      const run = runs.get(media);
      if (!run || run.end === null || media.runState === 'idle') break;
      const [start, end] = bounds(action.start, action.end, run.audition);
      const previous = bounds(run.start, run.end, run.audition);
      if (start === previous[0] && end === previous[1]) break;
      runs.set(media, { ...run, start: action.start, end: action.end });
      if (
        media.positionSeconds !== null &&
        start <= media.positionSeconds &&
        media.positionSeconds < end
      )
        break;
      if (media.loopActive) media.positionSeconds = start;
      else {
        media.paused = true;
        media.runState = 'idle';
        runs.delete(media);
      }
      break;
    }
    case 'pause':
      media.paused = action.paused;
      media.runState = action.paused ? 'paused' : 'running';
      break;
    case 'stopRun':
      runs.delete(media);
      media.paused = true;
      media.loopActive = false;
      media.runState = 'idle';
      break;
    case 'clearLoop':
      media.loopActive = false;
      break;
    case 'previewPoint':
      if (media.runState === 'idle') {
        const frame = frames?.filter((pts) => pts <= action.seconds).at(-1);
        media.positionSeconds = frame ?? action.seconds;
        media.displayedFrameSeconds = frame ?? null;
      }
      break;
  }
}
