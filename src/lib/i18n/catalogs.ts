import shortcuts from './locales/en/shortcuts.json' with { type: 'json' };
import frShortcuts from './locales/fr/shortcuts.json' with { type: 'json' };
import availability from './locales/en/availability.json' with { type: 'json' };
import frAvailability from './locales/fr/availability.json' with { type: 'json' };
import menus from './locales/en/menus.json' with { type: 'json' };
import frMenus from './locales/fr/menus.json' with { type: 'json' };
import descriptions from '../workspace/action-descriptions.json' with { type: 'json' };
import frActions from './locales/fr/actions.json' with { type: 'json' };
import frAliases from './locales/fr/aliases.json' with { type: 'json' };
import appearance from './locales/en/appearance.json' with { type: 'json' };
import frAppearance from './locales/fr/appearance.json' with { type: 'json' };
import frRecovery from './locales/fr/recovery.json' with { type: 'json' };
import frScenes from './locales/fr/scenes.json' with { type: 'json' };
import frStart from './locales/fr/start.json' with { type: 'json' };
import recovery from './locales/en/recovery.json' with { type: 'json' };
import scenes from './locales/en/scenes.json' with { type: 'json' };
import start from './locales/en/start.json' with { type: 'json' };

// The website and native menu builder also read the canonical English registry.
type Command = keyof typeof descriptions;
const actions = Object.fromEntries(
  Object.entries(descriptions).map(([id, action]) => [id, action.label]),
) as Record<Command, string>;
const aliases = Object.fromEntries(
  Object.entries(descriptions)
    .filter(([, action]) => action.aliases.length)
    .map(([id, action]) => [id, action.aliases.join(' ')]),
) as Partial<Record<Command, string>>;

export const catalogs = {
  en: {
    shortcuts,
    availability,
    menus,
    actions,
    aliases,
    scenes,
    recovery,
    appearance,
    start,
  },
  fr: {
    shortcuts: frShortcuts,
    availability: frAvailability,
    menus: frMenus,
    actions: frActions,
    aliases: frAliases,
    scenes: frScenes,
    recovery: frRecovery,
    appearance: frAppearance,
    start: frStart,
  },
};

export type Language = keyof typeof catalogs;
export const languageNames: Record<Language, string> = {
  en: 'English',
  fr: 'Français',
};
