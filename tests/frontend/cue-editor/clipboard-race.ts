import { CueClipboard } from '../../../src/lib/cues/cue-clipboard-session';
import { emptyDocument, emptyStatus } from '../../../src/lib/client';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';

export async function clipboardRace(
  change: 'generation' | 'revision' | 'session',
) {
  const workspace = new Workspace();
  let flushes = 0;
  let afterCapture = false;
  let doc = {
    ...emptyDocument,
    loaded: true,
    format: { name: 'srt', styles: [], scriptInfo: [], timeStepMs: 1 },
    generation: 1,
    revision: 0,
  };
  const media = { ...emptyStatus, session: 1 };
  const unused = () => {
    throw new Error('Unexpected paste or navigation');
  };
  const owner = new CueClipboard(
    workspace,
    {
      get snapshot() {
        return doc;
      },
      get selectedIds() {
        if (flushes && !afterCapture) {
          afterCapture = true;
          queueMicrotask(() => {
            if (change === 'session') media.session++;
            else doc = { ...doc, [change]: doc[change] + 1 };
          });
        }
        return new Set([1]);
      },
      command: unused,
      pasteCues: unused,
    },
    { status: media, pending: false },
    {
      flush: async () => {
        flushes++;
        return true;
      },
      composing: false,
    },
    {
      focusDraftField: unused,
      suspendFollowing: unused,
      revealSelection: unused,
    },
  );
  await Promise.all([owner.run('copyCues'), owner.run('copyCues')]);
  return { message: workspace.error, flushes, afterCapture };
}
