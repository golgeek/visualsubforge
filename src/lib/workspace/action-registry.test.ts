import { createTranslator } from '../i18n/language.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceActions } from '../../../tests/frontend/ipc-contract-samples.ts';
import {
  actions,
  actionsFor,
  matchingActions,
  nativeMenuLabels,
  actionDescription,
  unavailable,
  shortcutLabel,
  type ActionContext,
} from './action-registry.ts';

const empty: ActionContext = {
  ready: true,
  busy: false,
  document: false,
  media: false,
  available: false,
  cue: false,
  cues: false,
  draft: false,
  styled: false,
  webvtt: false,
  undo: false,
  redo: false,
  range: false,
  scenesRunning: false,
  scenesPending: false,
  previousScene: false,
  nextScene: false,
  problems: false,
  previousProblem: false,
  nextProblem: false,
  operations: {
    createCue: 'Select a time range',
    deleteCue: 'Select a cue',
    splitCue: 'Select a cue',
    mergePrevious: 'Select a cue',
    mergeNext: 'Select a cue',
  },
};
test('registry uniquely covers every serialized Rust workspace action', () => {
  assert.equal(new Set(actions.map((a) => a.id)).size, actions.length);
  assert.deepEqual(
    actions
      .filter((a) => a.native)
      .map((a) => a.id)
      .sort(),
    [...workspaceActions].sort(),
  );
  for (const action of actions) {
    assert.ok(action.label && action.group);
    assert.equal(
      unavailable(action.id, { ...empty, ready: false }),
      'Workspace is starting',
    );
    assert.equal(
      unavailable(action.id, { ...empty, busy: true }),
      'Finish the current operation',
    );
  }
});
test('unavailable actions explain the missing condition and become available', () => {
  for (const id of [
    'openMedia',
    'play',
    'playRange',
    'save',
    'saveProject',
    'apply',
    'revertDraft',
    'undo',
    'redo',
    'convertSubtitles',
    'exportVariants',
    'editMotion',
    'editLyrics',
    'placeSubtitle',
    'importSequence',
    'fixGaps',
    'fixReadingSpeed',
    'snapShots',
    'resync',
    'styles',
    'fonts',
    'previousScene',
    'nextProblem',
    'createCue',
    'deleteCue',
  ] as const)
    assert.ok(unavailable(id, empty), id);
  assert.equal(unavailable('play', { ...empty, media: true }), null);
  assert.equal(
    unavailable('snapShots', { ...empty, cues: true }),
    null,
    'review can explain missing scene coverage before preparation',
  );
  assert.equal(
    unavailable('convertSubtitles', { ...empty, document: true, webvtt: true }),
    'WebVTT export is not available',
  );
  assert.equal(
    unavailable('splitCue', { ...empty, operations: { splitCue: null } }),
    null,
  );
  assert.equal(
    unavailable('cancelSceneScan', { ...empty, scenesRunning: true }),
    null,
  );
});
test('default bindings resolve the previous Mac Merge/Replace collision', () => {
  for (const mac of [false, true]) {
    const bindings = new Map<string, string[]>();
    for (const action of actions) {
      for (const shortcut of [
        mac ? (action.macShortcut ?? action.shortcut) : action.shortcut,
        ...action.alternateShortcuts,
      ].filter(Boolean)) {
        const key = shortcutLabel(shortcut, mac);
        bindings.set(key, [...(bindings.get(key) ?? []), action.id]);
      }
    }
    const collisions = [...bindings].filter(([, ids]) => ids.length > 1);
    assert.deepEqual(collisions, []);
  }
});
test('legacy tool aliases remain searchable and platform glyphs agree', () => {
  assert.ok(
    actionDescription('fixGaps').aliases.includes('Enforce minimum gaps'),
  );
  assert.ok(
    actionDescription('convertSubtitles').aliases.includes('Convert subtitles'),
  );
  assert.equal(shortcutLabel(actionDescription('save').shortcut, true), '⌘S');
  assert.equal(
    shortcutLabel(actionDescription('save').shortcut, false),
    'Ctrl+S',
  );
});

test('Edit discovery uses the registry order with Undo and Redo first', () => {
  assert.deepEqual(
    actions
      .filter((action) => action.group === 'Edit')
      .slice(0, 2)
      .map((action) => action.id),
    ['undo', 'redo'],
  );
});

test('macOS shortcut labels order modifiers before Command', () => {
  assert.equal(shortcutLabel('CmdOrCtrl+Alt+Shift+J', true), '⌥⇧⌘J');
  assert.equal(shortcutLabel('Meta+Shift+Ctrl+Alt+J', true), '⌃⌥⇧⌘J');
});

test('menu title case preserves short words and scene-change search aliases', () => {
  assert.equal(actionDescription('fixGaps').label, 'Fix Gaps and Overlaps…');
  assert.equal(actionDescription('snapShots').label, 'Snap to Scene Changes…');
  assert.equal(actionDescription('splitCue').label, 'Split at Playhead');
  for (const id of [
    'previousScene',
    'nextScene',
    'snapShots',
    'scanScenes',
    'showScenes',
  ] as const) {
    assert.ok(actionDescription(id).aliases.includes('shot'));
    assert.ok(actionDescription(id).aliases.includes('cut'));
  }
});

