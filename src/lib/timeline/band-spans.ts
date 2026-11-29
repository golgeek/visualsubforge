export type BandSpan = readonly [left: number, right: number];

/** All coordinates are backing pixels. Input may be in document order. */
export function* bandSpans(
  intervals: Iterable<BandSpan>,
  width: number,
): Generator<BandSpan> {
  const columns = new Map<number, [number, number]>();
  for (const [from, to] of intervals) {
    const left = Math.max(0, from);
    const right = Math.min(width, to);
    if (right <= left) continue;

    // Even a clipped sliver of a wide band retains its original hatch phase.
    if (to - from >= 1) {
      yield* columns.values();
      columns.clear();
      yield [left, right];
      continue;
    }

    // A narrow interval touches at most two columns. Retain the actual
    // covered extent in each, including fractional edges at the viewport.
    for (let col = Math.floor(left); col < right; col++) {
      const a = Math.max(left, col);
      const b = Math.min(right, col + 1);
      const span = columns.get(col);
      if (span) {
        span[0] = Math.min(span[0], a);
        span[1] = Math.max(span[1], b);
      } else columns.set(col, [a, b]);
    }
  }
  yield* columns.values();
}
