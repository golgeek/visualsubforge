import { startInterface } from '../i18n/interface.svelte';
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
  ) {}
  private async loadPreferences() {
    const saved = await getPreferences().catch((e) => {
      if (this.alive) this.workspace.error = String(e);
      return defaultPreferences;
    });
    // Opening a file may wait for the player. Translate that wait as soon as
    // preferences arrive, without allowing commands or opening the file early.
    if (this.alive) startInterface(saved.appearance.uiLanguage);
    return saved;
  }
  start(initialMedia?: Promise<void>) {
    void Promise.all([
      this.subtitles.command({ kind: 'status' }),
      this.loadPreferences(),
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
