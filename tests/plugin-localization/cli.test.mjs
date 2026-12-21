import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

test('QuickJS keeps the original messages, review ID and identical accepted edits', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'vsf-locale-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const subtitles = join(dir, 'input.srt');
  const original =
    '1\n00:00:00,000 --> 00:00:01,000\nFirst   \n\n2\n00:00:01,100 --> 00:00:02,100\nSecond\n\n';
  writeFileSync(subtitles, original);
  const cli = resolve(
    'target/debug',
    process.platform === 'win32' ? 'vsf.exe' : 'vsf',
  );
  function run(mode, pkg, language, options = []) {
    const args = [
      'plugin',
      mode,
      '--subtitles',
      subtitles,
      '--package',
      resolve(pkg, 'manifest.json'),
      '--select',
      '1',
      '--json',
      ...options,
    ];
    return JSON.parse(
      execFileSync(cli, args, {
        encoding: 'utf8',
        env: { ...process.env, LANGUAGE: language },
      }),
    );
  }
  for (const path of [
    'examples/plugins/vss-general',
    'tests/plugin-localization/general',
  ]) {
    const { general } = run('check', path, 'fr_CA');
    assert.equal(general.status, 'Selected cues: 1');
    assert.deepEqual(general.columns, [['Duration (ms)', '1000']]);
  }
  for (const [pkg, options] of [
    ['tests/plugin-localization/checker', []],
    ['examples/plugins/vss-general', ['--setting', 'Action="TrimLines"']],
  ]) {
    const preview = run('preview', pkg, 'en', options);
    assert.deepEqual(run('preview', pkg, 'fr_CA', options), preview);
    assert.equal(preview.changes.length, 1);
    const output = join(dir, preview.reviewId + '.srt');
    run('apply', pkg, 'fr_CA', [
      ...options,
      '--accept',
      preview.reviewId,
      '--output',
      output,
    ]);
    assert.equal(
      readFileSync(output, 'utf8'),
      original.replace('First   ', 'First'),
    );
    assert.equal(readFileSync(subtitles, 'utf8'), original);
  }
});
