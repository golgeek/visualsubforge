"""Preserve sources and notices selected by the actual bundled Homebrew kegs.

Installed formulae, receipts and SBOMs are evidence. Today's formula cannot
replace an older build recipe; missing local patches require an exact historical
recipe match (apart from the bottle metadata Homebrew omits from installed copies).
"""
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import ssl
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

from native_evidence import digest
from source_archive import archive_source
from source_notices import is_notice, source_notices

ROOT = Path(__file__).resolve().parent.parent

# HarfBuzz's Homebrew test downloads this raw font, not an archive. Retain the
# exact fixture with the source evidence; unknown non-archive resources still
# require review. The URL is pinned to an upstream commit and fetch checks bytes.
HARFBUZZ_TEST_FONT = {
    'url': 'https://github.com/harfbuzz/harfbuzz/raw/fc0daafab0336b847ac14682e581a8838f36a0bf/'
           'test/shaping/fonts/sha1sum/270b89df543a7e48e206a2d830c0e10e5265c630.ttf',
    'checksum': '9535d35dab9e002963eef56757c46881f6b3d3b27db24eefcc80929781856c77',
}


# Declared :test by the dav1d formula. Homebrew opens this raw AV1 clip only
# after installation. It is neither implementation source nor a VSF fixture.
DAV1D_TEST_MEDIA = {
    'name': 'homebrew-00000000.ivf',
    'url': 'https://code.videolan.org/videolan/dav1d-test-data/raw/1.1.0/8-bit/data/00000000.ivf',
    'checksum': '52b4351f9bc8a876c8f3c9afc403d9e90f319c1882bfe44667d41c8c6f5486f3',
}


def without_bottle_metadata(text):
    return re.sub(r'\n  bottle do\n.*?^  end\n', '', text, flags=re.M | re.S)


def fetch(url, path, checksum=None):
    if path.exists():
        raise ValueError(f'Refusing to replace source evidence: {path}')
    # A regional mirror can keep returning the same error. Only use
    # alternate archives for source bytes pinned by the Homebrew recipe.
    sources = [url] * 3
    if checksum and re.fullmatch(r'[0-9a-f]{64}', checksum) and url.startswith('https://ftpmirror.gnu.org/'):
        # Recipes use both /gettext/... and /gnu/gettext/... on ftpmirror.
        relative = url.removeprefix('https://ftpmirror.gnu.org/').removeprefix('gnu/')
        if re.fullmatch(r'[A-Za-z0-9._+/-]+', relative) and not {'', '.', '..'}.intersection(relative.split('/')):
            sources[1] = 'https://ftp.gnu.org/gnu/' + relative
            sources[2] = 'https://mirrors.kernel.org/gnu/' + relative
    stream = path.open('xb')
    try:
        with stream:
            for attempt, source in enumerate(sources):
                try:
                    with urllib.request.urlopen(source, timeout=120) as response:
                        shutil.copyfileobj(response, stream)
                    break
                except (urllib.error.URLError, ConnectionError, TimeoutError,
                        http.client.IncompleteRead) as error:
                    reason = error.reason if isinstance(error, urllib.error.URLError) else error
                    transient = isinstance(reason, (ConnectionError, TimeoutError, http.client.IncompleteRead))
                    if isinstance(reason, ssl.SSLCertVerificationError):
                        transient = urllib.parse.urlsplit(source).hostname == 'ftpmirror.gnu.org'
                    if isinstance(error, urllib.error.HTTPError):
                        transient = error.code in (429, 500, 502, 503, 504)
                        error.close()
                    if not transient or attempt == 2:
                        raise RuntimeError(f'Homebrew source download failed: {source}: {error}') from error
                    stream.seek(0)
                    stream.truncate()
                    print(f'Retrying Homebrew source download: {source} ({error})', flush=True)
                    time.sleep(30 * 2**attempt)
    except Exception:
        path.unlink()
        raise
    actual = digest(path)
    if checksum and actual != checksum:
        raise ValueError(f'Homebrew source checksum mismatch: {source}')
    record = {'url': url, 'file': path.name, 'sha256': actual}
    if source != url:
        record['download_url'] = source
    return record


