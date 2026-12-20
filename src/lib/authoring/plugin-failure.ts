import type { PluginReview } from '../client';
import { interfaceText } from '../i18n/interface.svelte';

export function pluginFailure({ problem, mode, error }: PluginReview) {
  const t = interfaceText().getFixedT(null, 'plugins');
  switch (problem?.kind) {
    case 'cursorUnavailable':
      return t('pauseForPreview');
    case 'rsTargetUnavailable':
      return t('provideRs');
    case 'scenesUnavailable':
      return t('scanScenes');
    case 'packageChanged':
      return t('packageChanged');
    case 'retryChanged':
      return t('retryChanged');
    case 'runnerFailed':
      return t('runnerFailed');
    case 'invalidReply':
      return t('invalidReply');
    case 'timeout':
      return t(mode === 'fix' ? 'previewTimeout' : 'checkerTimeout', {
        name: problem.name,
        seconds: problem.seconds,
      });
    default:
      return error;
  }
}
