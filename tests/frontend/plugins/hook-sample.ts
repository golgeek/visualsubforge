import { pluginReview } from '../ipc-contract-samples';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';

// A third-party ID deliberately shares the caption of a reserved hook.
export const hookSample = {
  ...pluginReview,
  name: 'Été & Tools',
  general: {
    actions: {
      OnSplitSubtitle: 'Split cue at paused cursor',
      OnRangeStartDblClick: 'Adjust selection start',
      OnRangeStopDblClick: 'Adjust selection end',
      OnSubtitleModification: 'Run subtitle modification hook',
      CustomStart: 'Adjust selection start',
    },
    suggestions: {},
    status: 'Selected cues: 1',
    columns: [],
    grid: [],
    widths: [],
    cueIndex: 1,
  },
};
export function hookList() {
  const list = new PluginList();
  list.choose(hookSample.path, false);
  list.current.shortcuts = { OnRangeStartDblClick: 'F8' };
  list.register(list.current, hookSample);
  return list;
}
