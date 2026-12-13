/* global VSSCore */
globalThis.TrimLines = {
  onExecute() {
    for (
      let cue = VSSCore.GetFirstSelected();
      cue;
      cue = VSSCore.GetNextSelected(cue)
    ) {
      cue.Text = cue.Text.replace(/[ \t]+$/gm, '');
    }
  },
};
VSSCore.RegisterJavascriptAction('TrimLines', 'Trim selected lines', '');
