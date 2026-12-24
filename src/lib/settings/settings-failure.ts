import type { i18n } from 'i18next';
import type {
  visualsubforge_preferences_SettingsFailure as Failure,
  visualsubforge_preferences_SettingsSection as Section,
} from '../generated/ipc';
import { diagnosticDetail } from '../ui/error-message.ts';

function sectionName(section: Section, text: i18n) {
  switch (section) {
    case 'appearance':
    case 'qualityTiming':
    case 'cueMetrics':
    case 'waveformZoom':
    case 'sceneScan':
    case 'reviewName':
    case 'reviewDisplay':
      return text.getFixedT(null, 'settings')(section);
    case 'shortcuts':
      return text.t('shortcuts:title');
  }
  section satisfies never;
}

// Keep untrusted transport details separate from the list of known settings.
export function settingsFailureText(
  cause: unknown,
  text: i18n,
  operation: 'read' | 'save',
) {
  const t = text.getFixedT(null, 'settings');
  const detail = diagnosticDetail(cause);
  const check = t('check');
  const failure = cause as Partial<Failure> | null;
  switch (failure?.kind) {
    case 'conflict': {
      if (!Array.isArray(failure.sections) || !failure.sections.length) break;
      const labels = failure.sections.map((section) =>
        sectionName(section, text),
      );
      if (labels.every((name): name is string => !!name)) {
        const sections = new Intl.ListFormat(text.language).format(labels);
        return t('conflict', { sections, check });
      }
      break;
    }
    case 'workspaceChanged':
      return t('workspaceChanged', { check });
    case 'unsupportedVersion':
      return t('unsupportedVersion');
    case 'invalid':
      return t('invalidDraft', { detail }).trim();
  }
  return operation === 'read'
    ? t('readFailed', { detail }).trim()
    : t('saveFailed', { check, detail }).trim();
}
