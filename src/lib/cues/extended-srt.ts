import type { DocumentSnapshot } from '../client';

// Imported STL uses an SRT working copy, not an SRT delivery format.
// Keep the opt-in local to the current cue; comments aren't formatting.
export function srtEditing(doc: DocumentSnapshot, text: string) {
  if (doc.stlSource) return { prompt: false, extended: true };
  if (doc.format && doc.format.name !== 'srt')
    return { prompt: false, extended: false };
  const extended =
    /\{\\[1-4]?[a-z][^{}\r\n]*\}|<\/?(?:b|i|u|s|font|br)(?:\s[^<>\r\n]*)?\/?>/i.test(
      text,
    );
  return { prompt: true, extended };
}
