import { CueClipboard } from '../../../src/lib/cues/cue-clipboard-session';
import { emptyDocument, emptyStatus } from '../../../src/lib/client';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';

export async function clipboardRace(
  change: 'generation' | 'revision' | 'session' | 'selection',
) {
  const workspace = new Workspace();
  let selected = 1;
  let flushes = 0;
  let afterCapture = false;
  let doc = {
    ...emptyDocument,
    loaded: true,
    format: null,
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
        if (flushes && !afterCapture) {
          afterCapture = true;
          queueMicrotask(() => {
            if (change === 'selection') selected = 2;
            else if (change === 'session') media.session++;
            else doc = { ...doc, [change]: doc[change] + 1 };
          });
        }
        return doc;
      },
      get selectedIds() {
        return new Set([selected]);
      },
      dirty: false,
      command: unused,
      pasteCues: unused,
    },
    { status: media, settledPosition: null },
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
