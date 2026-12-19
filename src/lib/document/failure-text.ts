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
        case 'openMissing':
        case 'openEncoding':
        case 'openWorkspaceChanged':
          return text.t(`workspace:${reason.kind}`);
        case 'openFailed':
          return text.t('workspace:openFailed', { detail: reason.value });
        case 'openInput':
          return text.t('workspace:openInput', { detail: error.message });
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
