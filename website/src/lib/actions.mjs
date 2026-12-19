import { readFileSync } from 'node:fs';
import registry from '../../../src/lib/workspace/action-descriptions.json' with { type: 'json' };
import presets from '../../../src/lib/workspace/shortcut-presets.json' with { type: 'json' };

const fixture =
  process.env.VSF_BUILD_TARGET === 'fixture' && process.env.VSF_ACTION_FIXTURE;
export const actions = fixture
  ? JSON.parse(readFileSync(fixture, 'utf8'))
  : registry;

const modifiers = {
  cmdorctrl: ['⌘', 'Command', 'Ctrl', 'Control'],
  command: ['⌘', 'Command', 'Ctrl', 'Control'],
  meta: ['⌘', 'Command', 'Meta', 'Meta'],
  cmd: ['⌘', 'Command', 'Ctrl', 'Control'],
  control: ['⌃', 'Control', 'Ctrl', 'Control'],
  ctrl: ['⌃', 'Control', 'Ctrl', 'Control'],
  alt: ['⌥', 'Option', 'Alt', 'Alt'],
  option: ['⌥', 'Option', 'Alt', 'Alt'],
  shift: ['⇧', 'Shift', 'Shift', 'Shift'],
};
const macOrder = ['⌃', '⌥', '⇧', '⌘'];
const keyLabels = {
  arrowup: ['↑', 'Up arrow'],
  arrowdown: ['↓', 'Down arrow'],
  arrowleft: ['←', 'Left arrow'],
  arrowright: ['→', 'Right arrow'],
  up: ['↑', 'Up arrow'],
  down: ['↓', 'Down arrow'],
  left: ['←', 'Left arrow'],
  right: ['→', 'Right arrow'],
  space: ['Space', 'Space'],
  esc: ['Esc', 'Escape'],
};

export function actionView(
  id,
  { alternate, cueText = false, registry = actions } = {},
) {
  const action = registry[id];
  if (!action) throw new Error(`Unknown workspace action: ${id}`);
  const override = alternate
    ? action.alternateShortcuts[alternate === true ? 0 : alternate - 1]
    : undefined;
  if (alternate && !override)
    throw new Error(`No alternate shortcut ${alternate} for ${id}`);
  const textBinding = cueText
    ? presets.current.find((b) => b.action === id && b.mode === 'text')
    : undefined;
  function keys(platform) {
    const scoped =
      platform === 'mac'
        ? (textBinding?.macKey ?? textBinding?.key)
        : textBinding?.key;
    const shortcut =
      override ??
      (scoped ||
        (platform === 'mac'
          ? (action.macShortcut ?? action.shortcut)
          : action.shortcut));
    if (!shortcut) return undefined;
    const mac = platform === 'mac';
    const parts = shortcut.split('+').map((part) => {
      const mod = modifiers[part.toLowerCase()];
      if (/^(return|enter)$/i.test(part))
        return mac ? ['↵', 'Return'] : ['Enter', 'Enter'];
      return mod
        ? [mod[mac ? 0 : 2], mod[mac ? 1 : 3]]
        : (keyLabels[part.toLowerCase()] ?? [part, part]);
    });
    if (mac)
      parts.sort(
        ([a], [b]) =>
          (macOrder.includes(a) ? macOrder.indexOf(a) : macOrder.length) -
          (macOrder.includes(b) ? macOrder.indexOf(b) : macOrder.length),
      );
    return {
      keys: parts.map(([key]) => key),
      ariaLabel: parts.map(([, name]) => name).join(' '),
    };
  }
  return {
    label: action.label,
    menu: `${action.group} → ${action.label}`,
    mac: keys('mac'),
    other: keys('other'),
  };
}
