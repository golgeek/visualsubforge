"""Wait for the public Downloads page to match the verified GitHub release."""
import hashlib
from html.parser import HTMLParser
import json
import math
import re
import subprocess
import sys
import time
from urllib.request import urlopen

from release_version import is_beta


REPO = "golgeek/visualsubforge"
RELEASES = f"https://github.com/{REPO}/releases"
DOWNLOADS = "https://visualsubforge.app/download/"


class Page(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.links = {}
        self.href = None
        self.manifests = []
        self.labels = set()
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "a":
            self.href = values.get("href")
        if tag == "pre" and "data-copy-text" in values:
            self.manifests.append(values["data-copy-text"])

    def handle_endtag(self, tag):
        if tag == "a":
            self.href = None

    def handle_data(self, data):
        self.labels.add(data.strip())
        if self.href:
            self.links.setdefault(self.href, set()).add(data.strip())


def format_size(size):
    # Match the site's Number.toFixed(1), including binary rounding at ties.
    if size < 1_000_000:
        return f"{math.ceil(size / 1000)} KB"
    from decimal import Decimal, ROUND_HALF_UP
    return str(Decimal(size / 1_000_000).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)) + " MB"


def verify(tag, release, manifest, html):
    if (release["tag_name"] != tag or release["draft"] or release["prerelease"] != is_beta(tag)
            or not release["published_at"]):
        raise ValueError(f"{tag} is not public in the expected channel")
    page = Page(html)
    if tag[1:] not in page.labels or f"{RELEASES}/tag/{tag}" not in page.links:
        raise ValueError("Website release version or notes link is stale")
    text = manifest.decode("utf-8").strip()
    if text not in page.manifests:
        raise ValueError("Website checksums differ from the public manifest")
    hashes = {"SHA256SUMS": hashlib.sha256(manifest).hexdigest()}
    for line in text.splitlines():
        match = re.fullmatch(r"([0-9a-f]{64}) [ *]([A-Za-z0-9_.+-]+)", line)
        if not match or match[2] in hashes:
            raise ValueError("Invalid or duplicate checksum")
        hashes[match[2]] = match[1]
    expected = {f"VisualSubForge_{tag[1:]}_{suffix}" for suffix in (
        "aarch64_macos.dmg", "x86_64_macos.dmg", "x64-setup.exe", "x64_windows.zip",
        "amd64.deb", "arm64.deb", "x86_64_linux.tar.gz", "aarch64_linux.tar.gz")}
    if not expected <= hashes.keys():
        raise ValueError("Missing installer or portable package")
    seen = set()
    for asset in release["assets"]:
        name = asset["name"]
        url = f"{RELEASES}/download/{tag}/{name}"
        if (name in seen or asset["browser_download_url"] != url or asset["size"] <= 0 or
                asset["state"] != "uploaded"):
            raise ValueError(f"Invalid asset or URL for {name}")
        seen.add(name)
        if name == "VisualSubForge-guide-samples.zip" and name not in hashes:
            if not re.fullmatch(r"sha256:[a-f0-9]{64}", asset["digest"]):
                raise ValueError("Missing guide sample digest")
            continue
        if name not in hashes or asset["digest"] != "sha256:" + hashes[name]:
            raise ValueError(f"Checksum mismatch for {name}")
        if name == "SHA256SUMS":
            if url not in page.links or asset["size"] != len(manifest):
                raise ValueError("Missing or incorrect manifest download")
        elif name in expected or "-sources.tar.gz" in name:
            if format_size(asset["size"]) not in page.links.get(url, set()):
                raise ValueError(f"Missing download or incorrect size for {name}")
    if not hashes.keys() <= seen:
        raise ValueError("Manifest names a missing release asset")


def fetch(url):
    with urlopen(url, timeout=30) as response:
        return response.read(2_000_000)


def main(tag):
    beta = is_beta(tag)
    # The website build and Pages deployment can themselves take 9+ minutes.
    deadline = time.monotonic() + 15 * 60
    while True:
        try:
            release = json.loads(subprocess.check_output(
                ["gh", "api", f"repos/{REPO}/releases/latest"], timeout=45))
            html = fetch(DOWNLOADS).decode()
            stable_tag = release["tag_name"] if beta else tag
            if is_beta(stable_tag):
                raise ValueError("GitHub Latest must stay stable")
            verify(stable_tag, release, fetch(f"{RELEASES}/download/{stable_tag}/SHA256SUMS"), html)
            if beta:
                candidate = json.loads(subprocess.check_output(
                    ["gh", "api", f"repos/{REPO}/releases/tags/{tag}"], timeout=45))
                verify(tag, candidate, fetch(f"{RELEASES}/download/{tag}/SHA256SUMS"), html)
            elif f"{RELEASES}/download/{tag}-beta." in html:
                raise ValueError("Promoted beta still advertised")
            print(f"Verified the published {tag} downloads, sizes and checksums")
            return
        except (ValueError, OSError, subprocess.SubprocessError) as error:
            if time.monotonic() >= deadline:
                raise
            print(f"Waiting for {tag} deployment: {error}", flush=True)
            time.sleep(20)


if __name__ == "__main__":
    main(sys.argv[1])
