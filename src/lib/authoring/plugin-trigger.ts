import type { DocumentSession } from '../document/document-session.svelte';
import type { PluginAction } from './plugin-actions';

export type PluginTrigger = {
  action: PluginAction;
  current: (afterDraft?: boolean) => boolean;
};

// Video occlusion and a cancelling live check can delay the first invocation.
// Pin the user's target before either wait, then let PluginSession own the job.
export function pluginTrigger(
  action: PluginAction,
  doc: DocumentSession,
  context: () => {
    session: number;
    playhead: number | null;
    quality: string;
  } | null,
): PluginTrigger {
  const { snapshot, selected, selectedIds } = doc;
  const before = context();
  return {
    action,
    current(afterDraft = false) {
      const now = context();
      if (
        !before ||
        !now ||
        doc.selected !== selected ||
        now.session !== before.session ||
        now.playhead !== before.playhead ||
        now.quality !== before.quality
      )
        return false;
      if (!afterDraft)
        return doc.snapshot === snapshot && doc.selectedIds === selectedIds;
      // A successful explicit draft commit replaces both snapshot and set.
      if (
        doc.snapshot.generation !== snapshot.generation ||
        doc.selectedIds.size !== selectedIds.size
      )
        return false;
      for (const id of selectedIds) if (!doc.selectedIds.has(id)) return false;
      return true;
    },
  };
}
