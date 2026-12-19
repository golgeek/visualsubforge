import { setDateLanguage } from '../ui/date-format';
import { SvelteURLSearchParams } from 'svelte/reactivity';
import { createTranslator, resolveLanguage } from './language.ts';

// WorkspaceStartup publishes the confirmed language once, before marking the
// workspace ready. Settings edits affect the next launch, including native menus.
let current = $state.raw(createTranslator('en'));

export function interfaceText() {
  return current;
}

export function startInterface(preference: string | null | undefined) {
  const language = resolveLanguage(preference, navigator.languages);
  const expand =
    import.meta.env.DEV &&
    new SvelteURLSearchParams(location.search).has('pseudo');
  setDateLanguage(language);
  current = createTranslator(language, expand);
  document.documentElement.lang = language;
  document.documentElement.dir = current.dir();
}
