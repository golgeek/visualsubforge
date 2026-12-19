export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Keep external details literal. Never print an unrecognized object in the UI.
export function diagnosticDetail(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  if (typeof cause === 'string') return cause;
  if (
    cause &&
    typeof cause === 'object' &&
    'detail' in cause &&
    typeof cause.detail === 'string'
  )
    return cause.detail;
  return '';
}
