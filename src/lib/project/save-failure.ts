import { documentFailureText } from '../document/failure-text.ts';
import { diagnosticDetail } from '../ui/error-message.ts';
import type { i18n } from 'i18next';
import type {
  visualsubforge_project_save_failure_ProjectSaveFailure as Failure,
  visualsubforge_project_create_CreateFailure_Serialize as CreateFailure,
} from '../generated/ipc';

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
    case 'groupConflict':
    case 'saveGroupsFirst':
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

// Keep the partial write outcome and actual path independent of its explanation.
export function createFailureText(cause: unknown, text: i18n) {
  const t = text.getFixedT(null, 'project');
  const failure = cause as Partial<CreateFailure> | null;
  switch (failure?.kind) {
    case 'documentChanged':
      return t('documentChanged');
    case 'project':
      return projectFailureText(failure.reason, text);
    case 'document': {
      const error = failure.reason;
      if (
        error?.kind === 'rejected' &&
        error.reason?.kind === 'saveChangedOnDisk'
      )
        return t('createSubtitleChanged', {
          cancel: text.t('workspace:cancel'),
          action: text.t('actions:saveAs'),
        });
      if (typeof error?.message === 'string')
        return documentFailureText(error, text);
      break;
    }
    case 'target': {
      const reason = failure.reason;
      switch (reason?.kind) {
        case 'exists':
          if (typeof reason.path === 'string')
            return t('createExists', { path: reason.path });
          break;
        case 'folder':
          return t('createFolder');
        case 'filename':
          return t('createFilename');
        case 'extension':
        case 'collision':
          return t(reason.kind);
        case 'destination':
          return projectFailureText(reason, text);
      }
    }
  }
  return t('createDetail', { detail: diagnosticDetail(cause) }).trim();
}
