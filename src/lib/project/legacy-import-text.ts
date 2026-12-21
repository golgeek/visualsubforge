import type { i18n } from 'i18next';
import { createFailureText } from './save-failure.ts';
import type {
  visualsubforge_project_import_api_LegacyImportFailure as Failure,
  vsf_application_legacy_project_LegacyInputFailure as InputFailure,
  vsf_application_legacy_project_ReferenceIssue as ReferenceIssue,
  vsf_application_legacy_project_WarningKind as WarningKind,
} from '../generated/ipc';
import { diagnosticDetail } from '../ui/error-message.ts';

// INI keys and values are data, never catalog keys.
export function importWarningText(kind: WarningKind, text: i18n) {
  const t = text.getFixedT(null, 'legacyImport');
  switch (kind) {
    case 'invalidPosition':
    case 'unsupportedSection':
    case 'waveformMode':
    case 'invalidWaveform':
    case 'peakCache':
    case 'referenceSubtitles':
    case 'textPipe':
    case 'dictionary':
    case 'presets':
    case 'window':
    case 'unsupportedSetting':
    case 'interval':
    case 'resume':
    case 'separateAudio':
      return t(kind);
  }
  kind satisfies never;
  return t('unknownNotice');
}

export function importReferenceText(issue: ReferenceIssue, text: i18n) {
  const t = text.getFixedT(null, 'legacyImport');
  const detail = diagnosticDetail(issue);
  switch (issue.kind) {
    case 'invalidPath':
    case 'absolutePath':
    case 'missing':
    case 'driveRelative':
    case 'deviceOrUrl':
    case 'otherPlatform':
    case 'notFile':
      return t(issue.kind);
    case 'unavailable':
      return t('fileUnavailable', { detail }).trim();
    case 'invalidSubtitles':
    case 'mediaIdentity':
      return t(issue.kind, { detail }).trim();
  }
  issue satisfies never;
  return t('referenceProblem', { detail }).trim();
}

function inputFailureText(reason: InputFailure, text: i18n) {
  const t = text.getFixedT(null, 'legacyImport');
  switch (reason?.kind) {
    case 'tooLarge':
    case 'utf32':
    case 'invalidUtf8':
    case 'truncatedUtf16':
    case 'invalidUtf16':
    case 'controlCharacter':
    case 'tooManySettings':
    case 'missingProject':
    case 'wrongExtension':
    case 'notFile':
    case 'noDirectory':
    case 'sourceChanged':
    case 'chooseSubtitles':
    case 'subtitlesChanged':
    case 'cancelled':
    case 'deadline':
      return t(reason.kind);
    case 'projectUnavailable':
    case 'subtitlesUnavailable':
      return t(reason.kind, { detail: diagnosticDetail(reason) }).trim();
    case 'invalidSection':
    case 'missingSection':
    case 'missingEquals':
    case 'invalidKey':
    case 'invalidValue':
    case 'duplicateKey': {
      if (!Number.isSafeInteger(reason.line) || reason.line < 1) return;
      const line = new Intl.NumberFormat(text.language).format(reason.line);
      if (reason.kind !== 'duplicateKey') return t(reason.kind, { line });
      if (typeof reason.section === 'string' && typeof reason.key === 'string')
        return t(reason.kind, {
          line,
          field: '[' + reason.section + '] ' + reason.key,
        });
      return;
    }
  }
  reason satisfies never;
}

export function importFailureText(failure: Failure, text: i18n) {
  const t = text.getFixedT(null, 'legacyImport');
  const fallback = () =>
    t('importFailed', { detail: diagnosticDetail(failure) }).trim();
  switch (failure?.kind) {
    case 'input':
      return inputFailureText(failure.reason, text) ?? fallback();
    case 'target':
      return createFailureText(failure, text);
    case 'missingReferences':
      return t('resolve');
    case 'protectInputs':
    case 'mediaChanged':
    case 'workerFailed':
      return t(failure.kind);
    case 'mediaUnavailable':
    case 'inspectionFailed':
    case 'publicationFailed':
      return t(failure.kind, { detail: diagnosticDetail(failure) }).trim();
  }
  failure satisfies never;
  return fallback();
}
