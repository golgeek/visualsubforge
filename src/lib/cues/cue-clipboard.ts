import { english } from '../i18n/language.ts';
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
  media: Pick<MediaStatus, 'loaded'>,
  editCursorSeconds: number | null,
  clickedMs: number | null,
  text = english,
): string | null {
  const t = text.getFixedT(null, 'availability');
  if (!doc.loaded) return t('subtitles');
  // Rust omits the format projection for loaded SRT documents.
  const format = doc.format?.name ?? 'srt';
  if (action === 'copyCues') {
    if (!['srt', 'ass', 'ssa'].includes(format))
      return t('copyFormat', { format: format.toUpperCase() });
  } else if (format !== 'srt')
    return t('pasteFormat', { format: format.toUpperCase() });
  if (action === 'copyCues' && !selected) return t('atLeastOne');
  if (action !== 'pasteCuesAtCursor') return null;
  if (clickedMs === null && !media.loaded) return t('media');
  if (clickedMs === null && editCursorSeconds === null) return t('cursor');
  return null;
}
export function cursorAnchor(
  clickedMs: number | null,
  positionSeconds: number | null,
) {
  if (clickedMs !== null) return clickedMs;
  if (positionSeconds === null) throw new Error('Place the edit cursor first');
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
