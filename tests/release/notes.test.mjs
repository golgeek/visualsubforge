import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { platforms } from '../../scripts/release-notes.mjs';
import {
  loadRelease,
  packageNames,
} from '../../website/src/lib/release-data.mjs';

const script = fileURLToPath(
  new URL('../../scripts/release-notes.mjs', import.meta.url),
);
const matrix = readFileSync(
  new URL('./linux-images.json', import.meta.url),
  'utf8',
);

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'vsf-changes-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (file, content) => writeFileSync(join(cwd, file), content);
  const commit = (title, entries = {}) => {
    for (const [name, text] of Object.entries(entries))
      write(`changes/${name}.md`, text + '\n');
    git('add', 'changes');
    git('commit', '--allow-empty', '-m', title);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-b', 'main');
  git('config', 'user.name', 'Local fixture');
  git('config', 'user.email', 'fixture@example.org');
  mkdirSync(join(cwd, 'changes'));
  commit('Previously published', { old: 'Review: Old entry.' });
  git('tag', '-a', 'v0.1.1', '-m', 'published');
  const run = (...options) =>
    spawnSync(process.execPath, [script, '--base', 'v0.1.1', ...options], {
      cwd,
      encoding: 'utf8',
    });
  const render = (...options) => {
    const result = run(...options);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const reject = (reason, ...options) => {
    const result = run(...options);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, '');
  };
  const translate = (file, value = 'Example') => {
    const path = 'src/lib/i18n/locales/' + file;
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    write(path, JSON.stringify({ title: value }));
    git('add', path);
  };
  return { cwd, git, write, commit, render, reject, translate };
}

test('Dependabot bumps are internal during merge review and release audit', (t) => {
  const { cwd, git, write, commit, render, reject } = checkout(t);
  const workflow = '.github/workflows/test.yml';
  mkdirSync(join(cwd, '.github/workflows'), { recursive: true });
  const manifests = (v) => {
    write(
      'package.json',
      JSON.stringify({ devDependencies: { vite: v + '.0.0' } }),
    );
    write('package-lock.json', JSON.stringify({ version: v }));
    write('Cargo.toml', '[dependencies]\nregex = "=' + v + '.0.0"\n');
    write('Cargo.lock', 'version = ' + v);
    write(workflow, '  - uses: actions/checkout@' + v.repeat(40) + ' # v' + v);
    git('add', '.');
  };
  manifests('1');
  const base = commit('Setup', { setup: 'Internal: Set up dependencies.' });
  git('switch', '-c', 'updates');
  git(
    'config',
    'user.email',
    '49699333+dependabot[bot]@users.noreply.github.com',
  );
  manifests('2');
  commit('Update dependency pins');
  const internal = 'No user-facing changes.\n';
  assert.equal(render(), internal);
  git('switch', 'main');
  git('config', 'user.email', 'fixture@example.org');
  git('merge', '--no-ff', 'updates', '-m', 'Merge updates');
  assert.equal(render('--review', '--base', base), internal);
  assert.equal(render(), internal);
  manifests('3');
  commit('Human bump');
  reject(/Missing changes/, '--review', '--base', base);
  reject(/Missing changes/);
});

test('a bot commit with other changes still requires a release entry', (t) => {
  const { cwd, git, write, commit, reject } = checkout(t);
  mkdirSync(join(cwd, '.github/workflows'), { recursive: true });
  const workflow = '.github/workflows/test.yml';
  write(workflow, '  - uses: actions/checkout@' + 'a'.repeat(40));
  write('package.json', '{"scripts":{"test":"node --test"}}');
  write('Cargo.toml', '[package]\nversion = "1.0.0"');
  write('Cargo.lock', 'version = 1');
  git('add', '.');
  let base = commit('Setup', { setup: 'Internal: Setup.' });
  git(
    'config',
    'user.email',
    '49699333+dependabot[bot]@users.noreply.github.com',
  );
  for (const [file, value] of [
    [workflow, '  - uses: other/checkout@' + 'b'.repeat(40)],
    [workflow, '  - run: echo hello'],
    ['package.json', '{"scripts":{"test":"echo skipped"}}'],
    ['Cargo.toml', '[package]\nversion = "2.0.0"'],
    ['app.ts', 'code'],
  ]) {
    write(file, value);
    write('Cargo.lock', base);
    git('add', '.');
    const head = commit('Bump dependencies');
    reject(/Missing changes/, '--base', base, '--review');
    reject(/Missing changes/, '--base', base);
    base = head;
  }
});

