import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileEdit } from './reconcile-edit.ts';

const first = { id: 8, startMs: 1, endMs: 2, text: 'First' };
const second = { id: 4, startMs: 3, endMs: 4, text: 'Second' };
const base = { generation: 1, revision: 3, cues: [first, second] };
const edited = {
  generation: 1,
  revision: 4,
  cues: [{ ...second, text: 'Revised' }],
  loaded: true,
  dirty: true,
  requiresSaveAs: false,
  canUndo: true,
  canRedo: false,
  path: null,
};
test('single cue replies preserve untouched identities and adopt Rust metadata', () => {
  const result = reconcileEdit(base, 4, edited);
  assert.deepEqual(result, { ...edited, cues: [first, edited.cues[0]] });
  assert.equal(result?.cues[0], first);
  assert.equal(base.cues[1]?.text, 'Second');
});
test('never reconcile an unexpected edit against a different version or target', () => {
  for (const change of [
    { generation: 2 },
    { revision: 2 },
    { revision: 5 },
    { cues: [] },
    { cues: [first] },
    { cues: [first, second] },
  ])
    assert.equal(reconcileEdit(base, 4, { ...edited, ...change }), undefined);
  assert.equal(reconcileEdit({ ...base, cues: [first] }, 4, edited), undefined);
});
