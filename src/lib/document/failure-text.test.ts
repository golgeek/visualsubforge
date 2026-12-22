import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentCommandErrors } from '../../../tests/frontend/ipc-contract-samples.ts';
import { createTranslator, english } from '../i18n/language.ts';
import type { DocumentCommandError } from '../client';
import { documentFailureText } from './failure-text.ts';

test('live refusals use wire reasons and keep diagnostics for legacy or unknown failures', () => {
  const fr = createTranslator('fr');
  const results = documentCommandErrors.map((e) => documentFailureText(e, fr));
  assert.deepEqual(results, [
    fr.t('editor:staleRevision'),
    fr.t('editor:documentReplaced'),
    'Invalid edit',
    fr.t('cueMenu:clipboardBusy'),
    fr.t('cueMenu:cueTooLarge', { number: 17 }),
    fr.t('editor:outcomeUnknown'),
  ]);
  for (const e of documentCommandErrors) {
    if (e.kind === 'rejected' && !('reason' in e)) continue;
    for (const text of [english, fr])
      assert.equal(
        documentFailureText(e, text),
        documentFailureText({ ...e, message: 'unrelated' }, text),
      );
  }
  const message = 'unknown refusal';
  assert.equal(
    documentFailureText(
      {
        kind: 'rejected',
        message,
        reason: { kind: 'future' },
      } as unknown as DocumentCommandError,
      fr,
    ),
    message,
  );
});

test('clipboard messages keep format, parser details and external multiline content intact', () => {
  const fr = createTranslator('fr');
  const detail = 'مرحباً / ~/字幕/épisode.srt\n{{message}} <b>clipboard</b>';
  for (const text of [english, fr]) {
    const reject = (
      reason: Extract<DocumentCommandError, { kind: 'rejected' }>['reason'],
    ) =>
      documentFailureText(
        { kind: 'rejected', message: detail, reason: reason ?? null },
        text,
      );
    for (const kind of ['clipboardUnavailable', 'clipboardFailed'] as const)
      assert.ok(reject({ kind, value: detail }).endsWith(detail));
    assert.ok(reject({ kind: 'clipboardInput' }).endsWith(detail));
    assert.ok(reject({ kind: 'pasteFormat', value: 'SSA' }).includes('SSA'));
    assert.ok(reject({ kind: 'copyFormat' }).includes('WebVTT'));
    for (const kind of [
      'clipboardEmpty',
      'clipboardLimit',
      'clipboardShift',
      'missingCue',
      'noSelection',
      'workerUnavailable',
      'invalidSession',
    ] as const)
      assert.notEqual(reject({ kind }), detail);
  }
});

test('open failures use the refusal kind and preserve external and parser details', () => {
  const detail = 'Line 3 — 旅.srt\n{{detail}} <b>text</b>';
  for (const text of [english, createTranslator('fr')]) {
    for (const kind of [
      'openMissing',
      'openEncoding',
      'openWorkspaceChanged',
    ] as const) {
      assert.equal(
        documentFailureText(
          { kind: 'rejected', message: detail, reason: { kind } },
          text,
        ),
        text.t(`workspace:${kind}`),
      );
    }
    assert.equal(
      documentFailureText(
        {
          kind: 'rejected',
          message: 'File error',
          reason: { kind: 'openFailed', value: detail },
        },
        text,
      ),
      text.t('workspace:openFailed', { detail }),
    );
    assert.equal(
      documentFailureText(
        { kind: 'rejected', message: detail, reason: { kind: 'openInput' } },
        text,
      ),
      text.t('workspace:openInput', { detail }),
    );
  }
});

test('save guidance uses the actual action label and preserves extensions and diagnostics', () => {
  for (const text of [english, createTranslator('fr')]) {
    const detail = '読取専用 / Épisode 1.srt\nOS 5';
    const reject = (
      reason: Extract<DocumentCommandError, { kind: 'rejected' }>['reason'],
    ) =>
      documentFailureText(
        { kind: 'rejected', message: detail, reason: reason ?? null },
        text,
      );
    for (const kind of ['saveChangedOnDisk', 'saveAsRequired'] as const)
      assert.ok(reject({ kind }).includes(text.t('actions:saveAs')));
    for (const kind of [
      'saveBusy',
      'saveProtected',
      'saveTooLarge',
      'unrepresentable',
    ] as const)
      assert.equal(reject({ kind }), text.t(`workspace:${kind}`));
    for (const extension of ['srt', 'ass', 'ssa', 'vtt'])
      assert.ok(
        reject({ kind: 'saveFormat', value: extension }).includes(extension),
      );
    for (const kind of ['saveDestination', 'saveFailed'] as const)
      assert.ok(reject({ kind }).includes(detail));
    assert.equal(
      reject({ kind: 'saveDirectory', value: 'OS 5' }),
      text.t('workspace:saveDirectory', { detail: 'OS 5' }),
    );
    assert.ok(
      reject({ kind: 'saveReplace', value: 'OS 32' }).includes('OS 32'),
    );
  }
});
