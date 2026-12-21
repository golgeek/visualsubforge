/* global VSSCore, VSF, SetStatusBarText */
// Preserve the legacy callbacks and syntax. VSF-only metadata is optional.
var VSSPlugin = {};
VSSPlugin.OnSelectedSubtitle = function () {
  var count = VSSCore.GetSelectedCount();
  SetStatusBarText('Selected cues: ' + count);
  if (typeof VSF !== 'undefined' && typeof VSF.statusMessage === 'function')
    VSF.statusMessage('selected', { count: count });
};
VSSPlugin.GetExtraColumnsCount = function () {
  return 1;
};
// Historical VSS queries the core columns as well as the plugin column.
VSSPlugin.HasColumnCustomText = function (index) {
  return index === VSSCore.LAST_CORE_COL_IDX + 1;
};
VSSPlugin.GetColumnTitle = function (index) {
  if (!VSSPlugin.HasColumnCustomText(index)) return '';
  if (typeof VSF !== 'undefined' && typeof VSF.columnId === 'function')
    VSF.columnId('duration');
  return 'Duration (ms)';
};
VSSPlugin.GetColumnText = function (index, cue) {
  if (!VSSPlugin.HasColumnCustomText(index)) return '';
  return String(cue.Stop - cue.Start);
};

var TrimLines = {};
TrimLines.onExecute = function () {
  var cue = VSSCore.GetFirstSelected();
  while (cue) {
    cue.Text = cue.Text.replace(/[ \t]+$/gm, '');
    cue = VSSCore.GetNextSelected(cue);
  }
};
VSSCore.RegisterJavascriptAction('TrimLines', 'Trim selected lines', '');