test('French display labels keep English and translated search terms and stable IDs', () => {
  const fr = createTranslator('fr').cloneInstance({ forkResourceStore: true });
  // Deliberately distinct search tokens for accent folding, alias and group matches.
  fr.addResource('fr', 'actions', 'scanScenes', 'Détecter les plans');
  fr.addResource('fr', 'aliases', 'scanScenes', 'coupe');
  fr.addResource('fr', 'menus', 'Review', 'Révision');
  const commands = actionsFor(fr);
  assert.deepEqual(
    commands.map((a) => a.id),
    actions.map((a) => a.id),
  );
  for (const action of actions) {
    const display = commands.find((a) => a.id === action.id)!;
    assert.equal(display.shortcut, actionDescription(action.id).shortcut);
    assert.equal(display.group, action.group);
    assert.equal(display.native, action.native);
    for (const term of [
      action.label,
      display.label,
      ...action.aliases,
      display.groupLabel,
    ])
      assert.ok(matchingActions(commands, term).includes(display), term);
  }
  for (const query of [
    'cOuPe',
    'scene',
    'shot',
    'cut',
    'détecter',
    'detecter',
    'review',
    'révision',
  ]) {
    assert.ok(
      matchingActions(commands, query, 'Review').some(
        (a) => a.id === 'scanScenes',
      ),
      query,
    );
    assert.equal(
      matchingActions(commands, query, 'File').some(
        (a) => a.id === 'scanScenes',
      ),
      false,
    );
  }
  const partial = fr.cloneInstance({ forkResourceStore: true });
  partial.removeResourceBundle('fr', 'actions');
  assert.equal(actionsFor(partial).find((a) => a.id === 'save')!.label, 'Save');
  assert.equal(
    commands.find((a) => a.id === 'save')!.label,
    fr.t('actions:save'),
  );
});

test('native menu projection uses the same lookup, fallback and test expansion', () => {
  const fr = createTranslator('fr');
  const labels = nativeMenuLabels(fr);
  for (const action of actions) {
    assert.equal(
      labels[action.id],
      action.native ? fr.getFixedT(null, 'actions')(action.id) : undefined,
    );
  }
  assert.equal(labels.File, fr.t('menus:File'));
  assert.equal(labels.editSelectAll, fr.t('menus:editSelectAll'));
  const partial = fr.cloneInstance({ forkResourceStore: true });
  partial.removeResourceBundle('fr', 'actions');
  assert.equal(nativeMenuLabels(partial).openSubtitles, 'Open Subtitles…');
  assert.equal(nativeMenuLabels(partial).Layout, fr.t('menus:Layout'));
  assert.match(
    nativeMenuLabels(createTranslator('en', true)).save!,
    /^［.*］$/,
  );
});

test('Save works for video alone and destination changes remain explicit', () => {
  assert.deepEqual(
    actions
      .filter((action) => action.group === 'File')
      .slice(0, 11)
      .map((action) => action.id),
    [
      'openSubtitles',
      'openMedia',
      'extractCurrentVideo',
      'extractSubtitles',
      'openProject',
      'importLegacyProject',
      'save',
      'saveProject',
      'saveProjectAs',
      'saveAs',
      'convertSubtitles',
    ],
  );
  assert.equal(actionDescription('save').shortcut, 'CmdOrCtrl+S');
  assert.equal(actionDescription('save').label, 'Save');
  assert.equal(
    actionDescription('convertSubtitles').label,
    'Export Subtitles…',
  );
  assert.equal(unavailable('save', { ...empty, media: true }), null);
  assert.equal(
    unavailable('saveAs', { ...empty, media: true }),
    'Open subtitles first',
  );
  assert.equal(
    unavailable('saveProjectAs', { ...empty, document: true }),
    null,
  );
  assert.equal(
    unavailable('saveProjectAs', { ...empty, projectAttached: true }),
    null,
  );
});

test('Rich commands distinguish basic, ASS, SSA and WebVTT editing', () => {
  const srt = { ...empty, document: true, cue: true, cues: true };
  for (const id of ['placeSubtitle', 'exportVariants'] as const) {
    assert.equal(unavailable(id, srt), null);
    assert.ok(unavailable(id, { ...srt, webvtt: true }));
  }
  assert.ok(unavailable('placeSubtitle', { ...srt, positioningBusy: true }));
  for (const id of ['editMotion', 'editLyrics', 'importSequence'] as const) {
    assert.ok(unavailable(id, srt));
    assert.ok(unavailable(id, { ...srt, styled: true }));
    assert.equal(unavailable(id, { ...srt, styled: true, ass: true }), null);
  }
});

test('current video extraction distinguishes pending and empty lists and keeps the separate file chooser available', () => {
  assert.equal(unavailable('extractSubtitles', empty), null);
  assert.equal(unavailable('extractCurrentVideo', empty), 'Open media first');
  assert.equal(
    unavailable('extractCurrentVideo', {
      ...empty,
      media: true,
      currentVideoTracks: 'checking',
    }),
    'Checking subtitle tracks…',
  );
  assert.equal(
    unavailable('extractCurrentVideo', {
      ...empty,
      media: true,
      currentVideoTracks: 'empty',
    }),
    'No subtitle tracks detected',
  );
  assert.equal(
    unavailable('extractCurrentVideo', {
      ...empty,
      media: true,
      document: true,
      currentVideoTracks: 'enabled',
    }),
    null,
  );
});
