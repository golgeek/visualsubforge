"""Exercise the native adapter workflow's cache arguments on a fresh runner."""
import contextlib
import importlib.util
import io
from pathlib import Path
import shlex
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = "scripts/prepare-angle-headers.py"
spec = importlib.util.spec_from_file_location("angle_headers", ROOT / SCRIPT)
headers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(headers)


def archive_bytes(payload):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as archive:
        entry = tarfile.TarInfo("EGL/egl.h")
        entry.size = len(payload)
        archive.addfile(entry, io.BytesIO(payload))
    return buffer.getvalue()


class AngleHeaderCacheTests(unittest.TestCase):
    def test_adapter_prepares_cold_and_warm_cache_and_refuses_changed_headers(self):
        workflow = (ROOT / ".github/workflows/native.yml").read_text()
        command, = [line for line in workflow.splitlines() if line.lstrip().startswith(f"python {SCRIPT} ")]
        payload = b"pinned header"
        data = archive_bytes(payload)
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            digest = headers.contents(archive)

        with tempfile.TemporaryDirectory() as runner, patch.object(headers, "TREE_SHA256", digest):
            args = shlex.split(command.replace("$RUNNER_TEMP", runner))[1:]
            root = Path(runner)
            cache = root / "angle-include.tar.gz"
            output = root / "angle-headers"
            with patch.object(sys, "argv", args), patch.object(headers, "download", return_value=data) as download:
                headers.main()
                download.assert_called_once_with()
                self.assertEqual(cache.read_bytes(), data)
                self.assertEqual((output / "include/EGL/egl.h").read_bytes(), payload)
                output.rename(root / "cold-result")

                download.side_effect = AssertionError("warm cache contacted upstream")
                headers.main()
                self.assertEqual((output / "include/EGL/egl.h").read_bytes(), payload)
                output.rename(root / "warm-result")

                cache.write_bytes(archive_bytes(b"changed header"))
                errors = io.StringIO()
                with contextlib.redirect_stderr(errors), self.assertRaises(SystemExit):
                    headers.main()
                self.assertIn("checksum mismatch", errors.getvalue())
                self.assertFalse(output.exists())
                download.assert_called_once_with()
