import { createHash } from 'node:crypto';
import {
  createReadStream,
  lstatSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { changelog } from './release-changes.mjs';
import { linuxVersions, download } from '../website/src/i18n/en-download.ts';
import { repository } from '../website/src/i18n/en.mjs';
import {
  materialize,
  packageNames,
  parseChecksums,
  releaseUrl,
} from '../website/src/lib/release-data.mjs';

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

// The reusable Linux workflow runs both architectures and every image in
// this file. Don't advertise a website row if its versions or CPUs drift.
export function platforms(evidence, images) {
  const { windows, linuxRuntime, macSigned, macUnsigned } = evidence;
  if (
    windows !== 'success' ||
    linuxRuntime !== 'success' ||
    !['success/skipped', 'skipped/success'].includes(
      `${macSigned}/${macUnsigned}`,
    )
  )
    throw new Error(
      'Missing or unsuccessful Windows, Linux runtime or Mac package evidence.',
    );
  const tested = [];
  for (const [family, versions] of Object.entries(linuxVersions)) {
    for (const version of versions) {
      const image =
        family + ':' + version + (family === 'debian' ? '-slim' : '');
      if (!images[image]?.amd64 || !images[image]?.arm64)
        throw new Error(`Incomplete Linux matrix for ${image}.`);
    }
    tested.push(family);
  }
  if (!images['archlinux:base']?.amd64)
    throw new Error('Incomplete Linux matrix for Arch.');
  tested.push('arch');
  // windows-metadata.ps1 requires NotSigned on the installer, app and CLI.
  return { signedMac: macSigned === 'success', windows: 'Unsigned', tested };
}

async function assets(directory, tag, checksums) {
  const hashes = parseChecksums(checksums);
  const names = readdirSync(directory).sort();
  if (hashes.has('SHA256SUMS') || hashes.size + 1 !== names.length)
    throw new Error('Download inventory differs from SHA256SUMS.');
  const result = [];
  for (const name of names) {
    const path = join(directory, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || !stat.size) throw new Error(`Invalid file: ${name}.`);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    const digest = hash.digest('hex');
    if (name !== 'SHA256SUMS' && hashes.get(name) !== digest)
      throw new Error(`Unlisted or modified file: ${name}.`);
    result.push({
      name,
      id: result.length + 1,
      size: stat.size,
      digest: `sha256:${digest}`,
      browser_download_url: releaseUrl(tag, name),
    });
  }
  return result;
}

function install(tag, facts) {
  const pkg = packageNames(tag.slice(1), facts.signedMac);
  const names = (...keys) =>
    keys.map((key) => '`' + pkg[key] + '`').join(' or ');
  const linux = facts.tested
    .map((id) => download.platformVersions[id])
    .join(' · ');
  return `## Install

Windows signing: ${facts.windows}

Tested Linux: ${facts.tested.join(', ')}

| Computer | Download | Install |
| --- | --- | --- |
| Mac with Apple silicon | ${names('macArm')} | Open the image and drag VisualSubForge to Applications. |
| Intel Mac | ${names('macIntel')} | Open the image and drag VisualSubForge to Applications. |
| Windows x64 | ${names('windowsSetup', 'windowsZip')} | Run the installer or extract the entire portable ZIP. |
| Ubuntu or Debian | ${names('linuxDeb', 'linuxArmDeb')} | Run \`sudo apt install ./filename.deb\` with the downloaded filename. |
| Linux, per-user install | ${names('linuxTar', 'linuxArmTar')} | Extract the archive and run \`./install.sh\` from its directory. |

${facts.signedMac ? 'Both Mac images are signed and notarized.' : 'These rehearsal images are unsigned.'} Windows may show a SmartScreen warning. Check downloads against \`SHA256SUMS\`.

Linux installation and runtime checks covered ${linux}.

Download \`VisualSubForge-${tag.slice(1)}-test-media.zip\` for the [tester guide](${repository}/blob/${tag}/docs/testing-v0.1.md).

Application and native source archives accompany each platform. For split archives, verify each part and concatenate them in numeric order before extracting.`;
}

async function complete(options, notes) {
  const { tag, downloads, evidence, release } = options;
  if (
    !/^v(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}(?:-beta\.[1-9]\d{0,4})?$/.test(
      tag,
    ) ||
    !downloads ||
    !evidence
  )
    throw new Error(
      'A complete release needs --tag vX.Y.Z or vX.Y.Z-beta.N, --downloads and --evidence.',
    );
  const facts = platforms(
    readJson(evidence),
    readJson('tests/release/linux-images.json'),
  );
  const checksums = readFileSync(join(downloads, 'SHA256SUMS'), 'utf8');
  const files = await assets(downloads, tag, checksums);
  const media = `VisualSubForge-${tag.slice(1)}-test-media.zip`;
  if (!files.some((asset) => asset.name === media))
    throw new Error(`Missing ${media}.`);
  const heading = [`# VisualSubForge ${tag.slice(1)}`];
  if (tag.includes('-beta.'))
    heading.push(
      `Beta for testing. Back up your projects and [settings](${repository}/blob/${tag}/docs/settings-shortcuts.md#testing-a-beta) before installing. The beta saves settings separately. Upgrading to stable or a newer beta series combines compatible changes and lets you review conflicts. [Report feedback](https://github.com/golgeek/visualsubforge/issues/new/choose).`,
    );
  const body = [...heading, notes, install(tag, facts)]
    .filter(Boolean)
    .join('\n\n');
  // Use the site's production parser before upload, then repeat against the
  // actual GitHub draft. A draft has no publication date until it is public.
  const actual = release
    ? readJson(release)
    : { tag_name: tag, body, assets: files, draft: true };
  if (
    actual.tag_name !== tag ||
    actual.body?.replaceAll('\r\n', '\n').trimEnd() !== body
  )
    throw new Error('Release tag or body differs from the generated draft.');
  // GitHub assigns a private untagged-… path even for an existing tag.
  // Validate that exact draft before projecting its future public links.
  const draftPrefix = `${repository}/releases/tag/`;
  const temporary =
    actual.draft === true && actual.html_url?.startsWith(draftPrefix)
      ? actual.html_url.slice(draftPrefix.length)
      : '';
  const downloadTag = /^untagged-[a-f0-9]+$/.test(temporary) ? temporary : tag;
  if (
    actual.assets.length !== files.length ||
    files.some((expected) => {
      const found = actual.assets.find((asset) => asset.name === expected.name);
      return (
        !found ||
        found.size !== expected.size ||
        found.digest !== expected.digest ||
        found.browser_download_url !== releaseUrl(downloadTag, expected.name)
      );
    })
  )
    throw new Error('Release assets differ from the verified downloads.');
  const website = materialize(
    {
      ...actual,
      assets: actual.assets.map((asset) => ({
        ...asset,
        browser_download_url: releaseUrl(tag, asset.name),
      })),
      published_at: actual.draft ? '1970-01-01T00:00:00Z' : actual.published_at,
    },
    checksums,
  );
  if (
    website.signedMac !== facts.signedMac ||
    website.windowsSigning !== 'unsigned' ||
    website.testedLinux.join() !== facts.tested.join()
  )
    throw new Error('Website platform labels disagree with package evidence.');
  return body;
}

if (import.meta.main) {
  const string = { type: 'string' };
  const { values } = parseArgs({
    options: {
      base: string,
      head: { ...string, default: 'HEAD' },
      review: { type: 'boolean' },
      tag: string,
      downloads: string,
      evidence: string,
      release: string,
    },
  });
  if (!values.base)
    throw new Error(
      'Provide --base with the previous published tag or PR base SHA.',
    );
  const notes = changelog(values.base, values.head, values.review);
  if (values.tag || values.downloads || values.evidence || values.release) {
    if (values.review)
      throw new Error('Release generation requires a full history audit.');
    console.log(await complete(values, notes));
  } else console.log(notes || 'No user-facing changes.');
}
