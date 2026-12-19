import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  pluginConflict,
  suggestedKey,
  type PluginAction,
} from './plugin-actions.ts';
import { shortcutPreset } from '../workspace/shortcut-settings.ts';

test('VSS shortcuts require an explicit safe chord and yield to presets and duplicates', () => {
  const settings = shortcutPreset('current');
  const action = {
    id: 'ToggleCase',
    label: 'Toggle case',
    key: '',
  } as PluginAction;
  const other = { ...action, source: 'Pack B', key: 'F8' };
  const conflict = (key: string) =>
    pluginConflict(key, action, [action, other], settings);
  assert.equal(suggestedKey('Shift+Ctrl+U'), 'CmdOrCtrl+Shift+U');
  assert.equal(suggestedKey('Bogus+U'), '');
  assert.equal(conflict('CmdOrCtrl+Shift+U'), '');
  for (const key of [
    'Enter',
    'Tab',
    'Escape',
    'X',
    'CmdOrCtrl+Q',
    'Alt+F4',
    'CmdOrCtrl+Shift+V',
    'CmdOrCtrl+Shift+Z',
  ])
    assert.ok(conflict(key));
  assert.match(conflict('CmdOrCtrl+Shift+J'), /Assigned to/);
  assert.match(conflict('F8'), /Pack B/);
  other.key = 'F7';
  assert.equal(conflict('F8'), '');
  settings.bindings.push({ action: 'play', mode: 'global', key: 'F8' });
  assert.match(conflict('F8'), /Assigned to/);
});
