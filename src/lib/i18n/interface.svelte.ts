import { formatDateTime } from '../ui/date-format';
import { SvelteURLSearchParams } from 'svelte/reactivity';
import { english, createTranslator, matchLanguage } from './language.ts';

// WorkspaceStartup publishes the confirmed language once, before marking the
// workspace ready. Settings edits affect the next launch, including native menus.
let current = $state.raw({ text: english, locale: 'en' });

// Set before mount so startup and the Settings restart hint agree.
let systemLanguages: readonly string[] = [];

export function setSystemLanguages(languages: readonly string[]) {
  systemLanguages = languages;
}

function selection(preference: string | null | undefined) {
  return matchLanguage(
    preference,
    systemLanguages.length ? systemLanguages : navigator.languages,
  );
}

export function interfaceText() {
  return current.text;
}

export function interfaceLocale() {
  return current.locale;
}

export function interfaceLanguageChanged(
  preference: string | null | undefined,
) {
  return selection(preference).locale !== current.locale;
}

// Recovery can render before preferences arrive. Read the reactive language
// when formatting so dates update with the rest of the interface.
export function interfaceDateTime(ms: number) {
  return formatDateTime(ms, current.text.language);
}

export function startInterface(preference: string | null | undefined) {
  const { language, locale } = selection(preference);
  const expand =
    import.meta.env.DEV &&
    new SvelteURLSearchParams(location.search).has('pseudo');
  current = { text: createTranslator(language, expand), locale };
  document.documentElement.lang = language;
  document.documentElement.dir = current.text.dir();
}
