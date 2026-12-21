import { interfaceText } from '../i18n/interface.svelte';
import { chooseFile, listenFileDrop, type RecentEntry } from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import { classifyFiles, type OpenFile } from './file-kinds';
const client = { chooseFile, listenFileDrop };
/** Admission and native subscription only; existing feature owners perform opens. */
export class WorkspaceOpen {
  private alive = true;
  private unlisten: (() => void) | null = null;
  constructor(
    private workspace: Workspace,
    private open: (
      file: OpenFile,
      pairedMedia: string | undefined,
      single: boolean,
    ) => Promise<boolean>,
    private prepare: () => Promise<void>,
    private api = client,
  ) {}
  async startListening() {
    try {
      const stop = await this.api.listenFileDrop((paths) => {
        void this.paths(paths);
      });
      if (this.alive) this.unlisten = stop;
      else stop();
    } catch (error) {
      if (this.alive) this.workspace.desktopFailure('dropFailed', error);
    }
  }
  async pick() {
    if (!this.alive) return;
    await this.prepare();
    if (!this.alive || !this.workspace.canAct) return;
    await this.workspace.task(async () => {
      const path = await this.api.chooseFile('workspace', null);
      if (this.alive && path)
        await this.openFiles(classifyFiles([path], interfaceText()));
    });
  }
  // No tooltip to dismiss at launch. Claim the workspace synchronously
  // while the readiness check still holds.
  async launch(paths: string[]) {
    if (!this.alive || !this.workspace.canAct) return;
    await this.workspace.task(() =>
      this.openFiles(classifyFiles(paths, interfaceText())),
    );
  }
  paths(paths: string[]) {
    return this.dispatch(() => classifyFiles(paths, interfaceText()));
  }
  recent(entry: RecentEntry) {
    return this.dispatch(() => [
      { path: entry.path, kind: entry.kind },
      ...(entry.kind === 'subtitles' && entry.mediaPath
        ? [{ path: entry.mediaPath, kind: 'media' as const }]
        : []),
    ]);
  }
  private async dispatch(files: () => OpenFile[]) {
    if (!this.alive) return;
    await this.prepare();
    if (!this.alive || !this.workspace.canAct) return;
    await this.workspace.task(async () => {
      await this.openFiles(files());
    });
  }
  private async openFiles(files: OpenFile[]) {
    for (const file of files) {
      const pairedMedia =
        file.kind === 'subtitles'
          ? files.find((f) => f.kind === 'media')?.path
          : undefined;
      if (
        !this.alive ||
        !(await this.open(file, pairedMedia, files.length === 1))
      )
        return;
    }
  }
  dispose() {
    this.alive = false;
    this.unlisten?.();
    this.unlisten = null;
  }
}
