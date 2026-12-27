import assert from 'node:assert/strict';
import test from 'node:test';
import { observeLyricLoop, pausedSurface } from './station.mjs';

const start = {
  kind: 'startRun',
  start: 13,
  end: 15,
  looping: true,
  audition: 'whole',
};

async function observe(statuses) {
  const calls = [];
  const invoke = async (name, { session, action }) => {
    assert.equal(name, 'media_action');
    calls.push(action);
    assert.equal(session, action.kind === 'status' ? 0 : 7);
    if (action.kind !== 'status') return;
    assert.ok(statuses.length, 'unexpected poll');
    return { session: 7, error: null, loopActive: true, ...statuses.shift() };
  };
  globalThis.window = { __TAURI__: { core: { invoke } } };
  try {
    return await observeLyricLoop(7, start);
  } finally {
    delete globalThis.window;
    assert.deepEqual(calls[0], start);
    assert.deepEqual(calls.at(-1), { kind: 'stopRun' });
    assert.equal(statuses.length, 0);
  }
}

test('observe late playback, a settled return and the second attack before stopping', async () => {
  const result = await observe([
    { positionSeconds: 13.9 },
    { positionSeconds: 14.7 },
    { positionSeconds: 13, seeking: true },
    { positionSeconds: 13.9 },
    { positionSeconds: 13.1 },
    { positionSeconds: 13.85 },
  ]);
  assert.deepEqual(result, { samples: [13.9, 14.7, 13.9, 13.1, 13.85] });
});

test('report media, session and loop errors and always stop the original run', async () => {
  for (const change of [
    { error: 'Failed' },
    { session: 8 },
    { loopActive: false },
  ]) {
    const result = await observe([{ positionSeconds: 13.1, ...change }]);
    assert.ok(result.failure);
  }
});

test('require a fresh, settled native submission at the expected frame', () => {
  const settled = pausedSurface(9, 30);
  const frame = (renderedFrames, displayedFrameSeconds = 0.5) =>
    settled({
      renderedFrames,
      framePreviewAvailable: true,
      displayedFrameSeconds,
    });
  for (let i = 0; i < 4; ++i) {
    assert.equal(frame(9), false);
    assert.equal(frame(10, 0.483), false);
  }
  assert.equal(frame(11), false);
  assert.equal(frame(11), false);
  assert.equal(frame(12), false);
  assert.equal(frame(12), false);
  assert.equal(settled(null), false);
  assert.equal(frame(12), false);
  assert.equal(frame(12), false);
  assert.equal(frame(12), true);
});
