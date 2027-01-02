import {
  builtinProfileNames,
  defaultQualityProfile,
} from '../generated/quality-defaults.ts';
import { customTitle, isLocalCopy } from './quality-profile.ts';
import type { QualityProfile } from '../client';
import { english } from '../i18n/language.ts';

// Recent history only has a name and a fingerprint. Full profiles also carry
// the publisher needed to recognize a locally generated copy.
type Profile = Pick<QualityProfile, 'id' | 'name' | 'revision'> & {
  publisher?: string;
};

function edition(profile: Profile) {
  if (profile.revision !== 1) return null;
  const match = /^(sw[234])-(uk|us)-(fr|en)-subset$/.exec(profile.id);
  return match ? match.slice(1).join(' ').toUpperCase() : null;
}
type StudioId = Extract<
  (typeof builtinProfileNames)[number]['id'],
  `studio-${string}`
>;
function isStudioId(id: string): id is StudioId {
  return (
    id.startsWith('studio-') && builtinProfileNames.some((p) => p.id === id)
  );
}
function builtinName(profile: Profile, text: typeof english, compact: boolean) {
  if (profile.id === 'vsf-default' && profile.revision === 1)
    return text.t(compact ? 'profiles:defaultShort' : 'profiles:defaultName');
  if (
    profile.revision === 1 &&
    isStudioId(profile.id) &&
    builtinProfileNames.some(
      (p) => p.id === profile.id && p.name === profile.name,
    )
  ) {
    return text.t(`profiles:${profile.id}`);
  }
  const code = edition(profile);
  if (!code) return profile.name;
  return compact ? code : text.t('profiles:subset', { code });
}

export function profileName(profile: Profile, text = english, compact = false) {
  if (isLocalCopy(profile)) {
    // Never strip suffixes from names supplied by the user.
    const base = builtinProfileNames.find(
      (p) => customTitle(p.name) === profile.name,
    );
    if (base)
      return text.t(compact ? 'profiles:customShort' : 'profiles:customTitle', {
        name: builtinName(base, text, compact),
      });
  }
  return builtinName(profile, text, compact);
}

export function profilePublisher(profile: QualityProfile, text = english) {
  return isLocalCopy(profile)
    ? text.t('profiles:localPublisher')
    : profile.publisher;
}

export function profileSource(profile: QualityProfile, text = english) {
  return (profile.id === 'vsf-default' || isLocalCopy(profile)) &&
    profile.revision === 1 &&
    profile.source === defaultQualityProfile.source
    ? text.t('profiles:defaultSource')
    : profile.source;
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
  builtins: readonly QualityProfile[] = [],
) {
  const copy =
    isLocalCopy(profile) &&
    builtins.find(
      (base) =>
        base.limitations.length === profile.limitations.length &&
        base.limitations.every((line, i) => line === profile.limitations[i]),
    );
  const candidate = copy || profile;
  if (
    candidate.revision === 1 &&
    isStudioId(candidate.id) &&
    profile.limitations.length === 2 &&
    builtinProfileNames.some(
      (p) => p.id === candidate.id && p.name === candidate.name,
    )
  ) {
    return [
      text.t('profiles:studioLimit'),
      text.t(`profiles:note-${candidate.id}`),
    ];
  }
  const code = edition(candidate);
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
