import { interfaceText } from '../i18n/interface.svelte';
import { diagnosticDetail } from '../ui/error-message';

export type WindowFailure =
  'captionFailed' | 'moveFailed' | 'minimizeFailed' | 'resizeFailed';
type DesktopFailureKey =
  | WindowFailure
  | 'statusFailed'
  | 'menuFailed'
  | 'dropFailed'
  | 'hideVideoFailed'
  | 'restoreVideoFailed'
  | 'videoLayoutFailed'
  | 'playbackStatusFailed'
  | 'pointFailed'
  | 'playbackChangeUnconfirmed'
  | 'runUnconfirmed'
  | 'stopUnconfirmed'
  | 'seekUnconfirmed'
  | 'stepUnconfirmed'
  | 'trackUnconfirmed'
  | 'loopUnconfirmed'
  | 'closeMediaUnconfirmed'
  | 'openMediaUnconfirmed';

// The first status and layout requests can precede language selection.
export class DesktopFailure extends Error {
  readonly detail: string;
  constructor(
    readonly key: DesktopFailureKey,
    cause: unknown,
  ) {
    super(undefined, { cause });
    this.detail = diagnosticDetail(cause);
  }
  override get message() {
    return interfaceText().t(this.key, { ns: 'workspace' });
  }
}
