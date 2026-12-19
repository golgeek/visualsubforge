import { test } from 'node:test';
import { createTranslator, resolveLanguage } from '../i18n/language.ts';
import { strict as assert } from 'node:assert';
import {
  defaultTiming,
  buildSnapIndex,
  snapBoundary as lookup,
  snapGuide,
} from './magnetic-timing.ts';
import snapCases from '../../../tests/fixtures/magnetic-snap.json' with { type: 'json' };
import { previewBoundary } from './cue-timing.ts';
import { planCueOperation } from '../cues/cue-operations.ts';

import type { snapBoundary as linearSnap } from '../../../tests/oracles/magnetic-timing.ts';

// Exercise indexed lookup with the original R08 examples and call signatures.
const snapBoundary: typeof linearSnap = (
  ms,
  side,
  opposite,
  selected,
  cues,
  cuts,
  policy,
  tolerance,
  duration,
  bypass,
  step,
) =>
  lookup(
    buildSnapIndex(cues, cuts, policy, selected, step),
    ms,
    side,
    opposite,
    tolerance,
    duration,
    bypass,
  );

const settings = { ...defaultTiming, enabled: true };
const cues = [
  { id: 1, startMs: 1000, endMs: 2000, text: 'Previous' },
  { id: 2, startMs: 3000, endMs: 4000, text: 'Edited' },
  { id: 3, startMs: 5000, endMs: 6000, text: 'Next' },
];
test('Cue edges land at the configured gap and ignore their own accepted edges', () => {
  assert.deepEqual(
    snapBoundary(2090, 'start', 4000, 2, cues, [], settings, 30, 10000),
    {
      milliseconds: 2080,
      target: 'cue gap',
      reference: { cueId: 1, milliseconds: 2000 },
    },
  );
  assert.equal(
    snapBoundary(4900, 'end', 3000, 2, cues, [], settings, 30, 10000)
      .milliseconds,
    4920,
  );
  assert.equal(
    snapBoundary(3080, 'end', 3000, 2, cues, [], settings, 30, 10000).target,
    null,
  );
  assert.equal(
    snapBoundary(
      2010,
      'start',
      4000,
      2,
      cues,
      [],
      { ...settings, cueGapMs: 0 },
      30,
      10000,
    ).milliseconds,
    2000,
  );
});
test('Scene start/end offsets are directional and rounded once to milliseconds', () => {
  assert.equal(
    snapBoundary(2120, 'start', 4000, null, [], [2.0004], settings, 30, 10000)
      .milliseconds,
    2130,
  );
  assert.equal(
    snapBoundary(1880, 'end', 1000, null, [], [2], settings, 30, 10000)
      .milliseconds,
    1870,
  );
});
test('Bypass, disabled magnets, exact tolerance and media/duration bounds', () => {
  for (const [policy, bypass] of [
    [defaultTiming, false],
    [settings, true],
  ] as const)
    assert.equal(
      snapBoundary(2090, 'start', 4000, 2, cues, [], policy, 30, 10000, bypass)
        .milliseconds,
      2090,
    );
  assert.equal(
    snapBoundary(2090, 'start', 4000, 2, cues, [], settings, 9, 10000).target,
    null,
  );
  assert.equal(
    snapBoundary(2090, 'start', 4000, 2, cues, [], settings, 10, 10000)
      .milliseconds,
    2080,
  );
  assert.equal(
    snapBoundary(2090, 'start', 2050, 2, cues, [], settings, 30, 10000).target,
    null,
  );
  assert.equal(
    snapBoundary(6100, 'start', 7000, 2, cues, [], settings, 30, 6050).target,
    null,
  );
});
test('Conflicting cues and overlapping scene buffers never offer an invalid landing', () => {
  assert.equal(
    snapBoundary(
      2090,
      'start',
      4000,
      2,
      [...cues, { id: 4, startMs: 2050, endMs: 2500, text: '' }],
      [],
      settings,
      30,
      10000,
    ).target,
    null,
  );
  assert.equal(
    snapBoundary(2130, 'start', 4000, null, [], [2, 2.1], settings, 30, 10000)
      .target,
    null,
  );
  assert.equal(
    snapBoundary(2090, 'start', 4000, 2, cues, [2.1], settings, 30, 10000)
      .target,
    null,
  );
});
test('Ties favor cue gaps, then earlier timestamps regardless of input order', () => {
  const noBefore = { ...settings, sceneBeforeMs: 0, sceneAfterMs: 0 };
  assert.equal(
    snapBoundary(2090, 'start', 4000, 2, cues, [2.1], noBefore, 30, 10000)
      .target,
    'cue gap',
  );
  assert.equal(
    snapBoundary(
      2000,
      'start',
      4000,
      null,
      [],
      [2.01, 1.99],
      noBefore,
      30,
      10000,
    ).milliseconds,
    1990,
  );
});

