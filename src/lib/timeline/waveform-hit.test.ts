import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeCueIds } from '../cues/cue-following.ts';
import { cueAt, waveformCursor } from './waveform-hit.ts';

test('cursor follows drag, edge, overlapping cue selection and exact range', () => {
  const cues = [
    { id: 1, startMs: 1000, endMs: 3000, text: 'one' },
    { id: 2, startMs: 1500, endMs: 3500, text: 'two' },
  ];
  function at(
    x: number,
    {
      y = 30,
      enabled = true,
      drag = null,
      selected = null,
      range = null,
    }: {
      y?: number;
      enabled?: boolean;
      drag?: 'edge' | 'range' | null;
      selected?: number | null;
      range?: [number, number] | null;
    } = {},
  ) {
    return waveformCursor(
      { x, y },
      { start: 0, span: 5, width: 500 },
      cues,
      selected,
      range,
      { enabled, drag, canResize: true, canSelect: true },
    );
  }
  assert.equal(at(100, { enabled: false, drag: 'edge' }), 'default');
  assert.equal(at(400, { drag: 'edge' }), 'ew-resize');
  assert.equal(at(100, { drag: 'range' }), 'crosshair');
  assert.equal(at(106), 'ew-resize');
  assert.equal(at(107), 'pointer');
  assert.equal(at(200, { selected: 1, range: [1, 3] }), 'crosshair');
  assert.equal(at(200, { selected: 1, range: null }), 'pointer');
  assert.equal(at(200, { selected: 1, range: [1, 2] }), 'pointer');
  assert.equal(at(200, { y: 19 }), 'crosshair');
  assert.equal(at(400), 'crosshair');
});

function adjoiningCues(boundary: number) {
  return [
    { id: 1, startMs: boundary - 1, endMs: boundary, text: 'left' },
    { id: 2, startMs: boundary, endMs: boundary + 1, text: 'right' },
  ];
}

test('waveform chooses the right cue at shared millisecond boundaries', () => {
  for (const boundary of [1000, 1001]) {
    const cues = adjoiningCues(boundary);
    for (const [offset, expected] of [
      [-0.001, 1],
      [0, 2],
      [0.001, 2],
    ] as const)
      assert.equal(cueAt(cues, 1, (boundary + offset) / 1000)?.id, expected);
  }
});

test('waveform hits agree with cue following at every boundary through 20 seconds', () => {
  for (let boundary = 1; boundary <= 20_000; boundary++) {
    const cues = adjoiningCues(boundary);
    const seconds = boundary / 1000;
    assert.equal(
      cueAt(cues, null, seconds)?.id,
      activeCueIds(cues, seconds)[0],
      String(boundary),
    );
  }
});
