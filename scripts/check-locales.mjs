import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { catalogs, languageNames } from '../src/lib/i18n/catalogs.ts';
import { checkMessages } from '../src/lib/i18n/catalog-check.ts';

const root = new URL('../src/lib/i18n/locales/', import.meta.url);
function error(message) {
  console.error(message);
  process.exitCode = 1;
}

for (const directory of readdirSync(root)) {
  if (!Object.hasOwn(catalogs, directory))
    error(`Unregistered locale: ${directory}`);
}
for (const [language, catalog] of Object.entries(catalogs)) {
  if (
    !languageNames[language] ||
    Intl.getCanonicalLocales(language)[0] !== language
  ) {
    error(`Check language code and native name: ${language}`);
  }
  for (const file of readdirSync(new URL(language + '/', root))) {
    const path = language + '/' + file;
    const feature = file.replace(/\.json$/, '');
    if (!file.endsWith('.json') || !Object.hasOwn(catalogs.en, feature)) {
      error(`${path} has no English reference`);
    } else if (
      !isDeepStrictEqual(
        catalog[feature],
        JSON.parse(readFileSync(new URL(path, root), 'utf8')),
      )
    ) {
      error(`${path} is missing or incorrectly registered in catalogs.ts`);
    }
  }
  for (const [feature, reference] of Object.entries(catalogs.en)) {
    const path =
      language === 'en' && ['actions', 'aliases'].includes(feature)
        ? 'workspace/action-descriptions.json (' + feature + ')'
        : language + '/' + feature + '.json';
    const { total, missing, errors } = checkMessages(
      reference,
      catalog[feature] ?? {},
      language,
    );
    for (const problem of errors) error(`${path}: ${problem}`);
    console.log(`${path} ${total - missing.length}/${total}`);
    if (missing.length) console.log('  Missing: ' + missing.join(', '));
  }
}
