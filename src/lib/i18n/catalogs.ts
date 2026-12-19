import appearance from './locales/en/appearance.json' with { type: 'json' };
import frAppearance from './locales/fr/appearance.json' with { type: 'json' };
import frRecovery from './locales/fr/recovery.json' with { type: 'json' };
import frScenes from './locales/fr/scenes.json' with { type: 'json' };
import frStart from './locales/fr/start.json' with { type: 'json' };
import recovery from './locales/en/recovery.json' with { type: 'json' };
import scenes from './locales/en/scenes.json' with { type: 'json' };
import start from './locales/en/start.json' with { type: 'json' };

export const catalogs = {
  en: { scenes, recovery, appearance, start },
  fr: {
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
