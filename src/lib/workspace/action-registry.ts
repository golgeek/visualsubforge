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
export function actionsFor(shortcuts?: ShortcutPreferences) {
  return actions.map((action) => ({
    id: action.id,
    ...actionDescription(action.id, shortcuts),
  }));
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
  failedMedia?: boolean;
  available: boolean;
  cue: boolean;
  cues: boolean;
  draft: boolean;
  styled: boolean;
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
export function unavailable(id: ActionId, state: ActionContext): string | null {
  if (!state.ready) return 'Workspace is starting';
  if (state.busy) return 'Finish the current operation';
  if (id in state.operations) return state.operations[id] ?? null;
  switch (id) {
    case 'fitCueEnd':
      return state.cue ? null : 'Select a cue first';
    case 'startReview':
    case 'compareOriginal':
    case 'endReview':
      return state.document ? null : 'Open subtitles first';
    case 'compareFiles':
      return null;
    case 'openMedia':
      return state.available ? null : 'Video playback is unavailable';
    case 'saveProjectAs':
      return state.projectAttached ? null : 'Create a project first';
    case 'saveProject':
      return state.projectAttached || state.document || state.media
        ? null
        : 'Open subtitles or media';
    case 'closeMedia':
      return state.media || state.failedMedia ? null : 'Open media first';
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
      return state.media ? null : 'Open media first';
    case 'playSelectionStart':
    case 'playSelectionEnd':
      return !state.media
        ? 'Open media first'
        : state.range
          ? null
          : 'Select a time range';
    case 'playPreviousCue':
    case 'playNextCue':
    case 'resync':
      return !state.media
        ? 'Open media first'
        : state.cues
          ? null
          : 'Open subtitles with cues';
    case 'scanScenes':
      return !state.media
        ? 'Open media first'
        : state.scenesPending || state.scenesRunning
          ? 'A scene-change scan is already running'
          : null;
    case 'cancelSceneScan':
      return state.scenesRunning && !state.scenesPending
        ? null
        : 'No scene-change scan is running';
    case 'previousScene':
    case 'nextScene':
      return state.media &&
        (id === 'previousScene' ? state.previousScene : state.nextScene)
        ? null
        : 'Needs a scene-change scan and a nearby scene change';
    case 'undo':
      return state.undo || state.draft ? null : 'Nothing to undo';
    case 'redo':
      return state.draft
        ? 'New typing replaces redo history'
        : state.redo
          ? null
          : 'Nothing to redo';
    case 'apply':
    case 'revertDraft':
      return state.draft ? null : 'No unapplied edit';
    case 'setStart':
    case 'setEnd':
      return !state.cue
        ? 'Select a cue'
        : state.media
          ? null
          : 'Open media first';
    case 'focusText':
    case 'previousCue':
    case 'nextCue':
      return state.cue ? null : 'Select a cue';
    case 'styles':
    case 'fonts':
      return state.styled ? null : 'Open ASS or SSA subtitles';
    case 'convertSubtitles':
      return !state.document
        ? 'Open subtitles first'
        : state.webvtt
          ? 'WebVTT export is not available'
          : null;
    case 'fixAllTiming':
    case 'fixGaps':
    case 'fixReadingSpeed':
    case 'shiftCues':
      return state.cues ? null : 'Open subtitles with cues';
    case 'snapShots':
    case 'textTools':
      // Opening review is safe; its session explains missing coverage and gates
      // preparation/acceptance. A completed empty scan is valid coverage too.
      return state.cues ? null : 'Open subtitles with cues';
    case 'previousProblem':
    case 'nextProblem':
      return state.document ? null : 'Open subtitles first';
    case 'save':
    case 'saveAs':
    case 'closeSubtitles':
    case 'plugins':
    case 'statistics':
    case 'find':
    case 'replace':
    case 'problems':
      return state.document ? null : 'Open subtitles first';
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