def matching_recipe(formula, directory):
    """Search only public Homebrew core history; never use a moving patch URL."""
    name = formula.stem
    original = formula.read_text()
    # Use Homebrew's current repository layout only to locate history. The
    # installed recipe below still has to match that historical commit exactly.
    info = json.loads(subprocess.check_output(['brew', 'info', '--json=v2', name], text=True))
    records = info['formulae']
    if len(records) != 1 or records[0]['name'] != name or records[0]['tap'] != 'homebrew/core':
        raise ValueError(f'Unexpected Homebrew core formula metadata: {name}')
    relative = records[0]['ruby_source_path']
    path = PurePosixPath(relative)
    if (not path.parts or path.is_absolute() or '..' in path.parts
            or path.parts[0] != 'Formula' or path.name != f'{name}.rb'):
        raise ValueError(f'Unsafe Homebrew formula source path: {relative}')
    candidates = []
    for page in [1, 2]:
        api = 'repos/Homebrew/homebrew-core/commits?' + urllib.parse.urlencode({
            'path': relative, 'per_page': 100, 'page': page})
        commits = json.loads(subprocess.check_output(['gh', 'api', api], text=True))
        for commit in commits:
            sha = commit['sha']
            url = f'https://raw.githubusercontent.com/Homebrew/homebrew-core/{sha}/{relative}'
            with urllib.request.urlopen(url, timeout=60) as response:
                contents = response.read()
            candidates.append(sha)
            if without_bottle_metadata(contents.decode()) == without_bottle_metadata(original):
                path = directory / 'upstream-formula.rb'
                path.write_bytes(contents)
                return {'commit': sha, 'path': relative, 'url': url, 'sha256': digest(path),
                        'comparison': 'Exact recipe text apart from bottle metadata'}
        if len(commits) < 100:
            break
    raise ValueError(f'No matching historical formula for {name} in {len(candidates)} revisions')


def capture_resource(resource, destination, *, formula_name=None):
    if (formula_name == 'dav1d' and resource.get('test_only') is True
            and all(resource.get(key) == value for key, value in DAV1D_TEST_MEDIA.items())):
        return {'kind': 'Homebrew post-install test media, excluded from VSF sources and fixtures',
                'url': resource['url'], 'declared_sha256': resource['checksum'], 'notices': []}
    destination.mkdir(parents=True, exist_ok=False)
    url, checksum = resource['url'], resource['checksum']
    if checksum:
        if not re.fullmatch(r'[0-9a-f]{64}', checksum):
            raise ValueError(f'Unreviewed source checksum: {resource}')
        filename = Path(urllib.parse.urlparse(url).path).name
        archive = destination / filename
        record = fetch(url, archive, checksum)
    else:
        commit = resource.get('specs', {}).get('revision')
        if not commit or not re.fullmatch(r'[0-9a-f]{40}', commit):
            raise ValueError(f'Source has no checksum or exact Git revision: {resource}')
        with tempfile.TemporaryDirectory() as temporary:
            checkout = Path(temporary) / 'source'
            subprocess.run(['git', 'init', '-q', checkout], check=True)
            subprocess.run(['git', '-C', checkout, 'remote', 'add', 'origin', url], check=True)
            subprocess.run(['git', '-C', checkout, 'fetch', '--depth=1', 'origin', commit], check=True)
            subprocess.run(['git', '-C', checkout, 'checkout', '--detach', 'FETCH_HEAD'], check=True)
            actual = subprocess.check_output(['git', '-C', checkout, 'rev-parse', 'HEAD'], text=True).strip()
            if actual != commit:
                raise ValueError(f'Source checkout mismatch: {actual} != {commit}')
            subprocess.run(['git', '-C', checkout, 'submodule', 'update', '--init', '--recursive', '--depth=1'], check=True)
            archive = destination / 'source.tar.gz'
            archive_source(checkout, archive)
        record = {'url': url, 'commit': commit, 'file': archive.name, 'sha256': digest(archive)}
    if (resource.get('name') == 'homebrew-test-ttf'
            and url == HARFBUZZ_TEST_FONT['url'] and checksum == HARFBUZZ_TEST_FONT['checksum']):
        record['kind'] = 'Reviewed non-archive HarfBuzz test font'
        record['notices'] = []
    else:
        record['notices'] = source_notices(archive, destination / 'notices')
    return record


