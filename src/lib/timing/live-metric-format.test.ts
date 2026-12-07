import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatLiveDuration,
  formatLiveRate,
  formatLiveSpacing,
} from './live-metric-format.ts';

const rates = [
  [999.9, '999.9'],
  [999.95, '999+'],
  [1000, '999+'],
  [36000, '999+'],
  [Infinity, '—'],
  [-Infinity, '—'],
  [NaN, '—'],
  [null, '—'],
] as const;

for (const [value, expected] of rates) {
  test(`live rate ${value} displays as ${expected}`, () => {
    assert.equal(formatLiveRate({ status: 'finite', value }), expected);
  });
}

test('unavailable live rate displays as a dash', () => {
  assert.equal(
    formatLiveRate({ status: 'unavailable', reason: 'empty_text' }),
    '—',
  );
});

const durations = [
  [59999, '59.999 s'],
  [59999.6, '1:00.000'],
  [60000, '1:00.000'],
  [1000000, '16:40.000'],
  [3599999.6, '1:00:00.000'],
  [3600000, '1:00:00.000'],
] as const;

for (const [milliseconds, expected] of durations) {
  test(`live duration ${milliseconds} ms displays as ${expected}`, () => {
    assert.equal(formatLiveDuration(milliseconds), expected);
  });
}

const spacings = [
  [5, '0.005 s'],
  [9.9995, '0.01 s'],
  [59994, '59.99 s'],
  [59996, '1:00'],
  [60000, '1:00'],
  [60499, '1:00'],
  [1023400, '17:03'],
  [3599500, '1:00:00'],
  [3600000, '1:00:00'],
  [359_999_499, '99:59:59'],
  [359_999_500, '100+ h'],
  [35_999_999_999, '100+ h'],
] as const;

for (const [milliseconds, expected] of spacings) {
  test(`live spacing ±${milliseconds} ms displays as ±${expected}`, () => {
    assert.equal(
      formatLiveSpacing(milliseconds, 'after').value,
      `+${expected}`,
    );
    assert.equal(
      formatLiveSpacing(-milliseconds, 'before').value,
      `−${expected}`,
    );
  });
}

test('zero spacing has no sign and each side has its own marker', () => {
  assert.deepEqual(formatLiveSpacing(0, 'before'), {
    side: 'before',
    marker: '◂',
    value: '0.00 s',
  });
  assert.deepEqual(formatLiveSpacing(-0, 'after'), {
    side: 'after',
    marker: '▸',
    value: '0.00 s',
  });
});
