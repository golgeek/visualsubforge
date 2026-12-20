import type { WorkspaceAction } from '../client';
import { FileDialogError } from '../i18n/file-dialogs';
import { interfaceText } from '../i18n/interface.svelte';
import {
  DiagnosticError,
  diagnosticDetail,
  errorMessage,
} from '../ui/error-message';
import { WorkspaceActivity } from './workspace-activity.svelte';

type WindowFailure =
  | 'captionFailed'
  | 'moveFailed'
  | 'minimizeFailed'
  | 'resizeFailed'
  | 'restoreVideoFailed';
type DesktopFailure = {
  key: 'statusFailed' | 'menuFailed' | 'dropFailed' | WindowFailure;
  detail: string;
};

interface WorkspaceEffects {
  activity: () => boolean;
  confirming: () => boolean;
  run: (action: WorkspaceAction, event?: Event) => Promise<void>;
}

/** The workspace owns admission; feature owners only expose their activity. */
export class Workspace {
  readonly activity = new WorkspaceActivity();
  private tasks = $state(0);
  private alive = true;
  private failure = $state.raw<string | DiagnosticError | DesktopFailure>('');
  // A cancelled picker clears the footer, but cannot repair the subscription.
  private dropUnavailable = $state(false);
  get dropFailed() {
    return this.ready && this.dropUnavailable;
  }
  desktopFailure(key: DesktopFailure['key'], cause: unknown) {
    // A listener can fail before preferences arrive. Resolve its wording
    // when the workspace is ready, without replacing an action's error.
    if (key === 'dropFailed') this.dropUnavailable = true;
    if ((key === 'menuFailed' || key === 'dropFailed') && this.failure) return;
    this.failure = { key, detail: diagnosticDetail(cause) };
  }
  get error() {
    if (typeof this.failure === 'object' && 'key' in this.failure)
      return this.ready
        ? interfaceText().t(this.failure.key, { ns: 'workspace' })
        : '';
    return errorMessage(this.failure);
  }
  set error(message: string) {
    this.failure = message;
  }
  get pickerError() {
    return this.failure instanceof FileDialogError ? this.failure.message : '';
  }
  get menuFailed() {
    return (
      this.ready &&
      typeof this.failure === 'object' &&
      'key' in this.failure &&
      this.failure.key === 'menuFailed'
    );
  }
  get errorDetail() {
    return this.ready && typeof this.failure === 'object'
      ? this.failure.detail
      : '';
  }
  notice = $state('');
  ready = $state(false);

  constructor(
    private effects: WorkspaceEffects = {
      activity: () => false,
      confirming: () => false,
      run: async () => {},
    },
  ) {}
  // Wire the completed owner graph during initialization, before effects/mount.
  connect(effects: WorkspaceEffects) {
    this.effects = effects;
  }
  get disposed() {
    return !this.alive;
  }

  get busy(): boolean {
    return this.tasks > 0 || this.effects.activity();
  }
  get confirming(): boolean {
    return this.effects.confirming();
  }
  get canAct(): boolean {
    return !this.busy && !this.confirming && this.ready;
  }
  run(action: WorkspaceAction, event?: Event) {
    return this.effects.run(action, event);
  }

  // Admission stays with the caller: some continuations run while a decision
  // is active. A false result lets a caller stop its next step after failure.
  async task(
    fn: () => Promise<unknown>,
    options: { clearError?: boolean; windowFailure?: WindowFailure } = {},
  ) {
    const end = this.activity.begin();
    ++this.tasks;
    if (options.clearError !== false) this.error = '';
    try {
      await fn();
      return true;
    } catch (error) {
      if (this.alive) {
        if (options.windowFailure)
          this.desktopFailure(options.windowFailure, error);
        else
          this.failure =
            error instanceof DiagnosticError ? error : errorMessage(error);
      }
      return false;
    } finally {
      --this.tasks;
      end();
    }
  }

  dispose() {
    this.alive = false;
    this.activity.dispose();
  }
}
