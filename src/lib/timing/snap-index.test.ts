import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snapBoundary as oracle } from '../../../tests/oracles/magnetic-timing.ts';
import {
  buildSnapIndex,
  defaultTiming,
  snapBoundary,
} from './magnetic-timing.ts';
import { maximumCueTimeMs } from './cue-timing.ts';

const settings = { ...defaultTiming, enabled: true };
const cue = (id: number, startMs: number, endMs: number) => ({
  id,
  startMs,
  endMs,
  text: '',
});

test('Shared landings keep the first matching reference in captured input order', () => {
  for (const ordered of [
    [cue(9, 100, 1000), cue(2, 300, 1000)],
    [cue(2, 300, 1000), cue(9, 100, 1000)],
  ]) {
    const index = buildSnapIndex(ordered, [], settings, null, 10);
    assert.deepEqual(snapBoundary(index, 1081, 'start', 3000, 20, 5000), {
      milliseconds: 1080,
      target: 'cue gap',
      reference: { cueId: ordered[0]!.id, milliseconds: 1000 },
    });
  }
  // Different cuts collapse to the same grid tick. Input order wins here too.
  const index = buildSnapIndex([], [2.004, 2.003], settings, null, 10);
  assert.deepEqual(snapBoundary(index, 2140, 'start', 3000, 10, 5000), {
    milliseconds: 2140,
    target: 'scene buffer',
    reference: { cueId: null, milliseconds: 2004 },
  });
});

test('A nearer blocked start gives way to a farther legal cue gap', () => {
  const index = buildSnapIndex(
    [cue(2, 500, 1000), cue(1, 1010, 1120)],
    [],
    settings,
    null,
    10,
  );
  assert.deepEqual(snapBoundary(index, 1080, 'start', 3000, 120, 5000), {
    milliseconds: 1200,
    target: 'cue gap',
    reference: { cueId: 1, milliseconds: 1120 },
  });
});

test('A captured index is independent of subsequent cue, cut and policy mutations', () => {
  const cues = [cue(1, 500, 1000)];
  const cuts = [2.003];
  const policy = { ...settings };
  const index = buildSnapIndex(cues, cuts, policy, null, 10);
  cues[0]!.endMs = 1500;
  cuts[0] = 3;
  policy.enabled = false;
  policy.cueGapMs = 1000;
  assert.deepEqual(snapBoundary(index, 1081, 'start', 3000, 10, 5000, true), {
    milliseconds: 1081,
    target: null,
  });
  assert.equal(
    snapBoundary(index, 1081, 'start', 3000, 10, 5000).milliseconds,
    1080,
  );
  assert.equal(
    snapBoundary(index, 2133, 'start', 3000, 10, 5000).milliseconds,
    2140,
  );
  assert.equal(buildSnapIndex(cues, cuts, policy, null), null);
});

test('Indexed snapping matches the R08 oracle for seeded mixed gesture captures', () => {
  const seed = 0x30c0ffee;
  let state = seed;
  const int = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  for (let run = 0; run < 5000; run++) {
    const origin = [0, 2000, maximumCueTimeMs - 3000][run % 3]!;
    const time = () => origin + int(220) * 10;
    const previous = time();
    const cues = Array.from({ length: int(20) }, (_, id) => {
      const start = int(4) ? time() : previous;
      const end = int(3)
        ? start + 1 + int(600)
        : Math.max(previous + 100, start + 1);
      return cue(id + 1, start, end);
    });
    if (run % 4 === 0)
      cues.push(
        cue(50, origin, origin + 2200),
        cue(51, origin + 100, origin + 200),
      );
    const policy = {
      ...settings,
      enabled: int(16) !== 0,
      snapCues: !!int(2),
      snapScenes: !!int(2),
      cueGapMs: [0, 80, 85][int(3)]!,
      sceneBeforeMs: [0, 10, 130][int(3)]!,
      sceneAfterMs: [0, 13, 130][int(3)]!,
    };
    const cut = time();
    const cuts = Array.from(
      { length: int(12) },
      () => (int(2) ? cut + int(30) : time() + int(10) + 0.5) / 1000,
    );
    if (run % 4 === 1)
      cuts.push(
        cut / 1000,
        (cut + policy.sceneAfterMs + policy.sceneBeforeMs) / 1000,
      );
    const selected = [null, cues[0]?.id ?? 1, -1][int(3)]!;
    const step = run % 2 ? 10 : 1;
    const index = buildSnapIndex(cues, cuts, policy, selected, step);
    const duration = origin + 2200 + int(900);
    for (const side of ['start', 'end'] as const) {
      const anchor = cues[int(cues.length)];
      const pointer = [
        time(),
        duration + int(5) - 2,
        origin + int(5) - 2,
        cut + policy.sceneAfterMs,
        anchor
          ? side === 'start'
            ? anchor.endMs + policy.cueGapMs
            : anchor.startMs - policy.cueGapMs
          : cut,
      ][int(5)]!;
      const opposite = int(2) ? time() : side === 'start' ? duration : origin;
      const tolerance = [0, 1, 10, 100, 80000, maximumCueTimeMs][int(6)]!;
      const bypass = int(20) === 0;
      assert.deepEqual(
        snapBoundary(
          index,
          pointer,
          side,
          opposite,
          tolerance,
          duration,
          bypass,
        ),
        oracle(
          pointer,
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
        ),
        `seed=${seed} capture=${run} side=${side}`,
      );
    }
  }
});

test('Fit-to-file lookup reads logarithmically many landing entries at 100k cues', () => {
  const cues = Array.from({ length: 100000 }, (_, i) =>
    cue(i, i * 100, i * 100 + 10),
  );
  const index = buildSnapIndex(cues, [], settings, null, 10)!;
  for (const side of ['start', 'end'] as const) {
    let reads = 0;
    const observed = new Proxy(index[side], {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    const result = snapBoundary(
      { ...index, [side]: observed },
      5000000,
      side,
      side === 'start' ? 10000000 : 0,
      80000,
      10000000,
    );
    assert.equal(result.milliseconds, side === 'start' ? 4999990 : 5000020);
    assert.ok(
      reads > 0 && reads <= Math.ceil(Math.log2(cues.length)) + 2,
      `${reads} landing reads`,
    );
  }
});

test('Imported gap and cut margins only attract edges when snapping is enabled', () => {
  for (const [gap, margin] of [
    [120, 80],
    [30, 0],
    [120, 130],
  ] as const) {
    const policy = {
      ...defaultTiming,
      cueGapMs: gap,
      sceneBeforeMs: margin,
      sceneAfterMs: margin,
    };
    const previous = cue(1, 0, 2500);
    const off = buildSnapIndex([previous], [4], policy, null);
    const on = buildSnapIndex(
      [previous],
      [4],
      { ...policy, enabled: true },
      null,
    );
    for (const landing of [2500 + gap, 4000 + margin]) {
      const start = landing - 1;
      assert.equal(
        snapBoundary(off, start, 'start', 5000, 1, 6000).milliseconds,
        start,
      );
      assert.equal(
        snapBoundary(on, start, 'start', 5000, 1, 6000).milliseconds,
        landing,
      );
      assert.equal(
        snapBoundary(on, landing - 2, 'start', 5000, 1, 6000).target,
        null,
      );
    }
    assert.equal(
      snapBoundary(on, 4001 - margin, 'end', 3000, 1, 6000).milliseconds,
      4000 - margin,
    );
  }
});
