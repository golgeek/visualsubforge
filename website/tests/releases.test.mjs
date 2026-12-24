import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  loadRelease,
  packageNames,
  parseChecksums,
} from '../src/lib/release-data.mjs';

const repository = 'https://github.com/golgeek/visualsubforge';
const sha = 'f'.repeat(64);
const tag = 'v1.2.3';
const packageList = Object.values(packageNames('1.2.3'));
const sample = 'VisualSubForge-guide-samples.zip';
const assetNames = [...packageList, sample, 'SHA256SUMS'];

test('selects the newest published stable release and reads asset bytes and metadata with the CI token', async () => {
  const release = {
    tag_name: tag,
    prerelease: false,
    published_at: '2026-12-08T12:00:00Z',
    body: 'Windows signing: SignPath\nTested Linux: ubuntu, debian',
    assets: assetNames.map((name, index) => ({
      id: index + 1,
      name,
      size: 500,
      browser_download_url: `${repository}/releases/download/${tag}/${name}`,
      digest: `sha256:${sha}`,
    })),
  };
  const calls = [];
  const result = await loadRelease({
    token: 'test-token',
    fetcher: async (url, options) => {
      calls.push({ url, options });
      if (url.endsWith('&page=1'))
        return Response.json(
          [
            { ...release, published_at: '2026-12-09T00:00:00Z', draft: true },
            { tag_name: 'v1.0.0', published_at: '2026-12-07T00:00:00Z' },
          ],
          { headers: { link: '<https://api.github.com/?page=2>; rel="next"' } },
        );
      if (url.endsWith('&page=2')) return Response.json([release]);
      // Sample attached to the draft can use GitHub's digest even when it was
      // added after the packager wrote SHA256SUMS.
      return new Response(
        packageList.map((name) => `${sha}  ${name}\n`).join(''),
      );
    },
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].options.headers.Accept, 'application/octet-stream');
  assert.equal(calls[2].options.headers.Authorization, 'Bearer test-token');
  assert.equal(result.prerelease, false);
  assert.equal(result.version, '1.2.3');
  assert.equal(result.date, '2026-12-08');
  assert.equal(result.windowsSigning, 'signed');
  assert.deepEqual(result.testedLinux, ['ubuntu', 'debian']);
  assert.equal(result.assets.macArm.size, 500);
  assert.equal(result.sample.hash, sha);
  assert.doesNotMatch(result.notes, /latest/);
});

function releaseWithBody(tagName, body) {
  const version = tagName.slice(1);
  const names = [...Object.values(packageNames(version)), 'SHA256SUMS'];
  return {
    tag_name: tagName,
    prerelease: false,
    published_at: '2026-12-08T12:00:00Z',
    body,
    assets: names.map((name, index) => ({
      id: index + 1,
      name,
      size: 500,
      browser_download_url: `${repository}/releases/download/${tagName}/${name}`,
      digest: `sha256:${sha}`,
    })),
  };
}

function loadOnly(release) {
  return loadRelease({
    fetcher: async (url) =>
      url.includes('/releases?')
        ? Response.json([release])
        : new Response(
            Object.values(packageNames(release.tag_name.slice(1)))
              .map((name) => `${sha}  ${name}\n`)
              .join(''),
          ),
  });
}

test('releases after v0.1.0 must declare Windows signing and tested Linux', async () => {
  await assert.rejects(
    loadOnly(releaseWithBody('v0.1.1', 'Tested Linux: ubuntu, debian')),
    /v0\.1\.1 notes lack the "Windows signing:" line/,
  );
  await assert.rejects(
    loadOnly(releaseWithBody('v0.1.1', 'Windows signing: Unsigned')),
    /v0\.1\.1 notes lack the "Tested Linux:" line/,
  );
  const declared = await loadOnly(
    releaseWithBody(
      'v0.1.1',
      'Windows signing: SignPath\nTested Linux: fedora',
    ),
  );
  assert.equal(declared.windowsSigning, 'signed');
  assert.deepEqual(declared.testedLinux, ['fedora']);
  const first = await loadOnly(releaseWithBody('v0.1.0', ''));
  assert.equal(first.windowsSigning, 'unsigned');
  assert.deepEqual(first.testedLinux, ['ubuntu', 'debian', 'fedora', 'arch']);
});

test('the v0.1.1 release notes declare the signing status and tested Linux distributions', async () => {
  const notes = readFileSync(
    new URL('../../docs/release-notes/v0.1.1.md', import.meta.url),
    'utf8',
  );
  const release = await loadOnly(releaseWithBody('v0.1.1', notes));
  assert.equal(release.windowsSigning, 'unsigned');
  assert.deepEqual(release.testedLinux, ['ubuntu', 'debian', 'fedora', 'arch']);
});

test('preview is visibly fake and production rejects fixture mode', async () => {
  const fixture = await loadRelease({ mode: 'fixture', target: 'fixture' });
  assert.match(fixture.version, /preview/);
  await assert.rejects(
    loadRelease({ mode: 'fixture', target: 'production' }),
    /cannot use fixture/,
  );
});

