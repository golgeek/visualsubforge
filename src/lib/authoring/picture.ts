export type Point = [number, number];
// Both pointer and DOM rectangle use CSS pixels, including on high DPI monitors.
export function pictureSize(
  width: number,
  height: number,
  aspect: number,
  zoom: number,
): Point {
  const w = Math.min(width, height * aspect);
  return [w * zoom, (w * zoom) / aspect];
}
export function picturePoint(
  box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  client: Point,
  canvas: Point,
  snap: number,
): Point {
  function axis(n: number, size: number) {
    const step = Math.max(1, snap);
    return Math.max(0, Math.min(size, Math.round((n * size) / step) * step));
  }
  return [
    axis((client[0] - box.left) / box.width, canvas[0]),
    axis((client[1] - box.top) / box.height, canvas[1]),
  ];
}
export function defaultPoint(anchor: number, canvas: Point): Point {
  return [
    Math.round(canvas[0] * [0.05, 0.5, 0.95][(anchor - 1) % 3]!),
    Math.round(canvas[1] * [0.95, 0.5, 0.05][Math.floor((anchor - 1) / 3)]!),
  ];
}
