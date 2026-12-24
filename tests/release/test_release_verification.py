"""Offline checks for the post-signing and public deployment gates."""
import hashlib
import json
from pathlib import Path
import plistlib
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
mac = runpy.run_path(str(SCRIPTS / "verify-release-macos.py"))
site = runpy.run_path(str(SCRIPTS / "verify-release-site.py"))


class SignedDownload(unittest.TestCase):
    def test_receipt_pins_image_and_architecture(self):
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / "VisualSubForge_1.2.3_aarch64_macos.dmg"
            image.write_bytes(b"image")
            digest = hashlib.sha256(image.read_bytes()).hexdigest()
            receipt = {"status": "passed", "version": "1.2.3", "architecture": "aarch64",
                       "image": {"name": image.name, "size": 5, "sha256": digest}}
            sums = f"{digest}  {image.name}\n"
            verify = mac["verify_receipt"]
            verify(image, receipt, "1.2.3", "aarch64", sums)
            for key, value in [("architecture", "x86_64"), ("version", "1.2.2"),
                               ("status", "incomplete")]:
                with self.assertRaises(ValueError):
                    verify(image, {**receipt, key: value}, "1.2.3", "aarch64", sums)
            with self.assertRaises(ValueError):
                verify(image, receipt, "1.2.3", "aarch64", "")
            image.write_bytes(b"other")
            with self.assertRaises(ValueError):
                verify(image, receipt, "1.2.3", "aarch64", sums)

    def test_matching_team_and_developer_id(self):
        with patch("subprocess.check_output") as codesign:
            codesign.return_value = ("Authority=Developer ID Application: Example (ABCD123456)\n"
                                     "TeamIdentifier=ABCD123456\n")
            self.assertEqual(mac["verify_identity"]("app"), "ABCD123456")
            codesign.return_value = codesign.return_value.replace("(ABCD123456)", "(OTHER12345)")
            with self.assertRaises(ValueError):
                mac["verify_identity"]("app")

    def test_installed_application(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            resources = app / "Contents/Resources"
            resources.mkdir(parents=True)
            runtime = {"architecture": "arm64", "version": "1.2.3"}
            (resources / "native-runtime.json").write_text(json.dumps(runtime))
            info = {"CFBundleIdentifier": "com.golgeek.visualsubforge",
                    "CFBundleVersion": "1.2.3", "CFBundleShortVersionString": "1.2.3",
                    "VSFReleaseVersion": "1.2.3"}
            plist = app / "Contents/Info.plist"
            plist.write_bytes(plistlib.dumps(info))
            mac["verify_version"](app, "1.2.3", "aarch64")
            with self.assertRaises(ValueError):
                mac["verify_version"](app, "1.2.3", "x86_64")
            info["CFBundleVersion"] = "0.0.0"
            plist.write_bytes(plistlib.dumps(info))
            with self.assertRaises(ValueError):
                mac["verify_version"](app, "1.2.3", "aarch64")


class PublicDownloads(unittest.TestCase):
    def setUp(self):
        release = site["RELEASES"]
        self.data = {"tag_name": "v1.2.3", "draft": False, "prerelease": False,
                     "published_at": "2026-01-01", "assets": []}
        self.html = f'<p>1.2.3</p><a href="{release}/tag/v1.2.3">Notes</a>'
        self.sums = b""
        for suffix in ["aarch64_macos.dmg", "x86_64_macos.dmg", "x64-setup.exe",
                       "x64_windows.zip", "amd64.deb", "arm64.deb", "x86_64_linux.tar.gz",
                       "aarch64_linux.tar.gz", "app-sources.tar.gz", None]:
            name = f"VisualSubForge_1.2.3_{suffix}" if suffix else "SHA256SUMS"
            url = f"{release}/download/v1.2.3/{name}"
            digest = hashlib.sha256(name.encode() if suffix else self.sums).hexdigest()
            self.data["assets"].append({"name": name, "browser_download_url": url,
                                        "size": 1250000 if suffix else len(self.sums),
                                        "state": "uploaded", "digest": "sha256:" + digest})
            self.html += f'<a href="{url}"><span>1.3 MB</span></a>'
            if suffix:
                self.sums += f"{digest}  {name}\n".encode()
        self.html += f'<pre data-copy-text="{self.sums.decode().strip()}"></pre>'

    def test_deployment_can_outlast_the_old_poll_window_but_must_converge(self):
        main = site["main"]
        with (patch("subprocess.check_output", return_value=json.dumps(self.data)),
              patch("time.sleep"), patch("time.monotonic", side_effect=[0, 540, 0, 901]),
              patch("builtins.print"),
              patch.dict(main.__globals__, fetch=lambda url: self.sums if url.endswith("SHA256SUMS")
                         else next(pages))):
            pages = iter([b"old version", self.html.encode(), b"old version"])
            main("v1.2.3")
            with self.assertRaises(ValueError):
                main("v1.2.3")

    def test_beta_alongside_stable_checks_both_manifests(self):
        main = site["main"]
        tag = "v1.2.4-beta.2"
        beta = json.loads(json.dumps(self.data).replace("1.2.3", tag[1:]))
        beta["prerelease"] = True
        sums = self.sums.replace(b"1.2.3", tag[1:].encode())
        beta["assets"][-1].update(size=len(sums), digest="sha256:" + hashlib.sha256(sums).hexdigest())
        page = (self.html + self.html.replace("1.2.3", tag[1:])).encode()
        with (patch("subprocess.check_output", side_effect=[json.dumps(self.data), json.dumps(beta)]),
              patch.dict(main.__globals__, fetch=lambda url: page if url.endswith("/download/") else
                         sums if tag in url else self.sums)):
            main(tag)
        with self.assertRaises(ValueError):
            site["verify"](tag, {**beta, "prerelease": False}, sums, page.decode())

    def test_site_matches_release(self):
        verify = site["verify"]
        verify("v1.2.3", self.data, self.sums, self.html)
        for before, after in [("1.3 MB", "1.2 MB"), ("1.2.3", "1.2.2"),
                              ("download/v", "download/old"), ("data-copy-text", "missing"),
                              ("tag/v", "tag/old")]:
            with self.assertRaises(ValueError):
                verify("v1.2.3", self.data, self.sums, self.html.replace(before, after, 1))
        for key in ["draft", "prerelease"]:
            with self.assertRaises(ValueError):
                verify("v1.2.3", {**self.data, key: True}, self.sums, self.html)
        self.data["assets"][0]["digest"] = "sha256:" + "0" * 64
        with self.assertRaises(ValueError):
            verify("v1.2.3", self.data, self.sums, self.html)
        self.data["assets"].pop(0)
        with self.assertRaises(ValueError):
            verify("v1.2.3", self.data, self.sums, self.html)
