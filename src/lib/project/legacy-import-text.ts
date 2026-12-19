import type { i18n } from 'i18next';
import type {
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
