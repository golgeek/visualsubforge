import assert from 'node:assert/strict';
import test from 'node:test';
import { keepDraftOnAdoption } from './draft-adoption.ts';

test('status keeps a draft only at the same version unless discard is explicit', () => {
  const before = { generation: 4, revision: 7 };
  assert.ok(keepDraftOnAdoption(before, { ...before }, true));
  assert.equal(
    keepDraftOnAdoption(before, before, true, { discardDraft: true }),
    false,
  );
  assert.equal(
    keepDraftOnAdoption(before, { ...before, revision: 8 }, true),
    false,
  );
  assert.equal(
    keepDraftOnAdoption(before, { ...before, generation: 5 }, true),
    false,
  );
  assert.equal(keepDraftOnAdoption(before, before, false), false);
});
