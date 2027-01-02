import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  currentTeletext,
  TeletextTrack,
  type TeletextPreview,
} from './teletext.ts';

const frames = [{ cueId: '4', rows: [] }];
const key = { generation: 3, revision: 5 };
const prepared = { ...key, frames };

test('one removal for simultaneous document invalidation and preview disable', async () => {
  const sent: (TeletextPreview | null)[] = [];
  const track = new TeletextTrack(async (_, preview) => {
    sent.push(preview);
  });
  const preview = { ...prepared, grid: false };
  await track.update(8, preview);
  await Promise.all([track.update(8, null), track.update(8, null)]);
  assert.deepEqual(sent, [preview, null]);
});

test('only the prepared document revision can offer teletext, including empty cues', () => {
  assert.equal(currentTeletext(prepared, key), true);
  assert.equal(currentTeletext(prepared, { ...key, generation: 4 }), false);
  assert.equal(currentTeletext(prepared, { ...key, revision: 6 }), false);
  assert.equal(currentTeletext({ ...key, frames: [] }, key), false);
  assert.equal(currentTeletext({ ...prepared, revision: null }, key), false);
});
test('native track updates coalesce, but clearing waits for installation', async () => {
  const requests: (TeletextPreview | null)[] = [];
  let resolve!: () => void;
  const first = new Promise<void>((done) => {
    resolve = done;
  });
  const track = new TeletextTrack(async (_session, preview) => {
    requests.push(preview);
    if (requests.length === 1) await first;
  });
  const preview = { ...prepared, grid: false };
  const pending = track.update(8, preview);
  void track.update(8, { ...preview, grid: true });
  void track.update(8, null);
  assert.deepEqual(requests, [preview]);
  resolve();
  await pending;
  assert.deepEqual(requests, [preview, null]);
});
test('a failed restore can be retried until the native track acknowledges removal', async () => {
  const requests: (TeletextPreview | null)[] = [];
  const track = new TeletextTrack(async (_, preview) => {
    requests.push(preview);
    if (requests.length === 2) throw new Error('IPC lost');
  });
  const preview = { ...prepared, grid: false };
  await track.update(8, preview);
  await assert.rejects(track.update(8, null), /IPC lost/);
  await track.update(8, null);
  await track.update(8, null);
  assert.deepEqual(requests, [preview, null, null]);
});
