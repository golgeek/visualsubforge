// Browser IPC fixture. These state transitions let the real UI issue commands
// against a controlled clock. They do not decode frames, present or play audio.
import type { MediaAction, MediaStatus } from '../../src/lib/client';

export function modelPlayback(media: MediaStatus, action: MediaAction, frames?: readonly number[]) {
  switch (action.kind) {
    case 'startRun':
      media.paused = false;
      media.loopActive = action.looping;
      media.runState = 'running';
      media.positionSeconds =
        action.audition === 'end' && action.end !== null
          ? Math.max(action.start, action.end - 0.5)
          : action.start;
      break;
    case 'pause':
      media.paused = action.paused;
      media.runState = action.paused ? 'paused' : 'running';
      break;
    case 'stopRun':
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
