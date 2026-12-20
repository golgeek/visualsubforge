import { settingsFailureText } from '../settings/settings-failure';
import { launchMessage } from '../start/launch-error';
import { interfaceText, startInterface } from '../i18n/interface.svelte';
import { defaultPreferences, getPreferences } from '../client';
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
    const result = await getPreferences().then(
      (saved) => ({ saved }),
      (failure: unknown) => ({ saved: defaultPreferences, failure }),
    );
    const { saved } = result;
    // Opening a file may wait for the player. Translate that wait as soon as
    // preferences arrive, without allowing commands or opening the file early.
    if (this.alive) {
      startInterface(saved.appearance.uiLanguage);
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
    void Promise.all([
      this.subtitles.command({ kind: 'status' }),
      this.loadPreferences(launchError),
      initialMedia,
    ])
      .then(([, saved]) => {
        if (this.alive) this.preferences.initialize(saved);
      })
      .catch((e) => {
        if (this.alive) this.workspace.error = String(e);
      })
      .finally(() => {
        if (this.alive) this.workspace.ready = true;
      });
  }
  dispose() {
    this.alive = false;
  }
}
