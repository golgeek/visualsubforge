import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { messages } from '../../src/lib/authoring/plugin-messages.ts';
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
    'examples/plugins/localized-general',
  ]) {
    const { general } = run('check', path, 'fr_CA');
    assert.equal(general.status, 'Selected cues: 1');
    assert.deepEqual(general.actions, { TrimLines: 'Trim selected lines' });
    assert.deepEqual(general.columns, [['Duration (ms)', '1000']]);
  }
  // Real copies can have identical code, manifest ID and fingerprint.
  // Their independent display snapshots must never share translations.
  const packages = ['left', 'right'].map((name) => join(dir, name));
  const options = ['--setting', 'Action="TrimLines"'];
  const snapshots = packages.map((root, index) => {
    cpSync('examples/plugins/localized-general', root, { recursive: true });
    const file = join(root, 'locales', 'fr.json');
    if (index)
      writeFileSync(
        file,
        JSON.stringify({ 'action.TrimLines': 'Autre module' }),
      );
    const { general, package: pkg } = run('check', root, 'fr');
    const display = messages(
      { fr: JSON.parse(readFileSync(file, 'utf8')) },
      'fr',
    );
    return {
      pkg,
      display,
      raw: general.actions.TrimLines,
      preview: run('preview', root, 'fr', options),
    };
  });
  const [left, right] = snapshots;
  assert.equal(left.pkg.id, right.pkg.id);
  assert.equal(left.pkg.fingerprint, right.pkg.fingerprint);
  assert.deepEqual(left.preview.changes, right.preview.changes);
  assert.equal(
    left.display('action', 'TrimLines', left.raw),
    'Supprimer les espaces en fin de ligne',
  );
  assert.equal(right.display('action', 'TrimLines', right.raw), 'Autre module');
  writeFileSync(join(packages[0], 'locales', 'fr.json'), '{}');
  assert.deepEqual(run('preview', packages[0], 'fr', options), left.preview);
  assert.equal(
    left.display('action', 'TrimLines', left.raw),
    'Supprimer les espaces en fin de ligne',
  );

  for (const [pkg, options] of [
    ['examples/plugins/localized-checker', []],
    ['examples/plugins/localized-general', ['--setting', 'Action="TrimLines"']],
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
