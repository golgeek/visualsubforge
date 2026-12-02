import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cursorSplitItem } from './cue-menu-split.ts';
import type { OperationContext } from './cue-operations.ts';

const menu = {
  cueId: 2,
  clickedMs: 2006,
  tableIds: null,
  midpointReason: null,
};
const context: OperationContext = {
  cues: [
    { id: 1, startMs: 0, endMs: 1000, text: 'Selected' },
    { id: 2, startMs: 1000, endMs: 3000, text: 'Target' },
  ],
  selected: 1,
  loaded: true,
  draftDirty: false,
  range: null,
  positionSeconds: null,
  timeStepMs: 10,
};

test('only a waveform cue gets Split at Cursor, using its captured point during playback', () => {
  assert.deepEqual(cursorSplitItem(menu, context, false), {
    id: 'splitAtCursor',
    label: 'Split at Cursor',
    reason: null,
    plan: {
      action: { kind: 'split', cueId: 2, atMs: 2010 },
      selection: 'created',
    },
  });
  assert.equal(cursorSplitItem({ ...menu, cueId: null }, context, true), null);
  for (const tableIds of [[2], [1, 2]])
    assert.equal(cursorSplitItem({ ...menu, tableIds }, context, true), null);
});

test('boundary, outside and format refusals disable the cursor split with their reason', () => {
  for (const clickedMs of [900, 1000, 1004, 2996, 3000, 3100]) {
    const item = cursorSplitItem({ ...menu, clickedMs }, context, true);
    assert.equal(item?.plan, null);
    assert.match(item.reason, /strictly inside/);
  }
  const refusal = 'Named WebVTT cues cannot be split';
  const item = cursorSplitItem(
    { ...menu, midpointReason: refusal },
    context,
    true,
  );
  assert.equal(item?.plan, null);
  assert.equal(item.reason, refusal);
});

test('keyboard cursor split requires a paused, settled playhead and rounds only once', () => {
  const keyboard = { ...menu, clickedMs: null };
  const settled = { ...context, positionSeconds: 2.0049 };
  assert.deepEqual(cursorSplitItem(keyboard, settled, true)?.plan, {
    action: { kind: 'split', cueId: 2, atMs: 2000 },
    selection: 'created',
  });
  assert.match(
    cursorSplitItem(keyboard, context, true)?.reason ?? '',
    /settled/,
  );
  assert.match(
    cursorSplitItem(keyboard, settled, false)?.reason ?? '',
    /Pause/,
  );
});
