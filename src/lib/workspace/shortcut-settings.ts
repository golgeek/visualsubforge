import { english } from '../i18n/language.ts';
import presets from './shortcut-presets.json' with { type: 'json' };
import descriptions from './action-descriptions.json' with { type: 'json' };
import type {
  ShortcutPreferences,
  ShortcutBinding,
  ShortcutMode,
} from '../client';
import {
  matchesBinding,
  matchesByCharacter,
  platformKey,
  type ActionId,
  type ShortcutKey,
} from './action-registry.ts';

export const presetIds = [
  'current',
  'vsfDefault',
  'visualSubSyncClassic',
  'custom',
] as const satisfies readonly ShortcutPreferences['preset'][];
export const shortcutModes = [
  'global',
  'alternate',
  'workspace',
  'text',
] as const satisfies readonly ShortcutMode[];
export function shortcutPreset(
  preset: Exclude<ShortcutPreferences['preset'], 'custom'>,
): ShortcutPreferences {
  return {
    preset,
    bindings: structuredClone(presets[preset]) as ShortcutBinding[],
  };
}
export const canonicalShortcut = (key: string) =>
  key
    .split('+')
    .map((part) => (part === 'Enter' ? 'Return' : part))
    .join('+');
const globalMode = (mode: ShortcutMode) =>
  mode === 'global' || mode === 'alternate';
export function shortcutConflict(
  bindings: readonly ShortcutBinding[],
  binding: ShortcutBinding,
  index: number,
): ShortcutBinding | undefined {
  if (!binding.key) return undefined;
  return bindings.find(
    (other, position) =>
      position !== index &&
      other.key &&
      (other.mode === binding.mode ||
        globalMode(other.mode) ||
        globalMode(binding.mode)) &&
      canonicalShortcut(other.key) === canonicalShortcut(binding.key),
  );
}
export function shortcutError(
  settings: ShortcutPreferences,
  text = english,
): string | null {
  for (const mac of [false, true]) {
    const error = validateBindings(
      settings.bindings.map((binding) => ({
        ...binding,
        key: platformKey(binding, mac),
      })),
      text,
    );
    if (error) return error;
  }
  return null;
}
function validateBindings(
  bindings: ShortcutBinding[],
  text: typeof english,
): string | null {
  const t = text.getFixedT(null, 'shortcuts');
  const label = text.getFixedT(null, 'actions');
  const slots = new Set<string>();
  for (const [index, binding] of bindings.entries()) {
    const slot = `${binding.action}/${binding.mode}`;
    if (!(binding.action in descriptions) || slots.has(slot))
      return t('invalid');
    slots.add(slot);
    if (!binding.key) continue;
    if (binding.action === 'copyCues' || binding.action === 'pasteCues')
      return t('clipboard');
    const parts = binding.key.split('+');
    const key = parts.pop()!;
    const modifiers = ['CmdOrCtrl', 'Alt', 'Shift'].filter((m) =>
      parts.includes(m),
    );
    if (
      parts.join('+') !== modifiers.join('+') ||
      binding.key.length > 48 ||
      !/^(?:[A-Z0-9[\],./?=-]|F(?:[1-9]|1\d|2[0-4])|Return|Enter|Escape|Space|Tab|Left|Right|Up|Down|Backspace|Delete)$/.test(
        key,
      ) ||
      (matchesByCharacter(key) && parts.includes('Shift'))
    )
      return t('order');
    if (
      parts.includes('CmdOrCtrl') &&
      parts.includes('Alt') &&
      key.length === 1
    )
      return t('altGr');
    const modified = parts.includes('CmdOrCtrl') || parts.includes('Alt');
    if (
      globalMode(binding.mode) &&
      !modified &&
      !/^F\d+$/.test(key) &&
      !(key === 'Escape' && binding.action === 'focusWaveform') &&
      !(key === '?' && binding.action === 'shortcutSheet')
    )
      return t('modifier');
    if (
      binding.mode === 'text' &&
      !modified &&
      !/^F\d+$/.test(key) &&
      key !== 'Tab'
    )
      return t('typing');
    const reserved = [
      'CmdOrCtrl+A',
      'CmdOrCtrl+B',
      'CmdOrCtrl+C',
      'CmdOrCtrl+I',
      'CmdOrCtrl+U',
      'CmdOrCtrl+V',
      'CmdOrCtrl+X',
      'CmdOrCtrl+H',
      'CmdOrCtrl+Space',
      'CmdOrCtrl+Tab',
      'Alt+Tab',
    ];
    if (
      reserved.includes(binding.key) ||
      (binding.key === 'Escape' && binding.action !== 'focusWaveform') ||
      (binding.key === 'CmdOrCtrl+Q' && binding.action !== 'quit')
    )
      return t('reserved');
    const conflict = shortcutConflict(bindings, binding, index);
    if (conflict)
      return t('conflict', {
        action: label(binding.action as ActionId),
        other: label(conflict.action as ActionId),
      });
  }
  for (const [action, key] of [
    ['quit', 'CmdOrCtrl+Q'],
    ['focusWaveform', 'Escape'],
  ])
    if (
      !bindings.some(
        (b) => b.action === action && b.mode === 'global' && b.key === key,
      )
    )
      return t('locked', { action: label(action as ActionId), key });
  return null;
}
export function shortcutFromEvent(event: ShortcutKey): string | null {
  if (
    ['Control', 'Meta', 'Alt', 'Shift', 'Dead', 'Unidentified'].includes(
      event.key,
    )
  )
    return null;
  const names: Record<string, string> = {
    ' ': 'Space',
    Enter: 'Return',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
  };
  const key =
    names[event.key] ??
    (event.key.length === 1 ? event.key.toUpperCase() : event.key);
  return [
    event.ctrlKey || event.metaKey ? 'CmdOrCtrl' : '',
    event.altKey ? 'Alt' : '',
    event.shiftKey && !matchesByCharacter(key) ? 'Shift' : '',
    key,
  ]
    .filter(Boolean)
    .join('+');
}
export function bindingAction(
  settings: ShortcutPreferences,
  event: ShortcutKey,
  mode: 'workspace' | 'text' | 'control',
): ActionId | null {
  if (
    mode === 'text' &&
    event.key === '?' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  )
    return null;
  const binding = settings.bindings.find(
    (b) => (globalMode(b.mode) || b.mode === mode) && matchesBinding(b, event),
  );
  return (binding?.action as ActionId) ?? null;
}
