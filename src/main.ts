import { mount } from 'svelte';
import App from './App.svelte';
import {
  getSystemLanguages,
  getSystemRegion,
  takeLaunchFiles,
} from './lib/client';
import { setSystemLanguages } from './lib/i18n/interface.svelte';
import { setDateRegion } from './lib/ui/date-format';

const target = document.getElementById('app');
if (!target) throw new Error('Application mount element is missing');

// Claim the process's initial request before the first render. A launch
// error must still leave a usable workspace.
void Promise.all([
  getSystemRegion().catch(() => null),
  getSystemLanguages().catch(() => []),
  takeLaunchFiles()
    .then((launchFiles) => ({ launchFiles }))
    .catch((error: unknown) => ({ launchError: error })),
]).then(([region, languages, props]) => {
  setDateRegion(region);
  setSystemLanguages(languages);
  mount(App, { target, props });
});
