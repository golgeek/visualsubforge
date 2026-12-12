"""Check released packages and source archives against their requested release identity."""
from functools import cache
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest
import zipfile
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
SPEC = importlib.util.spec_from_file_location("release_assets", SCRIPTS / "release-assets.py")
ASSETS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ASSETS)


class LinuxReleaseAssets(unittest.TestCase):
    def test_both_architectures_and_source_archives_survive_collection(self):
        for signed in (False, True):
            with self.subTest(signed=signed):
                self.check_collection(signed)

    def check_collection(self, signed):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            inputs, output = root / "inputs", root / "downloads"

            def artifact(name, files):
                directory = inputs / name
                directory.mkdir(parents=True)
                manifest = []
                for file in files:
                    data = f"{name}/{file}".encode()
                    (directory / file).write_bytes(data)
                    manifest.append(f"{hashlib.sha256(data).hexdigest()}  {file}\n")
                (directory / "SHA256SUMS").write_text("".join(manifest))

            sources = ["native-sources.tar.gz", "application-sources.tar.gz"]
            artifact("windows-preview-x64", ["VisualSubForge_0.1.0_x64-setup.exe", "VisualSubForge_0.1.0_x64_windows.zip", *sources])
            expected = {}
            for arch, deb in [("x86_64", "amd64"), ("aarch64", "arm64")]:
                base = f"VisualSubForge_0.1.0_{arch}_macos"
                artifact("macos-unsigned-" + arch, [base + "-unsigned.zip", base + "-unsigned.dmg", *sources])
                artifact("macos-notarized-" + arch, [base + ".dmg"])
                image = base + (".dmg" if signed else "-unsigned.dmg")
                source = ("macos-notarized-" if signed else "macos-unsigned-") + arch
                expected[image] = f"{source}/{image}".encode()
                name = "linux-preview-" + deb
                packages = [f"VisualSubForge_0.1.0_{arch}_linux.tar.gz", f"VisualSubForge_0.1.0_{deb}.deb"]
                artifact(name, packages + sources)
                for file in packages:
                    expected[file] = f"{name}/{file}".encode()
                for file in sources:
                    expected[f"VisualSubForge_0.1.0_linux-{deb}_{file}"] = f"{name}/{file}".encode()
            artifact("preview-acceptance-fixtures", ["synthetic.srt"])
            with patch.object(ASSETS.release_version, "check", return_value="0.1.0"):
                ASSETS.collect(inputs, output, signed=signed)
            verified = ASSETS.verified(output)
            self.assertEqual({n for n in verified if "_macos" in n and not n.endswith(".tar.gz")},
                             {n for n in expected if n.endswith(".dmg")})
            for name, data in expected.items():
                self.assertEqual(verified[name].read_bytes(), data)


def tar_bytes(entries):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:gz") as archive:
        for name, contents in entries.items():
            member = tarfile.TarInfo(name)
            member.size = len(contents)
            archive.addfile(member, io.BytesIO(contents))
    return data.getvalue()


def manifest(entries):
    return "".join(f"{hashlib.sha256(data).hexdigest()}  ./{name}\n"
                   for name, data in entries.items()).encode()


