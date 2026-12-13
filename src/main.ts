import { mount } from 'svelte';
import App from './App.svelte';
import { getSystemRegion, takeLaunchFiles } from './lib/client';
import { setDateRegion } from './lib/ui/date-format';

const target = document.getElementById('app');
if (!target) throw new Error('Application mount element is missing');

// Claim the process's initial request before the first render. A launch
// error must still leave a usable workspace.
void Promise.all([
  getSystemRegion().catch(() => null),
  takeLaunchFiles()
    .then((launchFiles) => ({ launchFiles }))
    .catch((error: unknown) => ({ launchError: String(error) })),
]).then(([region, props]) => {
  setDateRegion(region);
  mount(App, { target, props });
});
