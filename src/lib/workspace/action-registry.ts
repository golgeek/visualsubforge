import type { TrackCommandState } from '../extraction/extraction-session.svelte';
import { launchLabels } from '../start/launch-error.ts';
import { english } from '../i18n/language.ts';
import type { i18n } from 'i18next';
import descriptions from './action-descriptions.json' with { type: 'json' };
import type {
  WorkspaceAction,
  ShortcutBinding,
  ShortcutPreferences,
} from '../client';

export type ActionId = keyof typeof descriptions;
export type ActionGroup =
  'File' | 'Edit' | 'Cue' | 'View' | 'Playback' | 'Tools' | 'Review' | 'Help';
export interface ActionDescription {
  label: string;
  group: string;
  native: boolean;
  shortcut: string;
  aliases: string[];
  alternateShortcuts: string[];
  macShortcut: string | null;
}
// A Rust event added without a description fails TypeScript checking.
const nativeCoverage: Record<WorkspaceAction, ActionDescription> = descriptions;
void nativeCoverage;
export const actions = Object.entries(descriptions)
  .map(([id, description]) => ({ id: id as ActionId, ...description }))
  .sort((left, right) => left.order - right.order);
export function platformKey(
  binding: ShortcutBinding,
  mac = navigator.platform.startsWith('Mac'),
) {
  return mac ? (binding.macKey ?? binding.key) : binding.key;
}
export function matchesBinding(
  binding: ShortcutBinding,
  event: ShortcutKey,
  mac = navigator.platform.startsWith('Mac'),
) {
  const key = platformKey(binding, mac);
  // A macOS override that names Command must never consume Control+Option.
  if (
    mac &&
    binding.macKey != null &&
    key.startsWith('CmdOrCtrl+') &&
    !event.metaKey
  )
    return false;
  return matchesShortcut(key, event);
}
export function actionDescription(
  id: ActionId,
  shortcuts?: ShortcutPreferences,
): ActionDescription {
  if (id === 'copyCues' || id === 'pasteCues')
    return {
      ...descriptions[id],
      shortcut: id === 'copyCues' ? 'CmdOrCtrl+C' : 'CmdOrCtrl+V',
    };
  if (!shortcuts) return descriptions[id];
  const bindings = shortcuts.bindings.filter(
    (binding) => binding.action === id && platformKey(binding),
  );
  const primary =
    bindings.find((binding) => binding.mode === 'global') ?? bindings[0];
  return {
    ...descriptions[id],
    shortcut: primary ? platformKey(primary) : '',
    macShortcut: null,
    alternateShortcuts: bindings
      .filter((binding) => binding !== primary)
      .map((binding) => platformKey(binding)),
  };
}
// Native roles keep their platform behavior and receive the same catalog titles.
export function nativeMenuLabels(text: i18n): Record<string, string> {
  const action = text.getFixedT(null, 'actions');
  const menu = text.getFixedT(null, 'menus');
  const groups = [
    'File',
    'Edit',
    'Cue',
    'View',
    'Playback',
    'Review',
    'Help',
    'Layout',
    'Theme',
    'Density',
    'editCut',
    'editCopy',
    'editPaste',
    'editSelectAll',
    'appAbout',
    'appHide',
    'appHideOthers',
    'appShowAll',
    'appQuit',
    'cueText',
  ] as const;
  return Object.fromEntries([
    ...actions.filter(({ native }) => native).map(({ id }) => [id, action(id)]),
    ...groups.map((id) => [id, menu(id)]),
    ...launchLabels(text),
  ]);
}

