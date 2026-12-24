"""Fetch signing inputs from an eligible Actions run before using Apple credentials."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile
import zipfile


def check_run(source, run_id, current_run, repository_id, commit):
    standalone = source["path"] == ".github/workflows/macos-package.yml"
    release = source["path"] == ".github/workflows/release.yml" and run_id == current_run
    if not (source["id"] == run_id and (standalone or release)
            and source["event"] == "workflow_dispatch" and source["head_branch"] == "main"
            and source["repository"]["id"] == repository_id
            and (source.get("head_repository") or {}).get("id") == repository_id
            and source["head_sha"] == commit):
        raise ValueError("Signing requires a trusted dispatch at the intended main commit")
    return "" if standalone else "mac-signed / "


def select_artifact(artifacts, name, run_id, repository_id, commit):
    matches = [a for a in artifacts if a["name"] == name and not a["expired"]]
    if not matches:
        raise ValueError(f"No current artifact named {name}")
    # A failed-job retry can upload another immutable ID in the same run.
    artifact = max(matches, key=lambda a: a["id"])
    origin = artifact["workflow_run"]
    if not (origin["id"] == run_id and origin["repository_id"] == repository_id
            and origin["head_repository_id"] == repository_id and origin["head_branch"] == "main"
            and origin["head_sha"] == commit and re.fullmatch(r"sha256:[0-9a-f]{64}", artifact["digest"])):
        raise ValueError("Artifact provenance differs from the trusted run")
    return artifact


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def unpack(archive, expected_digest, destination, version, arch):
    # This digest comes from GitHub's API for the selected immutable artifact ID.
    if digest(archive) != expected_digest.removeprefix("sha256:"):
        raise ValueError("Signing archive differs from GitHub's artifact digest")
    app_zip = f"VisualSubForge_{version}_{arch}_macos-unsigned.zip"
    required = ("SHA256SUMS", "assembly-receipt.json", app_zip, "macos-player-init")
    with zipfile.ZipFile(archive) as bundle:
        for name in required:
            if bundle.namelist().count(name) != 1:
                raise ValueError(f"Expected one signing input named {name}")
            with bundle.open(name) as source, (destination / name).open("xb") as target:
                shutil.copyfileobj(source, target)
    checksums = {}
    for line in (destination / "SHA256SUMS").read_text().splitlines():
        match = re.fullmatch(r"([0-9a-f]{64}) [ *](?:\./)?([A-Za-z0-9_.+-]+)", line)
        if not match or match[2] in checksums:
            raise ValueError("Invalid package checksum manifest")
        checksums[match[2]] = match[1]
    for name in (app_zip, "macos-player-init"):
        if digest(destination / name) != checksums.get(name):
            raise ValueError(f"Package checksum mismatch for {name}")
    return destination / app_zip


def verify_sources(archive, inventory, commit, version, root):
    from release_version import verify_inventory, verify_project_source

    verify_inventory(inventory, commit, version, root)
    # Inspect the actual source payload in the immutable GitHub artifact. Never
    # extract arbitrary source paths into the signing checkout.
    found = False
    with zipfile.ZipFile(archive) as bundle, bundle.open("application-sources.tar.gz") as outer:
        with tarfile.open(fileobj=outer, mode="r|gz") as sources:
            for member in sources:
                if member.name.removeprefix("./") != "visualsubforge-source.tar.gz":
                    continue
                if found or not member.isfile() or member.size > 128 * 1024 * 1024:
                    raise ValueError("Invalid project source archive")
                data = sources.extractfile(member).read()
                if hashlib.sha256(data).hexdigest() != inventory["project_source_sha256"]:
                    raise ValueError("Project source differs from the application inventory")
                verify_project_source(io.BytesIO(data), inventory, root)
                found = True
    if not found:
        raise ValueError("Missing project source archive")


def prepare(run_id, arch, destination, version):
    from release_gate import job_history

    env = os.environ
    if env["GITHUB_REF"] != "refs/heads/main" or env["GITHUB_EVENT_NAME"] != "workflow_dispatch":
        raise ValueError("Only main dispatches may prepare signing inputs")
    repository_id = int(env["GITHUB_REPOSITORY_ID"])
    commit = env["GITHUB_SHA"]
    api = f"repos/{env['GITHUB_REPOSITORY']}/actions"
    endpoint = f"{api}/runs/{run_id}"

    def get(path):
        return json.loads(subprocess.check_output(["gh", "api", path]))

    def pages(path, key):
        results = json.loads(subprocess.check_output(["gh", "api", "--paginate", "--slurp", path]))
        return [row for page in results for row in page[key]]

    prefix = check_run(get(endpoint), run_id, int(env["GITHUB_RUN_ID"]), repository_id, commit)
    job_name = f"{prefix}Native package ({arch})"
    if not any(job["name"] == job_name and job["conclusion"] == "success"
               for job in job_history(run_id)):
        raise ValueError(f"No successful {job_name} in the selected run")
    artifact = select_artifact(pages(endpoint + "/artifacts?per_page=100", "artifacts"),
                               f"macos-unsigned-{arch}", run_id, repository_id, commit)
    destination.mkdir()
    archive = destination / "artifact.zip"
    with archive.open("xb") as output:
        subprocess.run(["gh", "api", f"{api}/artifacts/{artifact['id']}/zip"], stdout=output, check=True)
    package = unpack(archive, artifact["digest"], destination, version, arch)
    expanded = destination / "expanded"
    expanded.mkdir()
    app = expanded / "VisualSubForge.app"
    subprocess.run(["ditto", "-x", "-k", package, expanded], check=True)
    inventory_path = app / "Contents/Resources/application-inventory.json"
    inventory = json.loads(inventory_path.read_bytes())
    verify_sources(archive, inventory, commit, version, Path(__file__).resolve().parents[1])
    archive.unlink()
    info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    if (info.get("VSFReleaseVersion") != version or
            any(info.get(k) != version.partition("-")[0] for k in ("CFBundleVersion", "CFBundleShortVersionString"))):
        raise ValueError("Unexpected application version in Info.plist")
    runtime = json.loads((app / "Contents/Resources/native-runtime.json").read_text())
    if runtime["application_inventory_sha256"] != digest(inventory_path):
        raise ValueError("Application inventory differs from runtime receipt")
    expected_arch = {"aarch64": "arm64", "x86_64": "x86_64"}[arch]
    if runtime["version"] != version or runtime["architecture"] != expected_arch:
        raise ValueError("Application version or architecture differs from the requested package")
    print(f"Verified run {run_id}, job {job_name}, artifact {artifact['id']} and {commit}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=int, required=True)
    parser.add_argument("--arch", choices=("aarch64", "x86_64"), required=True)
    parser.add_argument("--destination", type=Path, required=True)
    parser.add_argument("--version", required=True)
    args = parser.parse_args()
    prepare(args.run, args.arch, args.destination, args.version)
