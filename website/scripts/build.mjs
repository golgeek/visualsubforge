import { spawnSync } from 'node:child_process';

const target = process.argv[2];
const commands = new Map([
  ['dev', 'dev'],
  ['production', 'build'],
  ['fixture', 'build'],
  ['preview', 'preview'],
]);
const command = commands.get(target);
if (!command) throw new Error('Unknown site build target');
if (target === 'production' && process.env.VSF_RELEASE_DATA === 'fixture') {
  throw new Error('A production build cannot use fixture release data.');
}
const result = spawnSync(
  process.execPath,
  ['node_modules/astro/bin/astro.mjs', command, ...process.argv.slice(3)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      VSF_RELEASE_DATA: target === 'production' ? 'release' : 'fixture',
      VSF_BUILD_TARGET: target,
    },
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
