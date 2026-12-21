import { clamp } from '../timeline/timeline.ts';
import { layoutPresets, type LayoutPreset } from './layout-presets.ts';

export interface PaneLayoutInput {
  workspaceHeight: number;
  topPct: number;
  editorPct: number;
  preset?: LayoutPreset;
  showQualityMetrics: boolean;
  hasCue: boolean;
  editorBarHeight: number;
  editorFooterHeight: number;
  qualityReadoutHeight: number;
  transportHeight: number;
  waveToolbarHeight: number;
}

// CSS pixels. Reserve controls, two text lines and slot minima before applying
// user ratios. Two six-pixel splitters and sixteen pixels of padding are fixed.
export function paneLayout(input: PaneLayoutInput) {
  const editorMinimum = Math.max(
    132,
    input.editorBarHeight +
      input.editorFooterHeight +
      64 +
      12 +
      // The issue strip stays visible when optional numeric metrics are off.
      (input.qualityReadoutHeight > 0 ? input.qualityReadoutHeight + 6 : 0),
  );
  const tableMinimum = 160;
  const transportPixels = Math.max(38, input.transportHeight);
  // Keep the overview (20), timing ruler (20), two lines of status (38)
  // and cue labels (34) clear even when the toolbar needs multiple rows.
  const previewMinimum =
    input.waveToolbarHeight > 0 ? input.waveToolbarHeight + 112 : 100;
  const minimum =
    previewMinimum + tableMinimum + editorMinimum + transportPixels + 12;
  const paneHeight = Math.max(minimum, input.workspaceHeight - 16);
  const topPixels = clamp(
    (paneHeight * input.topPct) / 100,
    previewMinimum,
    paneHeight - tableMinimum - transportPixels - 12 - editorMinimum,
  );
  const editorPixels = clamp(
    (paneHeight * input.editorPct) / 100,
    editorMinimum,
    paneHeight - topPixels - tableMinimum - transportPixels - 12,
  );
  const tablePixels =
    paneHeight - topPixels - editorPixels - transportPixels - 12;
  const slots = {
    preview: { minimum: previewMinimum, pixels: topPixels },
    transport: { minimum: transportPixels, pixels: transportPixels },
    cues: { minimum: tableMinimum, pixels: tablePixels },
    editor: { minimum: editorMinimum, pixels: editorPixels },
  };
  const rows = layoutPresets[input.preset ?? 'timing'].rows.map((slot) => ({
    slot,
    ...slots[slot],
  }));
  return {
    editorMinimum,
    previewMinimum,
    tableMinimum,
    paneHeight,
    topPixels,
    editorPixels,
    transportPixels,
    tablePixels,
    minimum,
    rows,
  };
}
