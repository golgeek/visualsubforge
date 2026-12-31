#!/usr/bin/env python3
"""Test a relocated release using only its tools, with deliberate bad overrides.

Requires the generated resync fixtures. This copies the bundle before testing a
missing tool; it never edits the supplied package. No GPU/audio claim is made.
"""
import argparse
import hashlib
import json
import os
import plistlib
from pathlib import Path
import shutil
import subprocess
import time


SRT = "7\n00:00:03,000 --> 00:00:04,000\n<i>世界</i>\n\n9\n00:00:04,100 --> 00:00:05,000\nAfter 100 ms\n\n"


def check_version(bundle, cli):
    # Read the installed files so a development checkout can test any release.
    paths = [bundle, bundle / "Contents/Resources", bundle / "share/doc/visualsubforge"]
    location, = [p for p in paths if (p / "native-runtime.json").is_file()]
    runtime = json.loads((location / "native-runtime.json").read_bytes())
    version = runtime["version"]
    if version == "0.0.0":
        if not cli.startswith("vsf Development · "):
            raise ValueError(f"Expected development identity, got {cli!r}")
    elif cli != "vsf " + version:
        raise ValueError(f"Bundled CLI {cli!r} disagrees with package {version}")
    if location == bundle / "Contents/Resources":
        info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
        if (info.get("VSFReleaseVersion") != version or
            any(info.get(k) != version.partition("-")[0] for k in ("CFBundleVersion", "CFBundleShortVersionString"))):
            raise ValueError("Bundle metadata differs from the packaged version")
    return version


def check_plugin_selection(vsf, output, run):
    """Match both 10k last-selection integration tests in the relocated package."""
    source = output / "selection.srt"
    data = "".join(f"{n}\n00:00:00,000 --> 00:00:01,000\nCaption {n}\n\n" for n in range(1, 10001))
    source.write_bytes(data.encode("ascii"))
    timings = {}
    for api, script in [
        ("vsf-1", """VSFPlugin = {check(c,h) {
            const [s] = h.getSelection();
            if (s.id !== '10000' || s.text !== 'Caption 10000') throw Error('selection');
            return '';
        }};"""),
        ("vss-1", """VSSPlugin = {Name: 'Probe', HasError(c) {
            const s = VSSCore.GetFirstSelected();
            if (s.Index !== 10000 || s.Text !== 'Caption 10000') throw Error('selection');
            return '';
        }};"""),
    ]:
        root = output / api
        root.mkdir()
        (root / "main.js").write_text(script, encoding="utf-8")
        manifest = root / "manifest.json"
        manifest.write_text(json.dumps({"api": api, "version": 1, "id": "test.probe",
                                        "name": "Probe", "entry": "main.js"}), encoding="utf-8")
        start = time.monotonic()
        result = run([vsf, "plugin", "check", "--package", manifest, "--subtitles", source,
                      "--select", "10000", "--json"], 0)
        timings[api] = round(1000 * (time.monotonic() - start))
        report = json.loads(result.stdout)
        if report["context"]["scope"] != list(range(1, 10001)) or report["context"]["selection"] != [10000]:
            raise ValueError(f"{api} did not check all cues with only the final cue selected")
        if report["findings"] or report["changes"] or source.read_bytes() != data.encode("ascii"):
            raise ValueError(f"{api} selection changed the file or returned unexpected results")
    return timings


