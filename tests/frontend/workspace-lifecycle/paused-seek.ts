import { emptyStatus, type MediaStatus } from '../../../src/lib/client';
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
