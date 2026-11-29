import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bandSpans, type BandSpan } from './band-spans.ts';

const spans = (bands: BandSpan[], width = 8) => [...bandSpans(bands, width)];

test('empty and offscreen bands produce no spans', () => {
  assert.deepEqual(spans([]), []);
  assert.deepEqual(
    spans([
      [-1, 0],
      [8, 9],
      [4, 4],
    ]),
    [],
  );
});

test('one-device-pixel and overlapping wide bands retain their phases and order', () => {
  assert.deepEqual(spans([[2.5, 3.5]]), [[2.5, 3.5]]);
  const bands: BandSpan[] = [
    [2.5, 6],
    [1.5, 4],
    [2.5, 6],
  ];
  assert.deepEqual(spans(bands), bands);
});

test('sub-pixel bands in any document order share their column extent', () => {
  assert.deepEqual(
    spans([
      [1.75, 1.875],
      [1.25, 1.5],
      [1.1, 1.2],
    ]),
    [[1.1, 1.875]],
  );
});

test('straddling a column boundary contributes to both occupied columns', () => {
  assert.deepEqual(
    spans([
      [1.75, 2.25],
      [2.75, 3],
      [1.5, 1.6],
    ]),
    [
      [1.5, 2],
      [2, 3],
    ],
  );
});

test('a wide band separates narrow runs in paint order', () => {
  assert.deepEqual(
    spans([
      [1.1, 1.2],
      [1, 3],
      [1.5, 1.6],
    ]),
    [
      [1.1, 1.2],
      [1, 3],
      [1.5, 1.6],
    ],
  );
});

test('clip both viewport edges and preserve the slivers of originally wide bands', () => {
  assert.deepEqual(
    spans([
      [-0.25, 0.25],
      [-2, 0.5],
      [7.8, 8.1],
      [7.5, 11],
    ]),
    [
      [0, 0.25],
      [0, 0.5],
      [7.8, 8],
      [7.5, 8],
    ],
  );
});

test('the same logical bands aggregate at DPR 1 and stay independent at DPR 2', () => {
  const bands: BandSpan[] = [
    [0.125, 0.625],
    [0.25, 0.75],
  ];
  assert.deepEqual(spans(bands), [[0.125, 0.75]]);
  const doubled = bands.map(([a, b]): BandSpan => [a * 2, b * 2]);
  assert.deepEqual(spans(doubled, 16), doubled);
});
