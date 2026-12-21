// Check one entry's catalog directory without loading or running plugin code.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { checkKeys } from './catalog-keys.mjs';
import {
  pluginCatalogTag,
  pluginTemplateError,
} from '../src/lib/authoring/plugin-messages.ts';

function error(message) {
  console.error(message);
  process.exitCode = 1;
}

function check(directory, reference) {
  if (!directory || process.argv.length > 4)
    throw new Error(
      'Usage: npm run plugin:locales:check -- <locales-directory> [reference-tag]',
    );
  if (!lstatSync(directory).isDirectory())
    throw new Error('Choose a regular catalog directory.');
  const files = readdirSync(directory).sort();
  if (files.length > 128)
    throw new Error('Too many directory entries (maximum 128).');
  const catalogs = [];
  let total = 0;
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const tag = pluginCatalogTag(file.slice(0, -5));
    if (!tag) {
      error(file + ': invalid locale filename');
      continue;
    }
    const path = join(directory, file);
    const stat = lstatSync(path);
    if (!stat.isFile()) {
      error(file + ': expected a regular file');
      continue;
    }
    total += stat.size;
    if (total > 65536)
      throw new Error(file + ': catalogs exceed 64 KiB in total');
    try {
      const source = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(readFileSync(path));
      const data = JSON.parse(source);
      if (!data || typeof data !== 'object' || Array.isArray(data))
        throw new Error('Expected an object of keys and strings');
      checkKeys(file, source, error);
      const previous = catalogs.find((catalog) => catalog.tag === tag);
      if (previous) error(file + ': same locale as ' + previous.file);
      const keys = new Map();
      for (const [key, value] of Object.entries(data)) {
        const problem = pluginTemplateError(key, value);
        if (problem) {
          error(file + ' ' + key + ': ' + problem);
          continue;
        }
        const [kind, id, form] = key.split('.');
        const base = kind + '.' + id;
        const names = [
          ...new Set(Array.from(value.matchAll(/{{(\w+)}}/g), (m) => m[1])),
        ]
          .sort()
          .join(', ');
        if (form && !Object.hasOwn(data, base + '.other'))
          error(file + ' ' + key + ': missing ' + base + '.other');
        if (keys.has(base) && keys.get(base) !== names)
          error(file + ' ' + key + ': inconsistent placeholders between forms');
        keys.set(base, names);
      }
      catalogs.push({ tag, file, keys });
    } catch (failure) {
      error(file + ': ' + failure.message);
    }
  }
  if (!catalogs.length) throw new Error('No readable plugin catalogs found.');
  if (reference) {
    const tag = pluginCatalogTag(reference);
    const source = catalogs.find((catalog) => catalog.tag === tag);
    if (!source) throw new Error('Missing reference catalog for ' + reference);
    for (const { file, keys } of catalogs) {
      for (const [key, names] of keys) {
        if (!source.keys.has(key))
          error(
            file +
              ' ' +
              key +
              ': unknown key in comparison with ' +
              source.file,
          );
        else if (source.keys.get(key) !== names)
          error(
            file +
              ' ' +
              key +
              ': expected placeholders [' +
              source.keys.get(key) +
              ']',
          );
      }
    }
  }
  if (!process.exitCode)
    console.log(
      directory + ' — ' + catalogs.length + ' catalogs, ' + total + ' bytes',
    );
}

try {
  check(process.argv[2], process.argv[3]);
} catch (failure) {
  error(failure.message);
}
