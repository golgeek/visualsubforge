import type { DocumentSession } from '../document/document-session.svelte';

type Range = {
  generation: number;
  id: number;
  text: string;
  start: number;
  end: number;
  direction: HTMLTextAreaElement['selectionDirection'];
};

// The textarea uses UTF-16 and LF. Keep its exact raw draft until the user
// resolves it. Never reinterpret the same offsets in different accepted text.
export class PluginSelection {
  private captured: Range | undefined;
  private accepted: { range: Range; revision: number } | undefined;
  private forwarding = false;
  private origin?: HTMLTextAreaElement | undefined;

  // Direct manipulation can prevent focus transfer. Track pointer intent too,
  // but keep the editor origin through the menu or Split button's own blur.
  enter(target: EventTarget | null, editor?: HTMLTextAreaElement) {
    if (target instanceof Element && target.closest('[data-plugin-launcher]'))
      return;
    this.origin = target === editor ? editor : undefined;
  }

  async fromPalette(open: () => Promise<void>) {
    // Closing discovery can restore focus and resume playback following. Keep
    // the original range so a different cue cannot inherit the command.
    this.forwarding = true;
    try {
      await open();
    } finally {
      this.forwarding = false;
    }
  }

  capture(doc: DocumentSession, editor?: HTMLTextAreaElement) {
    if (this.forwarding) return;
    this.captured =
      editor && editor === this.origin && doc.selected !== null
        ? {
            generation: doc.snapshot.generation,
            id: doc.selected,
            text: editor.value,
            start: editor.selectionStart,
            end: editor.selectionEnd,
            direction: editor.selectionDirection,
          }
        : undefined;
  }

  private sameCue(doc: DocumentSession, range: Range) {
    return (
      doc.snapshot.generation === range.generation &&
      doc.selected === range.id &&
      doc.selectedIds.size === 1 &&
      doc.selectedIds.has(range.id)
    );
  }

  read(doc: DocumentSession): [number, number] | null | string {
    const range = this.captured;
    if (!range) return null;
    if (!this.sameCue(doc, range)) {
      if (range.start === range.end && doc.selectedIds.size > 1) return null;
      return 'Select text in a single cue and reopen Subtitle plugins.';
    }
    if (range.text !== doc.text)
      return 'The editor text changed. Place the caret again and reopen Subtitle plugins.';
    return [range.start, range.end];
  }

  applied(doc: DocumentSession) {
    const range = this.captured;
    this.accepted =
      range && this.sameCue(doc, range)
        ? { range, revision: doc.snapshot.revision }
        : undefined;
  }

  restore(
    doc: DocumentSession,
    editor: HTMLTextAreaElement | undefined,
    undoRevision?: number,
  ) {
    const accepted = this.accepted;
    const range = accepted?.range;
    if (
      !range ||
      !editor ||
      !this.sameCue(doc, range) ||
      editor.value !== doc.text ||
      doc.dirty
    )
      return;
    if (undoRevision !== undefined) {
      if (undoRevision !== accepted.revision || editor.value !== range.text)
        return;
      this.accepted = undefined;
    } else if (
      doc.snapshot.revision !== accepted.revision ||
      this.captured !== range
    )
      return;
    editor.focus({ preventScroll: true });
    // Preserve the selected replacement when the surrounding text survived.
    const delta = editor.value.length - range.text.length;
    const replaced =
      editor.value.startsWith(range.text.slice(0, range.start)) &&
      editor.value.endsWith(range.text.slice(range.end));
    const end = replaced ? range.end + delta : range.end;
    editor.setSelectionRange(
      range.start === range.end ? end : range.start,
      end,
      range.direction,
    );
  }
}
