import appearance from './locales/en/appearance.json' with { type: 'json' };
import start from './locales/en/start.json' with { type: 'json' };
import frAppearance from './locales/fr/appearance.json' with { type: 'json' };
import frStart from './locales/fr/start.json' with { type: 'json' };

export const catalogs = {
  en: { appearance, start },
  fr: { appearance: frAppearance, start: frStart },
};

export type Language = keyof typeof catalogs;
export const languageNames: Record<Language, string> = {
  en: 'English',
  fr: 'Français',
};
