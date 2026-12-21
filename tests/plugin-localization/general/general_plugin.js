/* global VSSCore, VSF, SetStatusBarText */
// Keep legacy syntax and the original status path. Optional metadata is
// independent of the value supplied to the original host.
var VSSPlugin = {
  OnSelectedSubtitle: function () {
    var count = VSSCore.GetSelectedCount();
    SetStatusBarText('Selected cues: ' + count);
    if (typeof VSF !== 'undefined' && typeof VSF.statusMessage === 'function')
      VSF.statusMessage('selected', { count: count });
  },
  GetExtraColumnsCount: function () {
    return 1;
  },
  GetColumnTitle: function () {
    if (typeof VSF !== 'undefined' && typeof VSF.columnId === 'function')
      VSF.columnId('duration');
    return 'Duration (ms)';
  },
  GetColumnText: function (index, cue) {
    return cue.Stop - cue.Start;
  },
};
void VSSPlugin;
