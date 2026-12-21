import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { checkMessages } from '../src/lib/i18n/catalog-check.ts';

const root = new URL('../src/lib/i18n/locales/', import.meta.url);
function coverage({ completeMessages, messageTotal, validEntries, total }) {
  return `${completeMessages}/${messageTotal} messages (${validEntries}/${total} entries including plural forms)`;
}

const problems = [];
function error(message) {
  problems.push(message);
}

// JSON.parse keeps only the last value. Read the original keys of the flat
// catalog too, including escaped spellings that decode to the same name.
function checkKeys(path, source) {
  const object = ts.parseJsonText(path, source).statements[0]?.expression;
  if (!object || !ts.isObjectLiteralExpression(object)) return;
  const seen = new Set();
  for (const property of object.properties) {
    const key = property.name.text;
    if (seen.has(key))
      error(`${path}: duplicate key "${key}". Keep one entry.`);
    seen.add(key);
  }
}

async function check() {
  const { catalogs, languageNames } =
    await import('../src/lib/i18n/catalogs.ts');
  const listMissing = process.argv.includes('--missing');
  for (const directory of readdirSync(root)) {
    if (!Object.hasOwn(catalogs, directory))
      error(`No translation JSON files in ${directory}`);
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
      } else {
        const source = readFileSync(new URL(path, root), 'utf8');
        checkKeys(path, source);
        if (!isDeepStrictEqual(catalog[feature], JSON.parse(source)))
          error(`${path} does not match the loaded catalog`);
      }
    }
    const totals = {
      completeMessages: 0,
      messageTotal: 0,
      validEntries: 0,
      total: 0,
    };
    for (const [feature, reference] of Object.entries(catalogs.en)) {
      const path =
        language === 'en' && ['actions', 'aliases'].includes(feature)
          ? 'workspace/action-descriptions.json (' + feature + ')'
          : language + '/' + feature + '.json';
      const report = checkMessages(reference, catalog[feature] ?? {}, language);
      for (const problem of report.errors) error(`${path}: ${problem}`);
      for (const key of Object.keys(totals)) totals[key] += report[key];
      console.log(`${path} ${coverage(report)}`);
      if (report.missing.length && (listMissing || report.missing.length <= 10))
        console.log('  Missing: ' + report.missing.join(', '));
    }
    console.log(`${language} total — ${coverage(totals)}`);
  }

  if (!listMissing)
    console.log('For all missing keys, run npm run locales:check -- --missing');
}

try {
  await check();
} catch (failure) {
  error([failure.message, failure.cause?.message].filter(Boolean).join(': '));
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
}