test('a new language needs a public Languages entry in the same PR', (t) => {
  const { translate, commit, reject, render } = checkout(t);
  translate('pt-BR/start.json');
  commit('Start a partial translation');
  reject(/pt-BR.*Languages: .*same PR/, '--review');
  commit('Other notes', { other: 'Internal: Documentation.' });
  reject(/pt-BR.*Languages/, '--review');
  commit('Describe the language', {
    portuguese: 'Languages: Choose Brazilian Portuguese in Settings.',
  });
  assert.equal(
    render('--review'),
    '## Interface languages\n\n- Choose Brazilian Portuguese in Settings.\n',
  );
});

test('the PR and release audit allow existing translation corrections and additions only', (t) => {
  const { git, translate, commit, reject, render, write } = checkout(t);
  translate('fr/start.json');
  const base = commit('Add French', { french: 'Languages: Choose French.' });
  translate('fr/start.json', 'Bonjour');
  commit('Correct a label');
  translate('fr/menus.json');
  commit('Translate more menus');
  assert.equal(render('--review', '--base', base), 'No user-facing changes.\n');
  assert.equal(render(), '## Interface languages\n\n- Choose French.\n');
  translate('fr/start.json', 'Salut');
  write('app.ts', 'code');
  git('add', 'app.ts');
  commit('Code and translation');
  reject(/Missing changes/, '--review', '--base', base);
  reject(/Missing changes/);
});

test('new language coverage in a release audit still requires a public language entry', (t) => {
  const { translate, commit, reject, render } = checkout(t);
  translate('zh-Hant/start.json');
  const sha = commit('Direct addition');
  reject(/zh-Hant.*Languages/);
  commit('Catch up', {
    note: 'Covers: ' + sha + '\nLanguages: Choose Traditional Chinese.',
  });
  assert.match(render(), /Choose Traditional Chinese/);
  reject(/zh-Hant.*Languages/, '--review');
});

test('removing a translation or editing the English source still needs a note', (t) => {
  const { git, translate, commit, reject } = checkout(t);
  translate('fr/start.json');
  translate('en/start.json');
  const base = commit('Initial catalogs', { add: 'Languages: Choose French.' });
  translate('en/start.json', 'Start');
  const changed = commit('Change the reference');
  reject(/Missing changes/, '--review', '--base', base);
  git('rm', 'src/lib/i18n/locales/fr/start.json');
  commit('Remove a language');
  reject(/Missing changes/, '--review', '--base', changed);
});

test('PR review sees one change, squash and merge land once, retries read the committed range only', (t) => {
  const { git, commit, write, render } = checkout(t);
  git('switch', '-c', 'topic');
  commit('Initial work');
  commit('Review notes', { find: 'Editing: Step through repeated matches.' });
  const preview = render('--review');
  git('switch', 'main');
  git('merge', '--squash', 'topic');
  const head = commit('Find in context (#12)');
  assert.equal(render(), preview);
  git('switch', '-c', 'second');
  commit('Another change', { timer: 'Timing: Set cue times.' });
  git('switch', 'main');
  git(
    'merge',
    '--no-ff',
    'second',
    '-m',
    'Merge pull request #13 from team/second',
  );
  commit('Infrastructure change', { infra: 'Internal: Update builders.' });
  write('changes/find.md', 'Editing: Uncommitted copy.');
  const result = render();
  assert.equal(render(), result);
  assert.equal(render('--head', head), preview);
  assert.match(
    result,
    /Timing and playback[\s\S]*Set cue times[\s\S]*Editing subtitles/,
  );
  assert.equal(result.split('Step through repeated matches.').length, 2);
  assert.doesNotMatch(result, /Old entry|Update builders|Uncommitted copy/);
  git('restore', 'changes/find.md');
  git('tag', 'v0.2.0');
  commit('New change', { later: 'Files: Next release only.' });
  const next = execFileSync(process.execPath, [script, '--base', 'v0.2.0'], {
    cwd: git('rev-parse', '--show-toplevel'),
    encoding: 'utf8',
  });
  assert.equal(next, '## Projects and files\n\n- Next release only.\n');
});

