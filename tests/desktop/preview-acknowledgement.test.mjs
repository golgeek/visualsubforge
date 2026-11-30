import assert from 'node:assert/strict';
import test from 'node:test';
import { previewAcknowledged } from './preview-acknowledgement.mjs';

const document = { generation: 3, revision: 7 };
const status = {
  session: 8,
  loaded: true,
  seeking: false,
  videoOutputConfigured: true,
  renderedFrames: 0,
  swapCounterAvailable: false,
  previewDocumentGeneration: 3,
  previewDocumentRevision: 7,
};

test('a configured preview acknowledges the current session and revision without a swap counter', () => {
  assert.equal(previewAcknowledged(status, 8, document), true);
  for (const change of [
    { session: 9 },
    { loaded: false },
    { seeking: true },
    { videoOutputConfigured: false },
    { previewDocumentGeneration: 2 },
    { previewDocumentRevision: 6 },
  ]) {
    assert.equal(
      previewAcknowledged({ ...status, ...change }, 8, document),
      false,
    );
  }
});

test('an available counter must have advanced', () => {
  const counted = { ...status, swapCounterAvailable: true };
  assert.equal(previewAcknowledged(counted, 8, document), false);
  assert.equal(
    previewAcknowledged({ ...counted, renderedFrames: 1 }, 8, document),
    true,
  );
});
