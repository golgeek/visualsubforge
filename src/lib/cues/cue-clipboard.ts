import type { CuePasteReply, DocumentSnapshot, MediaStatus } from '../client';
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
  const format = doc.format?.name ?? 'srt';
  if (action === 'copyCues') {
    if (!['srt', 'ass', 'ssa'].includes(format))
      return `Copy Cues supports SRT, ASS and SSA (current format: ${format.toUpperCase()})`;
  } else if (format !== 'srt')
    return `Pasting cues requires SRT (current format: ${format.toUpperCase()})`;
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

export function transferLossNotice(loss: CuePasteReply['loss']) {
  if (!loss) return '';
  const omitted: string[] = [];
  if (loss.styles) omitted.push('styles');
  if (loss.scriptInfo) omitted.push('script info');
  if (loss.layers) omitted.push(`layer/marked (${loss.layers})`);
  if (loss.margins) omitted.push(`margins (${loss.margins})`);
  if (loss.actors) omitted.push(`actor/name (${loss.actors})`);
  if (loss.effects) omitted.push(`effects (${loss.effects})`);
  if (loss.bracedComments)
    omitted.push(`braced comments (${loss.bracedComments})`);
  const notes = [];
  if (omitted.length) notes.push('SRT omits ' + omitted.join(', '));
  if (loss.comments) notes.push(`Skipped Comment records: ${loss.comments}`);
  if (loss.emptyEvents) notes.push(`Skipped empty events: ${loss.emptyEvents}`);
  if (loss.nonzeroWrapStyle)
    notes.push('Nonzero WrapStyle: soft breaks may render differently');
  return notes.map((note) => ' · ' + note).join('');
}
