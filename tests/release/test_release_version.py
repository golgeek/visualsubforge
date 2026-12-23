"""Offline release stamp, signing and Cargo invalidation controls."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import release_version as versions
from macos_signing_input import verify_sources

SPEC = importlib.util.spec_from_file_location("packaged_cli", ROOT / "tests/release/packaged-cli.py")
PACKAGED = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGED)


def git(root, *args):
    return versions.git(root, *args).decode().strip()


class ReleaseVersion(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = root = Path(temporary.name) / "checkout"
        root.mkdir()
        git(root, "init", "-q", "-b", "main")
        git(root, "config", "user.name", "Fixture")
        git(root, "config", "user.email", "test@example.invalid")
        git(root, "config", "core.autocrlf", "false")
        (root / "build").mkdir()
        (root / "src-tauri").mkdir()
        (root / "README.md").write_bytes(b"fixture\n")
        (root / ".gitignore").write_bytes(b"/build/.vsf-release\n")
        template = versions.check()
        for name in versions.MANIFESTS:
            data = (ROOT / name).read_bytes()
            (root / name).write_bytes(versions.replace_version(name, data, template, "0.0.0"))
        self.commit = self.save()

    def save(self):
        git(self.root, "add", ".")
        git(self.root, "commit", "-qm", "fixture")
        return git(self.root, "rev-parse", "HEAD")

    def test_packaged_cli_and_mac_metadata_must_match_the_runtime(self):
        for location in ("Contents/Resources", "share/doc/visualsubforge", "."):
            bundle = self.root / ("app-" + location.split("/")[0])
            resources = bundle / location
            resources.mkdir(parents=True)
            receipt = resources / "native-runtime.json"
            receipt.write_text(json.dumps({"version": "0.2.0"}))
            if location.startswith("Contents"):
                info = bundle / "Contents/Info.plist"
                info.write_bytes(plistlib.dumps({"CFBundleVersion": "0.1.1"}))
                with self.assertRaisesRegex(ValueError, "metadata"):
                    PACKAGED.check_version(bundle, "vsf 0.2.0")
                info.write_bytes(plistlib.dumps({"CFBundleVersion": "0.2.0", "CFBundleShortVersionString": "0.2.0",
                                                 "VSFReleaseVersion": "0.2.0"}))
            self.assertEqual(PACKAGED.check_version(bundle, "vsf 0.2.0"), "0.2.0")
            for cli in ("vsf 0.1.1", "vsf Development · source archive"):
                with self.assertRaisesRegex(ValueError, "disagrees"):
                    PACKAGED.check_version(bundle, cli)

    def test_beta_stamp_and_platform_identity(self):
        version = "0.3.2-beta.10"
        versions.stamp("v" + version, self.commit, self.root)
        self.assertEqual(versions.check(self.root), version)
        self.assertEqual(versions.source_inventory(self.root)["version"], version)
        bundle = self.root / "beta.app"
        resources = bundle / "Contents/Resources"
        resources.mkdir(parents=True)
        (resources / "native-runtime.json").write_text(json.dumps({"version": version}))
        info = bundle / "Contents/Info.plist"
        fields = dict(CFBundleVersion="0.3.2", CFBundleShortVersionString="0.3.2", VSFReleaseVersion=version)
        info.write_bytes(plistlib.dumps(fields))
        self.assertEqual(PACKAGED.check_version(bundle, "vsf " + version), version)
        info.write_bytes(plistlib.dumps(dict(fields, VSFReleaseVersion="0.3.2")))
        with self.assertRaises(ValueError):
            PACKAGED.check_version(bundle, "vsf " + version)

    def test_strict_tags_and_clean_approved_checkout(self):
        for tag in ("v0.0.0-beta.1", "v1.0.0-beta", "v1.0.0-beta.0", "v1.0.0-beta.01",
                    "v1.0.0-beta.100000", "v1.0.0-beta.1+build", "v0.0.0", "v65536.0.0", "v0.2.0-rc1", "v00.2.0", "v0.2", "0.2.0", "v1.0.0\n"):
            with self.subTest(tag=tag), self.assertRaises(ValueError):
                versions.tag_version(tag)
        with self.assertRaises(ValueError):
            versions.stamp("v0.2.0", "a" * 40, self.root)
        (self.root / "README.md").write_text("extra change")
        with self.assertRaises(ValueError):
            versions.stamp("v0.2.0", self.commit, self.root)
        self.assertEqual(versions.check(self.root), "0.0.0")
        git(self.root, "tag", "v0.2.0")
        other = self.save()
        with self.assertRaisesRegex(ValueError, "different commit"):
            versions.stamp("v0.2.0", other, self.root)

    def test_stamp_preserves_dependency_locks_and_rejects_extra_edits(self):
        root = self.root
        before = {name: (root / name).read_bytes() for name in versions.MANIFESTS}
        self.assertEqual(versions.source_inventory(root)["tracked_changes"], [])
        versions.stamp("v0.2.0", self.commit, root)
        self.assertEqual(versions.check(root), "0.2.0")
        for name in versions.MANIFESTS:
            data = (root / name).read_bytes()
            self.assertEqual(versions.replace_version(name, data, "0.2.0", "0.0.0"), before[name])
            if name == "Cargo.lock":
                def external(content):
                    return [p for p in tomllib.loads(content.decode())["package"] if "source" in p]
                self.assertEqual(external(data), external(before[name]))
            (root / name).write_bytes(data + b"\n")
            with self.subTest(name=name), self.assertRaises(ValueError):
                versions.source_inventory(root)
            (root / name).write_bytes(data)
        (root / "README.md").write_text("extra change")
        with self.assertRaises(ValueError):
            versions.source_inventory(root)

    def test_signing_reconstructs_source_bytes_and_checks_nested_archive(self):
        root = self.root
        versions.stamp("v0.2.0", self.commit, root)
        inventory = dict(versions.source_inventory(root), status="captured")
        project = root.parent / "visualsubforge-source.tar.gz"
        versions.archive_project(project, inventory, root)
        copied = root.parent / "copy.gz"
        versions.archive_project(copied, inventory, root)
        self.assertEqual(project.read_bytes(), copied.read_bytes())
        artifact = root.parent / "artifact.zip"

        def verify(data, supplied):
            outer = io.BytesIO()
            with tarfile.open(fileobj=outer, mode="w:gz") as sources:
                info = tarfile.TarInfo("./" + project.name)
                info.size = len(data)
                sources.addfile(info, io.BytesIO(data))
            with zipfile.ZipFile(artifact, "w") as archive:
                archive.writestr("application-sources.tar.gz", outer.getvalue())
            receipt = dict(supplied, project_source_sha256=hashlib.sha256(data).hexdigest())
            verify_sources(artifact, receipt, self.commit, "0.2.0", root)

        verify(project.read_bytes(), inventory)
        for override in ({"tracked_changes": []}, {"commit": "f" * 40}, {"version": "0.3.0"},
                         {"manifest_sha256": {}}, {"lockfiles": {}}):
            with self.subTest(override=override), self.assertRaises(ValueError):
                verify(project.read_bytes(), inventory | override)
        # Recompute the outer digest too. A matching inventory alone cannot
        # authorize extra changes to a manifest or to a different source file.
        for path in ["source/package.json", "source/README.md", "source/build/.vsf-release"]:
            tampered = io.BytesIO()
            with tarfile.open(project) as original, tarfile.open(fileobj=tampered, mode="w:gz") as archive:
                for member in original:
                    data = original.extractfile(member).read()
                    if member.name == path:
                        data += b"\n"
                        member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, "Unexpected application source"):
                verify(tampered.getvalue(), inventory)

    @unittest.skipUnless(shutil.which("cargo"), "Cargo is required to exercise the build script")
    def test_incremental_cargo_identity(self):
        # Compile the real build logic with a tiny dependency-free Cargo consumer.
        root = self.root
        (root / "Cargo.toml").write_bytes(
            b'[workspace]\nmembers = ["probe"]\nresolver = "3"\n[workspace.package]\nversion = "0.0.0"\n')
        (root / "Cargo.lock").write_bytes(b'version = 4\n\n[[package]]\nname = "probe"\nversion = "0.0.0"\n')
        (root / "probe/src").mkdir(parents=True)
        (root / "probe/Cargo.toml").write_bytes(
            b'[package]\nname = "probe"\nversion.workspace = true\nedition = "2024"\n')
        (root / "probe/build.rs").write_bytes(
            b'#[path = "../build/identity.rs"] mod identity; fn main() { identity::emit(".."); }\n')
        (root / "probe/src/main.rs").write_bytes(
            b'fn main() {println!("{}",env!("VSF_BUILD_IDENTITY"));}\n')
        shutil.copyfile(ROOT / "build/identity.rs", root / "build/identity.rs")
        head = self.save()

        def run(directory):
            env = dict(os.environ, CARGO_TARGET_DIR=str(directory.parent / (directory.name + "-target")))
            return subprocess.check_output(
                ["cargo", "run", "--quiet", "--offline", "--locked", "--manifest-path", directory / "Cargo.toml"],
                cwd=ROOT, env=env, encoding="utf-8").strip()

        development = f"Development · {head[:7]} · {git(root, 'log', '-1', '--format=%cs')}"
        self.assertEqual(run(root), development)
        git(root, "tag", "-a", "v0.2.0", "-m", "stable")
        self.assertEqual(run(root), "0.2.0")
        (root / "README.md").write_text("changed")
        self.assertEqual(run(root), f"Development · {head[:7]} · modified")
        git(root, "switch", "-qc", "changes")
        other = self.save()
        self.assertIn(other[:7], run(root))
        git(root, "switch", "-q", "main")
        self.assertEqual(run(root), "0.2.0")
        linked = root.parent / "linked"
        git(root, "worktree", "add", "-q", "--detach", str(linked), "HEAD")
        self.assertEqual(run(linked), "0.2.0")
        # A Windows checkout may not expose a newer directory mtime after
        # deleting a loose tag. Reproduce this even on other filesystems.
        refs = root / ".git/refs"
        times = {path: path.stat().st_mtime_ns for path in (refs, refs / "tags")}
        git(root, "tag", "-d", "v0.2.0")
        for path, timestamp in times.items():
            os.utime(path, ns=(timestamp, timestamp))
        self.assertEqual(run(linked), development)
        git(root, "tag", "v0.3.0-beta.1")
        self.assertEqual(run(linked), "0.3.0-beta.1")
        git(root, "tag", "v0.3.0")
        git(root, "pack-refs", "--all")
        self.assertEqual(run(linked), "0.3.0")
        shallow = root.parent / "shallow"
        git(root, "clone", "-q", "--depth=1", "--no-tags", root.as_uri(), str(shallow))
        self.assertEqual(run(shallow), development)
        snapshot = root.parent / "snapshot"
        shutil.copytree(root, snapshot, ignore=shutil.ignore_patterns(".git"))
        self.assertEqual(run(snapshot), "Development · source archive")
        versions.stamp("v0.3.0", head, root)
        self.assertEqual(run(root), "0.3.0")
        shipped = root.parent / "shipped"
        shutil.copytree(root, shipped, ignore=shutil.ignore_patterns(".git"))
        self.assertEqual(run(shipped), "0.3.0")
        (root / "package.json").write_bytes((root / "package.json").read_bytes() + b"\n")
        self.assertEqual(run(root), f"Development · {head[:7]} · modified")
