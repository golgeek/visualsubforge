import { repository } from '../i18n/en.mjs';

const api = 'https://api.github.com/repos/golgeek/visualsubforge';
const sampleName = 'VisualSubForge-guide-samples.zip';
const tagPattern = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

export function packageNames(version, signedMac = true) {
  const prefix = `VisualSubForge_${version}_`;
  const mac = signedMac ? '_macos.dmg' : '_macos-unsigned.dmg';
  return {
    macArm: `${prefix}aarch64${mac}`,
    macIntel: `${prefix}x86_64${mac}`,
    windowsSetup: `${prefix}x64-setup.exe`,
    windowsZip: `${prefix}x64_windows.zip`,
    linuxDeb: `${prefix}amd64.deb`,
    linuxTar: `${prefix}x86_64_linux.tar.gz`,
    linuxArmDeb: `${prefix}arm64.deb`,
    linuxArmTar: `${prefix}aarch64_linux.tar.gz`,
  };
}

export function parseChecksums(content) {
  const hashes = new Map();
  for (const line of content.trim().split(/\r?\n/)) {
    const entry = /^([a-f0-9]{64}) [ *]([A-Za-z0-9_.+-]+)$/i.exec(line);
    if (!entry || hashes.has(entry[2]))
      throw new Error('Invalid or duplicate entry in SHA256SUMS.');
    hashes.set(entry[2], entry[1].toLowerCase());
  }
  return hashes;
}

