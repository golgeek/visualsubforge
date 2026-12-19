// Node tests and the catalog checker use the same keys as Vite's import.meta.glob.
import { globSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../src/lib/i18n/', import.meta.url));
export const localeFiles: Record<string, Record<string, string>> = {};
for (const file of globSync('locales/*/*.json', { cwd }).sort()) {
  try {
    localeFiles['./' + file.split(sep).join('/')] = JSON.parse(
      readFileSync(join(cwd, file), 'utf8'),
    );
  } catch (cause) {
    throw new Error('Cannot read ' + file, { cause });
  }
}
