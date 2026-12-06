import { deepEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { captureMarkerAnchor } from './marker-anchor.ts';

const paused = {
  status: { paused: true, positionSeconds: 140.96 },
  editCursorSeconds: 141.002,
  displayedFrameSeconds: 140.958333,
};

test('captured click survives playback and a different displayed frame', () => {
  deepEqual(
    captureMarkerAnchor(141000, {
      ...paused,
      status: { ...paused.status, paused: false },
    }),
    {
      anchorMs: 141000,
      source: 'pointer',
    },
  );
});
test('paused keyboard marker uses measured PTS independently of the playback clock', () => {
  deepEqual(captureMarkerAnchor(null, paused), {
    anchorMs: paused.displayedFrameSeconds * 1000,
    source: 'displayedFrame',
  });
  // A measured displayed frame is valid even without a playback clock sample.
  deepEqual(
    captureMarkerAnchor(null, {
      ...paused,
      status: { paused: true, positionSeconds: null },
    }),
    {
      anchorMs: paused.displayedFrameSeconds * 1000,
      source: 'displayedFrame',
    },
  );
});
test('keyboard captures playback position during a run and exposes missing PTS', () => {
  deepEqual(
    captureMarkerAnchor(null, {
      ...paused,
      status: { ...paused.status, paused: false },
    }),
    {
      anchorMs: 140960,
      source: 'cursor',
    },
  );
  deepEqual(
    captureMarkerAnchor(null, { ...paused, displayedFrameSeconds: null }),
    {
      anchorMs: 141002,
      source: 'cursor',
    },
  );
});
