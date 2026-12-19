import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cueNumberRanges,
  selectCues,
  reconcileSelection,
  type CueSelection,
} from './cue-selection.ts';
const order = [8, 3, 12, 7, 99].map((id) => ({ id }));
const empty: CueSelection = { ids: new Set(), primary: null, anchor: null };
test('Range selection uses a stable anchor and file order; disjoint ranges are additive', () => {
  const initial = selectCues(order, empty, 3, 'replace');
  const range = selectCues(order, initial, 7, 'range');
  assert.deepEqual([...range.ids], [3, 12, 7]);
  assert.equal(range.primary, 7);
  assert.equal(range.anchor, 3);
  assert.deepEqual([...selectCues(order, range, 12, 'range').ids], [3, 12]);
  const toggle = selectCues(order, range, 8, 'toggle');
  assert.deepEqual(
    [...selectCues(order, toggle, 99, 'addRange').ids].sort(),
    [3, 7, 8, 12, 99].sort(),
  );
  assert.deepEqual([...selectCues(order, toggle, 3, 'toggle').ids], [12, 7, 8]);
  assert.equal(selectCues(order, initial, 3, 'toggle').primary, null);
});
test('Reconciliation preserves surviving identities without selecting new unrelated rows', () => {
  const selected = selectCues(
    order,
    selectCues(order, empty, 3, 'replace'),
    99,
    'toggle',
  );
  const next = reconcileSelection(
    [{ id: 99 }, { id: 12 }, { id: 42 }],
    selected,
    12,
  );
  assert.deepEqual([...next.ids], [99, 12]);
  assert.equal(next.primary, 12);
  assert.equal(next.anchor, 99);
  assert.deepEqual([...selectCues(order, next, null, 'replace').ids], []);
});

test('playback focus, gaps and revision refresh preserve a disjoint batch', () => {
  const initial = selectCues(
    order,
    selectCues(order, empty, 8, 'replace'),
    7,
    'toggle',
  );
  const focused = selectCues(order, initial, 3, 'focus');
  assert.equal(focused.primary, 3);
  assert.deepEqual([...focused.ids], [8, 7]);
  const refreshed = reconcileSelection(order, focused, 3);
  assert.deepEqual([...refreshed.ids], [8, 7]);
  const removed = reconcileSelection(
    order.filter((c) => c.id !== 3),
    refreshed,
    12,
  );
  assert.deepEqual([...removed.ids], [8, 7]);
  const gap = selectCues(order, refreshed, null, 'focus');
  assert.equal(gap.primary, null);
  assert.deepEqual([...gap.ids], [8, 7]);
});

test('gap clears zero or one selected cue and retains a disjoint group', () => {
  for (const ids of [[], [3], [3, 7]]) {
    const gap = selectCues(
      order,
      { ids: new Set(ids), primary: ids[0] ?? null, anchor: ids[0] ?? null },
      null,
      'focus',
    );
    assert.deepEqual([...gap.ids], ids.length > 1 ? ids : []);
    assert.equal(gap.primary, null);
    assert.equal(gap.anchor, ids.length > 1 ? 3 : null);
  }
});

test('hidden cue ranges use file positions despite reordered IDs and disjoint selections', () => {
  assert.equal(cueNumberRanges(order, new Set([99, 7, 8, 3])), '#1–2, #4–5');
  assert.equal(cueNumberRanges(order, new Set([12, 8])), '#1, #3');
});
