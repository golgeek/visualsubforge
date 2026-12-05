import type { Cue } from '../client';
import { timeToX } from './timeline.ts';

type Point = { x: number; y: number };
type View = { start: number; span: number; width: number };

export function cueAt(cues: Cue[], selected: number | null, seconds: number) {
  let last: Cue | undefined;
  for (const cue of cues) {
    if (!(cue.startMs / 1000 <= seconds && seconds < cue.endMs / 1000))
      continue;
    if (cue.id === selected) return cue;
    last = cue;
  }
  return last;
}

export function edgeAt(point: Point, view: View, cues: Cue[]) {
  if (point.y < 20) return null;
  let closest: {
    cue: Cue;
    boundary: 'start' | 'end';
    distance: number;
  } | null = null;
  for (const cue of cues)
    for (const boundary of ['start', 'end'] as const) {
      const seconds = cue[boundary === 'start' ? 'startMs' : 'endMs'] / 1000;
      const distance = Math.abs(
        timeToX(seconds, view.start, view.span, view.width) - point.x,
      );
      if (distance <= 6 && (!closest || distance < closest.distance))
        closest = { cue, boundary, distance };
    }
  return closest;
}

export function rangeBoundaryAt(
  x: number,
  view: View,
  range: [number, number] | null,
  nearest = false,
) {
  if (!range) return null;
  const start = Math.abs(
    x - timeToX(range[0], view.start, view.span, view.width),
  );
  const end = Math.abs(
    x - timeToX(range[1], view.start, view.span, view.width),
  );
  if (!nearest && Math.min(start, end) > 6) return null;
  return start <= end ? 'start' : 'end';
}

// Point magnets are actual cue boundaries and cuts. The endpoint editor's
// gap and buffer offsets belong to timing edits.
export function snapPointMs(
  rawMs: number,
  cues: readonly Cue[],
  cuts: readonly number[],
  toleranceMs: number,
) {
  let point = rawMs;
  let closest = toleranceMs;
  function consider(ms: number) {
    const distance = Math.abs(rawMs - ms);
    if (distance <= closest) {
      point = ms;
      closest = distance;
    }
  }
  for (const cue of cues) {
    consider(cue.startMs);
    consider(cue.endMs);
  }
  for (const cut of cuts) consider(Math.round(cut * 1000));
  return point;
}

export function waveformCursor(
  point: Point | null,
  view: View,
  cues: Cue[],
  range: [number, number] | null,
  {
    enabled,
    drag,
    canResize,
  }: {
    enabled: boolean;
    drag: 'edge' | 'range' | null;
    canResize: boolean;
  },
) {
  if (!enabled) return 'default';
  if (drag === 'edge') return 'ew-resize';
  if (drag || !point) return 'crosshair';
  if (rangeBoundaryAt(point.x, view, range)) return 'ew-resize';
  if (canResize && edgeAt(point, view, cues)) return 'ew-resize';
  return 'crosshair';
}