def check(args):
    source = args.bundle.resolve(strict=True)
    output = args.output.resolve()
    if output.exists() or output.is_relative_to(source):
        raise ValueError("Choose a new evidence directory outside the input bundle")
    relative = Path(args.bin)
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("--bin must be a path within the bundle")
    output.mkdir(parents=True)
    bundle = output / "Relocated VSF Preview"
    shutil.copytree(source, bundle)
    binaries = bundle / relative
    suffix = ".exe" if os.name == "nt" else ""
    env = dict(os.environ)
    for key in list(env):
        if key.startswith(("DYLD_", "LD_", "PKG_CONFIG_", "VSF_")):
            env.pop(key)
    env["PATH"] = str(Path(env["SYSTEMROOT"]) / "System32") if os.name == "nt" else "/usr/bin:/bin"
    env["VSF_FFMPEG"] = str(output / "must-not-use-development-ffmpeg")
    env["VSF_FFPROBE"] = str(output / "must-not-use-development-ffprobe")
    records = []

    def run(command, expected):
        start = time.monotonic()
        result = subprocess.run(list(map(str, command)), cwd=output, env=env,
                                capture_output=True, text=True, encoding="utf-8", timeout=150)
        records.append({"command": list(map(str, command)), "exit": result.returncode,
                        "elapsedMs": round(1000 * (time.monotonic() - start)),
                        "stdout": result.stdout, "stderr": result.stderr})
        if result.returncode != expected:
            raise ValueError(f"Unexpected exit {result.returncode}, expected {expected}: {result.stderr}")
        return result

    evidence = {"scope": "Relocation, bundled analysis and missing-tool failure; no clean-OS/GPU/audio acceptance",
                "status": "incomplete", "commands": records}
    try:
        vsf = binaries / ("vsf" + suffix)
        evidence["version"] = check_version(bundle, run([vsf, "--version"], 0).stdout.strip())
        evidence["pluginSelection10000EndToEndMs"] = check_plugin_selection(vsf, output, run)
        for name in ["ffmpeg", "ffprobe"]:
            run([binaries / (name + suffix), "-version"], 0)
        original = output / "original.srt"
        original.write_text(SRT, encoding="utf-8")
        fixture = args.fixtures.resolve(strict=True)
        inputs = [original, fixture / "source.mkv", fixture / "offset.mkv", fixture / "speed-ads.mkv"]
        hashes = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in inputs}
        for name, expected_timings in [
                ("offset", ["00:00:06,000 --> 00:00:07,000", "00:00:07,100 --> 00:00:08,000"]),
                ("speed-ads", ["00:00:01,960 --> 00:00:02,920", "00:00:03,016 --> 00:00:03,880"])]:
            target = output / (name + ".srt")
            report = output / (name + ".json")
            command = [vsf, "resync", "--source-video", fixture / "source.mkv",
                       "--source-subtitles", original, "--target-video", fixture / (name + ".mkv"),
                       "--output", target, "--report", report, "--json"]
            result = run(command, 0)
            if json.loads(result.stdout)["status"] != "complete":
                raise ValueError("Packaged resync was incomplete")
            actual = target.read_text(encoding="utf-8")
            expected = SRT.replace("00:00:03,000 --> 00:00:04,000", expected_timings[0])
            expected = expected.replace("00:00:04,100 --> 00:00:05,000", expected_timings[1])
            if actual != expected:
                raise ValueError(f"Output text/format/timing mismatch for {name}: {actual!r}")
            saved = target.read_bytes(), report.read_bytes()
            run(command, 2)
            if saved != (target.read_bytes(), report.read_bytes()):
                raise ValueError("Retry changed existing output")
        ffprobe = binaries / ("ffprobe" + suffix)
        ffprobe.rename(ffprobe.with_name(ffprobe.name + ".removed-for-test"))
        result = run([vsf, "resync", "--source-video", fixture / "source.mkv",
                      "--source-subtitles", original, "--target-video", fixture / "offset.mkv",
                      "--output", output / "missing.srt", "--report", output / "missing.json"], 4)
        if "installation is incomplete" not in result.stderr:
            raise ValueError("Missing bundled tool did not report an installation error")
        if (output / "missing.srt").exists() or (output / "missing.json").exists():
            raise ValueError("Missing tool published an output")
        if hashes != {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in inputs}:
            raise ValueError("An input changed")
        evidence["status"] = "passed"
    finally:
        (output / "packaged-cli-check.json").write_text(json.dumps(evidence, indent=2) + "\n")
    print(f"Passed: {output / 'packaged-cli-check.json'}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--bin", required=True, help="Binary directory relative to bundle root")
    parser.add_argument("--fixtures", type=Path, default=Path("tests/fixtures/generated/resync"))
    parser.add_argument("--output", type=Path, required=True)
    try:
        check(parser.parse_args())
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        parser.exit(1, f"Packaged CLI check failed: {error}\n")
