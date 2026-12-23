import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mark, splitLyric, boundaries } from './lyrics.ts';
const phrase = ['東', '京', ''].map((text) => ({ text, cs: 10, sweep: true }));
test('late taps conserve the phrase and can retime an empty rest', () => {
  const next = mark(phrase, 0, 24);
  assert.deepEqual(
    next.map((p) => p.cs),
    [24, 0, 6],
  );
  assert.deepEqual(
    boundaries(mark(next, 1, 27)).map((p) => p.end),
    [24, 27, 30],
  );
  assert.deepEqual(mark(next, 1, 23), next);
  assert.deepEqual(
    mark(phrase, 1, 11).map((p) => p.cs),
    [10, 1, 19],
  );
  assert.equal(phrase[0]!.cs, 10);
});
test('Unicode splits preserve odd centiseconds and complete graphemes', () => {
  const part = { text: 'e\u0301東京', cs: 51, sweep: false };
  assert.equal(splitLyric(part, 1), null);
  assert.deepEqual(
    splitLyric(part, 2)?.map((p) => [p.text, p.cs]),
    [
      ['e\u0301', 25],
      ['東京', 26],
    ],
  );
});
