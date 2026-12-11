// Stable IDs, file-order ranges, and one primary cue for the editor draft.
export type SelectionMode =
  'replace' | 'toggle' | 'range' | 'addRange' | 'focus';
export interface CueSelection {
  ids: ReadonlySet<number>;
  primary: number | null;
  anchor: number | null;
}
export function selectCues(
  order: readonly { id: number }[],
  before: CueSelection,
  id: number | null,
  mode: SelectionMode,
): CueSelection {
  // Playback and activation can focus an editor outside an explicit group.
  // A clean editor in a playback gap has no target, but the group still exists.
  if (mode === 'focus' && before.ids.size > 1)
    return { ...before, primary: id };
  if (mode === 'focus') mode = 'replace';
  const index = order.findIndex((cue) => cue.id === id);
  const targetCue = order[index];
  if (!targetCue) return { ids: new Set(), primary: null, anchor: null };
  const target = targetCue.id;
  if (mode === 'replace')
    return { ids: new Set([target]), primary: target, anchor: target };
  const ids = new Set(mode === 'range' ? [] : before.ids);
  if (mode === 'toggle') {
    if (ids.has(target)) ids.delete(target);
    else ids.add(target);
    return {
      ids,
      primary: ids.has(target)
        ? target
        : (order.find((c) => ids.has(c.id))?.id ?? null),
      anchor: target,
    };
  }
  const anchorIndex = order.findIndex((c) => c.id === before.anchor);
  const anchor = anchorIndex < 0 ? index : anchorIndex;
  for (const cue of order.slice(
    Math.min(anchor, index),
    Math.max(anchor, index) + 1,
  ))
    ids.add(cue.id);
  return { ids, primary: target, anchor: order[anchor]?.id ?? target };
}
export function reconcileSelection(
  order: readonly { id: number }[],
  before: CueSelection,
  primary: number | null,
): CueSelection {
  const available = new Set(order.map((c) => c.id));
  const ids = new Set([...before.ids].filter((id) => available.has(id)));
  const preserveGroup =
    before.ids.size > 1 &&
    ids.size > 0 &&
    (before.primary === null ||
      !before.ids.has(before.primary) ||
      !available.has(before.primary));
  if (!preserveGroup && primary !== null && available.has(primary))
    ids.add(primary);
  return {
    ids,
    primary,
    anchor:
      before.anchor !== null && available.has(before.anchor)
        ? before.anchor
        : primary,
  };
}

export function selectAllCues(
  order: readonly { id: number }[],
  primary: number | null,
): CueSelection {
  return { ids: new Set(order.map((c) => c.id)), primary, anchor: primary };
}

export function insertedSelection(ids: readonly number[]): CueSelection {
  const primary = ids[0] ?? null;
  return { ids: new Set(ids), primary, anchor: primary };
}

// File positions, not stable cue IDs or row numbers in a filtered view.
export function cueNumberRanges(
  cues: readonly { id: number }[],
  selected: ReadonlySet<number>,
): string {
  const ranges: string[] = [];
  for (let i = 0; i < cues.length; i++) {
    if (!selected.has(cues[i]!.id)) continue;
    const start = i + 1;
    while (i + 1 < cues.length && selected.has(cues[i + 1]!.id)) i++;
    ranges.push(start === i + 1 ? `#${start}` : `#${start}–${i + 1}`);
  }
  return ranges.join(', ');
}
