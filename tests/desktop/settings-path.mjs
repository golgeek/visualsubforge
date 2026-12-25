import { join } from 'node:path';

// A clean checkout can have a beta identity even with version 0.0.0 in the
// manifest. Ask the running editor, including when --binary points elsewhere.
export async function activeSettingsPath(root, invoke) {
  const identity = await invoke('build_identity');
  const beta = /^(\d+\.\d+\.\d+)-beta\.\d+$/.exec(identity);
  return join(
    root,
    beta ? `settings-v1-${beta[1]}-beta.json` : 'settings-v1.json',
  );
}
