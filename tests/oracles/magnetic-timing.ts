// Frozen linear R08 reference. Only tests import this module.
import type { Cue, TimingSettings } from '../../src/lib/client';
import type { SnapResult } from '../../src/lib/timing/magnetic-timing';
import {
  maximumCueTimeMs,
  type CueBoundary,
} from '../../src/lib/timing/cue-timing.ts';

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
