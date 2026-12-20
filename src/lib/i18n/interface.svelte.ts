import { formatDateTime } from '../ui/date-format';
import { SvelteURLSearchParams } from 'svelte/reactivity';
import { english, createTranslator, resolveLanguage } from './language.ts';

// WorkspaceStartup publishes the confirmed language once, before marking the
// workspace ready. Settings edits affect the next launch, including native menus.
let current = $state.raw(english);

export function interfaceText() {
  return current;
}

// Recovery can render before preferences arrive. Read the reactive language
// when formatting so dates update with the rest of the interface.
export function interfaceDateTime(ms: number) {
  return formatDateTime(ms, current.language);
}

export function startInterface(preference: string | null | undefined) {
  const language = resolveLanguage(preference, navigator.languages);
  const expand =
    import.meta.env.DEV &&
    new SvelteURLSearchParams(location.search).has('pseudo');
  current = createTranslator(language, expand);
  document.documentElement.lang = language;
  document.documentElement.dir = current.dir();
}
