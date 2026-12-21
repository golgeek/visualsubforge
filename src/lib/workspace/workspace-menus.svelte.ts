import { interfaceText } from '../i18n/interface.svelte';
import {
  actions,
  type ActionContext,
  nativeMenuLabels,
  unavailable,
} from './action-registry';
import { type MenuState, workspaceActions, updateMenu } from '../client';
import type { Workspace } from './workspace.svelte';
export class WorkspaceMenus {
  private alive = true;
  private lastMenu = '';
  private pending: MenuState | null = null;
  private publishing = false;
  private sentLabels = false;
  private unlisten = () => {};
  constructor(
    private workspace: Workspace,
    getContext: () => ActionContext,
  ) {
    $effect(() => {
      if (!this.alive) return;
      const context = getContext();
      const state = {
        splitInHalfReason: unavailable('splitInHalf', context, interfaceText()),
        enabled: actions
          .filter(
            (action) =>
              action.native &&
              !this.workspace.confirming &&
              !unavailable(action.id, context),
          )
          .map((action) => action.id),
        checked: Object.entries(context.checks ?? {})
          .filter(([, checked]) => checked)
          .map(([id]) => id),
      };
      const key = JSON.stringify([context.ready, state]);
      if (key === this.lastMenu) return;
      this.lastMenu = key;
      this.pending = { ...state, labels: null };
      if (!this.publishing) void this.publish();
    });
  }
  // Rust serializes menu changes with shortcut persistence on a worker.
  // Coalesce intermediate states and never let a slow update arrive out of order.
  private async publish() {
    this.publishing = true;
    try {
      while (this.alive && this.pending) {
        const state = this.pending;
        this.pending = null;
        if (this.workspace.ready && !this.sentLabels)
          state.labels = nativeMenuLabels(interfaceText());
        try {
          await updateMenu(state);
          if (state.labels) this.sentLabels = true;
        } catch (error) {
          this.lastMenu = '';
          if (this.alive) this.workspace.desktopFailure('menuFailed', error);
        }
      }
    } finally {
      this.publishing = false;
    }
  }
  startListening() {
    void workspaceActions((action) => {
      if (this.alive) void this.workspace.run(action);
    })
      .then((stop) => {
        if (this.alive) this.unlisten = stop;
        else stop();
      })
      .catch((error) => {
        if (this.alive) this.workspace.desktopFailure('menuFailed', error);
      });
  }
  dispose() {
    this.alive = false;
    this.unlisten();
  }
}
