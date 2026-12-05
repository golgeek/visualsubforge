import { clamp, viewport } from './timeline.ts';

interface WheelInput {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  offsetX: number;
}

// Pure viewport navigation. No transport position or document state is changed.
// Modifiers choose pan or zoom. The dominant axis supplies a trackpad delta.
export function wheelViewport(
  start: number,
  span: number,
  duration: number,
  width: number,
  input: WheelInput,
): { start: number; span: number } | null {
  if (
    duration <= 0 ||
    width <= 0 ||
    span <= 0 ||
    ![
      start,
      span,
      duration,
      width,
      input.deltaX,
      input.deltaY,
      input.offsetX,
    ].every(Number.isFinite)
  )
    return null;
  const steps = wheelSteps(input);
  if (!steps || input.shiftKey) return null;
  if (!input.ctrlKey && !input.metaKey)
    return viewport(start + (steps * span) / 16, span, duration);
  return anchoredZoom(
    start,
    span,
    duration,
    input.offsetX / width,
    1.25 ** clamp(steps, -16, 16),
  );
}

export function anchoredZoom(
  start: number,
  span: number,
  duration: number,
  anchor: number,
  factor: number,
) {
  const nextSpan = viewport(0, span * factor, duration).span;
  return viewport(
    start + clamp(anchor, 0, 1) * (span - nextSpan),
    nextSpan,
    duration,
  );
}

// Browsers commonly deliver a wheel notch as 100 CSS pixels or three lines.
// Keep fractional trackpad and pinch deltas proportional to their distance.
export function wheelSteps(
  input: Pick<WheelInput, 'deltaX' | 'deltaY' | 'deltaMode'>,
) {
  const delta =
    Math.abs(input.deltaX) > Math.abs(input.deltaY)
      ? input.deltaX
      : input.deltaY;
  return delta / (input.deltaMode === 0 ? 100 : input.deltaMode === 1 ? 3 : 1);
}

export function playbackViewportStart(
  start: number,
  position: number,
  span: number,
  duration: number,
): number {
  if (position >= start && position < start + span) return start;
  return viewport(position - span / 8, span, duration).start;
}

// A stable, padded request window avoids discarding every asynchronous peak
// response as the visible viewport follows playback. Preserve pixel density.
export function waveformRequestWindow(
  start: number,
  span: number,
  duration: number,
  width: number,
) {
  const step = span / 2;
  const left = Math.max(0, Math.floor(start / step) * step - step);
  const end = Math.min(duration, left + span * 2.5);
  return {
    start: left,
    end,
    pixels: Math.min(
      4096,
      Math.max(1, Math.ceil((width * (end - left)) / span)),
    ),
  };
}
