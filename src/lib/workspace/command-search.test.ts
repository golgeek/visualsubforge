import test from 'node:test';
import assert from 'node:assert/strict';
import { actions } from './action-registry.ts';
import { matchingActions, matchingCues } from './command-search.ts';

test('Exact labels outrank aliases, prefixes, substrings and group matches', () => {
  const commands = [
    { ...actions[0]!, label: 'Other', group: 'Edit' },
    { ...actions[0]!, label: 'Cancel edit' },
    { ...actions[0]!, label: 'Edit next' },
    { ...actions[0]!, label: 'Edit previous' },
    { ...actions[0]!, label: 'Change', aliases: ['Edit'] },
    { ...actions[0]!, label: 'Edit…' },
  ];
  assert.deepEqual(
    matchingActions(commands, 'edit', true).map((command) => command.label),
    ['Edit…', 'Change', 'Edit next', 'Edit previous', 'Cancel edit', 'Other'],
  );
  assert.deepEqual(matchingActions(commands, 'edit', false), commands);
  assert.deepEqual(matchingActions(commands, '', true), commands);
});

test('Direct jumps use file numbers independently of the dialogue limit and cue IDs', () => {
  const cues = Array.from({ length: 75 }, (_, i) => ({
    id: 100 + i,
    startMs: 1000 * i,
    endMs: 1000 * i + 999,
    text: 'Dialogue #' + (i + 1),
  }));
  assert.equal(matchingCues(cues, 'dialogue').length, 50);
  assert.deepEqual(matchingCues(cues, '#72'), [{ cue: cues[71], number: 72 }]);
  assert.deepEqual(matchingCues(cues, 'text: #72'), [
    { cue: cues[71], number: 72 },
  ]);
  for (const search of ['', '#0', '#-1', '#1.5', '#76', '#1e1', 'text:'])
    assert.deepEqual(matchingCues(cues, search), []);
});