def verify_source_identity(formula, sbom):
    """Require the installed bottle's source identity to agree with its recipe."""
    # Homebrew SBOM.spdx_id now hex-escapes punctuation (including dots).
    # Older installed bottles retain the literal identifier. Accept either,
    # but still require exactly one source and its exact recipe URL/checksum.
    literal = f'Archive-{formula["name"]}-src'
    escaped = re.sub(r'[^a-zA-Z0-9-]', lambda match: '.' + match[0].encode().hex() + '.', literal)
    identifiers = {f'SPDXRef-{literal}', f'SPDXRef-{escaped}'}
    sources = [package for package in sbom['packages']
               if package['SPDXID'] in identifiers]
    if len(sources) != 1:
        raise ValueError(f'Missing or ambiguous Homebrew source identity: {formula["name"]}')
    source = sources[0]
    expected = formula['stable']
    checksums = [item['checksumValue'] for item in source['checksums'] if item['algorithm'] == 'SHA256']
    if source['downloadLocation'] != expected['url'] or checksums != [expected['checksum']]:
        raise ValueError(f'Installed SBOM and formula source differ: {formula["name"]}')


def verify_legacy_receipt(formula, receipt):
    """Older core bottles predate SBOMs; require their stable installation receipt.

    This check supplements an exact historical recipe match, not an invented SBOM
    or a claim that the original bottle's publisher signature was verified.
    """
    source = receipt.get('source', {})
    if (source.get('tap') != 'homebrew/core' or source.get('spec') != 'stable'
            or source.get('versions', {}).get('stable') != formula['stable_version']
            or receipt.get('poured_from_bottle') is not True):
        raise ValueError(f'Unverified legacy Homebrew receipt: {formula["name"]}')


