import type { ShortcutPreferences } from '../client';
import { actions, platformKey } from '../workspace/action-registry.ts';
import type { Checker } from './plugin-batch.svelte';

export type PluginAction = {
  gesture?: 'preview' | 'direct';
  source: string;
  plugin: Checker;
  fingerprint: string;
  id: string;
  label: string;
  suggestion: string;
  key: string;
};

export function suggestedKey(text: string) {
  const parts = text.toUpperCase().split('+');
  const key = parts.pop();
  if (!key || parts.some((p) => !['CTRL', 'SHIFT', 'ALT'].includes(p)))
    return '';
  return [
    parts.includes('CTRL') && 'CmdOrCtrl',
    parts.includes('ALT') && 'Alt',
    parts.includes('SHIFT') && 'Shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

// A deliberately small set of non-typing chords. Re-evaluate against all
// native slots when dispatching, including after preset or pack changes.
export function pluginConflict(
  key: string,
  action: PluginAction,
  commands: PluginAction[],
  settings: ShortcutPreferences,
) {
  if (!key) return '';
  const native = settings.bindings.find((b) =>
    [platformKey(b, false), platformKey(b, true)].includes(key),
  );
  if (native)
    return (
      'Assigned to ' +
      (actions.find((a) => a.id === native.action)?.label ?? native.action)
    );
  if (
    !/^(?:CmdOrCtrl\+Shift\+[A-Z]|(?:Shift\+)?F[2-9])$/.test(key) ||
    [
      'CmdOrCtrl+Shift+Q',
      'CmdOrCtrl+Shift+V',
      'CmdOrCtrl+Shift+Z',
      'CmdOrCtrl+Shift+N',
      'CmdOrCtrl+Shift+W',
      'CmdOrCtrl+Shift+I',
      'CmdOrCtrl+Shift+C',
    ].includes(key)
  )
    return 'Reserved or unsupported shortcut';
  const other = commands.find((c) => c !== action && c.key === key);
  return other ? 'Assigned to ' + other.label + ' · ' + other.source : '';
}
