import { settingsFailureText } from '../settings/settings-failure';
import { launchMessage } from '../start/launch-error';
import { interfaceText, startInterface } from '../i18n/interface.svelte';
import { defaultPreferences, getStartupPreferences } from '../client';
import type { Workspace } from './workspace.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
export class WorkspaceStartup {
  private alive = true;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private preferences: WorkspacePreferences,
    private showStartupStatus: () => void,
  ) {}
  private async loadPreferences(launchError?: unknown) {
    const result = await getStartupPreferences().then(
      ({ report, ...saved }) => ({ saved, report }),
      (failure: unknown) => ({ saved: defaultPreferences, failure }),
    );
    const { saved } = result;
    // Opening a file may wait for the player. Translate that wait as soon as
    // preferences arrive, without allowing commands or opening the file early.
    if (this.alive) {
      startInterface(saved.appearance.uiLanguage);
      if ('report' in result && result.report)
        this.preferences.recovery.report = result.report;
      if ('failure' in result) {
        this.showStartupStatus();
        this.workspace.error = settingsFailureText(
          result.failure,
          interfaceText(),
          'read',
        );
      }
      if (launchError !== undefined && !this.workspace.error)
        this.workspace.error = launchMessage(launchError, interfaceText());
    }
    return saved;
  }
  start(initialMedia?: Promise<void>, launchError?: unknown) {
    // Even a rejected status request must wait for language and shortcut
    // preferences before enabling commands or publishing menu labels.
    void Promise.allSettled([
      this.subtitles.command({ kind: 'status' }),
      this.loadPreferences(launchError),
      initialMedia,
    ])
      .then(([document, saved, media]) => {
        if (!this.alive) return;
        if (saved.status === 'rejected') throw saved.reason;
        this.preferences.initialize(saved.value);
        if (document.status === 'rejected') throw document.reason;
        if (media.status === 'rejected') throw media.reason;
      })
      .catch((e) => {
        if (this.alive && !this.workspace.error) {
          this.showStartupStatus();
          this.workspace.desktopFailure('statusFailed', e);
        }
      })
      .finally(() => {
        if (this.alive) this.workspace.ready = true;
      });
  }
  dispose() {
    this.alive = false;
  }
}
