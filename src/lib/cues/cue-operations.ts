import type { Cue, DocumentAction } from '../client';

export type CueOperation =
  'createCue' | 'deleteCue' | 'splitCue' | 'mergePrevious' | 'mergeNext';
export const cueOperationLabels: Record<CueOperation, string> = {
  createCue: 'Create cue',
  deleteCue: 'Delete cue',
  splitCue: 'Split at playhead',
  mergePrevious: 'Merge with previous',
  mergeNext: 'Merge with next',
};
export interface OperationContext {
  cues: readonly Cue[];
  selected: number | null;
  loaded: boolean;
  draftDirty: boolean;
  positionSeconds: number | null;
  waitingForPlayhead?: boolean;
  range: readonly [number, number] | null;
  timeStepMs?: number;
}
export interface CueOperationPlan {
  action: DocumentAction;
  selection: number | null | 'created';
}
const maxMilliseconds = 9_999 * 3_600_000 + 3_599_999;
function milliseconds(seconds: number, step: number): number {
  const value = Math.round((seconds * 1000) / step) * step;
  if (!Number.isFinite(seconds) || seconds < 0 || value > maxMilliseconds)
    throw new Error('Cue time must be between zero and 9999:59:59,999.');
  return value;
}

// Pure planning keeps menu, controls and shortcut requests on the same policy.
// This is an interaction preview; Rust revalidates the revision and operation.
export function planCueOperation(
  operation: CueOperation,
  context: OperationContext,
): CueOperationPlan {
  const { cues, selected, loaded, draftDirty, positionSeconds, range } =
    context;
  if (!loaded && operation !== 'createCue')
    throw new Error('Open subtitles or create a cue first.');
  if (draftDirty)
    throw new Error('Apply or revert the current draft before changing cues.');
  const index = cues.findIndex((cue) => cue.id === selected);
  const step = context.timeStepMs ?? 1;
  const cue = cues[index];
  if (operation === 'createCue') {
    if (!range && context.waitingForPlayhead)
      throw new Error('Wait for the playhead to settle');
    const start = range?.[0] ?? positionSeconds ?? (cue?.endMs ?? 0) / 1000;
    const startMs = milliseconds(start, step);
    const endMs = milliseconds(range?.[1] ?? start + 2, step);
    if (endMs <= startMs)
      throw new Error(
        `The new cue needs a range of at least ${step} millisecond${step === 1 ? '' : 's'}.`,
      );
    return {
      action: {
        kind: 'create',
        afterId: cue?.id ?? null,
        startMs,
        endMs,
        text: '',
      },
      selection: 'created',
    };
  }
  if (!cue) throw new Error('Select a cue first.');
  if (operation === 'deleteCue')
    return {
      action: { kind: 'delete', cueId: cue.id },
      selection: cues[index + 1]?.id ?? cues[index - 1]?.id ?? null,
    };
  if (operation === 'splitCue') {
    if (positionSeconds === null)
      throw new Error('Wait for a settled media playhead before splitting.');
    const atMs = milliseconds(positionSeconds, step);
    if (atMs <= cue.startMs || atMs >= cue.endMs)
      throw new Error('Move the playhead strictly inside the selected cue.');
    return {
      action: { kind: 'split', cueId: cue.id, atMs },
      selection: 'created',
    };
  }
  const first = operation === 'mergePrevious' ? cues[index - 1] : cue;
  const second = operation === 'mergePrevious' ? cue : cues[index + 1];
  if (!first || !second)
    throw new Error('There is no cue on that side to merge.');
  return {
    action: { kind: 'merge', firstId: first.id, secondId: second.id },
    selection: first.id,
  };
}

export function reconcileCueSelection(
  before: readonly Cue[],
  after: readonly Cue[],
  selected: number | null,
): number | null {
  if (after.some((cue) => cue.id === selected)) return selected;
  const index = Math.max(
    0,
    before.findIndex((cue) => cue.id === selected),
  );
  return after[Math.min(index, after.length - 1)]?.id ?? null;
}

export function operationSelection(
  plan: CueOperationPlan,
  before: readonly Cue[],
  after: readonly Cue[],
): number | null {
  if (plan.selection !== 'created') return plan.selection;
  const ids = new Set(before.map((cue) => cue.id));
  return after.find((cue) => !ids.has(cue.id))?.id ?? null;
}

export type GroupOperation = 'mergeRun' | 'mergeAsDialog' | 'deleteMany';

// Selection order is transient. Rust takes IDs in document order for both the
// availability read and the revision-guarded command.
export function orderedGroupIds(
  ids: readonly number[],
  cues: readonly Cue[],
): number[] {
  const selected = new Set(ids);
  const ordered = cues
    .filter((cue) => selected.has(cue.id))
    .map((cue) => cue.id);
  if (ordered.length !== ids.length)
    throw new Error('The selected cues changed');
  return ordered;
}

export function planGroupOperation(
  operation: GroupOperation,
  ids: readonly number[],
  cues: readonly Cue[],
): CueOperationPlan {
  const ordered = orderedGroupIds(ids, cues);
  const first = ordered[0];
  if (first === undefined) throw new Error('Select cues first');
  if (operation === 'deleteMany') {
    const selected = new Set(ordered);
    const index = cues.findIndex((cue) => cue.id === first);
    const next = cues.slice(index).find((cue) => !selected.has(cue.id));
    return {
      action: { kind: 'deleteMany', ids: ordered },
      selection: next?.id ?? cues[index - 1]?.id ?? null,
    };
  }
  return {
    action: {
      kind: 'mergeRun',
      ids: ordered,
      dialogue: operation === 'mergeAsDialog',
    },
    selection: first,
  };
}
