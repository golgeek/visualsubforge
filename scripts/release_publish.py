"""Resume only matching drafts. Never overwrite assets or rewrite a published release."""
import hashlib
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import quote

from release_version import is_beta
from release_gate import api, recheck, releases, require, rollout, trusted_dispatch


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def manifest(downloads, expected):
    source = downloads / "SHA256SUMS"
    require(digest(source) == expected, "Manifest differs from the verified collection")
    files = {"SHA256SUMS": (source.stat().st_size, expected)}
    for line in source.read_text().splitlines():
        match = re.fullmatch(r"([a-f0-9]{64})  ([a-zA-Z0-9_.+-]+)", line)
        require(match and match[2] not in files and match[2] not in (".", ".."), "Invalid checksum entry")
        path = downloads / match[2]
        require(path.is_file() and not path.is_symlink() and digest(path) == match[1],
                f"Invalid release file {path.name}")
        files[path.name] = (path.stat().st_size, match[1])
    require(len(files) > 1 and set(files) == {p.name for p in downloads.iterdir()},
            "Download set differs from SHA256SUMS")
    return files


def write_release(method, path, body):
    repo = os.environ["GITHUB_REPOSITORY"]
    return json.loads(subprocess.check_output(
        ["gh", "api", "--method", method, f"repos/{repo}/{path}", "--input", "-"],
        input=json.dumps(body).encode()))


def draft(tag, commit, notes):
    matches = [r for r in releases() if r["tag_name"] == tag]
    require(len(matches) <= 1, "Conflicting releases for this tag")
    if matches:
        return matches[0]
    return write_release("POST", "releases", {
        "tag_name": tag, "target_commitish": commit, "draft": True, "prerelease": is_beta(tag),
        "name": f"VisualSubForge {tag[1:]}", "body": notes,
    })


def verify(release, tag, commit, notes, files, *, partial=False, public=False):
    require(release["tag_name"] == tag and release["draft"] is (not public) and release["prerelease"] is is_beta(tag)
            and release["target_commitish"] == commit and release["name"] == f"VisualSubForge {tag[1:]}"
            and release["body"].replace("\r\n", "\n").rstrip() == notes.rstrip(),
            "Release state, commit or notes differ from the verified candidate")
    assets = {}
    for item in release["assets"]:
        name = item["name"]
        require(name in files and name not in assets and item["state"] == "uploaded",
                f"Unexpected or incomplete release asset: {name}")
        size, checksum = files[name]
        require(item["size"] == size and item["digest"] == f"sha256:{checksum}",
                f"GitHub size or digest differs for {name}")
        assets[name] = item["id"]
    if not partial:
        require(assets.keys() == files.keys(), "Missing release assets")
        repo = os.environ["GITHUB_REPOSITORY"]
        data = subprocess.check_output(["gh", "api", "-H", "Accept: application/octet-stream",
                                        f"repos/{repo}/releases/assets/{assets['SHA256SUMS']}"])
        require(hashlib.sha256(data).hexdigest() == files["SHA256SUMS"][1], "Remote manifest changed")
    return files.keys() - assets.keys()


def upload(release_id, file):
    # Stream to this draft's ID, never a release looked up again by tag.
    repo = os.environ["GITHUB_REPOSITORY"]
    endpoint = f"/repos/{repo}/releases/{release_id}/assets?name={quote(file.name)}"
    connection = HTTPSConnection("uploads.github.com", timeout=300, blocksize=1024 * 1024)
    try:
        with file.open("rb") as stream:
            connection.request("POST", endpoint, body=stream, headers={
                "User-Agent": "VisualSubForge-release",
                "Authorization": "Bearer " + os.environ["GH_TOKEN"],
                "Content-Type": "application/octet-stream",
                "Content-Length": str(file.stat().st_size),
            })
        response = connection.getresponse()
        require(response.status == 201, f"Upload failed for {file.name} (HTTP {response.status})")
        response.read()
    finally:
        connection.close()


def publish(tag, tag_object, previous, mode, downloads, notes_path, manifest_hash, notes_hash):
    commit = trusted_dispatch()
    require(tag_object and mode in ("draft", "publish"), "A verified existing tag is required")
    files = manifest(downloads, manifest_hash)
    require(digest(notes_path) == notes_hash, "Release notes changed after collection")
    notes = notes_path.read_text()
    recheck(tag, tag_object, previous, automatic=mode == "publish")
    candidate = draft(tag, commit, notes)
    path = f"releases/{candidate['id']}"
    missing = verify(candidate, tag, commit, notes, files, partial=True)
    for name in sorted(missing, key=lambda n: (n == "SHA256SUMS", n)):
        # Uploading the sources can take minutes. Stop if someone has published
        # or edited the draft since the last file. Never replace existing assets.
        current = api(path)
        require(current["id"] == candidate["id"], "Release ID changed")
        if name in verify(current, tag, commit, notes, files, partial=True):
            upload(candidate["id"], downloads / name)
    complete = api(path)
    verify(complete, tag, commit, notes, files)
    # Exercise the website's real release parser against the REST draft.
    snapshot = notes_path.with_name("draft.json")
    snapshot.write_text(json.dumps(complete))
    regenerated = subprocess.check_output([
        "node", "scripts/release-notes.mjs", "--base", f"refs/tags/{previous}", "--head", commit,
        "--tag", tag, "--downloads", str(downloads), "--evidence", str(notes_path.with_name("evidence.json")),
        "--release", str(snapshot),
    ])
    require(hashlib.sha256(regenerated).hexdigest() == notes_hash, "Remote draft notes changed")
    if mode == "draft":
        print(f"Verified draft for {tag}. Publication was not requested.")
        return
    rollout()
    recheck(tag, tag_object, previous, automatic=mode == "publish")
    verify(api(path), tag, commit, notes, files)
    write_release("PATCH", path, {"draft": False, "prerelease": is_beta(tag),
                                  "make_latest": "false" if is_beta(tag) else "true"})
    verify(api(path), tag, commit, notes, files, public=True)


if __name__ == "__main__":
    env = os.environ
    publish(env["TAG"], env["TAG_OBJECT"], env["PREVIOUS_TAG"], env["MODE"],
            Path("downloads"), Path("review/release.md"), env["MANIFEST_SHA"], env["NOTES_SHA"])
