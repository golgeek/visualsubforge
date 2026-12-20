import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDateTime,
  setDateRegion,
  setDateLanguage,
} from './date-format.ts';

test('out-of-range dates use the same placeholder in every region', () => {
  const limit = 8_640_000_000_000_000;
  for (const ms of [NaN, limit + 1, -limit - 1, Number.MAX_SAFE_INTEGER])
    assert.equal(formatDateTime(ms), '—');
  assert.notEqual(formatDateTime(limit), '—');
  assert.notEqual(formatDateTime(0), '—');
});

test('English words follow the system region, with local hours and no seconds', () => {
  const ms = new Date(2027, 3, 20, 15, 22, 51).getTime();
  for (const [region, expected] of [
    ['US', 'Apr 20, 2027, 3:22 PM'],
    ['GB', '20 Apr 2027, 15:22'],
    ['FR', '20 Apr 2027, 15:22'],
    [null, '20 Apr 2027, 15:22'],
    ['ZZ', '20 Apr 2027, 15:22'],
  ] as const) {
    setDateRegion(region);
    const text = formatDateTime(ms).replace(/[\u202f\u00a0]/gu, ' ');
    assert.equal(text, expected);
    assert.doesNotMatch(text, /avr|\d+[./-]\d+[./-]\d+/iu);
  }
  setDateRegion('MV');
  assert.match(formatDateTime(ms), /Apr/);
});

test('French date wording preserves regional order and clock including with no region', () => {
  const ms = new Date(2027, 3, 20, 15, 22, 51).getTime();
  setDateLanguage('fr');
  try {
    for (const [region, expected] of [
      ['US', 'avr. 20, 2027, 3:22 PM'],
      ['GB', '20 avr. 2027, 15:22'],
      ['FR', '20 avr. 2027, 15:22'],
      [null, '20 avr. 2027, 15:22'],
    ] as const) {
      setDateRegion(region);
      assert.equal(
        formatDateTime(ms).replace(/[\u202f\u00a0]/gu, ' '),
        expected,
      );
    }
  } finally {
    setDateLanguage('en');
    setDateRegion(null);
  }
});
