import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wheelViewport } from './waveform-navigation.ts';
const input = {
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  shiftKey: false,
  offsetX: 250,
};

test('A notch pans 1/16 of the view, with proportional pixel deltas', () => {
  for (const event of [
    { deltaY: 100 },
    { deltaY: 3, deltaMode: 1 },
    { deltaX: 1, deltaMode: 2 },
  ])
    assert.deepEqual(wheelViewport(10, 16, 100, 1000, { ...input, ...event }), {
      start: 11,
      span: 16,
    });
  assert.deepEqual(
    wheelViewport(10, 16, 100, 1000, { ...input, deltaY: -12.5 }),
    { start: 9.875, span: 16 },
  );
  assert.deepEqual(
    wheelViewport(0, 16, 100, 1000, { ...input, deltaX: -100 }),
    { start: 0, span: 16 },
  );
  assert.equal(
    wheelViewport(10, 16, 100, 1000, { ...input, deltaY: 100, shiftKey: true }),
    null,
  );
});

test('Ctrl and Cmd zooms keep the pointer anchor', () => {
  for (const modifier of ['ctrlKey', 'metaKey']) {
    const next = wheelViewport(10, 20, 100, 1000, {
      ...input,
      deltaY: -100,
      [modifier]: true,
    });
    assert.deepEqual(next, { start: 11, span: 16 });
    assert.deepEqual(
      wheelViewport(next!.start, next!.span, 100, 1000, {
        ...input,
        deltaY: 100,
        [modifier]: true,
      }),
      { start: 10, span: 20 },
    );
  }
});

test('Invalid and empty wheel events are ignored', () => {
  assert.equal(wheelViewport(0, 20, 0, 1000, { ...input, deltaY: 100 }), null);
  assert.equal(wheelViewport(0, 20, 100, 0, { ...input, deltaY: 100 }), null);
  assert.equal(
    wheelViewport(0, 20, 100, 1000, { ...input, deltaY: NaN }),
    null,
  );
  assert.equal(wheelViewport(0, 20, 100, 1000, input), null);
});

test('Follow pages only at viewport exit and clamps at wrap and EOF', async () => {
  const { playbackViewportStart: page } =
    await import('./waveform-navigation.ts');
  assert.equal(page(0, 19.999, 20, 100), 0);
  assert.equal(page(0, 20, 20, 100), 17.5);
  assert.equal(page(17.5, 17.5, 20, 100), 17.5);
  assert.equal(page(17.5, 17, 20, 100), 14.5);
  assert.equal(page(80, 100, 20, 100), 80);
  assert.equal(page(80, 2, 20, 100), 0);
});

test('Peak requests remain stable during scroll and cover lookahead at viewport density', async () => {
  const { waveformRequestWindow } = await import('./waveform-navigation.ts');
  const initial = waveformRequestWindow(0, 20, 100, 600);
  assert.deepEqual(waveformRequestWindow(9.9, 20, 100, 600), initial);
  assert.deepEqual(initial, { start: 0, end: 50, pixels: 1500 });
  for (const start of [0, 10, 19.9, 20, 49, 80]) {
    const request = waveformRequestWindow(start, 20, 100, 600);
    assert.ok(request.start <= start && request.end >= start + 20);
    assert.equal(request.pixels / (request.end - request.start), 30);
  }
  assert.ok(waveformRequestWindow(0, 20, 100, 3000).pixels <= 4096);
});
