/* global VSSCore */
// ES3 for the Windows host. Probe each line separately, including fallback.
var VSSPlugin = {
  Name: 'Width observations',
  Description: 'Report stripped line widths in pixels at 18 pt bold.',
  Color: 0x336699,
  Message: 'Arial / missing font',
  HasError: function (cue) {
    if (this !== VSSPlugin) throw new Error('Unexpected checker receiver');
    var lines = cue.StrippedText.split('\r\n');
    var results = [];
    for (var i = 0; i < lines.length; i++) {
      var measurement =
        VSSCore.MeasureStringWidth('Arial', 18, true, lines[i]) +
        '/' +
        VSSCore.MeasureStringWidth('VSF Absent Font', 18, true, lines[i]);
      results.push(measurement);
    }
    return results.join(',');
  },
};
