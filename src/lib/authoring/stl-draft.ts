import type { StlRequest } from '../client';

export const fields = [
  'language',
  'country',
  'originalTitle',
  'episodeTitle',
  'translatedTitle',
  'translator',
  'publisher',
  'creationDate',
  'revisionDate',
  'revisionNumber',
  'programmeStart',
] as const;
export type Field = (typeof fields)[number];
export const basic = '{"schema_version":1,"fps":25}';
export const delivery = JSON.stringify(
  {
    schema_version: 1,
    fps: 25,
    display_rows: 23,
    max_lines: 2,
    max_characters: 37,
    require_programme_title: true,
    require_double_height: true,
    reject_markup: true,
    min_tail_frames: 25,
  },
  null,
  2,
);
export type Draft = StlRequest;
export type Preset = Pick<Draft, 'settings' | 'profile'> & { name: string };
export const storageKey = 'vsf.stl.presets.v1';
export function blank(): Draft & { settings: Required<Draft['settings']> } {
  return {
    settings: {
      language: '',
      country: '',
      originalTitle: '',
      episodeTitle: '',
      translatedTitle: '',
      translator: '',
      publisher: '',
      creationDate: '',
      revisionDate: '',
      revisionNumber: '',
      programmeStart: '',
      placements: [],
    },
    profile: basic,
    lastPicture: '',
    normalizeOpenAttributes: false,
  };
}
export function place(
  draft: Draft,
  cueId: string,
  row: number | null,
  align: number,
  offsets: number[],
): Draft {
  const placements = draft.settings.placements.filter((p) => p.cueId !== cueId);
  if (row !== null || align !== 2)
    placements.push({ cueId, row, align, offsets: align === 0 ? offsets : [] });
  return { ...draft, settings: { ...draft.settings, placements } };
}
export function updateDraft(
  draft: Draft,
  cues: { id: number }[],
  sameDocument: boolean,
): Draft {
  if (!sameDocument) return blank();
  const ids = new Set(cues.map((c) => String(c.id)));
  return {
    ...draft,
    settings: {
      ...draft.settings,
      placements: draft.settings.placements.filter((p) => ids.has(p.cueId)),
    },
  };
}
export function usesLastPicture(profile: string): boolean {
  try {
    return JSON.parse(profile)?.min_tail_frames != null;
  } catch {
    return false; // Profile validation remains authoritative in Rust.
  }
}
export function request(draft: Draft): StlRequest {
  return {
    ...draft,
    lastPicture: usesLastPicture(draft.profile) ? draft.lastPicture.trim() : '',
    settings: {
      ...draft.settings,
      language: draft.settings.language.toUpperCase(),
      country: draft.settings.country.toUpperCase(),
    },
  };
}
export function savePreset(
  items: Preset[],
  name: string,
  draft: Draft,
): Preset[] {
  if (new TextEncoder().encode(draft.profile).byteLength > 65536)
    throw new RangeError('STL profile exceeds 64 KiB');
  return [
    {
      name: name.trim(),
      settings: { ...draft.settings, placements: [] },
      profile: draft.profile,
    },
    ...items.filter((p) => p.name !== name.trim()),
  ].slice(0, 20);
}
export function readPresets(raw: string): Preset[] {
  try {
    const items: unknown = JSON.parse(raw);
    if (!Array.isArray(items)) return [];
    const result: Preset[] = [];
    for (const item of items.slice(0, 20)) {
      if (
        typeof item?.name !== 'string' ||
        !item.name.trim() ||
        item.name.length > 64 ||
        typeof item.profile !== 'string' ||
        new TextEncoder().encode(item.profile).byteLength > 65536 ||
        !fields.every(
          (f) =>
            (f === 'episodeTitle' && item.settings?.[f] === undefined) ||
            (typeof item.settings?.[f] === 'string' &&
              item.settings[f].length <= 128),
        )
      )
        continue;
      const settings = blank().settings;
      for (const field of fields) settings[field] = item.settings[field] ?? '';
      result.push({ name: item.name, profile: item.profile, settings });
    }
    return result;
  } catch {
    return [];
  }
}