test('missing squash and direct changes need exact coverage, even when other commits have notes', (t) => {
  const { commit, reject, render } = checkout(t);
  const direct = commit('A direct change');
  reject(/Missing changes/, '--review');
  commit('Another change (#317)');
  commit('Internal only', { infra: 'Internal: CI.' });
  reject(new RegExp(direct));
  commit('Catch up', {
    first: `Covers: ${direct}\nEditing: Keep pending text.`,
    second: 'Covers: #317\nInternal: Packaging.',
  });
  assert.match(render(), /Keep pending text/);
  commit('Repeat', { duplicate: 'Covers: #317\nInternal: Already covered.' });
  reject(/duplicate coverage/);
});

test('duplicate notes, invalid fragments and modified history fail before rendering', (t) => {
  const { git, commit, reject } = checkout(t);
  commit('Change', {
    one: 'Review: Keep drafts.',
    two: 'Checking: KEEP  DRAFTS.',
  });
  reject(/Duplicate release entry/);
  commit('Invalid format', { broken: 'No category' });
  reject(/Invalid entry/, '--review');
  git('switch', '-c', 'rewrite', 'v0.1.1');
  commit('Rewrite', { old: 'Review: Rewritten.' });
  reject(/Cannot change changes\/old/, '--review');
});

const evidence = {
  windows: 'success',
  linuxRuntime: 'success',
  macSigned: 'success',
  macUnsigned: 'skipped',
};
test('failed or ambiguous jobs and missing Linux architectures cannot become release facts', () => {
  for (const key of Object.keys(evidence))
    assert.throws(
      () => platforms({ ...evidence, [key]: 'failure' }, JSON.parse(matrix)),
      /evidence/,
    );
  assert.throws(
    () =>
      platforms({ ...evidence, macUnsigned: 'success' }, JSON.parse(matrix)),
    /evidence/,
  );
  const partial = JSON.parse(matrix);
  delete partial['ubuntu:24.04'].arm64;
  assert.throws(() => platforms(evidence, partial), /ubuntu:24.04/);
});

const guide = 'VisualSubForge-guide-samples.zip';
const tag = 'v0.2.0';
const sha = (data) => createHash('sha256').update(data).digest('hex');
function asset(name, id, data, version = tag) {
  return {
    id,
    name,
    size: Buffer.byteLength(data),
    digest: 'sha256:' + sha(data),
    state: 'uploaded',
    browser_download_url: `https://github.com/golgeek/visualsubforge/releases/download/${version}/${name}`,
  };
}

function releaseFixture(t, version) {
  const fixture = checkout(t);
  const { cwd, write, commit } = fixture;
  commit('New feature', { note: 'Review: Keep unsent comments.' });
  mkdirSync(join(cwd, 'tests/release'), { recursive: true });
  write('tests/release/linux-images.json', matrix);
  write('evidence.json', JSON.stringify(evidence));
  mkdirSync(join(cwd, 'downloads'));
  const opts = [
    '--tag',
    'v' + version,
    '--downloads',
    'downloads',
    '--evidence',
    'evidence.json',
  ];
  const files = [
    ...Object.values(packageNames(version)),
    `VisualSubForge-${version}-test-media.zip`,
    `VisualSubForge_${version}_macos-aarch64_native-sources.tar.gz.part001`,
  ];
  const checksums = files.map((name) => `${sha(name)}  ${name}\n`).join('');
  for (const name of files) write('downloads/' + name, name);
  write('downloads/SHA256SUMS', checksums);
  return { ...fixture, opts, files, checksums };
}

test('beta notes link to rollback instructions at the tested tag', (t) => {
  const version = '0.3.2-beta.1';
  const { render, opts } = releaseFixture(t, version);
  const body = render(...opts);
  assert.ok(
    body.includes(
      `/blob/v${version}/docs/settings-shortcuts.md#testing-a-beta`,
    ),
  );
  assert.ok(body.includes(`VisualSubForge-${version}-test-media.zip`));
  assert.doesNotMatch(body, /guide.samples/i);
});

