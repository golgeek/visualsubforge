import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { recoveryMessage } from './recovery-text.ts';
import { documentFailureText } from './failure-text.ts';

test('listing and recovering a snapshot share typed reasons and retain literal diagnostics', () => {
  const text = createTranslator('fr');
  const t = text.getFixedT(null, 'recovery');
  for (const kind of [
    'unsupported',
    'invalidOrigin',
    'invalidSource',
    'invalidSession',
    'tooLarge',
    'inUse',
    'unavailable',
  ] as const) {
    assert.equal(recoveryMessage({ kind }, text), t(kind));
    assert.equal(
      documentFailureText(
        {
          kind: 'rejected',
          message: 'diagnostic',
          reason: { kind: 'recovery', value: { kind } },
        },
        text,
      ),
      t(kind),
    );
  }
  const error = '{{source}} <b>東京</b> • EACCES';
  assert.equal(
    recoveryMessage({ kind: 'unreadable', detail: error }, text),
    t('unreadable', { error }),
  );
  for (const action of [
    'listFailed',
    'discardFailed',
    'readFailed',
    'error',
  ] as const) {
    assert.equal(
      recoveryMessage({ kind: 'detail', detail: error }, text, action),
      t(action, { error }),
    );
    assert.equal(
      recoveryMessage(new Error(error), text, action),
      t(action, { error }),
    );
    assert.equal(
      recoveryMessage({ kind: 'unknown' }, text, action),
      t(action, { error: '' }).trim(),
    );
  }
});
