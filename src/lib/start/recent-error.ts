import type { i18n } from 'i18next';
import type { RecentFailure } from '../client';

export type RecentProblem = {
  operation: 'recentRead' | 'recentWrite' | 'recentForget';
  cause: unknown;
};

export function recentMessage({ operation, cause }: RecentProblem, text: i18n) {
  const t = text.getFixedT(null, 'start');
  const failure = cause as Partial<RecentFailure> | null;
  switch (failure?.kind) {
    case 'tooLarge':
      return t('recentTooLarge');
    case 'invalidPath':
      return t('recentInvalidPath');
    case 'duplicate':
      return t('recentDuplicate');
    case 'invalidSummary':
      return t('recentInvalidSummary');
    case 'unsupportedVersion':
      return t('recentVersion');
    case 'invalidFile':
      if (typeof failure.detail === 'string')
        return t('recentInvalidFile', { detail: failure.detail });
  }
  const detail =
    cause instanceof Error
      ? cause.message
      : typeof cause === 'string'
        ? cause
        : cause &&
            typeof cause === 'object' &&
            'detail' in cause &&
            typeof cause.detail === 'string'
          ? cause.detail
          : '';
  return detail ? t(operation) + ' ' + detail : t(operation);
}
