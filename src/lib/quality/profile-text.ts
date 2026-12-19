import { builtinProfileNames } from '../generated/quality-defaults.ts';
import type { QualityProfile } from '../client';
import { english } from '../i18n/language.ts';

// Rust reserves these IDs for immutable profiles. Imported custom metadata
// must stay verbatim, even when it resembles a built-in title or limitation.
type Profile = Pick<QualityProfile, 'id' | 'name' | 'revision'>;

function edition(profile: Profile) {
  if (profile.revision !== 1) return null;
  const match = /^(sw[234])-(uk|us)-(fr|en)-subset$/.exec(profile.id);
  return match ? match.slice(1).join(' ').toUpperCase() : null;
}
export function profileName(profile: Profile, text = english, compact = false) {
  if (profile.id === 'vsf-default' && profile.revision === 1)
    return text.t(compact ? 'profiles:defaultShort' : 'profiles:defaultName');
  const code = edition(profile);
  if (!code) return profile.name;
  return compact ? code : text.t('profiles:subset', { code });
}

// The VSS pack lists the three common checks first, then the SW3 and SW4
// additions. The IPC fixture test verifies the order for every edition.
const limitations = [
  'strict',
  'cuts',
  'legacy',
  'consecutive',
  'pixels',
] as const;
export function profileLimitations(
  profile: Profile & { limitations: string[] },
  text = english,
) {
  const code = edition(profile);
  if (!code || profile.limitations.length !== Number(code[2]) + 1)
    return profile.limitations;
  return profile.limitations.map((_, index) =>
    text.t(`profiles:${limitations[index]!}`),
  );
}

// A recorded name alone is ambiguous. Custom profiles can have the same title.
export function recordedProfileName(
  name: string,
  hash: string,
  text = english,
) {
  const match = builtinProfileNames.find(
    (profile) => profile.hash === hash && profile.name === name,
  );
  return match ? profileName(match, text) : name;
}
