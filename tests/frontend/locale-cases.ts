import { catalogs } from '../../src/lib/i18n/catalogs.ts';
import { createTranslator } from '../../src/lib/i18n/language.ts';

// Run shared smoke checks for every bundled locale. Keep longer workflows
// bounded to the reference, the pilot and the expanded layout stress case.
export const allLocales = [...Object.keys(catalogs), 'pseudo'];
export const layoutLocales = ['en', 'fr', 'pseudo'] as const;
export function localeText(language: string) {
  return language === 'pseudo'
    ? createTranslator('en', true)
    : createTranslator(language);
}
