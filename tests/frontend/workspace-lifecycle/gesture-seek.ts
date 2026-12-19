import { DirectGesture } from '../../../src/lib/authoring/direct-gesture.svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import { emptyStatus, type MediaStatus } from '../../../src/lib/client';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { MediaSession } from '../../../src/lib/media/media-session.svelte';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
import { pluginReview, styledDocument } from '../ipc-contract-samples';

export async function gestureSeek() {
  const status: MediaStatus = {
    ...emptyStatus,
    loaded: true,
    session: 1,
    paused: true,
    positionSeconds: 9,
    nominalFrameRate: 24,
  };
  const workspace = new Workspace();
  workspace.ready = true;
  let respond: ((position?: number) => void) | undefined;
  let previews = 0;
  const media = new MediaSession(
    (error) => (workspace.error = String(error)),
    async (action) => {
      if (action.kind === 'previewPoint') {
        ++previews;
        status.positionSeconds =
          previews === 1
            ? await new Promise<number>((resolve, reject) => {
                respond = (position) =>
                  position === undefined
                    ? reject(new Error('Seek failed'))
                    : resolve(position);
              })
            : 1; // frame covering a retry at 1.02s
      }
      if (action.kind === 'seek') status.positionSeconds = action.seconds;
      return { ...status };
    },
  );
  await media.poll();
  const doc = new DocumentSession({
    chooseFile: async () => null,
    resyncAccept: async () => styledDocument,
    documentAction: async () => structuredClone(styledDocument),
  });
  await doc.command({ kind: 'status' });
  const list = new PluginList();
  const hook = 'OnRangeStartDblClick';
  const entry = 'general/general_plugin.js';
  list.current.path = '/test/' + entry;
  list.current.trust = {
    root: '/test',
    entry,
    fingerprint: pluginReview.fingerprint,
  };
  list.current.gestures = { [hook]: 'direct' };
  const cursors: (number | null)[] = [];
  const direct = new DirectGesture(
    workspace,
    doc,
    list,
    () => ({
      session: media.status.session,
      quality: 'profile',
      playhead: media.pausedCursorMs,
      cursor: media.editCursorSeconds,
      paused: media.status.paused,
      transport: media.transportRevision,
      pointCurrent: media.waveformPointCurrent,
    }),
    {
      pluginStart: async (_session, _snapshot, _path, input) => {
        cursors.push(input.cursorMs);
        return pluginReview.id;
      },
      pluginView: async () => ({
        ...structuredClone(pluginReview),
        general: {
          actions: { [hook]: 'Adjust start' },
          suggestions: {},
          status: '',
          columns: [],
          grid: [],
          widths: [],
          cueIndex: 1,
        },
        changesTotal: 0,
      }),
      pluginCancel: async () => {},
    },
  );
  return {
    media,
    apply: () => direct.apply(list.handler(hook)!),
    respond: (position?: number) => respond!(position),
    async pause() {
      status.runState = 'paused';
      await media.poll();
    },
    observed: () => ({ cursors, previews, error: workspace.error }),
  };
}
