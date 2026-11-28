// Same 2h 46m 40s viewport and pointer path for both engines and all densities.
export const durationMs = 10_000_000;
export const width = 1000;
export const cuts = Array.from(
  { length: 1250 },
  (_, i) => (i * 8000 + 2303) / 1000,
);
export function makeCues(count: number) {
  const stride = durationMs / count;
  return Array.from({ length: count }, (_, i) => {
    const startMs = Math.floor((i * stride) / 10) * 10;
    return { id: i + 1, startMs, endMs: startMs + 10, text: 'Caption' };
  });
}
export function offset(sample: number) {
  return 6 + (sample % 32);
}
