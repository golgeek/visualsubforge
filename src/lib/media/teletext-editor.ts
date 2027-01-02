import type { Draft } from '../authoring/stl-draft';
import type { StlFrame } from '../authoring/stl-live.svelte';

type Placement = Draft['settings']['placements'][number];

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Math.round(value)));
}

// layout.rs places the visible text *after* margins and controls. Automatic
// justification shifts the whole encoded line, including its closing cells.
function margins(frame: StlFrame, previous?: Placement) {
  return frame.rows.map((line, i) => {
    const spare = 40 - line.cells;
    switch (previous?.align ?? 2) {
      case 0:
        return previous!.offsets[i]!;
      case 1:
        return 0;
      case 2:
        return Math.floor(spare / 2);
      default:
        return spare;
    }
  });
}

export function translation(
  frame: StlFrame,
  previous: Placement | undefined,
  dx: number,
  dy: number,
) {
  const { rows } = frame;
  if (
    !rows.length ||
    rows.length > 2 ||
    rows.some((r) => r.cells > 40 || !r.characters)
  )
    return null;
  const left = -Math.min(
    ...margins(frame, previous ?? frame.inferred ?? undefined),
  );
  // Closing controls shrink to one or zero at the right edge.
  const right = Math.min(...rows.map((r) => 40 - r.column - r.characters));
  if (!Number.isFinite(left) || left > right) return null;
  return {
    x: clamp(dx, left, right),
    y: clamp(dy, 1 - rows[0]!.row, 22 - rows.at(-1)!.row),
  };
}

export function moveFrame(
  frame: StlFrame,
  previous: Placement | undefined,
  dx: number,
  dy: number,
): Placement | null {
  previous ??= frame.inferred ?? undefined;
  const delta = translation(frame, previous, dx, dy);
  if (!delta || (!delta.x && !delta.y)) return null;
  return {
    cueId: frame.cueId,
    row: frame.rows[0]!.row + delta.y,
    align: delta.x ? 0 : (previous?.align ?? 2),
    offsets: delta.x
      ? margins(frame, previous).map((n) => n + delta.x)
      : (previous?.offsets ?? []),
  };
}

export function copyPosition(
  draft: Draft,
  source: StlFrame,
  frames: StlFrame[],
  selected: ReadonlySet<number>,
): Draft | null {
  const origin = source.rows[0];
  if (!origin || !selected.has(Number(source.cueId))) return null;
  const placements = new Map(
    draft.settings.placements.map((p) => [p.cueId, p]),
  );
  let found = 0;
  let changed = false;
  for (const frame of frames) {
    if (!selected.has(Number(frame.cueId))) continue;
    found++;
    if (frame.cueId === source.cueId) continue;
    const first = frame.rows[0];
    const previous = placements.get(frame.cueId);
    if (!first || !translation(frame, previous, 0, 0)) return null;
    const p = moveFrame(
      frame,
      previous,
      origin.column - first.column,
      origin.row - first.row,
    );
    if (p) {
      placements.set(p.cueId, p);
      changed = true;
    }
  }
  if (!changed || found !== selected.size) return null;
  return {
    ...draft,
    settings: { ...draft.settings, placements: [...placements.values()] },
  };
}
