import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import {
  clipboardActions,
  clipboardReason,
  cursorAnchor,
  transferLossNotice,
} from './cue-clipboard.ts';
import {
  shortcutError,
  shortcutPreset,
} from '../workspace/shortcut-settings.ts';

const doc = {
  loaded: true,
  format: null,
};
const media = {
  loaded: true,
  paused: true,
  seeking: false,
  positionSeconds: 5.6789,
};
test('clipboard reasons require an SRT document, a selection for copy and an available anchor for cursor placement', () => {
  for (const action of clipboardActions) {
    assert.match(
      clipboardReason(
        action,
        { loaded: false },
        0,
        media,
        media.positionSeconds,
        null,
      )!,
      /Open subtitles/,
    );
    const reason = clipboardReason(
      action,
      {
        ...doc,
        format: { styles: [], scriptInfo: [], timeStepMs: 10, name: 'ass' },
      },
      1,
      media,
      media.positionSeconds,
      null,
    );
    if (action === 'copyCues') assert.equal(reason, null);
    else assert.match(reason!, /SRT.*ASS/);
  }
  assert.match(
    clipboardReason('copyCues', doc, 0, media, media.positionSeconds, null)!,
    /Select/,
  );
  assert.equal(
    clipboardReason(
      'pasteCues',
      doc,
      0,
      { ...media, loaded: false },
      media.positionSeconds,
      null,
    ),
    null,
  );
  for (const clicked of [null, 321]) {
    assert.equal(
      clipboardReason('pasteCuesAtCursor', doc, 0, media, 2, clicked),
      null,
    );
    assert.equal(
      clipboardReason('pasteCuesAtCursor', doc, 0, media, null, clicked),
      clicked === null ? 'Place the edit cursor first' : null,
    );
    assert.equal(
      clipboardReason(
        'pasteCuesAtCursor',
        doc,
        0,
        { ...media, loaded: false },
        null,
        clicked,
      ),
      clicked === null ? 'Open media first' : null,
    );
  }
  assert.equal(cursorAnchor(null, media.positionSeconds), 5679);
  assert.equal(cursorAnchor(321, null), 321);
});
test('clipboard shortcuts stay reserved in every preset and cursor paste is bindable without a default', () => {
  for (const preset of [
    'current',
    'vsfDefault',
    'visualSubSyncClassic',
  ] as const) {
    const p = shortcutPreset(preset);
    assert.ok(
      !p.bindings.some((b) => b.action === 'pasteCuesAtCursor' && b.key),
    );
    for (const action of clipboardActions) {
      const result = shortcutError({
        ...p,
        bindings: [...p.bindings, { action, key: 'F23', mode: 'workspace' }],
      });
      if (action === 'pasteCuesAtCursor') assert.equal(result, null);
      else assert.match(result!, /platform clipboard/);
    }
  }
});

test('transfer notices group ASS losses, skipped events and the WrapStyle warning', () => {
  const loss = {
    styles: true,
    scriptInfo: true,
    layers: 1,
    margins: 2,
    actors: 1,
    effects: 3,
    bracedComments: 1,
    comments: 0,
    emptyEvents: 0,
    nonzeroWrapStyle: false,
  };
  const omitted =
    ' · SRT omits styles, script info, layer/marked (1), margins (2), actor/name (1), effects (3), braced comments (1)';
  assert.equal(transferLossNotice(null), '');
  assert.equal(transferLossNotice(loss), omitted);
  const fr = createTranslator('fr');
  const t = fr.getFixedT(null, 'cueMenu');
  const items = [
    t('styles'),
    t('info'),
    t('layers', { total: 1 }),
    t('margins', { total: 2 }),
    t('actors', { total: 1 }),
    t('effects', { total: 3 }),
    t('bracedComments', { total: 1 }),
  ].join(', ');
  assert.equal(transferLossNotice(loss, fr), ' · ' + t('omitted', { items }));
  assert.equal(
    transferLossNotice({
      ...loss,
      comments: 2,
      emptyEvents: 1,
      nonzeroWrapStyle: true,
    }),
    omitted +
      ' · Skipped Comment records: 2 · Skipped empty events: 1 · Nonzero WrapStyle: soft breaks may render differently',
  );
});