// Group ids and English search terms stay stable even when display names change.
export function actionsFor(text: i18n, shortcuts?: ShortcutPreferences) {
  const label = text.getFixedT(null, 'actions');
  const group = text.getFixedT(null, 'menus');
  const aliases = text.getFixedT(null, 'aliases');
  return actions.map((action) => {
    const display = label(action.id);
    const groupLabel = group(action.group as ActionGroup);
    return {
      id: action.id,
      ...actionDescription(action.id, shortcuts),
      label: display,
      groupLabel,
      searchTerms: [
        action.label,
        action.group,
        ...action.aliases,
        display,
        groupLabel,
        ...(action.aliases.length ? [aliases(action.id) ?? ''] : []),
      ].map(searchText),
    };
  });
}
function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
export function matchingActions(
  entries: ReturnType<typeof actionsFor>,
  query: string,
  group: ActionGroup | null = null,
) {
  const search = searchText(query.trim());
  return entries.filter(
    (action) =>
      (!group || action.group === group) &&
      action.searchTerms.some((term) => term.includes(search)),
  );
}
export function isNativeAction(id: ActionId): id is WorkspaceAction {
  return descriptions[id].native;
}

export interface ActionContext {
  checks?: Partial<Record<ActionId, boolean>>;
  ready: boolean;
  busy: boolean;
  document: boolean;
  projectAttached?: boolean;
  media: boolean;
  currentVideoTracks?: TrackCommandState;
  failedMedia?: boolean;
  available: boolean;
  cue: boolean;
  cues: boolean;
  draft: boolean;
  styled: boolean;
  ass?: boolean;
  positioningBusy?: boolean;
  webvtt: boolean;
  undo: boolean;
  redo: boolean;
  range: boolean;
  scenesRunning: boolean;
  scenesPending: boolean;
  previousScene: boolean;
  nextScene: boolean;
  problems: boolean;
  previousProblem: boolean;
  nextProblem: boolean;
  operations: Partial<Record<ActionId, string | null>>;
}
/** Presentation eligibility only. Operation owners recheck before dispatch/commit. */
export function unavailable(
  id: ActionId,
  state: ActionContext,
  text = english,
): string | null {
  const t = text.getFixedT(null, 'availability');
  if (!state.ready) return t('starting');
  if (state.busy) return t('busy');
  if (id in state.operations) return state.operations[id] ?? null;
  switch (id) {
    case 'fitCueEnd':
      return state.cue ? null : t('firstCue');
    case 'startReview':
    case 'compareOriginal':
    case 'endReview':
      return state.document ? null : t('subtitles');
    case 'compareFiles':
      return null;
    case 'extractCurrentVideo':
      if (!state.media) return t('media');
      if (state.currentVideoTracks === 'checking') return t('checkingTracks');
      return state.currentVideoTracks === 'enabled' ? null : t('noTracks');
    case 'openMedia':
      return state.available ? null : t('playback');
    case 'save':
    case 'saveProjectAs':
    case 'saveProject':
      return state.projectAttached || state.document || state.media
        ? null
        : t('project');
    case 'closeMedia':
      return state.media || state.failedMedia ? null : t('media');
    case 'playRange':
    case 'restartPlayback':
    case 'stopPlayback':
    case 'play':
    case 'replay':
    case 'previousFrame':
    case 'nextFrame':
    case 'zoomIn':
    case 'zoomOut':
    case 'fitWaveform':
    case 'clearLoop':
    case 'seekBack':
    case 'seekForward':
    case 'seekBackFar':
    case 'seekForwardFar':
      return state.media ? null : t('media');
    case 'playSelectionStart':
    case 'playSelectionEnd':
      return !state.media ? t('media') : state.range ? null : t('range');
    case 'playPreviousCue':
    case 'playNextCue':
    case 'resync':
      return !state.media ? t('media') : state.cues ? null : t('cues');
    case 'scanScenes':
      return !state.media
        ? t('media')
        : state.scenesPending || state.scenesRunning
          ? t('scanning')
          : null;
    case 'cancelSceneScan':
      return state.scenesRunning && !state.scenesPending ? null : t('noScan');
    case 'previousScene':
    case 'nextScene':
      return state.media &&
        (id === 'previousScene' ? state.previousScene : state.nextScene)
        ? null
        : t('nearby');
    case 'undo':
      return state.undo || state.draft ? null : t('undo');
    case 'redo':
      return state.draft ? t('typing') : state.redo ? null : t('redo');
    case 'apply':
    case 'revertDraft':
      return state.draft ? null : t('draft');
    case 'setStart':
    case 'setEnd':
      return !state.cue ? t('cue') : state.media ? null : t('media');
    case 'focusText':
    case 'previousCue':
    case 'nextCue':
      return state.cue ? null : t('cue');
    case 'styles':
    case 'fonts':
      return state.styled ? null : t('styled');
    case 'exportVariants':
    case 'placeSubtitle':
      if (!state.document) return t('subtitles');
      if (state.webvtt) return t('noWebvttTools');
      if (id === 'exportVariants') return state.cues ? null : t('cues');
      return !state.cue ? t('cue') : state.positioningBusy ? t('settle') : null;
    case 'editMotion':
    case 'editLyrics':
    case 'importSequence':
      if (!state.ass) return t('assOnly');
      return id === 'importSequence' || state.cue ? null : t('cue');
    case 'convertSubtitles':
      return !state.document
        ? t('subtitles')
        : state.webvtt
          ? t('webvtt')
          : null;
    case 'fixAllTiming':
    case 'fixGaps':
    case 'fixReadingSpeed':
    case 'shiftCues':
      return state.cues ? null : t('cues');
    case 'snapShots':
    case 'textTools':
      // Opening review is safe; its session explains missing coverage and gates
      // preparation/acceptance. A completed empty scan is valid coverage too.
      return state.cues ? null : t('cues');
    case 'previousProblem':
    case 'nextProblem':
      return state.document ? null : t('subtitles');
    case 'saveAs':
    case 'closeSubtitles':
    case 'plugins':
    case 'statistics':
    case 'find':
    case 'replace':
    case 'problems':
      return state.document ? null : t('subtitles');
    default:
      return null;
  }
}

