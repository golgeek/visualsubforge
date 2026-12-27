import { interfaceText } from '../i18n/interface.svelte';
import { errorMessage } from '../ui/error-message';
import { ExtractionError } from './failure';
import { languageName } from './language';
import { chooseFile, extractionAction, type ExtractionReply } from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { WorkspaceModal } from '../dialogs/workspace-modal.svelte';
import type { Workspace } from '../workspace/workspace.svelte';

export type TrackCommandState = 'checking' | 'empty' | 'enabled';

/** Transient chooser/job lifetime. Rust alone owns prepared and accepted content. */
export class ExtractionSession {
  path = $state('');
  view = $state.raw<ExtractionReply | null>(null);
  selected = $state<number | null>(null);
  busy = $state(false);
  accepting = $state(false);
  extracting = $state<number | null>(null);
  result = $state.raw<{ generation: number; message: string } | null>(null);
  error = $state('');
  errorDetail = $state('');
  private showError(cause: unknown) {
    this.error = errorMessage(cause);
    this.errorDetail = cause instanceof ExtractionError ? cause.detail : '';
  }
  elapsed = $state(0);
  notice = $state.raw<{ path: string; count: number } | null>(null);
  private media = $state.raw<{
    path: string;
    session: number;
    // A confirmed empty list disables the command. An unreadable list
    // permits an explicit retry, without claiming the video has tracks.
    usable: number | null | 'retry';
  } | null>(null);
  trackCommand(path: string, session: number): TrackCommandState {
    if (this.media?.session !== session || this.media.path !== path)
      return 'checking';
    return this.media.usable === null ? 'empty' : 'enabled';
  }
  // Session bookkeeping must not retrigger the media observer when marked seen.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  private seen = new Set<string>();
  private epoch = 0;
  private alive = true;
  private id: number | null = null;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private modal: WorkspaceModal,
    private protect: () => Promise<boolean>,
    private openMedia: (path: string) => Promise<unknown>,
    private confirmAcceptance: (path: string) => Promise<boolean>,
    private projectAttached: () => boolean,
  ) {}
  private current(epoch: number) {
    return this.alive && epoch === this.epoch;
  }
  async open(path?: string) {
    const chosen = path ?? (await chooseFile('extractSubtitles', null));
    if (!chosen || !this.alive || this.busy || this.modal.active) return;
    this.path = chosen;
    this.seen.add(chosen);
    await this.modal.open('extraction');
    if (this.modal.identity !== 'extraction' || !this.alive) return;
    await this.load(chosen);
  }
  private async job(
    action: Parameters<typeof extractionAction>[0],
    epoch: number,
  ) {
    let reply = await extractionAction(action);
    if (!this.current(epoch)) {
      await extractionAction({ kind: 'cancel', id: reply.id });
      return null;
    }
    this.id = reply.id;
    const started = Date.now();
    while (reply.status === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 100));
      if (!this.current(epoch)) return null;
      this.elapsed = Math.floor((Date.now() - started) / 1000);
      reply = await extractionAction({ kind: 'view', id: reply.id });
    }
    if (!this.current(epoch)) return null;
    if (reply.error) throw new ExtractionError(reply.error, interfaceText());
    return reply.status === 'cancelled' ? null : reply;
  }
  private async load(path: string, previous: unknown = '') {
    const epoch = ++this.epoch;
    this.busy = true;
    this.showError('');
    this.view = null;
    this.selected = null;
    this.elapsed = 0;
    this.extracting = null;
    try {
      const reply = await this.job({ kind: 'list', path }, epoch);
      if (!reply) return;
      this.view = reply;
      this.showError(previous);
      const usable = reply.listing?.tracks.filter((t) => !t.unavailable) ?? [];
      if (this.media?.path === path)
        this.media = {
          ...this.media,
          usable: reply.listing?.tracks.length ? usable.length : null,
        };
      // Keep the offer available after Cancel, using the chooser's fresh listing.
      if (this.notice?.path === path)
        this.notice = reply.listing?.tracks.length
          ? { path, count: usable.length }
          : null;
      this.selected =
        (usable.find((t) => t.default) ?? usable[0])?.index ?? null;
    } catch (error) {
      if (this.current(epoch)) {
        this.showError(error);
        if (this.modal.identity !== 'extraction')
          this.workspace.error = this.error;
      }
    } finally {
      if (this.current(epoch)) this.busy = false;
    }
  }
  async extract() {
    if (
      !this.alive ||
      this.busy ||
      this.selected === null ||
      !this.view?.listing ||
      this.modal.identity !== 'extraction'
    )
      return;
    const listingId = this.view.id;
    const path = this.path,
      index = this.selected;
    const epoch = ++this.epoch;
    this.busy = true;
    let chooserOpen = false;
    const ownsView = () =>
      this.current(epoch) &&
      (chooserOpen ? this.modal.identity === 'extraction' : !this.modal.active);
    let accepted = false;
    try {
      // Close chooser before the shared HideVideo decision is presented.
      await this.modal.close();
      if (!ownsView() || !(await this.protect()) || !ownsView()) return;
      const expected = this.subtitles.snapshot;
      await this.modal.open('extraction');
      chooserOpen = true;
      if (!ownsView()) return;
      this.showError('');
      this.elapsed = 0;
      this.extracting = index;
      this.id = null;
      const reply = await this.job(
        {
          kind: 'start',
          listingId,
          index,
          generation: expected.generation,
          revision: expected.revision,
          discard: true,
        },
        epoch,
      );
      if (!reply || !ownsView()) return;
      if (this.projectAttached()) {
        chooserOpen = false;
        await this.modal.close();
        if (!ownsView()) return;
        const confirmed = await this.confirmAcceptance(path);
        if (!ownsView()) return;
        if (!confirmed) return await this.cancel();
      }
      // Rust may commit before the reply arrives. Retire the cancellable job
      // at dispatch and let DocumentSession reconcile the reply exactly once.
      this.accepting = true;
      this.id = null;
      accepted = await this.workspace.activity.track(
        this.subtitles.acceptExtraction(reply.id, expected),
      );
      if (!accepted || !ownsView()) return;
      const { generation } = this.subtitles.snapshot;
      if (chooserOpen) {
        chooserOpen = false;
        await this.modal.close();
        if (!ownsView() || generation !== this.subtitles.snapshot.generation)
          return;
      }
      const text = interfaceText();
      const t = text.getFixedT(null, 'extraction');
      const messages = [
        t('result', {
          count: reply.cueCount,
          index,
          language: languageName(reply.provenance?.language, text),
        }),
      ];
      if (reply.provenance?.codec === 'mov_text') messages.push(t('converted'));
      if (reply.fontCount)
        messages.push(t('fonts', { count: reply.fontCount }));
      if (reply.repairedCues.length)
        messages.push(t('repaired', { ids: reply.repairedCues.join(', ') }));
      this.result = {
        generation,
        message: messages.join(' '),
      };
      await this.openMedia(path);
    } catch (error) {
      if (!ownsView()) return;
      if (accepted || this.extracting === null) {
        this.workspace.error = errorMessage(error);
        return;
      }
      this.accepting = false;
      if (!chooserOpen) {
        await this.modal.open('extraction');
        chooserOpen = true;
        if (!ownsView()) return;
      }
      await this.load(path, error);
    } finally {
      if (this.current(epoch)) {
        this.busy = false;
        this.accepting = false;
        this.extracting = null;
      }
    }
  }
  async cancel() {
    if (!this.alive || this.accepting) return;
    this.extracting = null;
    ++this.epoch;
    const id = this.id;
    this.id = null;
    this.busy = false;
    // Release only this chooser, before waiting for the worker acknowledgement.
    const closing =
      this.modal.identity === 'extraction' ? this.modal.close() : undefined;
    if (id !== null)
      await extractionAction({ kind: 'cancel', id }).catch(() => {});
    await closing;
  }
  async observe(path: string, loaded: boolean, session = 0) {
    if (!this.alive || this.busy || this.modal.identity === 'extraction')
      return;
    if (loaded) this.notice = null;
    if (this.media?.path !== path || this.media.session !== session) {
      this.notice = null;
      const epoch = ++this.epoch;
      this.media = null;
      if (!path) return;
      try {
        const reply = await this.job({ kind: 'list', path }, epoch);
        if (!this.current(epoch) || !reply) return;
        const tracks = reply.listing?.tracks;
        this.media = {
          path,
          session,
          // Zero usable tracks still opens the chooser to explain limitations.
          usable: tracks?.length
            ? tracks.filter((t) => !t.unavailable).length
            : null,
        };
      } catch {
        // A failed probe must not interrupt media opening or retry on every poll.
        if (this.current(epoch))
          this.media = { path, session, usable: 'retry' };
        return;
      }
    }
    if (
      !loaded &&
      !this.subtitles.snapshot.loaded &&
      !this.seen.has(path) &&
      typeof this.media.usable === 'number'
    ) {
      this.seen.add(path);
      this.notice = { path, count: this.media.usable };
    }
  }
  dismiss() {
    this.notice = null;
  }
  dispose() {
    this.alive = false;
    ++this.epoch;
    if (this.id !== null)
      void extractionAction({ kind: 'cancel', id: this.id }).catch(() => {});
  }
}
