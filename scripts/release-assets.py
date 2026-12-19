"""Verify package manifests and assemble the downloadable assets for one release."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import zipfile

import release_version

# GitHub requires each asset to be smaller than 2 GiB.
PART_SIZE = 1900 * 1024 * 1024
APPLICATION = 'application-sources.tar.gz'
SOURCES = ('native-sources.tar.gz', APPLICATION)
INVENTORY = 'application-inventory.json'
PROJECT = 'visualsubforge-source.tar.gz'


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def checksums(text):
    hashes = {}
    for line in text.splitlines():
        expected, raw = line.split(None, 1)
        name = raw.removeprefix('*').removeprefix('./')
        if (not re.fullmatch('[0-9a-fA-F]{64}', expected) or '\\' in name or Path(name).drive or
                any(part in ('', '.', '..') for part in name.split('/')) or name in hashes):
            raise ValueError(f'Invalid checksum entry: {name}')
        hashes[name] = expected.lower()
    if not hashes:
        raise ValueError('Empty checksum manifest')
    return hashes


def verified(directory, required=None):
    hashes = checksums((directory / 'SHA256SUMS').read_text(encoding='utf-8-sig'))
    if required is not None and hashes.keys() != required:
        raise ValueError(f'Unexpected manifest for {directory.name}: {sorted(hashes.keys() ^ required)}')
    files = {}
    for name, expected in hashes.items():
        path = directory / name
        if (path.resolve(strict=True) != directory.resolve() / name or not path.is_file()
                or not path.stat().st_size or digest(path) != expected):
            raise ValueError(f'Invalid checksum entry in {directory.name}: {name}')
        files[name] = path
    return files


def members(path, names):
    """Stream past large dependency archives. Never extract or follow archive links."""
    result = {}

    def capture(name, size, stream):
        with stream:
            if name in result or not 0 < size <= 128 * 1024 * 1024:
                raise ValueError(f'Invalid receipt member in {path.name}: {name}')
            result[name] = stream.read()

    if path.suffix == '.zip':
        with zipfile.ZipFile(path) as archive:
            for entry in archive.infolist():
                name = entry.filename.replace('\\', '/')
                if name in names:
                    capture(name, entry.file_size, archive.open(entry))
    else:
        with tarfile.open(path, 'r|gz', bufsize=1024 * 1024) as archive:
            for entry in archive:
                name = entry.name.removeprefix('./')
                if name in names:
                    if not entry.isfile():
                        raise ValueError(f'Expected a regular file in {path.name}: {name}')
                    capture(name, entry.size, archive.extractfile(entry))
    if result.keys() != names:
        raise ValueError(f'Missing receipt in {path.name}: {sorted(names - result.keys())}')
    return result


def verify_platform(source, package, directory, target, arch, version, commit):
    inputs = members(source, {INVENTORY, PROJECT, 'SHA256SUMS'})
    hashes = checksums(inputs['SHA256SUMS'].decode('utf-8-sig'))
    for name in (INVENTORY, PROJECT):
        if hashlib.sha256(inputs[name]).hexdigest() != hashes.get(name):
            raise ValueError(f'Source checksum mismatch for {target}: {name}')
    inventory = json.loads(inputs[INVENTORY])
    release_version.verify_inventory(inventory, commit, version)
    if (inventory['schema'] != 1 or inventory['rust']['target'] != target
            or inventory['rust_runtime']['target'] != target
            or inventory['project_source_sha256'] != hashes[PROJECT]):
        raise ValueError(f'Invalid application source receipt for {target}')
    workspace = [p for p in inventory['rust']['packages'] if 'workspace_manifest' in p]
    if (not {'vsf-cli', 'visualsubforge'} <= {p['name'] for p in workspace}
            or any(p['version'] != version for p in workspace)):
        raise ValueError(f'Unexpected workspace package versions for {target}')
    release_version.verify_project_source(io.BytesIO(inputs[PROJECT]), inventory)

    # Bind the source receipt to the bytes shipped inside the corresponding app.
    docs = members(package, {directory + INVENTORY, directory + 'native-runtime.json'})
    runtime = json.loads(docs[directory + 'native-runtime.json'])
    if (runtime['schema'] != 1 or runtime['version'] != version or runtime['architecture'] != arch
            or ('-apple-' not in target and runtime['commit'] != commit)
            or runtime['application_inventory_sha256'] != hashes[INVENTORY]
            or docs[directory + INVENTORY] != inputs[INVENTORY]):
        raise ValueError(f'Packaged runtime or inventory mismatch for {package.name}')


def collect(inputs, output, signed, tag=None, commit=None):
    if (tag is None) != (commit is None):
        raise ValueError('--tag and --commit must be supplied together')
    version = release_version.tag_version(tag) if tag is not None else release_version.check()
    prefix = f'VisualSubForge_{version}_'
    setup = prefix + 'x64-setup.exe'
    portable = prefix + 'x64_windows.zip'
    windows = verified(inputs / 'windows-preview-x64',
                       {setup, portable, 'installer-receipt.json', *SOURCES} if tag else None)
    if tag:
        receipt = json.loads(windows['installer-receipt.json'].read_bytes())
        if (receipt['status'] != 'passed' or receipt['installer'] != setup
                or receipt['installer_sha256'] != digest(windows[setup])):
            raise ValueError('Windows installer differs from its receipt')
        verify_platform(windows[APPLICATION], windows[portable], 'VisualSubForge/',
                        'x86_64-pc-windows-msvc', 'x86_64', version, commit)
    assets = [windows[setup], windows[portable]]
    inventories = {'windows-x64': windows}
    for deb_arch, arch in [('amd64', 'x86_64'), ('arm64', 'aarch64')]:
        deb = prefix + deb_arch + '.deb'
        portable = prefix + arch + '_linux.tar.gz'
        linux = verified(inputs / f'linux-preview-{deb_arch}', {deb, portable, *SOURCES} if tag else None)
        if tag:
            directory = portable.removesuffix('.tar.gz') + '/share/doc/visualsubforge/'
            verify_platform(linux[APPLICATION], linux[portable], directory,
                            arch + '-unknown-linux-gnu', deb_arch, version, commit)
        inventories[f'linux-{deb_arch}'] = linux
        assets.extend([linux[deb], linux[portable]])
    for arch in ['aarch64', 'x86_64']:
        base = prefix + arch + '_macos'
        portable = base + '-unsigned.zip'
        image = base + '-unsigned.dmg'
        unsigned = verified(inputs / f'macos-unsigned-{arch}',
                            {portable, image, 'macos-player-init', *SOURCES} if tag else None)
        if tag:
            verify_platform(unsigned[APPLICATION], unsigned[portable], 'VisualSubForge.app/Contents/Resources/',
                            arch + '-apple-darwin', 'arm64' if arch == 'aarch64' else arch, version, commit)
        inventories[f'macos-{arch}'] = unsigned
        if signed:
            image = base + '.dmg'
            mac = verified(inputs / f'macos-notarized-{arch}', {image})
            assets.append(mac[image])
        else:
            assets.append(unsigned[image])
    fixtures = inputs / 'preview-acceptance-fixtures'
    files = verified(fixtures)
    if tag:
        provenance = json.loads(files['provenance.json'].read_bytes())
        if provenance['commit'] != commit or provenance['tracked_checkout_dirty'] is not False:
            raise ValueError('Test media differs from the approved checkout')

    output.mkdir(parents=True, exist_ok=False)
    for source in assets:
        source.rename(output / source.name)
    for target, inventory in inventories.items():
        for name in SOURCES:
            path = inventory[name]
            dest = output / f'VisualSubForge_{version}_{target}_{name}'
            if path.stat().st_size <= PART_SIZE:
                path.rename(dest)
                continue
            # Only source archives can be split. Hashes cover the actual parts.
            with path.open('rb') as stream:
                for index in range((path.stat().st_size + PART_SIZE - 1) // PART_SIZE):
                    with dest.with_name(f'{dest.name}.part{index + 1:03}').open('xb') as part:
                        remaining = PART_SIZE
                        while remaining and (chunk := stream.read(min(remaining, 1024 * 1024))):
                            part.write(chunk)
                            remaining -= len(chunk)
            path.unlink()
    with zipfile.ZipFile(output / f'VisualSubForge-{version}-test-media.zip', 'x',
                         compression=zipfile.ZIP_DEFLATED) as archive:
        for name in ['SHA256SUMS', *sorted(files)]:
            archive.write(fixtures / name, name)
    manifest = []
    for path in sorted(output.iterdir()):
        if not re.fullmatch(r'[A-Za-z0-9_.+-]+', path.name) or not 0 < path.stat().st_size < 2**31:
            raise ValueError(f'Invalid release asset: {path.name}')
        manifest.append(f'{digest(path)}  {path.name}\n')
        print(f'{path.stat().st_size:12d}  {manifest[-1]}', end='')
    (output / 'SHA256SUMS').write_text(''.join(manifest))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--signed', action='store_true')
    parser.add_argument('--tag', help='verify all package and source receipts for this release tag')
    parser.add_argument('--commit', help='approved commit at HEAD, required with --tag')
    args = parser.parse_args()
    collect(args.inputs, args.output, args.signed, args.tag, args.commit)
