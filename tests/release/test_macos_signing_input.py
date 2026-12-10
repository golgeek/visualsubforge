"""The signer admits only the intended trusted build, before the keychain step."""
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location(
    "macos_signing_input", Path(__file__).resolve().parents[2] / "scripts/macos_signing_input.py")
INPUT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INPUT)


class SigningInput(unittest.TestCase):
    def setUp(self):
        self.run = {"id": 41, "path": ".github/workflows/macos-package.yml",
                    "event": "workflow_dispatch", "head_branch": "main", "head_sha": "rev",
                    "repository": {"id": 1}, "head_repository": {"id": 1}}

    def test_standalone_retry_and_current_release(self):
        self.assertEqual(INPUT.check_run(self.run, 41, 42, 1, "rev"), "")
        release = dict(self.run, path=".github/workflows/release.yml")
        self.assertEqual(INPUT.check_run(release, 41, 41, 1, "rev"), "mac-signed / ")
        with self.assertRaises(ValueError):
            INPUT.check_run(release, 41, 42, 1, "rev")

    def test_ineligible_sources_fail(self):
        for change in ({"event": "pull_request"}, {"event": "push"}, {"head_repository": {"id": 2}},
                       {"repository": {"id": 2}}, {"head_repository": None}, {"head_sha": "old"},
                       {"head_branch": "topic"}, {"path": ".github/workflows/other.yml"}, {"id": 40}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                INPUT.check_run(self.run | change, 41, 42, 1, "rev")

    def test_immutable_artifact_is_bound_to_run_repository_and_commit(self):
        origin = {"id": 41, "repository_id": 1, "head_repository_id": 1, "head_sha": "rev",
                  "head_branch": "main"}
        name = "macos-unsigned-aarch64"
        item = {"id": 7, "name": name, "expired": False, "workflow_run": origin,
                "digest": "sha256:" + "a" * 64}
        self.assertEqual(INPUT.select_artifact([item, dict(item, id=9)], name, 41, 1, "rev")["id"], 9)
        for change in ({"head_repository_id": 2}, {"repository_id": 2}, {"head_sha": "old"},
                       {"head_branch": "topic"}, {"id": 42}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                INPUT.select_artifact([dict(item, workflow_run=origin | change)], name, 41, 1, "rev")

    def test_verified_archive_and_probe_before_expansion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "artifact.zip"
            name = "VisualSubForge_0.1.1_aarch64_macos-unsigned.zip"
            entries = {name: b'app fixture', "macos-player-init": b'probe fixture'}
            manifest = ''.join(f"{hashlib.sha256(data).hexdigest()}  ./{key}\n"
                               for key, data in entries.items())
            def write():
                with zipfile.ZipFile(archive, "w") as bundle:
                    for key, data in entries.items():
                        bundle.writestr(key, data)
                    bundle.writestr("SHA256SUMS", manifest)
                    bundle.writestr("assembly-receipt.json", "{}")
                return 'sha256:' + INPUT.digest(archive)
            accepted = write()
            dest = root / "valid"
            dest.mkdir()
            self.assertEqual(INPUT.unpack(archive, accepted, dest, "0.1.1", "aarch64"), dest / name)
            entries["macos-player-init"] = b'different inert bytes'
            changed = write()
            dest = root / "invalid"
            dest.mkdir()
            with self.assertRaisesRegex(ValueError, "artifact digest"):
                INPUT.unpack(archive, accepted, dest, "0.1.1", "aarch64")
            self.assertEqual(list(dest.iterdir()), [])
            with self.assertRaisesRegex(ValueError, "macos-player-init"):
                INPUT.unpack(archive, changed, dest, "0.1.1", "aarch64")
