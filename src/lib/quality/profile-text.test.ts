import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinQualityProfiles } from '../../../tests/frontend/ipc-contract-samples.ts';
import { createTranslator } from '../i18n/language.ts';
import { profileName, profileLimitations } from './profile-text.ts';
const fr = createTranslator('fr');
test('immutable pack names and limitation order agree with the Rust IPC samples', () => {
  const descriptions = [
    /^Duration checks/,
    /^Cut margins/,
    /^Legacy dictionaries/,
    /^The historical consecutive/,
    /^Line checks/,
  ];
  const keys = ['strict', 'cuts', 'legacy', 'consecutive', 'pixels'] as const;
  assert.equal(builtinQualityProfiles.length, 13);
  for (const profile of builtinQualityProfiles) {
    assert.equal(profileName(profile), profile.name);
    assert.notEqual(profileName(profile, fr), profile.name);
    if (profile.id === 'vsf-default') continue;
    assert.equal(profileName(profile, fr, true), profile.name.split(' — ')[0]);
    const translated = profileLimitations(profile, fr);
    assert.equal(translated.length, profile.limitations.length);
    profile.limitations.forEach((note, i) => {
      assert.match(note, descriptions[i]!);
      assert.equal(translated[i], fr.t(`profiles:${keys[i]!}`));
    });
  }
});
test('custom metadata and unknown revisions stay as supplied', () => {
  const base = builtinQualityProfiles.at(-1)!;
  for (const profile of [
    { ...base, id: 'custom', name: '東京 <été>' },
    { ...base, revision: 2 },
  ]) {
    assert.equal(profileName(profile, fr), profile.name);
    assert.deepEqual(profileLimitations(profile, fr), profile.limitations);
  }
});
