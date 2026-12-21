import type { i18n } from 'i18next';
import type { LaunchFailure } from '../client';
import { errorMessage } from '../ui/error-message.ts';

const reasons = [
  'fileCount',
  'invalidPath',
  'invalidUnicode',
  'resolvePath',
  'launchUnavailable',
  'finderLocal',
  'bundleMissing',
  'startFailed',
] as const satisfies readonly LaunchFailure['kind'][];

export function launchMessage(error: unknown, text: i18n): string {
  if (!error || typeof error !== 'object' || error instanceof Error)
    return errorMessage(error);
  const failure = error as Partial<LaunchFailure>;
  const reason = reasons.find((key) => key === failure.kind);
  if (!reason) return text.t('start:openFailed');
  const message = text.t(`start:${reason}`);
  return 'detail' in failure && typeof failure.detail === 'string'
    ? `${message} ${failure.detail}`
    : message;
}

// Finder can also send files to a running macOS process, which displays a
// native dialog without replacing or disturbing the current workspace.
export function launchLabels(text: i18n) {
  return (['openFailed', ...reasons] as const).map((id) => [
    `launch.${id}`,
    text.t(`start:${id}`).replace(/\s+/gu, ' ').trim(),
  ]);
}