test('the verified Markdown and GitHub assets pass the production website parser before publication', async (t) => {
  const { write, render, reject, opts, files, checksums } = releaseFixture(
    t,
    tag.slice(1),
  );
  const actual = [...opts, '--release', 'draft.json'];
  const body = render(...opts);
  assert.match(body, /VisualSubForge-0\.2\.0-test-media\.zip/);
  assert.doesNotMatch(body, /guide.samples/i);
  for (const name of files.slice(0, 9)) assert.ok(body.includes(name), name);
  const assets = files.map((name, index) => asset(name, index + 1, name));
  assets.push(asset('SHA256SUMS', 99, checksums));
  const draft = {
    tag_name: tag,
    body,
    draft: true,
    prerelease: false,
    published_at: null,
    assets,
  };
  write('draft.json', JSON.stringify(draft));
  assert.equal(render(...actual), body);
  const temporary = 'untagged-53a8d05b4f03b640aa49';
  const staged = {
    ...draft,
    html_url: `https://github.com/golgeek/visualsubforge/releases/tag/${temporary}`,
    assets: assets.map((a) => ({
      ...a,
      browser_download_url: a.browser_download_url.replace(
        `/${tag}/`,
        `/${temporary}/`,
      ),
    })),
  };
  write('draft.json', JSON.stringify(staged));
  assert.equal(render(...actual), body);
  for (const invalid of [
    { ...staged, draft: false },
    { ...staged, html_url: staged.html_url.replace('golgeek', 'other') },
    { ...staged, html_url: staged.html_url + '0' },
    { ...staged, assets: [assets[0], ...staged.assets.slice(1)] },
    {
      ...staged,
      assets: staged.assets.map((a) => ({ ...a, digest: 'sha256:wrong' })),
    },
  ]) {
    write('draft.json', JSON.stringify(invalid));
    reject(/Release assets differ/, ...actual);
  }
  write(
    'draft.json',
    JSON.stringify({
      ...draft,
      assets: assets.map((a) =>
        a.name === 'SHA256SUMS' ? { ...a, id: 0 } : a,
      ),
    }),
  );
  reject(/Invalid SHA256SUMS/, ...actual);
  const published = {
    ...draft,
    draft: false,
    published_at: '2026-12-10T00:00:00Z',
  };
  const releases = [published];
  const load = () =>
    loadRelease({
      fetcher: async (url) =>
        url.endsWith('SHA256SUMS')
          ? new Response(checksums)
          : Response.json(releases),
    });
  const site = await load();
  assert.equal(site.windowsSigning, 'unsigned');
  assert.deepEqual(site.testedLinux, ['ubuntu', 'debian', 'fedora', 'arch']);
  assert.equal(site.sample, undefined);
  assert.equal(
    site.notes,
    'https://github.com/golgeek/visualsubforge/releases/tag/v0.2.0',
  );
  assert.equal(site.sources.length, 1);
  const sample = asset(guide, 101, 'older guide', 'v0.1.1');
  releases.push({
    tag_name: 'v0.1.1',
    published_at: '2026-12-09T00:00:00Z',
    assets: [sample],
  });
  assert.equal((await load()).sample.url, sample.browser_download_url);
  delete sample.digest;
  await assert.rejects(load(), /No SHA-256/);
  for (const change of [
    { size: 1 },
    { digest: 'sha256:' + sha('wrong') },
    { browser_download_url: 'https://example.org/other' },
  ]) {
    write(
      'draft.json',
      JSON.stringify({
        ...draft,
        assets: [{ ...assets[0], ...change }, ...assets.slice(1)],
      }),
    );
    reject(/assets differ/, ...actual);
  }
  write(
    'draft.json',
    JSON.stringify({ ...draft, body: body.replace('Unsigned', 'SignPath') }),
  );
  reject(/body differs/, ...actual);
  write(
    'evidence.json',
    JSON.stringify({
      ...evidence,
      macSigned: 'skipped',
      macUnsigned: 'success',
    }),
  );
  reject(/disagree/, ...opts);
  write('downloads/' + files[0], 'tampered');
  reject(/modified file/, ...opts);
});