test('snap labels use original cue numbers and describe the actual legal buffer edge', () => {
  assert.deepEqual(
    snapGuide(
      snapBoundary(2090, 'start', 4000, 2, cues, [], settings, 30, 10000),
      new Map([[1, 12]]),
    ),
    { milliseconds: 2080, label: '80 ms after #12' },
  );
  assert.deepEqual(
    snapGuide(
      snapBoundary(1880, 'end', 1000, null, [], [2], settings, 30, 10000),
      new Map(),
    ),
    { milliseconds: 1870, label: '130 ms before scene change' },
  );
  assert.equal(
    snapGuide(
      snapBoundary(1880, 'end', 1000, null, [], [2], settings, 30, 10000, true),
      new Map(),
    ),
    null,
  );
});

test('French snap descriptions retain cue numbers, time and direction', () => {
  const fr = createTranslator('fr');
  const numbers = new Map([[1, 12]]);
  const gap = snapBoundary(
    2090,
    'start',
    4000,
    2,
    cues,
    [],
    settings,
    30,
    10000,
  );
  const cut = snapBoundary(
    1880,
    'end',
    1000,
    null,
    [],
    [2],
    settings,
    30,
    10000,
  );
  assert.deepEqual(snapGuide(gap, numbers, fr), {
    milliseconds: 2080,
    label: fr.t('waveform:afterTarget', { ms: 80, target: '#12' }),
  });
  assert.deepEqual(snapGuide(cut, numbers, fr), {
    milliseconds: 1870,
    label: fr.t('waveform:beforeTarget', {
      ms: 130,
      target: fr.t('waveform:scene'),
    }),
  });
  assert.equal(
    snapGuide({ ...cut, milliseconds: 2000 }, numbers, fr)?.label,
    fr.t('waveform:shot'),
  );
  assert.equal(
    snapGuide(gap, numbers, createTranslator(resolveLanguage('bad_tag', [])))
      ?.label,
    '80 ms after #12',
  );
});

for (const scenario of snapCases) {
  test(`ASS snap on the format grid: ${scenario.name}`, () => {
    const { boundary, timeStepMs } = scenario;
    assert.ok(boundary === 'start' || boundary === 'end');
    const cues = scenario.cues.map((cue, id) => ({ ...cue, id, text: '' }));
    const edited = cues[0]!;
    const result = snapBoundary(
      scenario.pointerMs,
      boundary,
      boundary === 'start' ? edited.endMs : edited.startMs,
      edited.id,
      cues,
      scenario.cutsMs.map((ms) => ms / 1000),
      { ...settings, ...scenario.settings },
      20,
      10000,
      false,
      timeStepMs,
    );
    assert.equal(result.milliseconds, scenario.expectedMs);
    assert.equal(
      result.target,
      scenario.cutsMs.length ? 'scene buffer' : 'cue gap',
    );
    const edit = {
      generation: 1,
      revision: 0,
      mediaSession: 1,
      original: edited,
      preview: edited,
      timeStepMs,
    };
    const preview = previewBoundary(
      edit,
      boundary,
      result.milliseconds,
    ).preview;
    assert.equal(
      preview[boundary === 'start' ? 'startMs' : 'endMs'],
      scenario.expectedMs,
    );
  });
}

function sceneSnap(
  boundary: 'start' | 'end',
  pointer: number,
  opposite: number,
  cuts: number[],
  { tolerance = 10, duration = 10000, step = 10 } = {},
) {
  return snapBoundary(
    pointer,
    boundary,
    opposite,
    null,
    [],
    cuts,
    settings,
    tolerance,
    duration,
    false,
    step,
  );
}

