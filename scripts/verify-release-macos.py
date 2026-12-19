"""Re-verify the downloaded Developer ID images and cleanly installed apps."""
import argparse
import json
from pathlib import Path
import plistlib
import re
import subprocess
import tempfile

import macos_dmg as dmg


def verify_identity(path):
    identity = subprocess.check_output(["codesign", "-dv", "--verbose=4", path],
                                       stderr=subprocess.STDOUT, text=True)
    team = re.search(r"^TeamIdentifier=([A-Z0-9]{10})$", identity, re.MULTILINE)
    if not team or not re.search(r"^Authority=Developer ID Application: .+ \(" + team[1] + r"\)$",
                                 identity, re.MULTILINE):
        raise ValueError("Missing Developer ID Application signature")
    return team[1]


def verify_version(app, version, arch):
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    runtime = json.loads((app / "Contents/Resources/native-runtime.json").read_bytes())
    cpu = {"aarch64": "arm64", "x86_64": "x86_64"}[arch]
    if (info["CFBundleIdentifier"] != "com.golgeek.visualsubforge" or
            runtime["architecture"] != cpu or runtime["version"] != version or
            any(info[key] != version for key in ("CFBundleVersion", "CFBundleShortVersionString",
                                                 "VSFReleaseVersion"))):
        raise ValueError("Installed application identity mismatch")


def verify_receipt(image, receipt, version, arch, manifest):
    expected = receipt["image"]
    # The signing job already checked the certificate against the configured
    # team. Pin this job to the same image and app, without importing secrets.
    if (receipt["status"] != "passed" or receipt["architecture"] != arch or
            receipt["version"] != version or expected["name"] != image.name or
            expected["size"] != image.stat().st_size or dmg.digest(image) != expected["sha256"] or
            f'{expected["sha256"]}  {image.name}' not in manifest.splitlines()):
        raise ValueError(f"Image differs from signing evidence or manifest: {image.name}")


def verify(downloads, version):
    manifest = (downloads / "SHA256SUMS").read_text()
    teams = set()
    for arch in ("aarch64", "x86_64"):
        receipt = json.loads((downloads.parent / "receipts" / f"{arch}.json").read_bytes())
        image = downloads / f"VisualSubForge_{version}_{arch}_macos.dmg"
        verify_receipt(image, receipt, version, arch, manifest)
        subprocess.run(["codesign", "--verify", "--strict", image], check=True)
        subprocess.run(["xcrun", "stapler", "validate", image], check=True)
        subprocess.run(["spctl", "--assess", "--type", "open", "--context",
                        "context:primary-signature", image], check=True)
        teams.add(verify_identity(image))
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory) / dmg.APP
            tree = dmg.verify(image, app, signed=True, install_copy=True)
            if tree != receipt["image"]["app_tree_sha256"]:
                raise ValueError("Installed app differs from the signed app")
            subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
            subprocess.run(["xcrun", "stapler", "validate", app], check=True)
            subprocess.run(["spctl", "--assess", "--type", "execute", app], check=True)
            teams.add(verify_identity(app))
            verify_version(app, version, arch)
            print(f"Verified image and installed application for {arch} {version}")
    if len(teams) != 1:
        raise ValueError("Inconsistent Developer ID teams")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("version")
    args = parser.parse_args()
    verify(args.downloads, args.version)
