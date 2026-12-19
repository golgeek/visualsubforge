import { diagnosticDetail } from '../ui/error-message.ts';
import type { i18n } from 'i18next';
import type { visualsubforge_project_save_failure_ProjectSaveFailure as Failure } from '../generated/ipc';

export function projectFailureText(
  cause: unknown,
  text: i18n,
  operation: 'save' | 'reference' | 'afterSubtitleSave' = 'save',
) {
  const t = text.getFixedT(null, 'project');
  const reason = cause as Partial<Failure> | null;
  switch (reason?.kind) {
    case 'changedOnDisk':
      if (operation === 'afterSubtitleSave')
        return t('afterSubtitleSave', {
          dismiss: t('dismiss'),
          action: text.t('actions:saveProjectAs'),
        });
      return t('changedOnDisk', { action: text.t('actions:saveProjectAs') });
    case 'busy':
      return text.t('workspace:saveBusy');
    case 'protectedSource':
      return text.t('workspace:saveProtected');
    case 'extension':
    case 'restoreMarkers':
    case 'translationTarget':
    case 'resynced':
    case 'subtitleChanged':
    case 'attachmentChanged':
    case 'tooLarge':
      return t(reason.kind);
  }
  const detail = diagnosticDetail(cause);
  if (operation === 'reference') return t('referenceCheck', { detail }).trim();
  switch (reason?.kind) {
    case 'destination':
      return t('saveDestination', { detail }).trim();
    case 'subtitle':
      return t('saveSubtitle', { detail }).trim();
    case 'reference':
      return t('saveReference', { detail }).trim();
    case 'review':
      return t('saveReview', { detail }).trim();
    case 'write':
      return t('saveWrite', { detail }).trim();
    default:
      return t('saveDetail', { detail }).trim();
  }
}
