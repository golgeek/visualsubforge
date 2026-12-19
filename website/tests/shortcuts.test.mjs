import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { load } from 'cheerio';
import { actions, actionView } from '../src/lib/actions.mjs';

test('an edited action fixture changes the rendered Home shortcut and menu label', () => {
  const folder = mkdtempSync(join(tmpdir(), 'vsf-website-action-'));
  try {
    const alternate = structuredClone(actions);
    alternate.shiftCues.shortcut = 'CmdOrCtrl+Shift+Y';
    alternate.shiftCues.label = 'Fixture shift label';
    const fixture = join(folder, 'actions.json');
    writeFileSync(fixture, JSON.stringify(alternate));
    const output = join(folder, 'dist');
    mkdirSync(output);
    const result = spawnSync(
      process.execPath,
      ['scripts/build.mjs', 'fixture', '--outDir', output],
      {
        env: { ...process.env, VSF_ACTION_FIXTURE: fixture },
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    const $ = load(readFileSync(join(output, 'index.html'), 'utf8'));
    const chip = $('#wf-cues').parent().find('[data-shortcut]').first();
    assert.deepEqual(
      chip
        .find('kbd')
        .map((_, key) => $(key).text())
        .get(),
      ['Ctrl', 'Shift', 'Y'],
    );
    assert.equal(chip.attr('aria-label'), 'Control Shift Y');
    assert.equal(chip.attr('data-mac-label'), 'Shift Command Y');
    assert.match($('#wf-cues').parent().text(), /Fixture shift label/);
    assert.notDeepEqual(actionView('shiftCues').other.keys, [
      'Ctrl',
      'Shift',
      'Y',
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('uses a macOS override and a requested alternate without changing default shortcuts', () => {
  const view = actionView('openSubtitles');
  assert.deepEqual(view.mac.keys, ['⇧', '⌘', 'O']);
  assert.deepEqual(view.other.keys, ['Ctrl', 'Shift', 'O']);
  assert.equal(view.menu, 'File → Open Subtitles…');
  assert.deepEqual(actionView('play', { alternate: 2 }).other.keys, ['Space']);
  const overridden = actionView('openSubtitles', {
    registry: {
      openSubtitles: { ...actions.openSubtitles, macShortcut: 'Alt+K' },
    },
  });
  assert.deepEqual(overridden.mac.keys, ['⌥', 'K']);
});

test('cue navigation uses the text binding only inside the editor', () => {
  for (const [action, arrow] of [
    ['nextCue', '↓'],
    ['previousCue', '↑'],
  ]) {
    const editor = actionView(action, { cueText: true });
    assert.deepEqual(editor.mac.keys, ['⌥', '⌘', arrow]);
    assert.deepEqual(editor.other.keys, ['Alt', arrow]);
    assert.deepEqual(actionView(action).mac.keys, ['⌥', arrow]);
  }
});
