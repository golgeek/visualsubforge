import type { i18n } from 'i18next';
import type { FileChoice } from '../client';
import type { catalogs } from './catalogs.ts';

type Filter = Extract<keyof typeof catalogs.en.fileDialogs, `filter${string}`>;

// Captions only. Rust chooses the patterns and supplies the suggested filename.
export const fileFilters = {
  workspace: null,
  extractSubtitles: null,
  videoFonts: null,
  media: null,
  subtitles: 'filterSubtitles',
  font: 'filterFont',
  plugin: 'filterPlugin',
  pluginFolder: null,
  saveSubtitles: 'filterSaveSubtitles',
  reviewOriginal: 'filterSubtitles',
  reviewRevised: 'filterSubtitles',
  reviewPackage: 'filterReview',
  saveReviewPackage: 'filterSaveReview',
  comparisonReport: 'filterReport',
  exportSrt: 'filterConverted',
  exportAss: 'filterConverted',
  exportSsa: 'filterConverted',
  project: 'filterProject',
  legacyProject: 'filterLegacy',
  saveProject: 'filterProject',
  projectFolder: null,
  timingPreset: 'filterTiming',
  saveTimingPreset: 'filterSaveTiming',
  qualityPreset: 'filterQuality',
  saveQualityPreset: 'filterQuality',
} as const satisfies Record<FileChoice, Filter | null>;

export function fileDialogLabels(kind: FileChoice, text: i18n) {
  const t = text.getFixedT(null, 'fileDialogs');
  const filter = fileFilters[kind];
  const title =
    kind === 'exportSrt' || kind === 'exportAss' || kind === 'exportSsa'
      ? t('exportConverted')
      : t(kind);
  return { title, filter: filter ? t(filter) : '' };
}
