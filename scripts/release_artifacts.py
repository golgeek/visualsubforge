"""Download package artifacts from this trusted dispatch and verify GitHub archive digests."""
import argparse
import os
from pathlib import Path
import subprocess
import time
import zipfile

from macos_signing_input import digest, select_artifact
from release_gate import api, require, trusted_dispatch


def download(name, artifact, directory):
    archive = Path(os.environ["RUNNER_TEMP"]) / "candidate.zip"
    path = f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/artifacts/{artifact['id']}/zip"
    for attempt in range(3):
        with archive.open("wb") as stream:
            status = subprocess.run(["gh", "api", path], stdout=stream)
        if status.returncode == 0 and f"sha256:{digest(archive)}" == artifact["digest"]:
            break
        if attempt == 2:
            raise ValueError(f"Failed to download and verify {name}")
        time.sleep(5 * (attempt + 1))
    directory.mkdir(parents=True)
    with zipfile.ZipFile(archive) as bundle:
        for member in bundle.namelist():
            require("\\" not in member and not member.startswith("/") and ".." not in member.split("/"),
                    "Invalid artifact path")
        bundle.extractall(directory)
    archive.unlink()
    print(f"Verified {name} ({artifact['digest']})")


def fetch(requests):
    commit = trusted_dispatch()
    run_id = int(os.environ["GITHUB_RUN_ID"])
    repo_id = int(os.environ["GITHUB_REPOSITORY_ID"])
    artifacts = [a for page in api(f"actions/runs/{run_id}/artifacts?per_page=100", pages=True)
                 for a in page["artifacts"]]
    for name, directory, artifact_id in requests:
        item = select_artifact(artifacts, name, run_id, repo_id, commit)
        require(not any(a["name"] == name and a["id"] > item["id"] for a in artifacts),
                f"Latest artifact expired: {name}")
        if artifact_id is not None:
            require(artifact_id and item["id"] == int(artifact_id), f"Collected artifact was replaced: {name}")
        download(name, item, Path(directory))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=("packages", "review", "draft"))
    stage = parser.parse_args().stage
    if stage == "packages":
        names = ["linux-preview-amd64", "linux-preview-arm64", "windows-preview-x64",
                 "macos-unsigned-aarch64", "macos-unsigned-x86_64", "preview-acceptance-fixtures",
                 "macos-notarized-aarch64", "macos-notarized-x86_64"]
        fetch([(name, f"inputs/{name}", None) for name in names])
    else:
        env = os.environ
        requests = [(f"verification-{env['TAG']}", "review", env["REVIEW_ID"])]
        if stage == "draft":
            requests.append((f"VisualSubForge-{env['TAG']}", "downloads", env["DOWNLOADS_ID"]))
        fetch(requests)
