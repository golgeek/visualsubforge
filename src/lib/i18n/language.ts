import { createInstance } from 'i18next';
import { catalogs } from './catalogs.ts';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'appearance';
    resources: typeof catalogs.en;
    strictKeyChecks: true;
  }
}

/** Preserve the preference that actually matched. Plugin catalogs can be
 * more specific than the bundled desktop language. */
export function matchLanguage(
  preference: string | null | undefined,
  preferred: readonly string[],
  available: Readonly<Record<string, unknown>> = catalogs,
) {
  for (const tag of preference ? [preference] : preferred) {
    try {
      const locale = new Intl.Locale(tag);
      // Some hosts give a region instead of a script (zh-TW for zh-Hant).
      const script = locale.script ?? locale.maximize().script;
      const candidates = [
        locale.baseName,
        script && locale.language + '-' + script,
        locale.language,
      ];
      for (const language of candidates) {
        if (language && Object.hasOwn(available, language))
          return { language, locale: locale.baseName };
      }
    } catch {
      // Skip malformed language tags supplied by the host.
    }
  }
  return { language: 'en', locale: 'en' };
}

export function resolveLanguage(
  preference: string | null | undefined,
  preferred: readonly string[],
  available: Readonly<Record<string, unknown>> = catalogs,
): string {
  return matchLanguage(preference, preferred, available).language;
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

export function createTranslator(language: string, expand = false) {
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
