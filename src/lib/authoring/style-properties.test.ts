import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchors, parseColor, encodeColor, usage } from './style-properties.ts';

test('Alpha and BGR survive decimal, signed and hexadecimal style records', () => {
  assert.deepEqual(parseColor('&H8000BBFF'), { rgb: '#FFBB00', opacity: 127 });
  assert.deepEqual(parseColor('255'), { rgb: '#FF0000', opacity: 255 });
  assert.deepEqual(parseColor(' &hFF0000& '), { rgb: '#0000FF', opacity: 255 });
  assert.deepEqual(parseColor('-1'), { rgb: '#FFFFFF', opacity: 0 });
  assert.equal(encodeColor('#112233', 255, true), '3351057');
  assert.equal(encodeColor('#112233', 127, false), '&H80332211');
  for (const ssa of [true, false])
    for (let opacity = 0; opacity <= 255; opacity++) {
      assert.deepEqual(parseColor(encodeColor('#00FA77', opacity, ssa)!), {
        rgb: '#00FA77',
        opacity,
      });
    }
  for (const bad of [
    '',
    '&Hxx',
    '&H123456789',
    '1.5',
    '-2147483649',
    '4294967296',
  ])
    assert.equal(parseColor(bad), null);
  assert.equal(encodeColor('#000', 1, false), null);
  assert.equal(encodeColor('#000000', 256, false), null);
});
test('Top, middle and bottom rows follow each format', () => {
  assert.deepEqual(
    anchors.map((a) => a.ssa),
    [5, 6, 7, 9, 10, 11, 1, 2, 3],
  );
  assert.deepEqual(
    anchors.map((a) => a.ass),
    [7, 8, 9, 4, 5, 6, 1, 2, 3],
  );
});
test('Only directly assigned rows enter the bounded style sample', () => {
  const cues = Array.from({ length: 10000 }, (_, i) => ({
    id: i + 1,
    startMs: i * 1000,
    endMs: i * 1000 + 900,
    style: i === 0 ? 'Default' : 'Title',
    text: i === 1 ? String.raw`{\1c&HFF00&}Gate` : 'East',
  }));
  const result = usage(cues, 'Title');
  assert.equal(result.total, 9999);
  assert.equal(result.overrides, 1);
  assert.equal(result.samples[0]?.index, 1);
  assert.equal(result.samples.length, 5);
  assert.equal(usage(cues, null).total, 0);
});
