import { recoveryMessage } from './recovery-text.ts';
import type { DocumentCommandError } from '../client';
import { english } from '../i18n/language.ts';

// Use only the wire discriminants. Unrecognized reasons and older workers
// retain their diagnostic. The original detail stays on DocumentFailure.
export function documentFailureText(
  error: DocumentCommandError,
  text = english,
): string {
  switch (error.kind) {
    case 'staleRevision':
    case 'documentReplaced':
    case 'outcomeUnknown':
      return text.t(`editor:${error.kind}`);
    case 'rejected': {
      const reason = error.reason;
      switch (reason?.kind) {
        case 'recovery':
          return recoveryMessage(reason.value, text);
        case 'saveChangedOnDisk':
        case 'saveAsRequired':
          return text.t(`workspace:${reason.kind}`, {
            action: text.t('actions:saveAs'),
          });
        case 'saveFormat':
          return text.t('workspace:saveFormat', { extension: reason.value });
        case 'saveBusy':
        case 'saveProtected':
        case 'openMissing':
        case 'openEncoding':
        case 'confirmEncoding':
        case 'unrepresentable':
        case 'saveTooLarge':
        case 'openWorkspaceChanged':
          return text.t(`workspace:${reason.kind}`);
        case 'openTimestamp':
          return text.t('workspace:openTimestamp', { line: reason.value });
        case 'saveDirectory':
        case 'saveReplace':
        case 'openFailed':
          return text.t(`workspace:${reason.kind}`, { detail: reason.value });
        case 'saveDestination':
        case 'saveFailed':
        case 'openInput':
          return text.t(`workspace:${reason.kind}`, { detail: error.message });
        case 'workerUnavailable':
        case 'invalidSession':
          return text.t(`editor:${reason.kind}`);
        case 'clipboardBusy':
        case 'clipboardEmpty':
        case 'clipboardLimit':
        case 'clipboardShift':
          return text.t(`cueMenu:${reason.kind}`);
        case 'clipboardUnavailable':
        case 'clipboardFailed':
          return text.t(`cueMenu:${reason.kind}`, { detail: reason.value });
        case 'clipboardInput':
          return text.t('cueMenu:clipboardInput', { detail: error.message });
        case 'copyFormat':
          return text.t('availability:copyFormat', { format: 'WebVTT (VTT)' });
        case 'pasteFormat':
          return text.t('availability:pasteFormat', { format: reason.value });
        case 'cueText':
          switch (reason.value) {
            case 'srtBlankLine':
              return text.t('editor:srtBlankLine');
            case 'webVttPayload':
              return text.t('editor:webVttPayload', {
                arrow: '-->',
                escaped: '--&gt;',
              });
            default:
              return text.t('editor:draftFailed');
          }
        case 'cueTooLarge':
          return text.t('cueMenu:cueTooLarge', { number: reason.value });
        case 'missingCue':
          return text.t('cueMenu:gone');
        case 'noSelection':
          return text.t('availability:atLeastOne');
      }
    }
  }
  return error.message;
}
