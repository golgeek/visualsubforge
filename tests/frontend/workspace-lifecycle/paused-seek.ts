import {
  emptyStatus,
  type MediaStatus,
  type MediaAction,
} from '../../../src/lib/client';
import { MediaSession } from '../../../src/lib/media/media-session.svelte';

// Use the real owner with a controllable native status and Playwright's clock.
export async function pausedSeek() {
  let reply: MediaStatus = {
    ...emptyStatus,
    loaded: true,
    paused: true,
    session: 1,
    durationSeconds: 888.032,
    nominalFrameRate: 24,
    positionSeconds: 9,
  };
  const media = new MediaSession(
    () => {},
    async () => reply,
  );
  await media.poll();
  return {
    media,
    async poll(update: Partial<MediaStatus>) {
      reply = { ...reply, ...update };
      await media.poll();
    },
    seek(seconds: number, response?: Partial<MediaStatus>) {
      if (response) reply = { ...reply, ...response };
      return media.command({ kind: 'seek', seconds });
    },
  };
}

export async function pointPreview() {
  const reply = {
    ...emptyStatus,
    session: 3,
    loaded: true,
    paused: true,
    positionSeconds: 0,
    displayedFrameSeconds: 0 as number | null,
  };
  let resume: (() => void) | undefined;
  const actions: MediaAction[] = [];
  const media = new MediaSession(
    () => {},
    async (action) => {
      actions.push(action);
      if (action.kind === 'previewPoint') {
        if (!resume)
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
        // Command ACK precedes presentation. A later sample supplies actual PTS.
        reply.positionSeconds = action.seconds;
        reply.displayedFrameSeconds = null;
      }
      if (action.kind === 'startRun') {
        reply.runState = 'running';
        reply.paused = false;
        reply.positionSeconds = action.start;
      }
      return { ...reply };
    },
  );
  await media.poll();
  return {
    media,
    actions,
    release() {
      resume?.();
    },
    async poll(update: Partial<MediaStatus>) {
      Object.assign(reply, update);
      await media.poll();
    },
  };
}
