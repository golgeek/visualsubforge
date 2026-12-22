import type { Cue, Motion, MotionView } from '../client';
import { defaultPoint, type Point } from './picture.ts';

export function interpolate(start: Point, end: Point, ratio: number): Point {
  const t = Math.max(0, Math.min(1, ratio));
  return [
    start[0] + (end[0] - start[0]) * t,
    start[1] + (end[1] - start[1]) * t,
  ];
}
export function locationAt(cue: Cue, view: MotionView, ms: number): Point {
  const anchor = view.motion.start ?? defaultPoint(view.anchor, view.canvas);
  if (!view.motion.end) return anchor;
  const [s, e] = view.motion.bounds ?? [0, cue.endMs - cue.startMs];
  return interpolate(
    anchor,
    view.motion.end,
    (ms - cue.startMs - s) / Math.max(1, e - s),
  );
}
// A proximity warning for manual inspection. This cannot measure glyphs,
// shaped lines, drawings or plugin-generated effects.
export function proximity(
  a: Cue,
  av: MotionView,
  b: Cue,
  bv: MotionView,
  cuts: readonly number[],
) {
  const start = Math.max(a.startMs, b.startMs),
    end = Math.min(a.endMs, b.endMs);
  if (start >= end) return null;
  const samples = [start, (start + end) / 2, end - 1, ...cuts];
  for (const ms of samples) {
    if (ms < start || ms >= end) continue;
    const [x, y] = locationAt(a, av, ms),
      [u, v] = locationAt(b, bv, ms);
    if (
      Math.abs(x - u) < av.canvas[0] * 0.2 &&
      Math.abs(y - v) < av.canvas[1] * 0.09
    )
      return Math.round(ms);
  }
  return null;
}
export function importTrack(raw: string, duration: number) {
  if (raw.length > 65536) return null;
  const rows = raw.trim().split(/\r?\n/);
  if (rows.length < 2 || rows.length > 2048) return null;
  const points: { ms: number; point: Point }[] = [];
  for (const line of rows) {
    const fields = line.split(',').map((s) => s.trim());
    if (
      fields.length !== 3 ||
      !fields.every((s) => /^-?\d+(?:\.\d+)?$/.test(s))
    )
      return null;
    const [ms, x, y] = fields.map(Number) as [number, number, number];
    if (
      !Number.isInteger(ms) ||
      ms < 0 ||
      ms > duration ||
      ms <= (points.at(-1)?.ms ?? -1) ||
      Math.max(Math.abs(x), Math.abs(y)) > 1000000
    )
      return null;
    points.push({ ms, point: [x, y] });
  }
  const first = points[0]!,
    last = points.at(-1)!;
  const start = first.point.map(Math.round) as Point,
    end = last.point.map(Math.round) as Point;
  let error = 0;
  for (const { ms, point } of points) {
    const [x, y] = interpolate(
      start,
      end,
      (ms - first.ms) / (last.ms - first.ms),
    );
    error = Math.max(error, Math.hypot(x - point[0], y - point[1]));
  }
  const path: Pick<Motion, 'start' | 'end' | 'bounds'> = {
    start,
    end,
    bounds: [first.ms, last.ms],
  };
  return { path, error: Math.ceil(error * 100) / 100, count: rows.length };
}
