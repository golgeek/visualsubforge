import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blank,
  place,
  readPresets,
  savePreset,
  request,
  updateDraft,
} from './stl-draft.ts';

test('old presets retain their titles when episode support is added', () => {
  const previous = blank();
  previous.settings.originalTitle = 'Mire';
  const legacy = JSON.stringify(
    savePreset([], 'Old', previous),
    (key, value) => (key === 'episodeTitle' ? undefined : value),
  );
  const restored = readPresets(legacy)[0];
  assert.equal(restored?.settings.originalTitle, 'Mire');
  assert.equal(restored?.settings.episodeTitle, '');
});

test('export presets are explicit, bounded and never carry cue positions or the last picture', () => {
  const draft = blank();
  draft.settings.language = '0F';
  draft.lastPicture = '10:00:02:24';
  const edited = place(draft, '17', 3, 0, [1, 7]);
  assert.equal(draft.settings.placements.length, 0);
  const saved = savePreset([], 'Paris', edited);
  const copy = readPresets(JSON.stringify(saved));
  assert.ok(copy[0]);
  assert.equal(copy[0].settings.language, '0F');
  assert.deepEqual(copy[0].settings.placements, []);
  assert.ok(!('lastPicture' in copy[0]));
  assert.equal(readPresets('garbage').length, 0);
  assert.equal(readPresets('[{"name":"x","settings":{}}]').length, 0);
  assert.deepEqual(request(edited).settings.placements, [
    { cueId: '17', row: 3, align: 0, offsets: [1, 7] },
  ]);
  assert.deepEqual(place(edited, '17', null, 2, []).settings.placements, []);
  assert.equal(savePreset(copy, 'Paris', draft).length, 1);
  assert.equal(request(edited).lastPicture, '');
  assert.equal(
    request({ ...edited, profile: '{"min_tail_frames":0}' }).lastPicture,
    '10:00:02:24',
  );
});
test('a revision retains moves by id, never by ordinal or across documents', () => {
  const draft = place(place(blank(), '7', 2, 1, []), '9', 5, 3, []);
  const updated = updateDraft(draft, [{ id: 9 }, { id: 11 }], true);
  assert.deepEqual(
    updated.settings.placements.map((p) => p.cueId),
    ['9'],
  );
  assert.deepEqual(updateDraft(draft, [{ id: 7 }], false), blank());
});
test('an oversized UTF-8 profile cannot replace a saved preset', () => {
  const draft = blank();
  draft.profile = 'é'.repeat(32768);
  const saved = savePreset([], 'Paris', draft);
  for (const profile of [draft.profile + ' ', ' '.repeat(65537)]) {
    assert.throws(
      () => savePreset(saved, 'Paris', { ...draft, profile }),
      RangeError,
    );
    assert.deepEqual(readPresets(JSON.stringify(saved)), saved);
    assert.equal(saved[0]?.profile, draft.profile);
  }
});