class TaggedReleaseAssets(unittest.TestCase):
    version = "7.8.9"
    prefix = "VisualSubForge_7.8.9_"

    @classmethod
    def setUpClass(cls):
        # A small, immutable approval checkout. Only redirect and cache Git reads,
        # leaving stamp reconstruction, inventory and nested source checks intact.
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        root = Path(temp.name)
        (root / "src-tauri").mkdir()
        (root / "Cargo.toml").write_bytes(b'[workspace.package]\nversion = "0.0.0"\n')
        (root / "Cargo.lock").write_bytes(b'[[package]]\nname = "vsf-cli"\nversion = "0.0.0"\n')
        for name in ("package.json", "src-tauri/tauri.conf.json"):
            (root / name).write_bytes(b'{"version": "0.0.0"}')
        (root / "package-lock.json").write_bytes(b'{"version": "0.0.0", "packages": {"": {"version": "0.0.0"}}}')
        release = ASSETS.release_version
        git = release.git
        git(root, "init", "-q")
        git(root, "-c", "core.autocrlf=false", "add", ".")
        git(root, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
            "-c", "commit.gpgsign=false", "commit", "-qm", "Development checkout")
        cls.commit = git(root, "rev-parse", "HEAD").decode().strip()
        redirect = patch.object(release, "git", cache(lambda _, *args: git(root, *args)))
        redirect.start()
        cls.addClassCleanup(redirect.stop)
        cls.inventory = release.expected_inventory(cls.commit, cls.version)
        stamped = release.expected_inputs(cls.commit, cls.version, root)
        cls.project = tar_bytes({"source/" + name: data for name, data in stamped.items()})

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.inputs = Path(temp.name) / "inputs"
        self.output = Path(temp.name) / "downloads"
        self.setup = self.prefix + "x64-setup.exe"
        receipt = {"status": "passed", "installer": self.setup, "installer_sha256": hashlib.sha256(b"exe").hexdigest()}
        self.platform("windows-preview-x64", "x86_64-pc-windows-msvc", "x86_64", self.prefix + "x64_windows.zip",
                      "VisualSubForge\\", {self.setup: b"exe", "installer-receipt.json": json.dumps(receipt).encode()})
        for arch, deb in [("x86_64", "amd64"), ("aarch64", "arm64")]:
            linux = self.prefix + arch + "_linux"
            self.platform("linux-preview-" + deb, arch + "-unknown-linux-gnu", deb, linux + ".tar.gz",
                          linux + "/share/doc/visualsubforge/", {self.prefix + deb + ".deb": b"deb"})
            mac = self.prefix + arch + "_macos"
            self.platform("macos-unsigned-" + arch, arch + "-apple-darwin", "arm64" if arch == "aarch64" else arch,
                          mac + "-unsigned.zip", "VisualSubForge.app/Contents/Resources/",
                          {mac + "-unsigned.dmg": b"unsigned", "macos-player-init": b"probe"})
            self.artifact("macos-notarized-" + arch, {mac + ".dmg": b"signed"})
        provenance = {"commit": self.commit, "tracked_checkout_dirty": False}
        self.artifact("preview-acceptance-fixtures", {"provenance.json": json.dumps(provenance).encode()})

    def artifact(self, name, files):
        group = self.inputs / name
        group.mkdir(parents=True, exist_ok=True)
        for filename, data in files.items():
            (group / filename).write_bytes(data)
        (group / "SHA256SUMS").write_bytes(manifest(files))

    def platform(self, name, target, arch, package, directory, files):
        crates = [{"name": package, "workspace_manifest": package + "/Cargo.toml", "version": self.version}
                  for package in ("visualsubforge", "vsf-cli")]
        inventory = dict(self.inventory, status="captured", schema=1, rust={"target": target, "packages": crates},
                         rust_runtime={"target": target}, project_source_sha256=hashlib.sha256(self.project).hexdigest())
        data = json.dumps(inventory).encode()
        sources = {ASSETS.INVENTORY: data, ASSETS.PROJECT: self.project}
        sources["SHA256SUMS"] = manifest(sources)
        files[ASSETS.APPLICATION] = tar_bytes({"./" + key: value for key, value in sources.items()})
        files["native-sources.tar.gz"] = b"native"
        runtime = {"schema": 1, "version": self.version, "architecture": arch,
                   "application_inventory_sha256": hashlib.sha256(data).hexdigest()}
        if "-apple-" not in target:
            runtime["commit"] = self.commit
        docs = {directory + ASSETS.INVENTORY: data, directory + "native-runtime.json": json.dumps(runtime).encode()}
        if package.endswith(".zip"):
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as archive:
                for key, value in docs.items():
                    archive.writestr(key, value)
            files[package] = buf.getvalue()
        else:
            files[package] = tar_bytes(docs)
        self.artifact(name, files)

    def collect(self):
        ASSETS.collect(self.inputs, self.output, signed=True, tag="v" + self.version, commit=self.commit)

    def reject_change(self, group, filename, data, reason):
        # Recompute the outer checksums so only the enclosed evidence can catch the mismatch.
        items = {f.name: f.read_bytes() for f in (self.inputs / group).iterdir() if f.name != "SHA256SUMS"}
        self.artifact(group, items | {filename: data})
        with self.assertRaisesRegex(ValueError, reason):
            self.collect()
        self.artifact(group, items)
        self.assertFalse(self.output.exists())
        self.assertTrue((self.inputs / "windows-preview-x64" / self.setup).exists())

    def test_approved_tag_and_exact_sources_without_stamping_the_collector(self):
        self.collect()
        verified = ASSETS.verified(self.output)
        self.assertEqual(len(verified), 19)
        self.assertEqual(verified[self.prefix + "aarch64_macos.dmg"].read_bytes(), b"signed")
        self.assertTrue(all("7.8.9" in name for name in verified))

    def test_tag_and_commit_required_together(self):
        for kwargs in ({"tag": "v7.8.9"}, {"commit": self.commit}):
            with self.assertRaisesRegex(ValueError, "--tag and --commit"):
                ASSETS.collect(self.inputs, self.output, signed=True, **kwargs)

    def test_mislabelled_installer_and_signed_assets(self):
        self.reject_change("windows-preview-x64", self.setup, b"wrong installer", "installer differs")
        old_name = self.setup.replace("7.8.9", "7.8.8")
        self.reject_change("windows-preview-x64", old_name, b"exe", "Unexpected manifest")
        for arch in ("aarch64", "x86_64"):
            group = "macos-notarized-" + arch
            self.artifact(group, {f"VisualSubForge_7.8.8_{arch}_macos.dmg": b"signed"})
            with self.assertRaisesRegex(ValueError, "Unexpected manifest"):
                self.collect()
            self.artifact(group, {self.prefix + arch + "_macos.dmg": b"signed"})

    def test_signed_manifest_cannot_alias_or_duplicate_paths(self):
        group = self.inputs / "macos-notarized-aarch64"
        image = self.prefix + "aarch64_macos.dmg"
        valid = manifest({image: b"signed"})
        for alias in [valid.replace(b"./", b"*/"), valid.replace(b"./", b"../"), valid + valid]:
            (group / "SHA256SUMS").write_bytes(alias)
            with self.assertRaisesRegex(ValueError, "Invalid checksum"):
                self.collect()
            self.assertFalse(self.output.exists())

    def test_provenance_and_runtime_must_match(self):
        self.reject_change("preview-acceptance-fixtures", "provenance.json",
                           b'{"commit":"old","tracked_checkout_dirty":false}', "Test media")
        source = self.inputs / "linux-preview-amd64" / ASSETS.APPLICATION
        self.reject_change("linux-preview-arm64", ASSETS.APPLICATION, source.read_bytes(), "Invalid application")
        mac = self.inputs / "macos-unsigned-x86_64" / (self.prefix + "x86_64_macos-unsigned.zip")
        self.reject_change("macos-unsigned-aarch64", self.prefix + "aarch64_macos-unsigned.zip",
                           mac.read_bytes(), "Packaged runtime")

    def test_rehashed_source_does_not_override_the_approved_commit(self):
        group = "windows-preview-x64"
        sources = ASSETS.members(self.inputs / group / ASSETS.APPLICATION, {ASSETS.INVENTORY, ASSETS.PROJECT})
        inventory = json.loads(sources[ASSETS.INVENTORY])
        stale = sources | {ASSETS.PROJECT: b"changed source", "SHA256SUMS": manifest(sources)}
        self.reject_change(group, ASSETS.APPLICATION, tar_bytes(stale), "Source checksum mismatch")
        for change, reason in [({"commit": "0" * 40}, "approved"),
                               ({"version": "0.0.0"}, "approved"),
                               ({"tracked_changes": []}, "approved"),
                               ({"project_source_sha256": "f" * 64}, "Invalid application")]:
            altered = sources | {ASSETS.INVENTORY: json.dumps(inventory | change).encode()}
            self.reject_change(group, ASSETS.APPLICATION, tar_bytes(altered | {"SHA256SUMS": manifest(altered)}), reason)
        sources[ASSETS.PROJECT] = tar_bytes({"source/Cargo.toml": b"other source"})
        inventory["project_source_sha256"] = hashlib.sha256(sources[ASSETS.PROJECT]).hexdigest()
        sources[ASSETS.INVENTORY] = json.dumps(inventory).encode()
        sources["SHA256SUMS"] = manifest(sources)
        self.reject_change(group, ASSETS.APPLICATION, tar_bytes(sources), "Unexpected application source")
