import { join } from 'node:path';

// Target the running editor, which may have been built in another checkout.
// Only the series belongs in the filename. A beta inherits the stable seed
// until its first save, then every beta in that series shares the same file.
export async function settingsPathForEditor(root, invoke) {
  const identity = await invoke('build_identity');
  const beta = /^(\d+\.\d+\.\d+)-beta\.\d+$/.exec(identity);
  return join(
    root,
    beta ? `settings-v1-${beta[1]}-beta.json` : 'settings-v1.json',
  );
}
