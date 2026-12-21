import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import {
  importReferenceText,
  importFailureText,
  importWarningText,
} from './legacy-import-text.ts';

test('legacy import localizes reasons and retains only literal technical detail', () => {
  const ui = createTranslator('fr');
  const t = ui.getFixedT(null, 'legacyImport');
  const detail = '{{key}} • <img> 東京';
  for (const kind of [
    'invalidPath',
    'absolutePath',
    'missing',
    'driveRelative',
    'deviceOrUrl',
    'otherPlatform',
    'notFile',
  ] as const) {
    assert.equal(importReferenceText({ kind }, ui), t(kind));
  }
  for (const kind of ['mediaIdentity', 'invalidSubtitles'] as const) {
    assert.equal(
      importReferenceText({ kind, detail }, ui),
      t(kind, { detail }),
    );
  }
  assert.equal(
    importReferenceText({ kind: 'unavailable', detail }, ui),
    t('fileUnavailable', { detail }),
  );
  assert.equal(importWarningText('dictionary', ui), t('dictionary'));
  // Future or older worker data must never become an arbitrary translation key.
  assert.equal(
    importWarningText('actions:quit' as never, ui),
    t('unknownNotice'),
  );
  assert.equal(
    importReferenceText({ kind: 'other', detail } as never, ui),
    t('referenceProblem', { detail }),
  );
  assert.equal(
    importReferenceText('EACCES' as never, ui),
    t('referenceProblem', { detail: 'EACCES' }),
  );
});

test('import worker errors keep source identifiers literal and ignore unknown codes', () => {
  const ui = createTranslator('fr');
  const t = ui.getFixedT(null, 'legacyImport');
  const key = '<img>{{key}} 東京';
  const failure = (reason: unknown) =>
    importFailureText({ kind: 'input', reason } as never, ui);
  assert.equal(
    failure({ kind: 'duplicateKey', line: 3, section: 'ini', key }),
    t('duplicateKey', { line: '3', field: '[ini] ' + key }),
  );
  for (const kind of [
    'tooLarge',
    'wrongExtension',
    'invalidUtf8',
    'deadline',
    'sourceChanged',
    'subtitlesChanged',
  ] as const) {
    assert.equal(failure({ kind }), t(kind));
  }
  for (const reason of [
    null,
    { kind: 'actions:quit' },
    { kind: 'missingEquals', line: 0 },
  ]) {
    assert.equal(failure(reason), t('importFailed', { detail: '' }).trim());
  }
  assert.equal(
    importFailureText({ kind: 'other', detail: key } as never, ui),
    t('importFailed', { detail: key }),
  );
});