export function releaseUrl(tag, name) {
  return `${repository}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

function readAsset(release, name, hashes) {
  const raw = release.assets.find((asset) => asset.name === name);
  if (!raw) throw new Error(`Release ${release.tag_name} is missing ${name}.`);
  const url = releaseUrl(release.tag_name, name);
  if (
    raw.browser_download_url !== url ||
    !Number.isSafeInteger(raw.size) ||
    raw.size < 1
  ) {
    throw new Error(`Release metadata is invalid for ${name}.`);
  }
  const listed = hashes?.get(name);
  const uploaded = /^sha256:([a-f0-9]{64})$/i
    .exec(raw.digest ?? '')?.[1]
    ?.toLowerCase();
  if (listed && uploaded && listed !== uploaded)
    throw new Error(`Digest mismatch for ${name}.`);
  const hash = listed ?? uploaded;
  if (hashes && !hash) throw new Error(`No SHA-256 is available for ${name}.`);
  return { name, url, size: raw.size, hash, id: raw.id };
}

// v0.1.0 predates the release-note markers. Every later release must declare
// both, so the download page never publishes a silent "unknown" or "untested".
function missingMarker(release, line) {
  return new Error(
    `Release ${release.tag_name} notes lack the "${line}" line. Regenerate the notes from verified release results.`,
  );
}

function windowsSigning(release) {
  const marker = /^Windows signing: (SignPath|Unsigned)\s*$/im.exec(
    release.body ?? '',
  );
  if (marker)
    return marker[1].toLowerCase() === 'signpath' ? 'signed' : 'unsigned';
  if (release.tag_name === 'v0.1.0') return 'unsigned';
  throw missingMarker(release, 'Windows signing:');
}

function testedLinux(release) {
  const declared = /^Tested Linux: ([a-z0-9, -]+)\s*$/im.exec(
    release.body ?? '',
  );
  const allowed = ['ubuntu', 'debian', 'fedora', 'arch'];
  if (declared) {
    const tests = declared[1]
      .toLowerCase()
      .split(',')
      .map((name) => name.trim());
    if (tests.some((name) => !allowed.includes(name)))
      throw new Error('Invalid Tested Linux release metadata.');
    return tests;
  }
  // The v0.1.0 release notes publish the package compatibility matrix.
  if (release.tag_name === 'v0.1.0') return allowed;
  throw missingMarker(release, 'Tested Linux:');
}

function checksumAsset(release) {
  const manifest = readAsset(release, 'SHA256SUMS');
  if (
    !Number.isSafeInteger(manifest.id) ||
    manifest.id < 1 ||
    manifest.size > 1_048_576
  ) {
    throw new Error('Invalid SHA256SUMS release asset.');
  }
  return manifest;
}

export function materialize(release, checksums, isFixture = false) {
  const tag = release.tag_name;
  const version = tagPattern.exec(tag)?.[1];
  if (!version) throw new Error(`Unrecognized release version: ${tag}.`);
  if (
    new Set(release.assets.map((asset) => asset.name)).size !==
    release.assets.length
  )
    throw new Error('Duplicate release asset.');
  const hashes = parseChecksums(checksums);
  const signedMac = release.assets.some(
    ({ name }) => name === packageNames(version).macArm,
  );
  const assets = Object.fromEntries(
    Object.entries(packageNames(version, signedMac)).map(([key, name]) => [
      key,
      readAsset(release, name, hashes),
    ]),
  );
  const sample = release.assets.some(({ name }) => name === sampleName)
    ? readAsset(release, sampleName, hashes)
    : undefined;
  const date = new Date(release.published_at);
  if (!release.published_at || !Number.isFinite(date.getTime()))
    throw new Error(`Missing publication date for ${tag}.`);

  return {
    version,
    date: date.toISOString().slice(0, 10),
    prerelease: release.prerelease,
    signedMac,
    windowsSigning: windowsSigning(release),
    testedLinux: testedLinux(release),
    assets,
    sample,
    checksums,
    isFixture,
    checksumAsset: checksumAsset(release),
    notes: `${repository}/releases/tag/${encodeURIComponent(tag)}`,
    sources: release.assets
      .filter(({ name }) =>
        /_(?:native|application)-sources\.tar\.gz(?:\.part\d+)?$/.test(name),
      )
      .map(({ name }) => readAsset(release, name, hashes)),
    sourceZip: `${repository}/archive/refs/tags/${encodeURIComponent(tag)}.zip`,
    sourceTar: `${repository}/archive/refs/tags/${encodeURIComponent(tag)}.tar.gz`,
  };
}

// Compare numeric components, so beta.10 supersedes beta.9 independently of
// the order of API pages, release edits or publication timestamps.
function order(entry) {
  const match =
    /^v(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:-beta\.([1-9]\d{0,4}))?$/.exec(
      entry.tag_name,
    );
  if (!match || Boolean(match[4]) !== Boolean(entry.prerelease)) return;
  const base = match.slice(1, 4).map(Number);
  if (!base.some(Boolean) || Math.max(...base) > 65535) return;
  return [...base, Number(match[4] ?? Infinity)];
}

function newer(entry, previous) {
  if (!previous) return true;
  const a = order(entry);
  const b = order(previous);
  const index = a.findIndex((value, i) => value !== b[i]);
  return index !== -1 && a[index] > b[index];
}

function makeFixture(version = '0.0.0-preview') {
  const tag = 'v' + version;
  const packages = [...Object.values(packageNames(version)), sampleName];
  const checksums = packages
    .map((name, index) => `${(index + 1).toString(16).repeat(64)}  ${name}\n`)
    .join('');
  return materialize(
    {
      tag_name: tag,
      published_at: '2000-01-01T00:00:00Z',
      prerelease: true,
      body: 'Windows signing: Unsigned\nTested Linux: ubuntu, debian, fedora, arch',
      assets: [...packages, 'SHA256SUMS'].map((name, index) => ({
        name,
        browser_download_url: releaseUrl(tag, name),
        id: index + 1,
        size:
          name === 'SHA256SUMS' ? checksums.length : (index + 1) * 2_000_000,
      })),
    },
    checksums,
    true,
  );
}

export async function loadRelease({ mode, target, token, fetcher = fetch }) {
  if (mode === 'fixture') {
    if (target !== 'fixture' && target !== 'dev')
      throw new Error('A production build cannot use fixture release data.');
    return { ...makeFixture(), beta: makeFixture('0.0.1-beta.1') };
  }

  const options = (accept) => ({
    headers: {
      Accept: accept,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(25_000),
  });
  async function request(url, accept = 'application/vnd.github+json') {
    let response;
    try {
      response = await fetcher(url, options(accept));
    } catch (error) {
      throw new Error('GitHub release API is unreachable.', { cause: error });
    }
    if (!response.ok)
      throw new Error(`GitHub release API returned HTTP ${response.status}.`);
    return response;
  }

  let release;
  let beta;
  let guide;
  for (let page = 1; ; page++) {
    const response = await request(`${api}/releases?per_page=100&page=${page}`);
    const entries = await response.json();
    if (!Array.isArray(entries))
      throw new Error('Unexpected GitHub release list.');
    for (const entry of entries) {
      if (entry.draft || !entry.published_at || !order(entry)) continue;
      if (entry.prerelease) {
        if (newer(entry, beta)) beta = entry;
        continue;
      }
      if (
        tagPattern.test(entry.tag_name) &&
        entry.assets?.some((asset) => asset.name === sampleName) &&
        (!guide ||
          Date.parse(entry.published_at) > Date.parse(guide.published_at))
      )
        guide = entry;
      if (newer(entry, release)) release = entry;
    }
    if (!response.headers.get('link')?.includes('rel="next"')) break;
  }
  if (!release) throw new Error('No published GitHub release exists.');

  async function load(entry) {
    const manifest = checksumAsset(entry);
    const response = token
      ? await request(
          `${api}/releases/assets/${manifest.id}`,
          'application/octet-stream',
        )
      : await request(manifest.url, 'application/octet-stream');
    return materialize(entry, await response.text());
  }
  const result = await load(release);
  if (beta && newer(beta, release)) {
    try {
      result.beta = await load(beta);
    } catch (error) {
      // Never substitute an older candidate or weaken stable validation.
      console.warn(
        `Omitting unverified beta ${beta.tag_name}: ${error.message}`,
      );
    }
  }
  // The optional guide is maintained separately. Only reuse an older upload
  // with a GitHub SHA-256 digest and its own canonical, versioned URL.
  if (!result.sample && guide)
    result.sample = readAsset(guide, sampleName, new Map());
  return result;
}

// The first page taking a dependency on release data owns one request per build.
let releasePromise;
export function siteRelease() {
  releasePromise ??= loadRelease({
    mode: process.env.VSF_RELEASE_DATA,
    target: process.env.VSF_BUILD_TARGET,
    token: process.env.GITHUB_TOKEN,
  });
  return releasePromise;
}
