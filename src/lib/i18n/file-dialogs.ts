import type { i18n } from 'i18next';
import { DiagnosticError } from '../ui/error-message.ts';
import type { visualsubforge_desktop_FileDialogFailure as Failure } from '../generated/ipc';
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
  reviewScenes: 'filterScenes',
  reviewOriginal: 'filterSubtitles',
  reviewRevised: 'filterSubtitles',
  translationMemory: 'filterMemory',
  createTranslationMemory: 'filterMemory',
  reviewPackage: 'filterReview',
  saveReviewPackage: 'filterSaveReview',
  comparisonReport: 'filterReport',
  stlReport: 'filterStlReport',
  exportSrt: 'filterConverted',
  exportAss: 'filterConverted',
  exportSsa: 'filterConverted',
  exportStl: 'filterConverted',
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
    kind === 'exportSrt' ||
    kind === 'exportAss' ||
    kind === 'exportSsa' ||
    kind === 'exportStl'
      ? t('exportConverted')
      : t(kind);
  return { title, filter: filter ? t(filter) : '' };
}

/** Keep native diagnostics separate from the localized message for the status bar. */
export class FileDialogError extends DiagnosticError {
  constructor(cause: unknown, text: i18n) {
    const kind =
      cause && typeof cause === 'object' && 'kind' in cause ? cause.kind : null;
    const reasons = {
      unavailable: true,
      portal: true,
      incomplete: true,
      invalidSelection: true,
    } satisfies Record<Failure['kind'], true>;
    const key =
      typeof kind === 'string' && Object.hasOwn(reasons, kind)
        ? (kind as Failure['kind'])
        : 'unavailable';
    super(text.t(key, { ns: 'fileDialogs' }), cause);
  }

  // Some dialog owners also render rejected commands through String(error).
  override toString() {
    return this.message;
  }
}
