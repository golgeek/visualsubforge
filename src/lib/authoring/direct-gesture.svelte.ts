import { pluginFailure } from './plugin-failure';
import { interfaceText } from '../i18n/interface.svelte';
import { DiagnosticError, errorMessage } from '../ui/error-message';
import { pluginStart, pluginView, pluginCancel } from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import type { PluginAction } from './plugin-actions';
import type { PluginList } from './plugin-batch.svelte';
import { PluginSession } from './plugin-session.svelte';

const client = { pluginStart, pluginView, pluginCancel };
const pause = () => new Promise((resolve) => setTimeout(resolve, 20));

// A direct edge uses the ordinary preview worker and acceptance transaction,
// without mounting a dialog or moving focus. Do not queue double-clicks against
// an old revision. Only the final commit reserves the workspace for editing.
export class DirectGesture {
  running = $state(false);
  committing = $state(false);
  private cancelled = false;
  constructor(
    private workspace: Workspace,
    private doc: DocumentSession,
    private list: PluginList,
    private context: () => {
      session: number;
      quality: string;
      playhead: number | null;
      cursor: number;
      paused: boolean;
      transport: number;
      pointCurrent: boolean;
    } | null,
    private api = client,
  ) {}

  cancel() {
    if (!this.running || this.committing) return false;
    this.cancelled = true;
    return true;
  }

  async apply(action: PluginAction) {
    const { workspace, doc, list } = this;
    const t = interfaceText().getFixedT(null, 'plugins');
    if (this.running) {
      workspace.notice = t('gestureBusy');
      return;
    }
    if (
      !workspace.canAct ||
      action.gesture !== 'direct' ||
      !action.plugin.trust ||
      !['OnRangeStartDblClick', 'OnRangeStopDblClick'].includes(action.id)
    )
      return;
    if (doc.dirty || doc.committing || doc.soleSelectedId === null) {
      workspace.notice = t('gestureDraft');
      return;
    }
    const before = this.context();
    if (!before) return;
    if (!before.paused) {
      workspace.notice = t('gesturePause');
      return;
    }
    const {
      snapshot,
      selectedIds,
      selected,
      text,
      start,
      end: stop,
      style,
    } = doc;
    let playhead = before.playhead;
    const check = () => {
      if (this.cancelled || workspace.disposed)
        throw new Error(t('gestureCancelled'));
      const now = this.context();
      if (now && !now.pointCurrent) throw new Error(t('gestureSeek'));
      if (
        !workspace.canAct ||
        doc.committing ||
        doc.snapshot !== snapshot ||
        doc.selectedIds !== selectedIds ||
        doc.selected !== selected ||
        doc.text !== text ||
        doc.start !== start ||
        doc.end !== stop ||
        doc.style !== style ||
        !now?.paused ||
        now.transport !== before.transport ||
        now.session !== before.session ||
        now.quality !== before.quality ||
        before.cursor !== now.cursor ||
        (playhead !== null && playhead !== now.playhead) ||
        list.handler(action.id) !== action
      )
        throw new Error(t('gestureChanged'));
      return now.playhead;
    };
    this.running = true;
    this.cancelled = false;
    workspace.error = '';
    workspace.notice = '';
    const end = workspace.activity.begin();
    let id: number | undefined;
    try {
      // The first click may still be seeking. Only wait for that exact
      // request, then pin the settled playhead through acceptance.
      const deadline = performance.now() + 1000;
      while ((playhead = check()) === null) {
        if (performance.now() >= deadline) throw new Error(t('gestureWait'));
        await pause();
      }
      const session = new PluginSession(
        doc,
        () => ({ ...before, cursorMs: playhead }),
        undefined,
        list,
      );
      const input = session.input(action.plugin);
      input.mode = 'fix';
      input.settings.Action = action.id;
      input.expectedFingerprint = action.fingerprint;
      input.gesture = 'direct';
      await list.saved();
      // Live feedback relinquishes the same worker slot asynchronously.
      while (list.feedbackRunning) {
        check();
        await pause();
      }
      check();
      id = await this.api.pluginStart(
        before.session,
        snapshot,
        action.plugin.path,
        input,
      );
      for (;;) {
        check();
        const view = await this.api.pluginView(id, 0, 0, 1);
        check();
        if (view.phase === 'preparing') {
          await pause();
          continue;
        }
        if (
          view.phase !== 'reviewing' ||
          view.mode !== 'fix' ||
          view.error ||
          view.fingerprint !== action.fingerprint ||
          view.id !== id ||
          !view.general ||
          !Object.hasOwn(view.general.actions, action.id)
        )
          throw new Error(pluginFailure(view) || t('gestureUnavailable'));
        if (!view.changesTotal) {
          workspace.notice = t('gestureEmpty');
          return;
        }
        this.committing = true;
        await doc.acceptPlugin(id, snapshot, input);
        id = undefined;
        return;
      }
    } catch (e) {
      if (workspace.disposed) return;
      if (this.cancelled) workspace.notice = t('gestureCancelled');
      else if (e instanceof DiagnosticError) workspace.report(e);
      else
        workspace.error = t('gestureError', {
          detail: errorMessage(e),
          title: t('title'),
        });
    } finally {
      if (id !== undefined) await this.api.pluginCancel(id).catch(() => {});
      this.committing = this.running = false;
      end();
    }
  }
}
