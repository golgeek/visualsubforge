import type { i18n } from 'i18next';
import type { RecoveryStatus } from '../client';
type Failure = NonNullable<RecoveryStatus['error']>;

export function recoveryMessage(
  cause: unknown,
  text: i18n,
  operation:
    'error' | 'listFailed' | 'readFailed' | 'discardFailed' = 'readFailed',
) {
  const t = text.getFixedT(null, 'recovery');
  const failure = cause as Partial<Failure> | null;
  switch (failure?.kind) {
    case 'unsupported':
    case 'invalidOrigin':
    case 'invalidSource':
    case 'invalidSession':
    case 'tooLarge':
    case 'inUse':
    case 'unavailable':
      return t(failure.kind);
    case 'unreadable':
      if (typeof failure.detail === 'string')
        return t('unreadable', { error: failure.detail });
  }
  let error = '';
  if (cause instanceof Error) error = cause.message;
  else if (typeof cause === 'string') error = cause;
  else if (
    cause &&
    typeof cause === 'object' &&
    'detail' in cause &&
    typeof cause.detail === 'string'
  )
    error = cause.detail;
  return t(operation, { error }).trim();
}
