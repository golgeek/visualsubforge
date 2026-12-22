import type { DocumentSnapshot } from '../client';
export type Cue = DocumentSnapshot['cues'][number];
export type Assignment = NonNullable<Cue['assignment']>;
export type Role = Assignment['role'];

export function suggestedRole(cue: Cue): Role {
  const name = cue.style?.toLowerCase() ?? '';
  if (
    /mask|drawing|shape|masque/.test(name) ||
    /\{[^{}]*\\p[1-9]/.test(cue.text)
  )
    return 'mask';
  if (
    /song|lyric|karaoke|chanson|paroles|^(op|ed)\b/.test(name) ||
    /\{[^{}]*\\[kK][fo]?\d/.test(cue.text)
  )
    return 'lyric';
  if (
    /sign|title|panel|panneau|titre/.test(name) ||
    /\{[^{}]*\\(pos|move)\(/.test(cue.text)
  )
    return 'sign';
  return 'speech';
}

export function suggestion(role: Role): Assignment {
  return {
    role,
    group: { speech: 1, sign: 2, lyric: 3, mask: 4 }[role],
    locked: role === 'mask' || role === 'sign',
  };
}

// Compute intervals of unchanged membership once per review. Retaining every
// active pair would use quadratic space for a dense stack of sign layers.
export function sharedIntervals(cues: Cue[]) {
  const edges = new Map<number, number>();
  for (const { startMs, endMs } of cues) {
    edges.set(startMs, (edges.get(startMs) ?? 0) + 1);
    edges.set(endMs, (edges.get(endMs) ?? 0) - 1);
  }
  let active = 0,
    previous = 0;
  const spans: { start: number; end: number; count: number }[] = [];
  for (const [ms, change] of [...edges].sort(([a], [b]) => a - b)) {
    if (active > 1) spans.push({ start: previous, end: ms, count: active });
    previous = ms;
    active += change;
  }
  return spans;
}

export function atTime(cues: Cue[], ms: number) {
  return cues.flatMap((cue, i) =>
    cue.startMs <= ms && ms < cue.endMs ? [i] : [],
  );
}

export function styleIndices(cues: Cue[]) {
  const styles = new Map<string | undefined, number[]>();
  cues.forEach((cue, i) => {
    const style = cue.style ?? undefined;
    const matches = styles.get(style) ?? [];
    matches.push(i);
    styles.set(style, matches);
  });
  return styles;
}
