import type { Cue } from '../client';
import type { ActionDescription, ActionId } from './action-registry';

type Command = ActionDescription & { id: ActionId; searchTerms?: string[] };

function fold(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function rank(action: Command, search: string) {
  const label = fold(action.label);
  const aliases = action.aliases.map(fold);
  if (label === search || label.replace(/…$/, '') === search) return 0;
  if (aliases.includes(search)) return 1;
  if (label.startsWith(search) || aliases.some((a) => a.startsWith(search)))
    return 2;
  if (label.includes(search) || aliases.some((a) => a.includes(search)))
    return 3;
  if (action.group.toLowerCase().includes(search)) return 4;
  if (action.searchTerms?.some((term) => term.includes(search))) return 4;
  return null;
}

/** Preserve registry order for ties and for browsing menus and shortcuts. */
export function matchingActions(
  actions: Command[],
  search: string,
  ranked: boolean,
) {
  if (!search) return actions;
  const matches = actions.flatMap((action) => {
    const score = rank(action, fold(search));
    return score === null ? [] : [{ action, score }];
  });
  if (ranked) matches.sort((a, b) => a.score - b.score);
  return matches.map(({ action }) => action);
}

export const cueResultLimit = 50;

export function matchingCues(cues: Cue[], search: string) {
  if (search.startsWith('#')) {
    const number = Number(search.slice(1));
    const cue = cues[number - 1];
    return cue && search === '#' + number ? [{ cue, number }] : [];
  }
  const text = search.replace(/^text:\s*/, '');
  const matches = [];
  if (text) {
    for (const [index, cue] of cues.entries()) {
      if (!cue.text.toLowerCase().includes(text)) continue;
      matches.push({ cue, number: index + 1 });
      if (matches.length === cueResultLimit) break;
    }
  }
  return matches;
}