export type ShortcutKey = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
>;
const keyNames: Record<string, string> = {
  Return: 'Enter',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Space: ' ',
};
// Shift may be part of producing these characters on the active keyboard layout.
export function matchesByCharacter(key: string): boolean {
  return key === '?' || key === ',' || key === '.';
}

export function matchesShortcut(shortcut: string, event: ShortcutKey): boolean {
  if (!shortcut) return false;
  const parts = shortcut.split('+');
  const key = parts.pop()!;
  const mod = parts.includes('CmdOrCtrl');
  return (
    ((keyNames[key] ?? key).toLowerCase() === event.key.toLowerCase() ||
      (key === '=' && parts.includes('Shift') && event.key === '+')) &&
    (mod
      ? event.ctrlKey !== event.metaKey
      : event.ctrlKey === parts.includes('Ctrl') &&
        event.metaKey === parts.includes('Meta')) &&
    event.altKey === parts.includes('Alt') &&
    (matchesByCharacter(key) ||
      (key === '=' && parts.includes('Shift') && event.key === '+') ||
      event.shiftKey === parts.includes('Shift'))
  );
}
export function shortcutLabel(shortcut: string, mac: boolean): string {
  if (!shortcut) return '';
  const glyphs: Record<string, string> = mac
    ? {
        CmdOrCtrl: '⌘',
        Meta: '⌘',
        Ctrl: '⌃',
        Alt: '⌥',
        Shift: '⇧',
        Return: '↵',
        Enter: '↵',
        Escape: 'Esc',
        Left: '←',
        Right: '→',
        Up: '↑',
        Down: '↓',
        Space: 'Space',
      }
    : {
        CmdOrCtrl: 'Ctrl',
        Meta: 'Meta',
        Return: 'Enter',
        Left: '←',
        Right: '→',
        Up: '↑',
        Down: '↓',
      };
  const parts = shortcut.split('+');
  const key = parts.pop()!;
  if (mac) {
    const order = ['Ctrl', 'Alt', 'Shift', 'CmdOrCtrl', 'Meta'];
    parts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  }
  return [...parts, key]
    .map((part) => glyphs[part] ?? part)
    .join(mac ? '' : '+');
}
