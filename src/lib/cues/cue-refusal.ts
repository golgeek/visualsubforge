import type { i18n } from 'i18next';
import type { vsf_application_subtitle_operations_CueProblem as CueProblem } from '../generated/ipc';
import { DiagnosticError } from '../ui/error-message.ts';

// A rejection can also be an unstructured transport failure. Never interpret a
// diagnostic as a translation key or enable an action on an unknown reason.
export function cueRefusal(cause: unknown, text: i18n) {
  const t = text.getFixedT(null, 'cueMenu');
  const problem =
    cause && typeof cause === 'object' && 'problem' in cause
      ? (cause.problem as CueProblem | null)
      : null;
  const message = () => {
    switch (problem?.kind) {
      case 'short':
        if (Number.isSafeInteger(problem.step) && problem.step > 0)
          return t('short', { step: problem.step });
        break;
      case 'nonAdjacent':
        if (
          [problem.first, problem.second].every(
            (n) => Number.isSafeInteger(n) && n > 0,
          )
        )
          return t('nonAdjacent', {
            first: problem.first,
            second: problem.second,
          });
        break;
      case 'missingCue':
        return t('gone');
      case 'namedWebVtt':
      case 'eventEffects':
      case 'largeCue':
      case 'webVttMarkup':
      case 'timedMarkup':
      case 'positioning':
      case 'emptySpeaker':
      case 'twoSpeakers':
      case 'metadata':
      case 'crossTag':
      case 'largeMerge':
        return t(problem.kind);
    }
    return t('operationFailed');
  };
  return new DiagnosticError(message(), cause);
}
