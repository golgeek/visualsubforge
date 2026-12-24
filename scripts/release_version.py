"""Check manifests or stamp a disposable checkout from an approved release tag."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile
import tomllib

ROOT = Path(__file__).resolve().parent.parent
DEVELOPMENT = "0.0.0"
MANIFESTS = ("Cargo.lock", "Cargo.toml", "package-lock.json", "package.json", "src-tauri/tauri.conf.json")
IDENTITY = "build/.vsf-release"


def tag_version(tag):
    # File/product version components in Windows resources are unsigned words.
    base, separator, serial = tag.partition("-beta.")
    if (not re.fullmatch(r"v(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}", base)
            or (separator and not re.fullmatch(r"[1-9][0-9]{0,4}", serial))
            or base == "v" + DEVELOPMENT or max(map(int, base[1:].split("."))) > 65535):
        raise ValueError(f"Expected a nonzero vX.Y.Z or vX.Y.Z-beta.N tag (N=1..99999) with components <= 65535, got {tag!r}")
    return tag[1:]


def is_beta(tag):
    return "-beta." in tag_version(tag)


def release_version(root=ROOT):
    workspace = tomllib.loads((root / 'Cargo.toml').read_text())
    return workspace['workspace']['package']['version']


def source_inventory_reference(version, target):
    prefix = f"VisualSubForge_{version}_{target}"
    return (f"See {prefix}_native-sources.tar.gz, {prefix}_application-sources.tar.gz "
            "and docs/dependency-review.md.")


def check(root=ROOT):
    version = release_version(root)
    package = json.loads((root / 'package.json').read_text())
    lock = json.loads((root / 'package-lock.json').read_text())
    tauri = json.loads((root / 'src-tauri/tauri.conf.json').read_text())
    copies = {'package.json': package['version'], 'package-lock.json': lock['version'],
              'npm root package': lock['packages']['']['version'], 'tauri.conf.json': tauri['version']}
    for entry in tomllib.loads((root / 'Cargo.lock').read_text())['package']:
        if 'source' not in entry:
            copies[entry['name']] = entry['version']
    for name, value in copies.items():
        if value != version:
            raise ValueError(f'{name} has version {value}, expected {version}')
    return version


def replace_version(name, data, original, version):
    """Edit only root fields and local Cargo packages. Never resolve dependencies."""
    text = data.decode()
    if name == "Cargo.lock":
        parts = text.split("[[package]]")
        packages = tomllib.loads(text)["package"]
        for index, package in enumerate(packages, 1):
            if "source" not in package:
                if package["version"] != original:
                    raise ValueError("Unexpected local package version")
                parts[index] = parts[index].replace(f'version = "{original}"', f'version = "{version}"', 1)
        return "[[package]]".join(parts).encode()
    if name == "Cargo.toml":
        return text.replace(f'version = "{original}"', f'version = "{version}"', 1).encode()
    count = 2 if name == "package-lock.json" else 1
    return text.replace(f'"version": "{original}"', f'"version": "{version}"', count).encode()


def git(root, *args):
    return subprocess.check_output(["git", *args], cwd=root)


def git_blob(data):
    # Compare against an immutable Git tree without writing any objects.
    return hashlib.sha1(f"blob {len(data)}\0".encode() + data, usedforsecurity=False).hexdigest()


def expected_inputs(commit, version, root):
    if not re.fullmatch("[0-9a-f]{40}", commit) or git(root, "rev-parse", "HEAD").decode().strip() != commit:
        raise ValueError("Expected the approved commit at HEAD")
    if version != DEVELOPMENT:
        tag_version("v" + version)
    files = {}
    for name in MANIFESTS:
        original = git(root, "show", f"{commit}:{name}")
        files[name] = replace_version(name, original, DEVELOPMENT, version)
        if (files[name] == original) != (version == DEVELOPMENT):
            raise ValueError(f"Expected development template for {name}")
    if version != DEVELOPMENT:
        blobs = "".join(f"{git_blob(data)} {name}\n" for name, data in files.items())
        files[IDENTITY] = f"{version}\n{commit}\n{blobs}".encode()
    return files


def expected_inventory(commit, version, root=ROOT):
    files = expected_inputs(commit, version, root)
    hashes = {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}
    return {"commit": commit, "version": version,
            "tracked_changes": list(MANIFESTS) if version != DEVELOPMENT else [],
            "lockfiles": {name: hashes[name] for name in ("Cargo.lock", "package-lock.json")},
            "manifest_sha256": hashes}


def verify_inventory(inventory, commit, version, root=ROOT):
    expected = expected_inventory(commit, version, root)
    if inventory.get("status") != "captured" or any(inventory.get(k) != v for k, v in expected.items()):
        raise ValueError("Application inventory differs from the approved version and commit")


def source_inventory(root=ROOT):
    """Check actual compiler inputs, including extra edits inside an approved path."""
    commit = git(root, "rev-parse", "HEAD").decode().strip()
    version = check(root)
    expected = expected_inventory(commit, version, root)
    changed = git(root, "diff", "--name-only", "-z", "HEAD").decode().split("\0")[:-1]
    if sorted(changed) != expected["tracked_changes"]:
        raise ValueError("Unexpected tracked changes in the package checkout")
    for name, digest in expected["manifest_sha256"].items():
        if (root / name).is_symlink() or hashlib.sha256((root / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f"Unexpected edits inside {name}")
    return expected


def project_tree(inventory, root):
    commit = inventory["commit"]
    tree = {}
    for entry in git(root, "ls-tree", "-r", "-z", commit).split(b"\0")[:-1]:
        meta, name = entry.split(b"\t", 1)
        mode, kind, oid = meta.decode().split()
        if kind != "blob" or mode not in ("100644", "100755"):
            raise ValueError("Unsupported application source entry")
        tree["source/" + name.decode()] = (int(mode[-3:], 8), oid)
    for name, data in expected_inputs(commit, inventory["version"], root).items():
        tree["source/" + name] = (0o644, git_blob(data))
    return tree


def archive_project(destination, inventory, root=ROOT):
    """Use Git permissions on every host and omit timestamps, owner and local paths."""
    with destination.open("xb") as file, gzip.GzipFile(filename="", fileobj=file, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as archive:
            for name, (mode, expected) in sorted(project_tree(inventory, root).items()):
                path = root / name.removeprefix("source/")
                data = path.read_bytes()
                if path.is_symlink() or git_blob(data) != expected:
                    raise ValueError(f"Unexpected application source: {name}")
                member = tarfile.TarInfo(name)
                member.mode = mode
                member.size = len(data)
                archive.addfile(member, io.BytesIO(data))


def verify_project_source(fileobj, inventory, root=ROOT):
    """Compare every member to Git or to the exact reconstructed version inputs."""
    verify_inventory(inventory, inventory["commit"], inventory["version"], root)
    tree = project_tree(inventory, root)
    with tarfile.open(fileobj=fileobj, mode="r|gz") as source:
        for member in source:
            if (not member.isfile() or member.name not in tree or member.size > 64 * 1024 * 1024
                    or (member.mode, git_blob(source.extractfile(member).read())) != tree.pop(member.name)):
                raise ValueError(f"Unexpected application source: {member.name}")
    if tree:
        raise ValueError(f"Missing application source: {next(iter(tree))}")


def stamp(tag, commit, root=ROOT):
    version = tag_version(tag)
    files = expected_inputs(commit, version, root)
    # A rehearsal may use a prospective tag. If present, peel annotated tags.
    if git(root, "tag", "--list", tag) and git(root, "rev-parse", f"refs/tags/{tag}^{{commit}}").decode().strip() != commit:
        raise ValueError("Local tag points to a different commit")
    if check(root) != DEVELOPMENT or git(root, "status", "--porcelain") or (root / IDENTITY).exists():
        raise ValueError("Stamp requires a clean, disposable development checkout")
    for name, data in files.items():
        (root / name).write_bytes(data)
    return source_inventory(root)["version"]


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group()
    action.add_argument("--stamp", metavar="TAG", help="stamp an isolated checkout at --commit")
    action.add_argument("--tag", help="validate a tag without editing the checkout")
    parser.add_argument("--commit", help="full approved commit SHA")
    args = parser.parse_args()
    if (args.commit is None) != (args.stamp is None):
        parser.error("--stamp and --commit must be supplied together")
    if args.stamp is not None:
        print(stamp(args.stamp, args.commit))
    elif args.tag is not None:
        print(tag_version(args.tag))
    else:
        print(check())
