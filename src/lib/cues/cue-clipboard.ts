import type { DocumentSnapshot, MediaStatus } from '../client';
export const clipboardActions = [
  'copyCues',
  'pasteCues',
  'pasteCuesAtCursor',
] as const;
export type CueClipboardAction = (typeof clipboardActions)[number];

export function isCueClipboardAction(
  action: string,
): action is CueClipboardAction {
  return clipboardActions.some((id) => id === action);
}
export function clipboardReason(
  action: CueClipboardAction,
  doc: Pick<DocumentSnapshot, 'loaded' | 'format'>,
  selected: number,
  media: Pick<MediaStatus, 'loaded' | 'paused' | 'seeking' | 'positionSeconds'>,
  pending: boolean,
  clickedMs: number | null,
): string | null {
  if (!doc.loaded) return 'Open subtitles first';
  // Rust omits the format projection for loaded SRT documents.
  if (doc.format && doc.format.name !== 'srt')
    return `Whole-cue clipboard operations require SRT (current format: ${doc.format.name.toUpperCase()})`;
  if (action === 'copyCues' && !selected) return 'Select at least one cue';
  if (action !== 'pasteCuesAtCursor') return null;
  if (clickedMs === null && !media.loaded) return 'Open media first';
  if (!media.paused) return 'Pause playback first';
  if (
    clickedMs === null &&
    (pending || media.seeking || media.positionSeconds === null)
  )
    return 'Wait for the playhead to settle';
  return null;
}
export function cursorAnchor(
  clickedMs: number | null,
  positionSeconds: number | null,
) {
  if (clickedMs !== null) return clickedMs;
  if (positionSeconds === null)
    throw new Error('Wait for the playhead to settle');
  return Math.round(positionSeconds * 1000);
}
