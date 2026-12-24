import type { DocumentSnapshot } from '../client';

export type EditBase = Pick<DocumentSnapshot, 'generation' | 'revision'> &
  Partial<Pick<DocumentSnapshot, 'cues'>>;

export function reconcileEdit(
  base: EditBase,
  target: number | undefined,
  edited: DocumentSnapshot,
): DocumentSnapshot | undefined {
  if (
    !base.cues ||
    target === undefined ||
    edited.generation !== base.generation ||
    edited.revision < base.revision ||
    edited.revision > base.revision + 1 ||
    edited.cues.length !== 1 ||
    edited.cues[0]?.id !== target
  )
    return;
  const index = base.cues.findIndex((cue) => cue.id === target);
  if (index < 0) return;
  const cues = base.cues.slice();
  cues[index] = edited.cues[0];
  return { ...edited, cues };
}
