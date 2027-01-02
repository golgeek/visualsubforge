import { basic, delivery } from './stl-draft.ts';

// Schema v1 only: descriptive labels never enter the delivery checker.
function rules(values: Record<string, unknown>) {
  return JSON.stringify({ schema_version: 1, fps: 25, ...values }, null, 2);
}
const canal = {
  language: '0F',
  display_rows: 23,
  max_lines: 2,
  max_characters: 37,
  require_programme_title: true,
  require_double_height: true,
  allowed_accents: 'éïàëêùîèâôûç',
  min_tail_frames: 25,
};
export const templates = [
  { id: 'basic', label: 'basic', json: basic },
  {
    id: 'generic',
    label: 'stlGeneric',
    json: rules({ max_lines: 2, max_characters: 37 }),
  },
  {
    id: 'tf1',
    label: 'stlTf1',
    json: rules({
      language: '0F',
      max_characters: 36,
      require_programme_title: true,
    }),
  },
  {
    id: 'arte',
    label: 'stlArte',
    json: rules({
      display_rows: 23,
      require_programme_title: true,
      max_lines: 2,
      max_characters: 37,
      require_double_height: true,
      min_tail_frames: 25,
    }),
  },
  {
    id: 'canal',
    label: 'stlCanal',
    json: rules({ ...canal, allowed_colours: ['white'] }),
  },
  { id: 'canal-sdh', label: 'stlCanalSdh', json: rules(canal) },
  {
    id: 'paramount',
    label: 'stlParamount',
    json: rules({
      display_rows: 23,
      max_lines: 2,
      max_characters: 37,
      warn_cps_above: 18,
    }),
  },
  { id: 'delivery', label: 'delivery', json: delivery },
] as const;
export const numericRules = [
  { key: 'max_characters', label: 'stlCharacters', min: 1, max: 40 },
  { key: 'max_lines', label: 'stlLines', min: 1, max: 23 },
  { key: 'warn_cps_above', label: 'stlSpeed', min: 1, max: 255 },
  { key: 'min_tail_frames', label: 'stlTail', min: 0, max: 2159999 },
] as const;
export const switches = [
  'require_programme_title',
  'require_episode_title',
  'require_revision_number',
  'require_country',
  'require_double_height',
  'reject_markup',
] as const;
export function editableRules(raw: string): Record<string, unknown> | null {
  try {
    const obj = JSON.parse(raw);
    if (obj?.schema_version !== 1 || obj.fps !== 25) return null;
    for (const { key } of numericRules)
      if (key in obj && !Number.isSafeInteger(obj[key])) return null;
    for (const key of switches)
      if (key in obj && typeof obj[key] !== 'boolean') return null;
    return obj;
  } catch {
    return null;
  }
}
