import { recoveryMessage } from './recovery-text';
import { errorMessage } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import {
  recoveryStatus,
  discardRecovery,
  type RecoveryStatus,
} from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from './document-session.svelte';

export class Recovery {
  status = $state<RecoveryStatus>({ entries: [], error: null });
  private pollFailure = $state.raw<{ cause: unknown } | null>(null);
  get warning() {
    if (this.pollFailure)
      return recoveryMessage(
        this.pollFailure.cause,
        interfaceText(),
        'listFailed',
      );
    return this.status.error
      ? recoveryMessage(this.status.error, interfaceText(), 'error')
      : '';
  }
  discardId = $state<string | null>(null);
  discardError = $state('');
  confirmDiscard(id: string | null) {
    this.discardId = id;
    this.discardError = '';
  }
  active = $state(false);
  ready = $state(false);
  private request = 0;
  private polling = false;
  private alive = true;
  private timer: ReturnType<typeof setInterval> | null = null;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private effects: {
      protect: () => Promise<boolean>;
      suspendFollowing: () => void;
    },
  ) {}

  startPolling() {
    this.timer = setInterval(() => void this.refresh(), 5000);
    void this.refresh();
  }
  async refresh() {
    if (!this.alive || this.polling) return;
    this.polling = true;
    const request = ++this.request;
    try {
      const next = await recoveryStatus();
      if (this.alive && request === this.request) {
        this.pollFailure = null;
        this.status = next;
        this.ready = true;
      }
    } catch (error) {
      if (this.alive && request === this.request)
        this.pollFailure = { cause: error };
    } finally {
      this.polling = false;
    }
  }
  async choose(id: string, recover: boolean) {
    if (!this.alive || !this.workspace.canAct) return;
    this.active = true;
    this.workspace.error = '';
    try {
      if (recover) {
        if (!(await this.effects.protect()) || !this.alive) return;
        await this.subtitles.command({ kind: 'recover', id, discard: true });
        if (!this.alive) return;
        this.effects.suspendFollowing();
        this.workspace.notice = interfaceText().t('recovery:recovered');
      } else {
        ++this.request;
        await discardRecovery(id);
        if (!this.alive) return;
        // A poll admitted during removal also predates confirmed deletion.
        ++this.request;
        this.status.entries = this.status.entries.filter(
          (entry) => entry.id !== id,
        );
        this.confirmDiscard(null);
      }
    } catch (error) {
      if (this.alive) {
        this.workspace.error = recover
          ? errorMessage(error)
          : recoveryMessage(error, interfaceText(), 'discardFailed');
        if (!recover && this.discardId === id)
          this.discardError = this.workspace.error;
      }
    } finally {
      if (this.alive) this.active = false;
    }
  }
  dispose() {
    this.alive = false;
    ++this.request;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }
}
