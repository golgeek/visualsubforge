import type { DocumentSnapshot, MediaStatus } from '../client';

export type StyleFrames = {
  status: MediaStatus;
  settled: number | null;
  onseek: (seconds: number) => Promise<boolean>;
};

// ASS and SSA store blue, green, red from high to low byte. Some
// editors use signed decimal words. Keep all untouched bytes on edits.
export function parseColor(source: string) {
  const raw = source.trim();
  const hex = /^&H([0-9a-f]{1,8})&?$/i.exec(raw);
  const number = hex
    ? Number.parseInt(hex[1]!, 16)
    : /^[+-]?\d+$/.test(raw)
      ? Number(raw)
      : NaN;
  if (!Number.isInteger(number) || number < -2147483648 || number > 4294967295)
    return null;
  const bytes = (number >>> 0).toString(16).padStart(8, '0').toUpperCase();
  return {
    rgb: '#' + bytes.slice(6) + bytes.slice(4, 6) + bytes.slice(2, 4),
    opacity: 255 - (number >>> 24),
  };
}
export function encodeColor(rgb: string, opacity: number, ssa: boolean) {
  if (
    !/^#[0-9a-f]{6}$/i.test(rgb) ||
    !Number.isInteger(opacity) ||
    opacity < 0 ||
    opacity > 255
  )
    return null;
  const bgr = (rgb.slice(5) + rgb.slice(3, 5) + rgb.slice(1, 3)).toUpperCase();
  const alpha = (255 - opacity).toString(16).padStart(2, '0').toUpperCase();
  return ssa
    ? String(Number.parseInt(alpha + bgr, 16) | 0)
    : '&H' + alpha + bgr;
}

export const anchors = [
  { name: 'topLeft', ass: 7, ssa: 5 },
  { name: 'topCenter', ass: 8, ssa: 6 },
  { name: 'topRight', ass: 9, ssa: 7 },
  { name: 'middleLeft', ass: 4, ssa: 9 },
  { name: 'middleCenter', ass: 5, ssa: 10 },
  { name: 'middleRight', ass: 6, ssa: 11 },
  { name: 'bottomLeft', ass: 1, ssa: 1 },
  { name: 'bottomCenter', ass: 2, ssa: 2 },
  { name: 'bottomRight', ass: 3, ssa: 3 },
] as const;

export function usage(cues: DocumentSnapshot['cues'], style: string | null) {
  let total = 0,
    overrides = 0;
  const samples: { index: number; startMs: number; text: string }[] = [];
  if (style !== null)
    for (const [index, cue] of cues.entries()) {
      if (cue.style !== style) continue;
      total++;
      if (
        /\{[^{}]*\\(?:[1-4]?[ca]|fn|fs|[biu]|s\d|pos|move|shad|r)/i.test(
          cue.text,
        )
      )
        overrides++;
      if (samples.length < 5)
        samples.push({
          index,
          startMs: cue.startMs,
          text: cue.text.slice(0, 320),
        });
    }
  return { total, overrides, samples };
}
