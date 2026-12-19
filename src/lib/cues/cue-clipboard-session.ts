import { interfaceText } from '../i18n/interface.svelte';
import { tick } from 'svelte';
import { copyCues, DocumentFailure } from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import type { CueEditing } from './cue-editing.svelte';
import type { CueNavigation } from './cue-navigation.svelte';
import {
  clipboardReason,
  cursorAnchor,
  transferLossNotice,
  type CueClipboardAction,
} from './cue-clipboard';
import { formatTime } from '../timeline/timeline';

export class CueClipboard {
  private pending = false;
  constructor(
    private workspace: Pick<
      Workspace,
      'confirming' | 'disposed' | 'task' | 'notice'
    >,
    private subtitles: Pick<
      DocumentSession,
      'snapshot' | 'selectedIds' | 'dirty' | 'pasteCues' | 'command'
    >,
    private media: Pick<MediaSession, 'status' | 'editCursorSeconds'>,
    private editing: Pick<CueEditing, 'composing' | 'flush'>,
    private navigation: Pick<
      CueNavigation,
      'suspendFollowing' | 'revealSelection' | 'focusDraftField'
    >,
  ) {}
  reason(action: CueClipboardAction, clickedMs: number | null = null) {
    return clipboardReason(
      action,
      this.subtitles.snapshot,
      this.subtitles.selectedIds.size,
      this.media.status,
      this.media.editCursorSeconds,
      clickedMs,
      interfaceText(),
    );
  }
  async run(action: CueClipboardAction, clickedMs: number | null = null) {
    if (
      this.pending ||
      this.workspace.confirming ||
      this.workspace.disposed ||
      this.editing.composing
    )
      return;
    const reason = this.reason(action, clickedMs);
    if (reason) {
      this.workspace.notice = reason;
      return;
    }
    this.pending = true;
    const generation = this.subtitles.snapshot.generation;
    const ids = [...this.subtitles.selectedIds];
    const initialSession = this.media.status.session;
    const anchor =
      action === 'pasteCuesAtCursor'
        ? cursorAnchor(clickedMs, this.media.editCursorSeconds)
        : null;
    try {
      await this.workspace.task(async () => {
        try {
          if (!(await this.editing.flush())) return;
        } catch (error) {
          await this.navigation.focusDraftField();
          throw error;
        }
        const expected = this.subtitles.snapshot;
        const session = this.media.status.session;
        // Flush reactive state from draft settlement before admitting the IPC call.
        await tick();
        if (
          this.workspace.disposed ||
          this.workspace.confirming ||
          this.editing.composing ||
          this.subtitles.dirty
        )
          return;
        if (
          ids.length !== this.subtitles.selectedIds.size ||
          ids.some((id) => !this.subtitles.selectedIds.has(id)) ||
          initialSession !== session ||
          generation !== expected.generation ||
          expected.generation !== this.subtitles.snapshot.generation ||
          expected.revision !== this.subtitles.snapshot.revision ||
          session !== this.media.status.session
        )
          throw new Error(
            'The document or media changed. Review the current selection and invoke the command again.',
          );
        const unavailable = this.reason(action, clickedMs);
        if (unavailable) throw new Error(unavailable);
        const placement =
          anchor !== null
            ? { kind: 'atCursor' as const, cursorMs: anchor }
            : { kind: 'original' as const };
        try {
          const reply =
            action === 'copyCues'
              ? await copyCues(expected, ids)
              : await this.subtitles.pasteCues(expected, placement);
          if (!reply || this.workspace.disposed) return;
          if (action !== 'copyCues') {
            this.navigation.suspendFollowing();
            await this.navigation.revealSelection();
          }
          this.workspace.notice = `${action === 'copyCues' ? 'Copied' : 'Pasted'} ${reply.count} ${reply.count === 1 ? 'cue' : 'cues'} · ${formatTime(reply.startMs)} – ${formatTime(reply.endMs)}${transferLossNotice(reply.loss)}`;
        } catch (error) {
          if (
            action === 'copyCues' &&
            error instanceof DocumentFailure &&
            error.detail.kind === 'outcomeUnknown'
          ) {
            const refreshed = await this.subtitles
              .command({ kind: 'status' })
              .catch(() => false);
            throw new Error(
              error.message +
                (refreshed
                  ? ' — Document refreshed. Check the clipboard before copying again.'
                  : ' — Could not refresh subtitles. Check the document and clipboard before continuing.'),
              { cause: error },
            );
          }
          if (
            error instanceof DocumentFailure &&
            ['staleRevision', 'documentReplaced'].includes(error.detail.kind)
          )
            throw new Error(
              error.message +
                ' Review the current document and invoke the command again.',
              { cause: error },
            );
          throw error;
        }
      });
    } finally {
      this.pending = false;
    }
  }
}
