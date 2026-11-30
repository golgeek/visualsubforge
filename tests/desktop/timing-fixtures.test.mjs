import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTimingProposal } from './timing-fixtures.mjs';

test('a busy timing worker retries the same captured request', async () => {
  const request = { session: 2, generation: 3, revision: 4 };
  let attempts = 0;
  const invoke = async (command, input) => {
    assert.equal(command, 'timing_fix_start');
    assert.equal(input, request);
    if (++attempts === 1)
      throw new Error('busy', { cause: { kind: 'workerBusy' } });
    return 7;
  };
  const until = async (_label, probe) => {
    assert.equal(await probe(), false);
    return probe();
  };
  assert.equal(await startTimingProposal(invoke, until, request), 7);
  assert.equal(attempts, 2);
});

test('other timing refusals and driver failures propagate immediately', async () => {
  for (const error of [
    new Error('stale revision', { cause: { kind: 'rejected' } }),
    new Error('connection timed out'),
  ]) {
    await assert.rejects(
      startTimingProposal(
        () => Promise.reject(error),
        (_label, probe) => probe(),
        {},
      ),
      (reason) => reason === error,
    );
  }
});
