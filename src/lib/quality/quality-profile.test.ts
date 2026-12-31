import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinQualityProfiles } from '../../../tests/frontend/ipc-contract-samples.ts';
import { defaultTiming } from '../timing/magnetic-timing.ts';
import { profileTiming, withTiming } from './quality-profile.ts';

test('Timing imports customize shared thresholds without replacing other profile rules', () => {
  const builtIn = builtinQualityProfiles.find(
    (p) => p.id === 'sw2-uk-fr-subset',
  )!;
  const before = structuredClone(builtIn);
  const same = profileTiming(builtIn, defaultTiming);
  assert.equal(withTiming(builtIn, { ...same, enabled: true }), builtIn);

  const imported = {
    ...defaultTiming,
    enabled: true,
    cueGapMs: 30,
    sceneBeforeMs: 0,
    sceneAfterMs: 0,
  };
  const changed = withTiming(builtIn, imported);
  assert.notEqual(changed.id, builtIn.id);
  assert.deepEqual(changed.rules, before.rules);
  assert.deepEqual(changed.languageTools, before.languageTools);
  assert.deepEqual(profileTiming(changed, imported), imported);
  assert.deepEqual(profileTiming(builtIn, imported), {
    ...same,
    enabled: true,
  });
  assert.deepEqual(builtIn, before);
});
