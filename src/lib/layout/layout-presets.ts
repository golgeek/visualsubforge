import { defaultColumns } from '../cues/cue-columns.ts';
import type {
  visualsubforge_preferences_layout_LayoutPreferences as LayoutPreferences,
  visualsubforge_preferences_layout_PaneSizes as PaneSizes,
  visualsubforge_preferences_layout_Preset as Preset,
} from '../generated/ipc';

export type LayoutPreset = Preset;
export type LayoutSlot = 'preview' | 'transport' | 'cues' | 'editor';
export interface LayoutDescription {
  action: `layout${Capitalize<LayoutPreset>}`;
  rows: readonly LayoutSlot[];
  dock: 'review' | 'translation' | null;
  defaults: PaneSizes;
}
const timing = {
  topResized: false,
  topPct: 35,
  editorPct: 16,
  wavePct: 65,
  columns: defaultColumns(),
};
export const layoutPresets: Record<LayoutPreset, LayoutDescription> = {
  timing: {
    action: 'layoutTiming',
    rows: ['preview', 'transport', 'cues', 'editor'],
    dock: null,
    defaults: timing,
  },
  editorAbove: {
    action: 'layoutEditorAbove',
    rows: ['preview', 'transport', 'editor', 'cues'],
    dock: null,
    defaults: timing,
  },
  review: {
    action: 'layoutReview',
    rows: ['preview', 'transport', 'cues', 'editor'],
    dock: 'review',
    defaults: timing,
  },
  translation: {
    action: 'layoutTranslation',
    rows: ['preview', 'transport', 'cues', 'editor'],
    dock: 'translation',
    defaults: {
      ...timing,
      columns: { ...defaultColumns(), density: 'comfortable' },
    },
  },
  bigPicture: {
    action: 'layoutBigPicture',
    rows: ['preview', 'transport', 'cues', 'editor'],
    dock: null,
    defaults: {
      topResized: false,
      topPct: 50,
      editorPct: 16,
      wavePct: 35,
      columns: defaultColumns(),
    },
  },
};
export function defaultLayout(): LayoutPreferences {
  return {
    active: 'timing',
    timing: structuredClone(layoutPresets.timing.defaults),
    editorAbove: structuredClone(layoutPresets.editorAbove.defaults),
    review: structuredClone(layoutPresets.review.defaults),
    translation: structuredClone(layoutPresets.translation.defaults),
    bigPicture: structuredClone(layoutPresets.bigPicture.defaults),
  };
}
