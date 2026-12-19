import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { projectFailureText } from './save-failure.ts';

test('project failures use wire reasons, the current action and verbatim diagnostics', () => {
  const ui = createTranslator('fr');
  const t = ui.getFixedT(null, 'project');
  assert.equal(
    projectFailureText({ kind: 'changedOnDisk' }, ui),
    t('changedOnDisk', { action: ui.t('actions:saveProjectAs') }),
  );
  assert.equal(
    projectFailureText({ kind: 'busy' }, ui),
    ui.t('workspace:saveBusy'),
  );
  assert.equal(
    projectFailureText({ kind: 'protectedSource' }, ui),
    ui.t('workspace:saveProtected'),
  );
  for (const kind of [
    'extension',
    'restoreMarkers',
    'translationTarget',
    'resynced',
    'subtitleChanged',
    'attachmentChanged',
    'tooLarge',
  ] as const)
    assert.equal(projectFailureText({ kind }, ui), t(kind));
  const detail = '{{action}} <b>東京</b> • EACCES';
  for (const [kind, key] of [
    ['write', 'saveWrite'],
    ['reference', 'saveReference'],
    ['review', 'saveReview'],
    ['subtitle', 'saveSubtitle'],
    ['destination', 'saveDestination'],
    ['future', 'saveDetail'],
  ] as const) {
    assert.equal(projectFailureText({ kind, detail }, ui), t(key, { detail }));
  }
  assert.equal(
    projectFailureText(new Error(detail), ui),
    t('saveDetail', { detail }),
  );
  assert.equal(
    projectFailureText({ kind: 'detail', detail }, ui, 'reference'),
    t('referenceCheck', { detail }),
  );
  assert.equal(
    projectFailureText({ kind: 'write', detail: 42 }, ui),
    t('saveWrite', { detail: '' }).trim(),
  );
  assert.equal(
    projectFailureText('Project changed on disk', ui),
    t('saveDetail', { detail: 'Project changed on disk' }),
  );
});