test('Scene guide measures the ASS landing and preserves the 1 ms SRT landing', () => {
  for (const [step, ms, label] of [
    [10, 2140, '137 ms after scene change'],
    [1, 2133, '130 ms after scene change'],
  ] as const) {
    const snap = sceneSnap('start', 2133, 4000, [2.003], { step });
    assert.deepEqual(snapGuide(snap, new Map()), { milliseconds: ms, label });
  }
});

test('Exact grid edges survive floating-point cut conversion and touching windows', () => {
  // 8.05 * 1000 is just above 8050; 2.01 * 1000 is just below 2010.
  assert.equal(sceneSnap('start', 8181, 9000, [8.05]).milliseconds, 8180);
  assert.equal(sceneSnap('end', 1881, 1000, [2.01]).milliseconds, 1880);
  // The two open windows meet at 2140. It is the only legal point in tolerance.
  const snap = sceneSnap('start', 2140, 4000, [2.01, 2.27]);
  assert.deepEqual(snap, {
    milliseconds: 2140,
    target: 'scene buffer',
    reference: { cueId: null, milliseconds: 2010 },
  });
});

test('A grid landing inside a neighbouring scene window is skipped', () => {
  // The first window ends at 2133. The next begins at 2135, before the 2140 tick.
  const snap = sceneSnap('start', 2133, 4000, [2.003, 2.265]);
  assert.deepEqual(snap, { milliseconds: 2133, target: null });
});

test('Cue collisions and equal-distance targets use the grid landing', () => {
  const neighbour = { id: 1, startMs: 2140, endMs: 3000, text: '' };
  const blocked = snapBoundary(
    2133,
    'start',
    4000,
    null,
    [neighbour],
    [2.003],
    settings,
    10,
    10000,
    false,
    10,
  );
  assert.deepEqual(blocked, { milliseconds: 2133, target: null });
  // The cut is closer before rounding, but both targets land at 2100.
  const tie = snapBoundary(
    2091,
    'start',
    4000,
    null,
    [{ ...neighbour, startMs: 1000, endMs: 2010 }],
    [2.091],
    { ...settings, cueGapMs: 84, sceneBeforeMs: 0, sceneAfterMs: 0 },
    10,
    10000,
    false,
    10,
  );
  assert.deepEqual(tie, {
    milliseconds: 2100,
    target: 'cue gap',
    reference: { cueId: 1, milliseconds: 2010 },
  });
});

test('Grid landings must fit tolerance, media bounds and one whole tick of duration', () => {
  for (const [tolerance, duration, opposite] of [
    [6, 4000, 3000],
    [10, 2139, 3000],
    [10, 4000, 2149],
  ] as const) {
    assert.deepEqual(
      sceneSnap('start', 2133, opposite, [2.003], { tolerance, duration }),
      { milliseconds: 2133, target: null },
    );
  }
  assert.equal(
    sceneSnap('start', 2133, 2150, [2.003], { tolerance: 7, duration: 4000 })
      .milliseconds,
    2140,
  );
  assert.deepEqual(sceneSnap('end', 4877, 4861, [5.007], { duration: 6000 }), {
    milliseconds: 4877,
    target: null,
  });
});

test('A cut beyond the subtitle time limit cannot promise a clamped end', () => {
  const snap = sceneSnap('end', 36_000_000_000, 1000, [36_000_000.13], {
    duration: 36_000_001_000,
  });
  assert.deepEqual(snap, { milliseconds: 36_000_000_000, target: null });
});

test('Creating an ASS cue preserves both snapped range endpoints', () => {
  const cuts = [2.003, 5.007];
  const start = sceneSnap('start', 2133, 4877, cuts, { duration: 6000 });
  const end = sceneSnap('end', 4877, start.milliseconds, cuts, {
    duration: 6000,
  });
  const { action } = planCueOperation('createCue', {
    cues: [],
    selected: null,
    loaded: true,
    draftDirty: false,
    positionSeconds: null,
    timeStepMs: 10,
    range: [start.milliseconds / 1000, end.milliseconds / 1000],
  });
  assert.deepEqual([start.milliseconds, end.milliseconds], [2140, 4870]);
  assert.deepEqual(action, {
    kind: 'create',
    afterId: null,
    startMs: 2140,
    endMs: 4870,
    text: '',
  });
});
