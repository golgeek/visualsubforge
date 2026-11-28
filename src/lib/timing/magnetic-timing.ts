import type { Cue, TimingSettings } from '../client';
export type { TimingSettings } from '../client';
import { maximumCueTimeMs, type CueBoundary } from './cue-timing.ts';

// Optional editing aid, not an enforced delivery standard.
export const defaultTiming: TimingSettings = {
  enabled: false,
  snapCues: true,
  snapScenes: true,
  cueGapMs: 80,
  sceneBeforeMs: 130,
  sceneAfterMs: 130,
  snapDistancePx: 8,
};
export interface SnapResult {
  milliseconds: number;
  target: 'cue gap' | 'scene buffer' | null;
  reference?: { cueId: number | null; milliseconds: number };
}

// The pointer proposes integer milliseconds. Snap only to valid endpoints;
// ordinary edits may still overlap and keyboard nudges remain exact.
export function snapBoundary(
  milliseconds: number,
  boundary: CueBoundary,
  oppositeMs: number,
  selected: number | null,
  cues: readonly Cue[],
  cuts: readonly number[],
  settings: TimingSettings,
  toleranceMs: number,
  durationMs: number,
  bypass = false,
  timeStepMs = 1,
): SnapResult {
  const unchanged: SnapResult = { milliseconds, target: null };
  if (
    !settings.enabled ||
    bypass ||
    !Number.isFinite(toleranceMs) ||
    toleranceMs < 0
  )
    return unchanged;
  const others = cues.filter((c) => c.id !== selected);
  const cutTimesMs = settings.snapScenes
    ? cuts.map((seconds) => Math.round(seconds * 1000))
    : [];
  const roundOutward = boundary === 'start' ? Math.ceil : Math.floor;
  let best: SnapResult = unchanged;
  let distance = Infinity;
  const consider = (
    endpointMs: number,
    target: NonNullable<SnapResult['target']>,
    reference: NonNullable<SnapResult['reference']>,
  ) => {
    const candidate = roundOutward(endpointMs / timeStepMs) * timeStepMs;
    if (
      !Number.isSafeInteger(candidate) ||
      candidate < 0 ||
      candidate > Math.min(durationMs, maximumCueTimeMs) ||
      (boundary === 'start'
        ? candidate > oppositeMs - timeStepMs
        : candidate < oppositeMs + timeStepMs)
    )
      return;
    const delta = Math.abs(candidate - milliseconds);
    if (delta > toleranceMs || delta > distance) return;
    if (
      cutTimesMs.some(
        (cut) =>
          candidate > cut - settings.sceneBeforeMs &&
          candidate < cut + settings.sceneAfterMs,
      )
    )
      return;
    // A magnetic landing must not be inside another cue or its requested gap.
    // This does not prohibit an intentional overlap made with bypass/manual edits.
    if (
      settings.snapCues &&
      others.some((c) =>
        boundary === 'start'
          ? candidate >= c.startMs && candidate < c.endMs + settings.cueGapMs
          : candidate > c.startMs - settings.cueGapMs && candidate <= c.endMs,
      )
    )
      return;
    // Stable ties: cue gaps before scene buffers, then the earlier time.
    if (
      delta < distance ||
      (delta === distance &&
        (target === best.target
          ? candidate < best.milliseconds
          : target === 'cue gap'))
    ) {
      distance = delta;
      best = { milliseconds: candidate, target, reference };
    }
  };
  if (settings.snapCues)
    for (const cue of others)
      consider(
        boundary === 'start'
          ? cue.endMs + settings.cueGapMs
          : cue.startMs - settings.cueGapMs,
        'cue gap',
        {
          cueId: cue.id,
          milliseconds: boundary === 'start' ? cue.endMs : cue.startMs,
        },
      );
  for (const cut of cutTimesMs)
    consider(
      cut +
        (boundary === 'start'
          ? settings.sceneAfterMs
          : -settings.sceneBeforeMs),
      'scene buffer',
      { cueId: null, milliseconds: cut },
    );
  return best;
}

export interface SnapGuide {
  milliseconds: number;
  label: string;
}
/** Describe the selected legal endpoint; never substitute the cut for its buffer. */
export function snapGuide(
  result: SnapResult,
  cueNumbers: ReadonlyMap<number, number>,
): SnapGuide | null {
  if (!result.target || !result.reference) return null;
  const delta = result.milliseconds - result.reference.milliseconds;
  const target =
    result.reference.cueId === null
      ? 'scene change'
      : cueNumbers.has(result.reference.cueId)
        ? `#${cueNumbers.get(result.reference.cueId)}`
        : 'cue';
  return {
    milliseconds: result.milliseconds,
    label:
      delta === 0
        ? target === 'scene change'
          ? 'Shot change'
          : target
        : `${Math.abs(delta)} ms ${delta > 0 ? 'after' : 'before'} ${target}`,
  };
}
