import { emptyStatus } from '../../../src/lib/client';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { MediaSession } from '../../../src/lib/media/media-session.svelte';
import { SceneMarkers } from '../../../src/lib/timeline/scene-markers.svelte';
import { errorMessage } from '../../../src/lib/ui/error-message';

export async function mediaRace() {
  const errors: string[] = [];
  const state = { ...emptyStatus, session: 2, loaded: true, available: true };
  const media = new MediaSession(
    (error) => errors.push(errorMessage(error)),
    async (action) => {
      if (action.kind === 'retargetRun') throw new Error('EIO');
      if (action.kind !== 'status') throw new Error('Unexpected dispatch');
      return state;
    },
  );
  const doc = new DocumentSession();
  const markers = new SceneMarkers(media, doc);
  try {
    await media.poll();
    const refresh = markers.refresh(true);
    // Simulate the player switching sessions before the marker reply arrives.
    state.session = 3;
    for (const attempt of [
      () => refresh,
      () =>
        markers.edit(
          {
            session: 2,
            stream: null,
            revision: 0,
            anchorMs: 0,
            atUs: 0,
            toleranceUs: 0,
            measured: false,
            snapMs: 0,
            remove: null,
          },
          'add',
        ),
      () => media.command({ kind: 'close' }, { session: 2, revision: 1 }),
      () => media.waitUntilLoaded(2),
      () => {
        state.loaded = false;
        return media.waitUntilLoaded(3, 0);
      },
      () => {
        state.error = 'libmpv • Épisode 東京';
        return media.waitUntilLoaded(3);
      },
    ]) {
      try {
        await attempt();
      } catch (e) {
        errors.push(errorMessage(e));
      }
    }
    media.loop.activate(3);
    media.loop.update(3, [1, 2]);
    await media.loop.flush();
    return { errors, markers: markers.status };
  } finally {
    media.dispose();
    doc.dispose();
  }
}
