import { builtinProfileNames } from '../generated/quality-defaults.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtinQualityProfiles } from '../../../tests/frontend/ipc-contract-samples.ts';
import { createTranslator } from '../i18n/language.ts';
import { customizeProfile } from './quality-profile.ts';
import {
  profileName,
  profilePublisher,
  profileSource,
  profileLimitations,
  recordedProfileName,
} from './profile-text.ts';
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
  assert.equal(builtinQualityProfiles.length, 25);
  for (const profile of builtinQualityProfiles) {
    assert.equal(profileName(profile), profile.name);
    assert.notEqual(profileName(profile, fr), profile.name);
    if (profile.id === 'vsf-default') continue;
    if (profile.id.startsWith('studio-')) {
      assert.deepEqual(profileLimitations(profile), profile.limitations);
      assert.match(profileName(profile, fr), /25 i\/s$/);
      assert.match(profileLimitations(profile, fr)[0]!, /25 i\/s/);
      continue;
    }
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

test('generated copy labels follow the UI without changing the saved profile', () => {
  for (const base of builtinQualityProfiles) {
    const copy = customizeProfile(base);
    const saved = structuredClone(copy);
    assert.equal(profileName(copy), base.name + ' (custom)');
    assert.equal(
      profileName(copy, fr),
      profileName(base, fr) + ' (personnalisé)',
    );
    assert.equal(profilePublisher(copy, fr), 'Personnalisation locale');
    assert.equal(
      profileName(copy, fr, true),
      profileName(base, fr, true) + ' (copie)',
    );
    assert.equal(profileSource(copy, fr), profileSource(base, fr));
    assert.deepEqual(
      profileLimitations(copy, fr, builtinQualityProfiles),
      profileLimitations(base, fr),
    );
    assert.deepEqual(copy, saved);
    for (const literal of [
      { ...copy, id: 'custom-imported' },
      { ...copy, revision: 2 },
      { ...copy, publisher: 'Équipe locale' },
    ]) {
      assert.equal(profileName(literal, fr), literal.name);
      assert.equal(profilePublisher(literal, fr), literal.publisher);
    }
    copy.name = 'Mon projet (custom)';
    assert.equal(profileName(copy, fr), copy.name);
    copy.limitations = ['Imported text'];
    assert.deepEqual(
      profileLimitations(copy, fr, builtinQualityProfiles),
      copy.limitations,
    );
  }
});

test('recorded titles require an exact name and bundled fingerprint', () => {
  assert.equal(builtinProfileNames.length, builtinQualityProfiles.length);
  for (const profile of builtinQualityProfiles) {
    const found = builtinProfileNames.find((p) => p.id === profile.id)!;
    assert.equal(found.name, profile.name);
    assert.equal(found.revision, profile.revision);
    assert.equal(
      recordedProfileName(profile.name, found.hash, fr),
      profileName(profile, fr),
    );
    assert.equal(
      recordedProfileName(profile.name, '0'.repeat(64), fr),
      profile.name,
    );
    assert.equal(recordedProfileName('Été', found.hash, fr), 'Été');
  }
});