test('fails on missing releases, unreachable GitHub or an HTTP error', async () => {
  await assert.rejects(
    loadRelease({ fetcher: async () => Response.json([]) }),
    /No published/,
  );
  await assert.rejects(
    loadRelease({
      fetcher: async () => {
        throw new Error('offline');
      },
    }),
    /unreachable/,
  );
  await assert.rejects(
    loadRelease({ fetcher: async () => new Response('', { status: 503 }) }),
    /HTTP 503/,
  );
});

test('rejects malformed and duplicate checksum lines', () => {
  assert.throws(() => parseChecksums('abcdef  bad'), /Invalid/);
  assert.throws(() => parseChecksums(`${sha}  bad\n${sha}  bad`), /duplicate/);
});

test('names match the artifacts staged by the release workflow', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const versionResult = spawnSync('python3', ['scripts/release_version.py'], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(
    versionResult.status,
    0,
    versionResult.error?.message ?? versionResult.stderr,
  );
  const version = versionResult.stdout.trim();
  const prefix = `VisualSubForge_${version}_`;
  const native = ['native-sources.tar.gz', 'application-sources.tar.gz'];
  for (const signed of [true, false]) {
    const folder = mkdtempSync(join(tmpdir(), 'vsf-website-release-'));
    try {
      const inputs = join(folder, 'inputs');
      const output = join(folder, 'downloads');
      const groups = {
        'windows-preview-x64': [
          `${prefix}x64-setup.exe`,
          `${prefix}x64_windows.zip`,
          ...native,
        ],
        'linux-preview-amd64': [
          `${prefix}amd64.deb`,
          `${prefix}x86_64_linux.tar.gz`,
          ...native,
        ],
        'linux-preview-arm64': [
          `${prefix}arm64.deb`,
          `${prefix}aarch64_linux.tar.gz`,
          ...native,
        ],
        'macos-unsigned-aarch64': [
          `${prefix}aarch64_macos-unsigned.dmg`,
          ...native,
        ],
        'macos-unsigned-x86_64': [
          `${prefix}x86_64_macos-unsigned.dmg`,
          ...native,
        ],
        'macos-notarized-aarch64': [`${prefix}aarch64_macos.dmg`],
        'macos-notarized-x86_64': [`${prefix}x86_64_macos.dmg`],
        'preview-acceptance-fixtures': ['fixture.srt'],
      };
      for (const [group, names] of Object.entries(groups)) {
        const directory = join(inputs, group);
        mkdirSync(directory, { recursive: true });
        const lines = names.map((name) => {
          const content = `${group}:${name}\n`;
          writeFileSync(join(directory, name), content);
          return `${createHash('sha256').update(content).digest('hex')}  ${name}\n`;
        });
        writeFileSync(join(directory, 'SHA256SUMS'), lines.join(''));
      }
      const assembly = spawnSync(
        'python3',
        [
          'scripts/release-assets.py',
          inputs,
          output,
          ...(signed ? ['--signed'] : []),
        ],
        {
          cwd: root,
          encoding: 'utf8',
          env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
        },
      );
      assert.equal(
        assembly.status,
        0,
        assembly.error?.message ?? assembly.stderr,
      );
      const binaries = readdirSync(output)
        .filter((name) =>
          /\.(?:dmg|deb|exe)$|_windows\.zip$|_linux\.tar\.gz$/.test(name),
        )
        .sort();
      assert.deepEqual(
        binaries,
        Object.values(packageNames(version, signed)).sort(),
      );
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

test('keeps stable primary, offers the newest verified beta, and retires it at promotion', async (t) => {
  const entry = (tag, prerelease = false) => ({
    ...releaseWithBody(tag, 'Windows signing: SignPath\nTested Linux: ubuntu'),
    prerelease,
  });
  const list = [
    entry('v1.2.4-beta.2', true),
    entry('v1.2.4-beta.10', true),
    entry('v1.2.3'),
    entry('v1.2.5-beta.1'),
    entry('v9.0.0', true),
    { ...entry('v1.2.4-beta.11', true), draft: true },
  ];
  const load = () =>
    loadRelease({
      fetcher: async (url) => {
        if (url.includes('/releases?')) return Response.json(list);
        const version = url.split('/').at(-2).slice(1);
        return new Response(
          Object.values(packageNames(version))
            .map((name) => sha + '  ' + name)
            .join('\n'),
        );
      },
    });
  const result = await load();
  assert.equal(result.version, '1.2.3');
  assert.equal(result.beta.version, '1.2.4-beta.10');
  assert.match(result.beta.assets.linuxDeb.url, /v1\.2\.4-beta\.10\//);
  const warning = t.mock.method(console, 'warn', () => {});
  list[1].body = 'Tested Linux: ubuntu';
  const fallback = await load();
  assert.equal(fallback.version, '1.2.3');
  assert.equal(fallback.beta, undefined);
  assert.match(warning.mock.calls[0].arguments[0], /beta.10.*Windows signing/);
  list[1] = entry('v1.2.4-beta.10', true);
  list[1].assets[0].digest = 'sha256:' + 'b'.repeat(64);
  assert.equal((await load()).beta, undefined);
  assert.match(warning.mock.calls[1].arguments[0], /Digest mismatch/);
  list[2].body = 'Tested Linux: ubuntu';
  await assert.rejects(load(), /Windows signing/);
  list[2] = entry('v1.2.3');
  list.push(entry('v1.2.4'));
  const stable = await load();
  assert.equal(stable.version, '1.2.4');
  assert.equal(stable.beta, undefined);
});
