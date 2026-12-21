import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { createFailureText, projectFailureText } from './save-failure.ts';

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

test('creation distinguishes occupied names, protected subtitles and project write errors', () => {
  const ui = createTranslator('fr');
  const t = ui.getFixedT(null, 'project');
  const target = (reason: unknown) =>
    createFailureText({ kind: 'target', reason }, ui);
  const path = '/東京/<b>{{action}}</b>.vsfproject';
  assert.equal(target({ kind: 'exists', path }), t('createExists', { path }));
  assert.equal(target({ kind: 'folder' }), t('createFolder'));
  assert.equal(target({ kind: 'filename' }), t('createFilename'));
  assert.equal(target({ kind: 'collision' }), t('collision'));
  assert.equal(target({ kind: 'extension' }), t('extension'));
  assert.equal(
    target({ kind: 'destination', detail: path }),
    t('saveDestination', { detail: path }),
  );
  assert.equal(
    createFailureText({ kind: 'documentChanged' }, ui),
    t('documentChanged'),
  );
  assert.equal(
    createFailureText(
      {
        kind: 'document',
        reason: {
          kind: 'rejected',
          message: 'diagnostic',
          reason: { kind: 'saveProtected' },
        },
      },
      ui,
    ),
    ui.t('workspace:saveProtected'),
  );
  assert.equal(
    createFailureText(
      { kind: 'project', reason: { kind: 'write', detail: path } },
      ui,
    ),
    t('saveWrite', { detail: path }),
  );
  assert.equal(
    createFailureText({ kind: 'unknown', detail: path }, ui),
    t('createDetail', { detail: path }),
  );
  assert.equal(
    createFailureText(path, ui),
    t('createDetail', { detail: path }),
  );
  assert.equal(
    target({ kind: 'exists' }),
    t('createDetail', { detail: '' }).trim(),
  );
});
