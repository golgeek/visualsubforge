import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { cursorSplitItem } from './cue-menu-split.ts';
import type { OperationContext } from './cue-operations.ts';

const menu = {
  cueId: 2,
  cursorMs: 2006,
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
  assert.deepEqual(cursorSplitItem(menu, context), {
    id: 'splitAtCursor',
    label: 'Split at Cursor',
    reason: null,
    plan: {
      action: { kind: 'split', cueId: 2, atMs: 2010 },
      selection: 'created',
    },
  });
  assert.equal(cursorSplitItem({ ...menu, cueId: null }, context), null);
  for (const tableIds of [[2], [1, 2]])
    assert.equal(cursorSplitItem({ ...menu, tableIds }, context), null);
});

test('boundary, outside and format refusals disable the cursor split with their reason', () => {
  for (const cursorMs of [900, 1000, 1004, 2996, 3000, 3100]) {
    const item = cursorSplitItem({ ...menu, cursorMs }, context);
    assert.equal(item?.plan, null);
    assert.match(item.reason, /strictly inside/);
  }
  const refusal = 'Named WebVTT cues cannot be split';
  const item = cursorSplitItem({ ...menu, midpointReason: refusal }, context);
  assert.equal(item?.plan, null);
  assert.equal(item.reason, refusal);
});

test('keyboard split uses the captured edit cursor even when the playhead moved', () => {
  const moving = { ...context, positionSeconds: 2.75 };
  assert.deepEqual(cursorSplitItem({ ...menu, cursorMs: 2004 }, moving)?.plan, {
    action: { kind: 'split', cueId: 2, atMs: 2000 },
    selection: 'created',
  });
  assert.match(
    cursorSplitItem({ ...menu, cursorMs: null }, moving)?.reason ?? '',
    /edit cursor/,
  );
});

test('the French cursor command and its explanation keep the same operation', () => {
  const fr = createTranslator('fr');
  const item = cursorSplitItem(menu, context, fr);
  assert.equal(item?.label, 'Scinder au curseur');
  assert.deepEqual(item?.plan, cursorSplitItem(menu, context)?.plan);
  assert.equal(
    cursorSplitItem({ ...menu, cursorMs: null }, context, fr)?.reason,
    'Placez d’abord le curseur d’édition',
  );
});
