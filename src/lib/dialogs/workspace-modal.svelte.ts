import { HideVideo, type HideVideoEffects } from './hide-video.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
export type AuthoringModal = 'styles' | 'fonts' | 'conversion' | 'plugins';

export type WorkspaceModalIdentity =
  | AuthoringModal
  | 'recovery'
  | 'settings'
  | 'shift'
  | 'resync'
  | 'extraction'
  | 'commands'
  | 'shortcuts'
  | 'actionMenu'
  | 'layout'
  | 'arrange'
  | 'columns'
  | 'cueIssues'
  | 'motion'
  | 'lyrics'
  | 'block'
  | 'variants'
  | 'encoding'
  | 'placement'
  | 'selection'
  | 'timingGroups'
  | 'text';

type RestoreFocus = () => void | Promise<void>;
type Effects = HideVideoEffects & {
  captureFocus: (identity: WorkspaceModalIdentity) => RestoreFocus;
};

/** Mount-scoped presentation only; feature sessions own acceptance and drafts. */
export class WorkspaceModal {
  identity = $state.raw<WorkspaceModalIdentity | null>(null);
  private video: HideVideo;
  private restoreFocus: RestoreFocus | null = null;
  constructor(
    private workspace: Pick<Workspace, 'report'>,
    private effects: Effects,
  ) {
    this.video = new HideVideo(effects);
  }
  get opening() {
    return this.video.opening;
  }
  get occluding() {
    return this.video.occluding;
  }
  get active() {
    return this.video.active;
  }

  groupIds = $state.raw<number[] | null>(null);
  async open(
    identity: WorkspaceModalIdentity,
    groupIds: number[] | null = null,
  ) {
    if (this.video.disposed || this.active) return;
    this.restoreFocus = this.effects.captureFocus(identity);
    try {
      await this.video.open(() => {
        this.groupIds = groupIds;
        this.identity = identity;
      });
    } catch (error) {
      if (!this.video.disposed) {
        this.restoreFocus = null;
        this.workspace.report(error);
      }
    }
  }
  // Keep the original editor focus and native video occlusion through preview.
  previewFromPalette() {
    if (
      (this.identity === 'commands' || this.identity === 'actionMenu') &&
      this.video.visible
    )
      this.identity = 'plugins';
  }
  close() {
    return this.video.close({
      hide: () => {
        this.identity = null;
      },
      failed: (error) => {
        this.workspace.report(error);
      },
      focus: () => {
        const restore = this.restoreFocus;
        this.restoreFocus = null;
        return restore?.();
      },
    });
  }
  dispose() {
    this.video.dispose();
    this.identity = null;
    this.restoreFocus = null;
  }
}
