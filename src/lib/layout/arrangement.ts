import { english } from '../i18n/language.ts';
import type { LayoutPreset } from './layout-presets';
import type { Preferences } from '../client';

export type Arrangement = NonNullable<Preferences['layout']['custom']>;
export type Panel = Arrangement['rows'][number]['panels'][number];
export const panels: Panel[] = [
  'waveform',
  'video',
  'transport',
  'cues',
  'editor',
  'review',
  'translation',
];
export interface Space {
  width: number;
  height: number;
  editor: number;
  transport: number;
  waveform?: number;
}
export type Move =
  | {
      panel: Panel;
      target: Panel;
      kind: 'swap' | 'before' | 'after' | 'beside';
    }
  | { panel: Panel; kind: 'hide' };
export function presetArrangement(
  preset: LayoutPreset,
  wave: number,
  review: boolean,
  translation: boolean,
): Arrangement {
  const editor = { panels: ['editor' as const], weight: 16, split: 50 };
  const cues = {
    panels: [
      'cues' as Panel,
      ...(review
        ? ['review' as const]
        : translation
          ? ['translation' as const]
          : []),
    ],
    weight: 60,
    split: 58,
  };
  return {
    version: 1,
    rows: [
      {
        panels: ['waveform', 'video'],
        weight: preset === 'bigPicture' ? 50 : 35,
        split: Math.round(wave),
      },
      { panels: ['transport'], weight: 1, split: 50 },
      ...(preset === 'editorAbove' ? [editor, cues] : [cues, editor]),
    ],
  };
}
export function minimum(panel: Panel, space: Space) {
  switch (panel) {
    case 'waveform':
      return { width: 300, height: Math.max(100, space.waveform ?? 0) };
    case 'video':
      return { width: 150, height: 100 };
    case 'transport':
      return { width: 900, height: Math.max(38, space.transport) };
    case 'editor':
      return { width: 600, height: Math.max(132, space.editor) };
    case 'cues':
      return { width: 350, height: 160 };
    case 'review':
    case 'translation':
      return { width: 320, height: 160 };
  }
}
export function reviewSplit(
  width: number,
  requested: number,
  reversed = false,
) {
  // The handle takes three pixels from each panel. Only the rendered
  // proportion is clamped when a saved layout opens on a narrower screen.
  const available = Math.max(width, 700);
  const min = Math.max(
    20,
    Math.ceil(((reversed ? 323 : 353) * 100) / available),
  );
  const max = Math.min(
    80,
    100 - Math.ceil(((reversed ? 353 : 323) * 100) / available),
  );
  return {
    min,
    max,
    value: Math.min(max, Math.max(min, Math.round(requested))),
  };
}
export function reviewPair(row: Arrangement['rows'][number]) {
  return row.panels.includes('review') && row.panels.includes('cues');
}
export function arrangementGeometry(value: Arrangement, space: Space) {
  const rows = value.rows.map((row) => {
    // Rust validates one or two unique panels per row at the boundary.
    const needs = row.panels.map((panel) => minimum(panel, space));
    const ratio = row.split / 100;
    const width = reviewPair(row)
      ? 700
      : needs.length === 1
        ? needs[0]!.width
        : Math.max(
            (needs[0]!.width + 3) / ratio,
            (needs[1]!.width + 3) / (1 - ratio),
          );
    return { width, height: Math.max(...needs.map((n) => n.height)) };
  });
  const width = Math.max(...rows.map((row) => row.width));
  // Presets have splitters after preview and between cues/editor, but no gap
  // after transport. Keep those same gutters when converting to custom slots.
  const gaps = value.rows
    .slice(0, -1)
    .map((row) =>
      row.panels.length === 1 && row.panels[0] === 'transport' ? 0 : 6,
    );
  const height =
    rows.reduce((sum, row) => sum + row.height, 0) +
    gaps.reduce<number>((sum, gap) => sum + gap, 0);
  const extra = Math.max(0, space.height - height);
  const weights = value.rows.map((row) =>
    row.panels.length === 1 && row.panels[0] === 'transport' ? 0 : row.weight,
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return {
    width,
    height,
    gaps,
    rows: rows.map(
      (row, index) =>
        row.height + (total ? (extra * weights[index]!) / total : 0),
    ),
  };
}
export function refusal(
  value: Arrangement,
  space: Space,
  messages = english,
): string | null {
  const geometry = arrangementGeometry(value, space);
  if (geometry.width > space.width + 1)
    return messages.t('layout:needWidth', {
      required: Math.ceil(geometry.width),
      available: Math.floor(space.width),
    });
  if (geometry.height > space.height + 1)
    return messages.t('layout:needHeight', {
      required: Math.ceil(geometry.height),
      available: Math.floor(space.height),
    });
  return null;
}
export function movePanel(
  value: Arrangement,
  move: Move,
  messages = english,
): Arrangement {
  const next = structuredClone(value);
  const source = next.rows.find((row) => row.panels.includes(move.panel));
  if (move.kind === 'hide') {
    if (next.rows.flatMap((row) => row.panels).length === 1)
      throw new Error(messages.t('layout:keepOne'));
    // Reopening Review appends it to the cue row. A reversed pair stored
    // Review's proportion in the first column, so keep the cue width here.
    if (
      source &&
      move.panel === 'review' &&
      reviewPair(source) &&
      source.panels[0] === 'review'
    )
      source.split = 100 - source.split;
    if (source)
      source.panels = source.panels.filter((panel) => panel !== move.panel);
  } else {
    if (move.panel === move.target) return next;
    let target = next.rows.find((row) => row.panels.includes(move.target));
    if (!target) throw new Error(messages.t('layout:gone'));
    if (move.kind === 'swap') {
      const index = target.panels.indexOf(move.target);
      if (source)
        source.panels[source.panels.indexOf(move.panel)] = move.target;
      target.panels[index] = move.panel;
    } else {
      if (source)
        source.panels = source.panels.filter((panel) => panel !== move.panel);
      next.rows = next.rows.filter((row) => row.panels.length);
      target = next.rows.find((row) => row.panels.includes(move.target))!;
      if (move.kind === 'beside') {
        if (target.panels.length === 2)
          throw new Error(messages.t('layout:full'));
        target.panels.push(move.panel);
        target.split = 50;
      } else {
        const index =
          next.rows.indexOf(target) + (move.kind === 'after' ? 1 : 0);
        next.rows.splice(index, 0, {
          panels: [move.panel],
          weight: 20,
          split: 50,
        });
      }
    }
  }
  next.rows = next.rows.filter((row) => row.panels.length);
  return next;
}
