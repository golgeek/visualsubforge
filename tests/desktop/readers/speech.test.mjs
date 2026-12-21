import test from 'node:test';
import assert from 'node:assert/strict';
import { macPhrases, summarize } from './speech.mjs';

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

test('a mid-action timeout uses independent captions without replaying input', async () => {
  let actions = 0;
  const observe = async () => {
    actions++;
    await new Promise((resolve) => setTimeout(resolve, 120));
  };
  const failed = async () => {
    if (actions) throw new Error('timeout');
    return 'old description';
  };
  const panel = async () => (actions ? 'Saved' : 'old description');
  const result = await macPhrases(observe, [failed, panel]);
  assert.equal(result.source, 'VoiceOver captions (OCR)');
  assert.equal(result.phrase, 'Saved');
  assert.equal(actions, 1);
});

test('a successful silent query takes priority and missing samples stay unmeasured', async () => {
  let changed = false;
  const observe = async () => {
    changed = true;
  };
  const silent = async () => 'unchanged';
  const panel = async () => (changed ? 'Saved' : 'old description');
  const result = await macPhrases(observe, [silent, panel]);
  assert.equal(result.phrase, '');
  assert.equal(result.source, 'VoiceOver');
  const fail = async () => {
    throw new Error('unavailable');
  };
  const missing = await macPhrases(observe, [fail, fail]);
  assert.equal(missing.samples, 0);
  assert.equal(missing.phrase, undefined);
  assert.deepEqual(missing.errors, ['unavailable', 'unavailable']);
});
