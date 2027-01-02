import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { blank } from '../authoring/stl-draft.ts';
import { copyPosition, moveFrame } from './teletext-editor.ts';

// Centred JC 2: 3 controls on line one, 4 (colour) on line two.
const frame = {
  cueId: '4',
  rows: [
    {
      row: 20,
      column: 18,
      text: 'Hello',
      color: 7,
      characters: 5,
      cells: 10,
      bytes: 10,
    },
    {
      row: 22,
      column: 19,
      text: 'Été!',
      color: 3,
      characters: 4,
      cells: 10,
      bytes: 12,
    },
  ],
};

test('snap the whole double-height block without separating its lines or using bytes as cells', () => {
  const { settings } = blank();
  assert.deepEqual(moveFrame(frame, settings.placements[0], -100, -100), {
    cueId: '4',
    row: 1,
    align: 0,
    offsets: [0, 0],
  });
  assert.deepEqual(moveFrame(frame, settings.placements[0], 100, 100), {
    cueId: '4',
    row: 20,
    align: 0,
    offsets: [32, 32],
  });
  assert.deepEqual(moveFrame(frame, settings.placements[0], 0, -2.6), {
    cueId: '4',
    row: 17,
    align: 2,
    offsets: [],
  });
  assert.equal(moveFrame(frame, settings.placements[0], 0.3, 5), null);
  assert.deepEqual(settings.placements, []);
});
test('drag from extended SRT respects inferred margins on both axes', () => {
  const inferred = { cueId: '4', row: 5, align: 0, offsets: [0, 1] };
  const mapped = {
    ...frame,
    inferred,
    rows: [
      {
        row: 5,
        column: 4,
        text: 'Été à Paris',
        color: 3,
        characters: 11,
        cells: 17,
        bytes: 20,
      },
      {
        row: 7,
        column: 4,
        text: 'Bonjour !',
        color: 7,
        characters: 9,
        cells: 15,
        bytes: 15,
      },
    ],
  };
  assert.deepEqual(moveFrame(mapped, undefined, 0, 1), { ...inferred, row: 6 });
  assert.deepEqual(moveFrame(mapped, undefined, 2, 0), {
    ...inferred,
    offsets: [2, 3],
  });
  assert.equal(moveFrame(mapped, undefined, -1, 0), null);
});

const single = {
  cueId: '5',
  rows: [{ ...frame.rows[0]!, row: 22, column: 3 }],
};

test('manual offsets survive a vertical move; no drag for unrenderable frames', () => {
  const previous = { cueId: '5', row: 22, align: 0, offsets: [0] };
  assert.deepEqual(moveFrame(single, previous, -10, -1), {
    ...previous,
    row: 21,
  });
  assert.equal(moveFrame({ ...single, rows: [] }, previous, 1, 0), null);
  assert.equal(
    moveFrame(
      { ...single, rows: [{ ...single.rows[0]!, cells: 41 }] },
      previous,
      1,
      0,
    ),
    null,
  );
});

test('copy to selection by stable ID, clamping each block, leaving other cues and profile alone', () => {
  const draft = blank();
  draft.settings.placements = [
    { cueId: '5', row: 22, align: 1, offsets: [] },
    { cueId: '8', row: 7, align: 3, offsets: [] },
  ];
  const next = copyPosition(draft, single, [frame, single], new Set([5, 4]));
  assert.deepEqual(next?.settings.placements, [
    ...draft.settings.placements,
    { cueId: '4', row: 20, align: 0, offsets: [0, 0] },
  ]);
  assert.equal(draft.settings.placements.length, 2);
  assert.equal(next?.profile, draft.profile);
  assert.equal(
    copyPosition(draft, single, [frame, single], new Set([5, 6])),
    null,
  );
  assert.equal(
    copyPosition(draft, single, [frame, single], new Set([4])),
    null,
  );
});
