/* global VSSCore, SetStatusBarText, LoadScript */
// Select one or more cues, run a check, then preview the action.
globalThis.VSSPlugin = {
  OnSelectedSubtitle() {
    SetStatusBarText('Selected cues: ' + VSSCore.GetSelectedCount());
  },
  GetExtraColumnsCount() {
    return 1;
  },
  GetColumnTitle() {
    return 'Duration (ms)';
  },
  GetColumnText(index, cue) {
    return cue.Stop - cue.Start;
  },
};
LoadScript('action_*.js');
