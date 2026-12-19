import { english } from '../i18n/language.ts';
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

interface Landing {
  readonly milliseconds: number;
  readonly referenceMs: number;
  readonly cueId: number | null;
}

export interface SnapIndex {
  readonly start: readonly Landing[];
  readonly end: readonly Landing[];
  readonly timeStepMs: number;
}

// A candidate is always an integer. Express every exclusion as a closed
// interval of integer milliseconds, preserving the open/closed R08 edges.
function legalLandings(
  boundary: CueBoundary,
  cues: readonly Cue[],
  cutTimes: readonly number[],
  settings: TimingSettings,
  step: number,
): Landing[] {
  const start = boundary === 'start';
  const round = start ? Math.ceil : Math.floor;
  const candidates: Landing[] = [];
  const windows: { first: number; last: number }[] = [];
  function add(referenceMs: number, offset: number, cueId: number | null) {
    const milliseconds = round((referenceMs + offset) / step) * step;
    if (Number.isSafeInteger(milliseconds) && milliseconds >= 0)
      candidates.push({ milliseconds, referenceMs, cueId });
  }
  function exclude(first: number, last: number) {
    if (first <= last) windows.push({ first, last });
  }
  for (const cue of cues) {
    if (start) {
      add(cue.endMs, settings.cueGapMs, cue.id);
      exclude(
        Math.ceil(cue.startMs),
        Math.ceil(cue.endMs + settings.cueGapMs) - 1,
      );
    } else {
      add(cue.startMs, -settings.cueGapMs, cue.id);
      exclude(
        Math.floor(cue.startMs - settings.cueGapMs) + 1,
        Math.floor(cue.endMs),
      );
    }
  }
  for (const cut of cutTimes) {
    add(cut, start ? settings.sceneAfterMs : -settings.sceneBeforeMs, null);
    exclude(
      Math.floor(cut - settings.sceneBeforeMs) + 1,
      Math.ceil(cut + settings.sceneAfterMs) - 1,
    );
  }

  // Stable sort keeps the first input reference at a shared landing, with
  // cue gaps inserted before scenes. Sweep the prefix maximum of interval ends
  // once: overlapping and nested windows cannot hide an earlier, longer one.
  candidates.sort((a, b) => a.milliseconds - b.milliseconds);
  windows.sort((a, b) => a.first - b.first);
  let nextWindow = 0;
  let blockedThrough = -Infinity;
  return candidates.filter(({ milliseconds }, i) => {
    while (
      nextWindow < windows.length &&
      windows[nextWindow]!.first <= milliseconds
    ) {
      blockedThrough = Math.max(blockedThrough, windows[nextWindow++]!.last);
    }
    return (
      milliseconds > blockedThrough &&
      candidates[i - 1]?.milliseconds !== milliseconds
    );
  });
}

export function buildSnapIndex(
  cues: readonly Cue[],
  cuts: readonly number[],
  settings: TimingSettings,
  selected: number | null,
  timeStepMs = 1,
): SnapIndex | null {
  if (!settings.enabled) return null;
  const others = settings.snapCues
    ? cues.filter((cue) => cue.id !== selected)
    : [];
  const cutTimes = settings.snapScenes
    ? cuts.map((seconds) => Math.round(seconds * 1000))
    : [];
  return {
    start: legalLandings('start', others, cutTimes, settings, timeStepMs),
    end: legalLandings('end', others, cutTimes, settings, timeStepMs),
    timeStepMs,
  };
}

export function snapBoundary(
  index: SnapIndex | null,
  milliseconds: number,
  boundary: CueBoundary,
  oppositeMs: number,
  toleranceMs: number,
  durationMs: number,
  bypass = false,
): SnapResult {
  const unchanged = { milliseconds, target: null };
  if (!index || bypass || !Number.isFinite(toleranceMs) || toleranceMs < 0)
    return unchanged;

  const landings = index[boundary];
  let min = 0;
  let max = Infinity;
  const mediaLimit = Math.min(durationMs, maximumCueTimeMs);
  if (mediaLimit < max) max = mediaLimit;
  if (boundary === 'start' && oppositeMs - index.timeStepMs < max)
    max = oppositeMs - index.timeStepMs;
  if (boundary === 'end' && oppositeMs + index.timeStepMs > min)
    min = oppositeMs + index.timeStepMs;
  // Seek from the pointer (or the nearest allowed bound). After static
  // exclusions and duplicate landings have been removed, only its two
  // neighbours can win, even when tolerance covers the whole document.
  const pivot =
    milliseconds < min ? min : milliseconds > max ? max : milliseconds;
  let low = 0,
    high = landings.length;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (landings[mid]!.milliseconds < pivot) low = mid + 1;
    else high = mid;
  }
  let best: Landing | undefined;
  let distance = Infinity;
  for (const candidate of [landings[low - 1], landings[low]]) {
    if (
      !candidate ||
      candidate.milliseconds < min ||
      candidate.milliseconds > max
    )
      continue;
    const delta = Math.abs(candidate.milliseconds - milliseconds);
    if (
      delta <= toleranceMs &&
      (delta < distance ||
        (delta === distance &&
          candidate.cueId !== null &&
          best?.cueId === null))
    ) {
      distance = delta;
      best = candidate;
    }
  }
  return best
    ? {
        milliseconds: best.milliseconds,
        target: best.cueId === null ? 'scene buffer' : 'cue gap',
        reference: { cueId: best.cueId, milliseconds: best.referenceMs },
      }
    : unchanged;
}

export interface SnapGuide {
  milliseconds: number;
  label: string;
}
/** Describe the selected legal endpoint; never substitute the cut for its buffer. */
export function snapGuide(
  result: SnapResult,
  cueNumbers: ReadonlyMap<number, number>,
  text = english,
): SnapGuide | null {
  if (!result.target || !result.reference) return null;
  const delta = result.milliseconds - result.reference.milliseconds;
  const t = text.getFixedT(null, 'waveform');
  const target =
    result.reference.cueId === null
      ? t('scene')
      : cueNumbers.has(result.reference.cueId)
        ? `#${cueNumbers.get(result.reference.cueId)}`
        : t('cue');
  return {
    milliseconds: result.milliseconds,
    label:
      delta === 0
        ? result.reference.cueId === null
          ? t('shot')
          : target
        : t(delta > 0 ? 'afterTarget' : 'beforeTarget', {
            ms: Math.abs(delta),
            target,
          }),
  };
}
