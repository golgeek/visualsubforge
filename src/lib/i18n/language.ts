import { createInstance } from 'i18next';
import { catalogs, type Language } from './catalogs.ts';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'appearance';
    resources: typeof catalogs.en;
    strictKeyChecks: true;
  }
}

/** Follow the preferred languages in order. A removed explicit override falls back to English. */
export function resolveLanguage(
  preference: string | null | undefined,
  preferred: readonly string[],
): Language {
  for (const tag of preference ? [preference] : preferred) {
    try {
      const locale = new Intl.Locale(tag);
      for (const candidate of [locale.baseName, locale.language]) {
        if (Object.hasOwn(catalogs, candidate)) return candidate as Language;
      }
    } catch {
      // Skip malformed language tags supplied by the host.
    }
  }
  return 'en';
}

/** Expand the surrounding copy, leaving interpolated user data untouched. */
export function expandMessage(message: string) {
  const text = message.replace(/{{\w+}}|[aeiou]/gi, (match) =>
    match.length === 1 ? match.repeat(2) : match,
  );
  return `［${text}］`;
}

function expandedCatalog() {
  return Object.fromEntries(
    Object.entries(catalogs.en).map(([namespace, messages]) => [
      namespace,
      Object.fromEntries(
        Object.entries(messages).map(([key, value]) => [
          key,
          expandMessage(value),
        ]),
      ),
    ]),
  );
}

export function createTranslator(language: Language, expand = false) {
  const instance = createInstance();
  // All resources are local. No network backend or detector runs during startup.
  void instance.init({
    initAsync: false,
    lng: language,
    fallbackLng: 'en',
    defaultNS: 'appearance',
    ns: Object.keys(catalogs.en),
    resources: expand ? { en: expandedCatalog() } : catalogs,
    returnEmptyString: false,
    // Svelte escapes interpolated text. Never pass these messages to {@html}.
    interpolation: { escapeValue: false, skipOnVariables: true },
  });
  return instance;
}

export const english = createTranslator('en');
