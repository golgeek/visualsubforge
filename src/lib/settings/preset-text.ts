import type { i18n } from 'i18next';
import type {
  visualsubforge_timing_preset_Imported as Imported,
  visualsubforge_timing_preset_PresetFailure as Failure,
} from '../generated/ipc';
import { diagnosticDetail } from '../ui/error-message.ts';

export function timingImportText({ preset, legacy }: Imported, text: i18n) {
  const t = text.getFixedT(null, 'settings');
  const name = preset.name;
  if (!legacy) return t('imported', { name });
  const number = new Intl.NumberFormat(text.language);
  return t('legacyTiming', {
    name,
    mapped: number.format(legacy.mapped),
    ignored: number.format(legacy.ignored),
  });
}

export function presetFailureText(
  cause: unknown,
  text: i18n,
  importing: boolean,
) {
  const t = text.getFixedT(null, 'settings');
  const failure = cause as Partial<Failure> | null;
  const detail = diagnosticDetail(cause);
  switch (failure?.kind) {
    case 'version':
      return t('presetVersion');
    case 'name':
      return t('presetName');
    case 'timingRange':
      return t('presetTimingRange');
    case 'iniEntry':
      return t('presetIni');
    case 'duplicate':
    case 'milliseconds':
      if (typeof failure.field === 'string' && failure.field)
        return t(
          failure.kind === 'duplicate'
            ? 'presetDuplicate'
            : 'presetMilliseconds',
          { field: failure.field },
        );
      break;
    case 'boolean':
      return t('presetBoolean', {
        field: 'EnableMouseSnapping',
        on: 'true',
        off: 'false',
      });
    case 'noTiming':
      return t('presetNoTiming');
    case 'notRegular':
      return t('presetNotRegular');
    case 'tooLarge':
      return t('presetTooLarge');
    case 'encoding':
      return t('presetEncoding');
    case 'json':
      return t('presetJson', { detail }).trim();
    case 'extension':
      return t('presetExtension', { extension: '.vsfpreset' });
    case 'quality':
      return t('presetQuality', { detail }).trim();
    case 'detail':
    case undefined:
      break;
    default:
      failure satisfies never;
  }
  return t(importing ? 'presetImportFailed' : 'presetExportFailed', {
    detail,
  }).trim();
}
