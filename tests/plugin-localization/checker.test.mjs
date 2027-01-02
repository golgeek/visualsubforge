import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function check(dir, ...args) {
  return spawnSync(
    process.execPath,
    ['scripts/check-plugin-locales.mjs', dir, ...args],
    { encoding: 'utf8' },
  );
}

test('the offline checker accepts the shipped catalogs', () => {
  for (const example of [
    'localized-general',
    'localized-checker',
    'spanish-question',
  ]) {
    const result = check('examples/plugins/' + example + '/locales', 'fr');
    assert.equal(result.status, 0, result.stderr);
  }
});

test('authors get file and key diagnostics without executing a package', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vsf-plugin-labels-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (file, source) =>
    writeFileSync(join(dir, file + '.json'), source);
  write('en', '{"finding.test":"Cue {{number}}"}');
  write(
    'fr-ca',
    '{"finding.test":"Sous-titre {{num}}","action.Unknown":"Action"}',
  );
  write(
    'fr_CA',
    '{"finding.test":"B","finding.test":"A","column.id":"{{name}}"}',
  );
  write('pt_BR', '{"status.total.one":"{{count}}"}');
  write('it', '{');
  write('bad--tag', '{}');
  const result = check(dir, 'en');
  assert.equal(result.status, 1);
  for (const problem of [
    'fr-ca.json finding.test: expected placeholders [number]',
    'action.Unknown: unknown key',
    'same locale as',
    'duplicate key',
    'column.id: Static labels',
    'pt_BR.json status.total.one: missing status.total.other',
    'it.json:',
    'bad--tag.json: invalid locale',
  ])
    assert.ok(result.stderr.includes(problem), result.stderr);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  write('en', ' '.repeat(65535));
  assert.match(check(dir).stderr, /64 KiB/);
});
