import type { LyricSegment } from '../client';

export function boundaries(parts: readonly LyricSegment[]) {
  let total = 0;
  return parts.map((part) => {
    const start = total;
    total += part.cs;
    return { start, end: total };
  });
}

// Keep subsequent absolute boundaries fixed. A late live tap can pass
// several suggested endpoints, leaving those future syllables untimed.
export function mark(
  parts: readonly LyricSegment[],
  index: number,
  end: number,
) {
  const times = boundaries(parts);
  const old = times[index];
  if (!old || !Number.isInteger(end) || end < old.start) return parts.slice();
  const next = parts.slice();
  next[index] = { ...parts[index]!, cs: end - old.start };
  let difference = end - old.end;
  for (let i = index + 1; i < parts.length && difference !== 0; i++) {
    const change = Math.min(difference, parts[i]!.cs);
    next[i] = { ...parts[i]!, cs: parts[i]!.cs - change };
    difference -= change;
  }
  return next;
}
export function splitLyric(part: LyricSegment, offset: number) {
  if (
    offset <= 0 ||
    offset >= part.text.length ||
    typeof Intl.Segmenter !== 'function'
  )
    return null;
  const chars = new Intl.Segmenter(undefined, {
    granularity: 'grapheme',
  }).segment(part.text);
  if (
    chars.containing(offset)?.index !== offset ||
    part.text[offset - 1] === '\\'
  )
    return null;
  const cs = Math.floor(part.cs / 2);
  return [
    { ...part, cs, text: part.text.slice(0, offset) },
    { ...part, cs: part.cs - cs, text: part.text.slice(offset) },
  ];
}
