import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sharedIntervals,
  atTime,
  styleIndices,
  suggestedRole,
  type Cue,
} from './timing-groups.ts';
const cues: Cue[] = [
  {
    id: 1,
    startMs: 1000,
    endMs: 2000,
    style: 'Dialogue',
    text: 'Good morning',
  },
  { id: 2, startMs: 0, endMs: 5000, style: 'Sign', text: 'Station' },
  { id: 3, startMs: 2000, endMs: 4000, style: 'Dialogue', text: 'Goodbye' },
];
test('Shared intervals change membership at touching boundaries even if the count stays the same', () => {
  assert.deepEqual(sharedIntervals(cues), [
    { start: 1000, end: 2000, count: 2 },
    { start: 2000, end: 4000, count: 2 },
  ]);
  assert.deepEqual(atTime(cues, 2000), [1, 2]);
  assert.deepEqual(styleIndices(cues).get('Dialogue'), [0, 2]);
  assert.deepEqual(cues.map(suggestedRole), ['speech', 'sign', 'speech']);
});
test('Dense stacks retain a single interval and timed words and masks get separate suggestions', () => {
  assert.deepEqual(sharedIntervals(Array<Cue>(10000).fill(cues[0]!)), [
    { start: 1000, end: 2000, count: 10000 },
  ]);
  assert.equal(
    suggestedRole({ ...cues[0]!, text: String.raw`{\p1}m 0 0` }),
    'mask',
  );
  assert.equal(
    suggestedRole({ ...cues[0]!, text: String.raw`{\kf55}East` }),
    'lyric',
  );
});
