import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { importTrack, locationAt, proximity } from './motion.ts';
import type { MotionView } from '../client';
test('The station track has a 4 px bend omitted by a linear move', () => {
  const csv = readFileSync(
    new URL(
      '../../../tests/fixtures/subtitles/station-track.csv',
      import.meta.url,
    ),
    'utf8',
  );
  const result = importTrack(csv, 2000)!;
  assert.equal(result.error, 4);
  assert.deepEqual(result.path, {
    start: [150, 40],
    end: [440, 40],
    bounds: [100, 1800],
  });
  assert.equal(importTrack(csv, 1500), null);
  assert.equal(importTrack('0,5,0\n0,4,0', 100), null);
  assert.equal(importTrack('0,4,2\n99,=1,3', 100), null);
  assert.equal(importTrack(csv.repeat(600), 2000), null);
});
test('Collision checks sample common intervals and visible shot changes', () => {
  const cue = { id: 1, startMs: 1000, endMs: 2000, text: 'West' };
  const view: MotionView = {
    motion: {
      start: [0, 40],
      end: [640, 40],
      bounds: null,
      scaleX: null,
      scaleY: null,
      clip: null,
      rotation: null,
      pitch: null,
      yaw: null,
    },
    anchor: 7,
    canvas: [640, 360],
    layer: '2',
    label: 'West',
    assumed: false,
  };
  assert.deepEqual(locationAt(cue, view, 900), [0, 40]);
  assert.deepEqual(locationAt(cue, view, 1500), [320, 40]);
  assert.deepEqual(locationAt(cue, view, 2200), [640, 40]);
  const other: MotionView = {
    ...view,
    motion: { ...view.motion, start: [160, 40], end: null },
  };
  assert.equal(proximity(cue, view, cue, other, []), null);
  assert.equal(proximity(cue, view, cue, other, [1250]), 1250);
  assert.equal(
    proximity(cue, view, { ...cue, startMs: 2000, endMs: 2100 }, other, [1250]),
    null,
  );
});
