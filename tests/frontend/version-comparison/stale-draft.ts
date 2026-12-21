import { emptyDocument } from '../../../src/lib/client';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { errorMessage } from '../../../src/lib/ui/error-message';

export async function staleDraft() {
  const current = {
    ...emptyDocument,
    loaded: true,
    generation: 1,
    revision: 2,
    cues: [{ id: 1, startMs: 0, endMs: 1000, text: 'Accepted' }],
  };
  const unused = () => {
    throw new Error('Unexpected request');
  };
  const session = new DocumentSession({
    chooseFile: unused,
    resyncAccept: unused,
    documentAction: async (action) =>
      action.kind === 'status' ? current : unused(),
  });
  const before = session.snapshot;
  const key = {
    generation: before.generation,
    revision: before.revision,
    epoch: 0,
  };
  const errors: string[] = [];
  try {
    await session.command({ kind: 'status' });
    session.select(1);
    session.text = 'Édition en cours';
    for (const attempt of [
      () => session.fitCueEnd(before, 1, 1, null),
      () =>
        session.changeReview({ kind: 'detach', key, discard: true }, before),
      () => session.changeTranslation({ kind: 'detach', key }, before),
      () => session.acceptExtraction(1, before),
      () => session.acceptCueFixes(1, current),
    ]) {
      try {
        await attempt();
      } catch (error) {
        errors.push(errorMessage(error));
      }
    }
    return {
      errors,
      dirty: session.dirty,
      text: session.text,
      original: session.snapshot === current,
      selected: session.selected,
    };
  } finally {
    session.dispose();
  }
}
