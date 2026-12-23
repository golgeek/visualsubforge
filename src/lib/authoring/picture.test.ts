import { test } from 'node:test';
import assert from 'node:assert/strict';
import { picturePoint, pictureSize, defaultPoint } from './picture.ts';
test('Pointer mapping excludes bars and follows zoom and CSS scale', () => {
  for (const scale of [0.75, 1, 1.25, 2]) {
    for (const zoom of [1, 1.5, 2]) {
      const [width, height] = pictureSize(
        800 * scale,
        600 * scale,
        16 / 9,
        zoom,
      );
      const left = 10 * scale;
      const top = (600 * scale - height) / 2;
      assert.deepEqual(
        picturePoint(
          { width, height, left, top },
          [left + width * 0.9375, top + height * 0.9375],
          [384, 288],
          1,
        ),
        [360, 270],
      );
    }
  }
  assert.deepEqual(pictureSize(800, 320, 4 / 3, 1), [320 * (4 / 3), 320]);
  const box = { width: 384, height: 288, left: 0, top: 0 };
  assert.deepEqual(picturePoint(box, [75, 54], [384, 288], 10), [80, 50]);
  assert.deepEqual(picturePoint(box, [-10, 300], [384, 288], 1), [0, 288]);
});
test('Modern anchor columns run left to right with row one at bottom', () => {
  for (let anchor = 1; anchor <= 9; anchor++) {
    assert.deepEqual(defaultPoint(anchor, [100, 100]), [
      [5, 50, 95][(anchor - 1) % 3],
      [95, 50, 5][Math.floor((anchor - 1) / 3)],
    ]);
  }
});
