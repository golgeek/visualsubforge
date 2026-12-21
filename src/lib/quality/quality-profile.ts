import type { QualityProfile, TimingSettings } from '../client';

export const defaultLanguageTools: NonNullable<
  QualityProfile['languageTools']
> = {
  dictionary: 'en-US',
  spelling: false,
  typography: false,
  capitalization: false,
  dialogueMarkers: false,
};

// Draft transformations only. Rust validates and accepts the effective policy.
// JSON copying also unwraps a Svelte proxy without retaining nested references.
export function copyProfile(profile: QualityProfile): QualityProfile {
  return JSON.parse(JSON.stringify(profile)) as QualityProfile;
}

// Keep the stored identity independent of the interface language.
const localPublisher = 'Local customization';
const customSuffix = ' (custom)';

export function isLocalCopy(
  profile: Pick<QualityProfile, 'id' | 'revision'> & { publisher?: string },
) {
  return (
    profile.revision === 1 &&
    profile.publisher === localPublisher &&
    /^custom-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      profile.id,
    )
  );
}

export function customTitle(name: string) {
  return name.endsWith(customSuffix)
    ? name
    : Array.from(name).slice(0, 110).join('') + customSuffix;
}

export function customizeProfile(profile: QualityProfile): QualityProfile {
  return {
    ...copyProfile(profile),
    id: `custom-${crypto.randomUUID()}`,
    name: customTitle(profile.name),
    revision: 1,
    publisher: localPublisher,
  };
}
export function profileTiming(
  profile: QualityProfile,
  assistance: TimingSettings,
): TimingSettings {
  return { ...assistance, ...profile.timing };
}
export function withTiming(
  profile: QualityProfile,
  timing: TimingSettings,
): QualityProfile {
  const thresholds = {
    cueGapMs: timing.cueGapMs,
    sceneBeforeMs: timing.sceneBeforeMs,
    sceneAfterMs: timing.sceneAfterMs,
  };
  if (
    Object.entries(thresholds).every(
      ([key, value]) =>
        profile.timing[key as keyof typeof thresholds] === value,
    )
  )
    return profile;
  return { ...customizeProfile(profile), timing: thresholds };
}
