import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectHelp, parseHelp } from '../scripts/generate-cli-help.mjs';

test('parses both clap column layouts and commas inside exit descriptions', () => {
  const help = parseHelp(`Review subtitle fixes

Usage: vsf fix timing [OPTIONS] <FILE>

Arguments:
  <FILE>  File to check

Options:
      --unwrapped  Use a longer format
      --wrapped <VALUE>
          Accept a value
          [default: another value]
  -h, --help       Print help

Preview writes nothing. Exit codes: 0 success, 2 invalid input, limit or format, 130 cancelled.
`);
  assert.deepEqual(help.arguments, [
    { name: '<FILE>', description: 'File to check' },
  ]);
  assert.deepEqual(help.options, [
    { name: '--unwrapped', description: 'Use a longer format' },
    {
      name: '--wrapped <VALUE>',
      description: 'Accept a value [default: another value]',
    },
    { name: '-h, --help', description: 'Print help' },
  ]);
  assert.deepEqual(help.exitCodes, [
    { name: '0', description: 'success' },
    { name: '2', description: 'invalid input, limit or format' },
    { name: '130', description: 'cancelled' },
  ]);
});

test('discovers nested commands without inventing data absent from --help', () => {
  const responses = new Map([
    ['--version', 'vsf 0.1.0\n'],
    [
      '--help',
      'Usage: vsf <COMMAND>\n\nCommands:\n  review  Reviews\n  help  Help\n\nOptions:\n  -h, --help  Print help\n',
    ],
    [
      'review --help',
      'Usage: vsf review <COMMAND>\n\nCommands:\n  show  Show a review\n\nOptions:\n  -h, --help  Print help\n',
    ],
    [
      'review show --help',
      'Usage: vsf review show <FILE>\n\nOptions:\n  -h, --help  Print help\n',
    ],
  ]);
  const help = collectHelp((args) => responses.get(args.join(' ')));
  responses.set('--version', 'vsf Development · 1234567 · modified\n');
  assert.deepEqual(
    collectHelp((args) => responses.get(args.join(' '))),
    help,
  );
  responses.set(
    'review show --help',
    responses.get('review show --help').replace('--help', '--more'),
  );
  assert.notDeepEqual(
    collectHelp((args) => responses.get(args.join(' '))),
    help,
  );
  assert.deepEqual(Object.keys(help.entries), ['review', 'review show']);
  assert.deepEqual(help.entries['review show'].exitCodes, []);
});

test('generated command pages cover every runnable command', () => {
  const { entries } = JSON.parse(
    readFileSync(new URL('../src/data/cli-help.json', import.meta.url)),
  );
  const references = {
    check: ['check'],
    combine: ['combine'],
    compare: ['compare'],
    export: ['export'],
    extract: ['extract'],
    'fix-timing': ['fix timing'],
    plugin: ['plugin', 'plugin apply', 'plugin check', 'plugin preview'],
    resync: ['resync'],
    review: ['review', 'review merge', 'review show'],
    stats: ['stats'],
  };
  assert.match(entries.check.synopsis, /--subtitles <FILE>/);
  assert.ok(
    entries.check.options.some(({ description }) =>
      description.includes('.stl'),
    ),
  );
  const check = readFileSync(
    new URL('../src/content/docs/cli/check.mdx', import.meta.url),
    'utf8',
  );
  assert.match(check, /vsf check --subtitles captions\.stl/);
  assert.match(entries.export.synopsis, /--subtitles <FILE> --output <FILE>/);
  assert.deepEqual(
    entries.export.exitCodes.map(({ name }) => Number(name)),
    [0, 1, 2, 3, 5, 6, 130],
  );
  const runnable = Object.keys(entries)
    .filter((command) => command !== 'fix')
    .sort();
  assert.deepEqual(runnable, Object.values(references).flat().sort());
  for (const [slug, commands] of Object.entries(references)) {
    const source = readFileSync(
      new URL(`../src/content/docs/cli/${slug}.mdx`, import.meta.url),
      'utf8',
    );
    for (const command of commands)
      assert.ok(source.includes(`"${command}"`), `${slug}: ${command}`);
  }
});
