import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './speech.mjs';

test('distinguish the localized phrase from OS roles, stale English and silence', () => {
  const count = (speech) =>
    summarize('reader', speech, 'Paramètres enregistrés');
  assert.deepEqual(
    count('Close, button. Paramètres enregistrés.'.normalize('NFD')),
    { reader: 'reader', anySpeech: true, matches: 1, otherLanguageMatches: 0 },
  );
  assert.equal(
    count('Paramètres enregistrés. PARAMÈTRES ENREGISTRÉS').matches,
    2,
  );
  assert.equal(count('Settings saved.').matches, 0);
  assert.deepEqual(count(''), {
    reader: 'reader',
    anySpeech: false,
    matches: 0,
    otherLanguageMatches: 0,
  });
  assert.equal(
    summarize(
      'reader',
      'Aucune action ni aucun sous titre correspondant',
      'Aucune action ni aucun sous-titre correspondant.',
    ).matches,
    1,
  );
});

test('mixed application messages remain detectable even with the right French status', () => {
  const count = (speech) =>
    summarize('reader', speech, 'Paramètres enregistrés', 'Settings saved');
  assert.equal(
    count('Close, button. Paramètres enregistrés.').otherLanguageMatches,
    0,
  );
  const mixed = count('Settings saved. Paramètres enregistrés.');
  assert.equal(mixed.matches, 1);
  assert.equal(mixed.otherLanguageMatches, 1);
  assert.equal(count('z').matches, 0);
});