def collect(records, cellar, output):
    cellar = cellar.resolve(strict=True)
    output.mkdir(parents=True, exist_ok=False)
    groups = {}
    for item in records:
        source = Path(item['source']).resolve(strict=True)
        if not source.is_relative_to(cellar):
            continue  # VSF/mpv/ANGLE sources have their own captures.
        if digest(source) != item['source_sha256']:
            raise ValueError(f'Native input changed before inventory: {source}')
        relative = source.relative_to(cellar)
        name, version = relative.parts[:2]
        if name == 'ffmpeg' or name.startswith('ffmpeg@'):
            raise ValueError(f'Homebrew FFmpeg is outside the macOS runtime inventory: {source}')
        group = groups.setdefault((name, version), {'keg': cellar / name / version, 'files': []})
        group['files'].append({'bundled_path': item.get('file'), 'used_by': item.get('used_by'),
                               'keg_path': Path(*relative.parts[2:]).as_posix(),
                               'source_sha256': item['source_sha256']})
    if not groups:
        raise ValueError('No Homebrew native inputs found in the package')
    formula_paths = [group['keg'] / '.brew' / (name + '.rb') for (name, _), group in groups.items()]
    env = dict(os.environ, HOMEBREW_NO_AUTO_UPDATE='1', HOMEBREW_DEVELOPER='1')
    formulae = json.loads(subprocess.check_output(['brew', 'ruby', ROOT / 'scripts/homebrew-sources.rb',
                                                  *formula_paths], env=env, text=True))
    inventory = {'schema': 1, 'packages': [], 'scope': 'Installed Homebrew inputs; custom and OS runtimes are separate'}
    try:
        for ((name, version), group), formula in zip(groups.items(), formulae, strict=True):
            if formula['name'] != name or formula['version'] != version:
                raise ValueError(f'Installed formula does not identify the bundled keg: {name} {version}')
            print(f'Capture Homebrew source: {name} {version}', flush=True)
            directory = output / f'{name}-{version}'
            directory.mkdir()
            keg = group['keg']
            original = keg / '.brew' / (name + '.rb')
            shutil.copy2(original, directory / 'installed-formula.rb')
            shutil.copy2(keg / 'INSTALL_RECEIPT.json', directory / 'INSTALL_RECEIPT.json')
            revision = None
            if (keg / 'sbom.spdx.json').exists():
                shutil.copy2(keg / 'sbom.spdx.json', directory / 'sbom.spdx.json')
                verify_source_identity(formula, json.loads((keg / 'sbom.spdx.json').read_text()))
                provenance = 'Installed SBOM source URL/checksum agrees with installed recipe'
            else:
                verify_legacy_receipt(formula, json.loads((keg / 'INSTALL_RECEIPT.json').read_text()))
                revision = matching_recipe(original, directory)
                provenance = ('Legacy bottle without SBOM: installed stable receipt and exact historical '
                              'recipe match; source checksum/revision comes from that recipe')
            record = {'name': name, 'version': version, 'license': formula['license'], 'files': group['files'],
                      'formula_sha256': digest(original), 'source': capture_resource(formula['stable'], directory / 'source'),
                      'provenance': provenance, 'resources': [], 'patches': []}
            # Retain ancillary sources even when used only during the build.
            for index, resource in enumerate(formula['resources']):
                record['resources'].append({'name': resource['name'],
                    **capture_resource(resource, directory / f'resource-{index}', formula_name=name)})
            for index, patch in enumerate(formula['patches']):
                patch_path = directory / f'patch-{index}.diff'
                captured = {key: value for key, value in patch.items() if key != 'contents'}
                if 'contents' in patch:
                    patch_path.write_text(patch['contents'])
                elif 'file' in patch:
                    relative = Path(patch['file'])
                    if relative.is_absolute() or '..' in relative.parts:
                        raise ValueError(f'Unsafe local formula patch: {relative}')
                    if revision is None:
                        revision = matching_recipe(original, directory)
                    url = f'https://raw.githubusercontent.com/Homebrew/homebrew-core/{revision["commit"]}/{relative.as_posix()}'
                    captured.update(fetch(url, patch_path))
                else:
                    if not re.fullmatch(r'[0-9a-f]{64}', patch['checksum']):
                        raise ValueError(f'External patch has no checksum: {patch}')
                    captured.update(fetch(patch['url'], patch_path, patch['checksum']))
                captured.update(file=patch_path.name, sha256=digest(patch_path))
                record['patches'].append(captured)
            record['historical_recipe'] = revision
            # Top-level or packaged notices supplement those read from sources.
            notices = directory / 'installed-notices'
            notice_files = [path for path in keg.rglob('*') if path.is_file() and not path.is_symlink()
                            and is_notice(path.relative_to(keg).as_posix())]
            for path in notice_files:
                target = notices / path.relative_to(keg)
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, target)
            if not record['source']['notices'] and not notice_files:
                raise ValueError(f'No license notices found for {name}')
            record['evidence_files_sha256'] = {p.relative_to(directory).as_posix(): digest(p)
                                               for p in sorted(directory.rglob('*')) if p.is_file()}
            inventory['packages'].append(record)
        inventory['status'] = 'captured'
    finally:
        (output / 'homebrew-inventory.json').write_text(json.dumps(inventory, indent=2) + '\n')
    (output / 'SHA256SUMS').write_text(''.join(f'{digest(path)}  {path.relative_to(output).as_posix()}\n'
        for path in sorted(output.rglob('*')) if path.is_file()))
    return inventory
