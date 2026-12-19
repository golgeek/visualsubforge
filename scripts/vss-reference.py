"""Reproduce the offline VSS controls and compare exact, ordered observations."""
import argparse
import hashlib
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

FIXTURES = Path(__file__).resolve().parents[1] / "tests/fixtures/plugins"
ROOT = FIXTURES / "vss-reference"
CONTROL = FIXTURES / "vss-contract"
PACK = "4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf"
SCRIPTS = "4b803a890296c60a7b402f8f7812acb813e4151c83ffb6385f317e6cbf040ad9"
GENERAL = "general/general_plugin.js"
HOOKS = {"OnSubtitleModification", "OnRangeStartDblClick", "OnRangeStopDblClick", "OnSplitSubtitle"}


def load(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, data, mode="w"):
    with path.open(mode, encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
        file.write("\n")


def compare(expected, actual, path="cases"):
    """Fail on the first semantic difference. Preserve list order and all string data."""
    if type(expected) is type(actual):
        if isinstance(expected, dict):
            if expected.keys() != actual.keys():
                raise ValueError(f"{path}: missing {expected.keys() - actual.keys()}, "
                                 f"unexpected {actual.keys() - expected.keys()}")
            for key, value in expected.items():
                compare(value, actual[key], f"{path}.{key}")
            return
        if isinstance(expected, list):
            compare(len(expected), len(actual), f"{path}.length")
            for i, (a, b) in enumerate(zip(expected, actual)):
                compare(a, b, f"{path}[{i}]")
            return
        if expected == actual:
            return
    raise ValueError(f"{path}: expected {expected!r}, got {actual!r}")


def run(cli, source, manifest, context, mode="check", selection="",
        review=None, output=None, **settings):
    args = [cli, "plugin", mode, "--subtitles", source, "--package", manifest,
            "--context", context, "--json"]
    if mode == "apply":
        args += ["--accept", review, "--output", output]
    if selection:
        args += ["--select", selection]
    for key, value in settings.items():
        args += ["--setting", f"{key}={json.dumps(value)}"]
    result = subprocess.run(args, capture_output=True, timeout=20)
    if result.returncode not in ((0, 1) if mode == "check" else (0,)):
        raise ValueError(f"{source.name} {load(manifest)['entry']} {mode} {settings}: "
                         f"{result.stderr.decode('utf-8', 'replace')}")
    report = json.loads(result.stdout)
    if mode == "check":
        compare(int(bool(report["findings"])), result.returncode, "exit status")
    return report


def changes(report):
    return {str(c["cue"]): c["after"] for c in report["changes"]}


def findings(report):
    return [[int(row["cueId"]), row["message"]] for row in report["findings"]]


def controls(cli, temp):
    historical = load(CONTROL / "control-context.json")
    historical["preferences"].update(minimumBlankMs=120, minimumDurationMs=1000,
                                     maximumDurationMs=6000, cpsTarget=18, rsTargetIndex=0)
    context = temp / "historical.json"
    write(context, historical)
    original = (cli, CONTROL / "source.srt", CONTROL / "manifest.json", context)
    compare(load(ROOT / "historical-fix.json"), changes(run(*original, "preview")), "historical")
    probe = findings(run(*original))
    styled = findings(run(cli, ROOT / "styled.ass", CONTROL / "manifest.json",
                          ROOT / "context.json", selection="2,3"))
    widths = findings(run(cli, ROOT / "width.srt", ROOT / "width/manifest.json",
                          ROOT / "context.json"))
    return {"probe": probe, "styled": styled, "rawWidths": widths}


def copy_pack(pack, temp):
    # Check the bytes we will actually run, independent of git metadata and local edits.
    inventory = hashlib.sha256()
    for path in sorted(pack.rglob("*.js"), key=lambda p: p.as_posix()):
        relative = path.relative_to(pack)
        if not path.is_file() or path.is_symlink():
            raise ValueError(f"Expected regular JS file at {relative}")
        content = path.read_bytes()
        inventory.update(f"{hashlib.sha256(content).hexdigest()}  ./{relative.as_posix()}\n".encode())
        target = temp / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
    if inventory.hexdigest() != SCRIPTS:
        raise ValueError(f"Use unchanged jsplugin from {PACK} with original line endings")


def destination_cuts(cuts):
    # Shift the destination by ten frames and move cut four one frame later.
    return [cut + (440 if i == 3 else 400) for i, cut in enumerate(cuts)]


def capture(cli, temp, selected):
    cases = {}
    dialogue = ROOT / "dialogue.srt"

    def record(name, entry, mode="check", source=dialogue, selection="1", span=None,
               destination=False, **settings):
        context = load(ROOT / "context.json")
        if destination:
            context["scenes"]["cutsMs"] = destination_cuts(context["scenes"]["cutsMs"])
        if span is not None:
            context["textSelection"] = span
        write(temp / "context.json", context)
        requirements = ["approximate-text-width"]
        if entry == GENERAL:
            requirements.append("vss-general")
        manifest = temp / "manifest.json"
        write(manifest, {"version": 1, "api": "vss-1", "id": "probe.pack",
                         "name": "Pack probe", "entry": entry, "requires": requirements})
        report = run(cli, source, manifest, temp / "context.json", mode, selection, **settings)
        # Only the VSF adapter's two literal opening diagnostics differ by design.
        logs = report["logs"][:]
        for message in (
            "Text widths use a portable estimate. Review pixel-based findings before accepting.",
            "OnSplitSubtitle is unavailable in manual plugin review.",
        ):
            if logs and logs[0] == message:
                logs.pop(0)
        case = {"findings": findings(report), "changes": changes(report), "logs": logs}
        general = report.get("general")
        if general and (mode == "check" or general["status"] or general["columns"]):
            case.update(status=general["status"], columns=general["columns"])
        cases[name] = case
        return report

    for path in sorted(temp.glob("*.js")):
        report = record("check." + path.stem, path.name)
        clean = ROOT / "clean.srt"
        record("clean.check." + path.stem, path.name, source=clean)
        if report["canFix"]:
            record("clean.fix." + path.stem, path.name, "preview", source=clean)
            record("fix." + path.stem, path.name, "preview")
    for name, case in cases.items():
        if name.startswith("clean."):
            compare({"findings": [], "changes": {}, "logs": []}, case, name)
        elif name.startswith("check.") and not case["findings"]:
            raise ValueError(f"{name}: expected at least one finding")
        elif name.startswith("fix.") and not case["changes"]:
            raise ValueError(f"{name}: expected a proposed edit")
    record("neighbor", "overlapping.js", "preview", ParamMode=3)
    record("styled", GENERAL, source=ROOT / "styled.ass", selection="2")
    actions = record("selection", GENERAL, selection="2,3")["general"]["actions"]
    # VSF gives manual previews of callbacks its own captions. Compare script
    # registrations separately and keep the full callback observations below.
    def registrations(entries, count):
        registered = {key: title for key, title in entries.items() if key not in HOOKS}
        if len(registered) != count or not HOOKS.issubset(entries):
            raise ValueError(f"Expected {count} registered actions and four hooks, got {sorted(entries)}")
        return registered

    cases["actions"] = registrations(actions, 18)
    for action in actions:
        if action != "JSAction_SplitAtCursor":
            multiline = {"JSAction_OneLineText", "JSAction_ToggleDialogue", "OnSplitSubtitle"}
            selection = "3" if action in multiline else "4"
            record(action, GENERAL, "preview", selection=selection, Action=action)
    # Run the real second pass on the saved first pass, including the duration
    # changes that cannot be exercised by running either action on plain text.
    with tempfile.TemporaryDirectory() as folder:
        source = ROOT / "resync.srt"
        for number, name in [(1, "marked"), (2, "finished")]:
            action = f"JSAction_Resync{number}"
            case = f"resync.{name}"
            report = record(case, GENERAL, "preview", source, destination=number == 2, Action=action)
            output = Path(folder) / f"resync-{name}.srt"
            receipt = run(cli, source, temp / "manifest.json", temp / "context.json",
                          "apply", "1", review=report["reviewId"], output=output, Action=action)
            digest = hashlib.sha256(output.read_bytes()).hexdigest()
            compare(report["outputSha256"], digest, case + ".preview")
            compare(receipt["outputSha256"], digest, case + ".saved")
            compare((ROOT / output.name).read_bytes() + b"\n", output.read_bytes(), case + ".srt")
            source = output

    record("split.styled", GENERAL, "preview", source=ROOT / "split.ass",
           selection="3", Action="OnSplitSubtitle")
    if selected:
        editor = record("editor", GENERAL, span=[5, 12])["general"]["actions"]
        cases["editorActions"] = registrations(editor, 19)
        for action in ["ToggleCase", "MaskText", "SplitAtCursor"]:
            span = [5, 5] if action == "SplitAtCursor" else [5, 12]
            record("selected." + action, GENERAL, "preview", span=span, Action="JSAction_" + action)
        record("selected.atEnd", GENERAL, "preview", span=[17, 17], Action="JSAction_SplitAtCursor")
    source = ROOT / "width.srt"
    for mode in [2, 3]:
        for font in ["Arial", "VSF Absent Font"]:
            record(f"width.{mode}.{font}", "line.js", "preview", source,
                   ParamMode=mode, ParamFont=f"{font},18,1")
    for cue in range(1, 12):
        record(f"pixels.{cue}", GENERAL, source=source, selection=str(cue))
    cases["rawWidths"] = findings(run(cli, source, ROOT / "width/manifest.json",
                                      ROOT / "context.json"))
    cases["callbackOrder"] = findings(run(cli, ROOT / "styled.ass", CONTROL / "manifest.json",
                                          ROOT / "context.json", selection="2,3"))
    return cases


def media(output):
    """Generate an AVI and matching VSS sidecar on a machine with FFmpeg."""
    cuts = load(ROOT / "context.json")["scenes"]["cutsMs"]
    output.mkdir()
    write_clip(output / "quai", cuts)
    write_clip(output / "destination", destination_cuts(cuts))


def write_clip(stem, cuts):
    filters = []
    for i, cut in enumerate(cuts):
        color = "0x174653" if i % 2 == 0 else "0x472d58"
        filters.append(f"drawbox=color={color}:t=fill:enable='gte(n,{cut // 40})'")
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-n",
        "-f", "lavfi", "-i", "color=color=0x472d58:size=640x360:rate=25:duration=24",
        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=24",
        "-vf", ",".join(filters), "-threads", "1", "-c:v", "mjpeg",
        "-c:a", "pcm_s16le", stem.with_suffix(".avi"),
    ], check=True, timeout=60)
    lines = ["SceneChangeFormatVersion=1", *(f"00:00:{ms // 1000:02}.{ms % 1000:03}" for ms in cuts)]
    stem.with_suffix(".scenechange").write_bytes(("\r\n".join(lines) + "\r\n").encode("ascii"))


def prepare(exe, output):
    """Prepare a fresh folder. Never launch, change or distribute the legacy host."""
    if not exe.is_file():
        raise ValueError(f"Missing executable: {exe}")
    with tempfile.TemporaryDirectory() as name:
        copy_pack(exe.parent / "jsplugin", Path(name))
    files = [exe, *sorted(exe.parent.glob("*.dll"))]
    metadata = {
        "host": "Windows VSS",
        "platform": platform.platform(),
        "sha256": {file.name: hashlib.sha256(file.read_bytes()).hexdigest() for file in files},
        "pack": PACK,
        "context": load(ROOT / "context.json"),
        "dpi": None,
        "font": "Arial,18,1",
        "cases": {},
    }
    output.mkdir()
    for path in [CONTROL / "source.srt", ROOT / "dialogue.srt", ROOT / "clean.srt", ROOT / "styled.ass",
                 ROOT / "split.ass", ROOT / "width.srt", ROOT / "resync.srt"]:
        text = path.read_text(encoding="utf-8-sig").replace("\n", "\r\n")
        legacy = b"\xff\xfe" + text.encode("utf-16-le")
        (output / path.name).write_bytes(legacy)
    write(output / "windows.json", metadata)


def check_widths(cases):
    widths = {k: {"findings": v["findings"], "changes": v["changes"]}
              for k, v in cases.items() if k.startswith("width.")}
    widths["columns"] = [cases[f"pixels.{i}"]["columns"][5::2] for i in range(1, 12)]
    compare(load(ROOT / "pack-widths.json"), widths)


def negative_controls():
    expected = {"1": {"endMs": 1820, "text": "Léa, ATTENDS ici."}}
    for field, altered in (("endMs", 1821), ("text", "Léa, attends ICI.")):
        try:
            compare(expected, {"1": {**expected["1"], field: altered}}, "changes")
        except ValueError as error:
            if f"changes.1.{field}" in str(error):
                continue
            raise
        raise AssertionError(f"Undetected difference in {field}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("check")
    check.add_argument("cli", type=Path)
    pack = commands.add_parser("capture")
    pack.add_argument("cli", type=Path)
    pack.add_argument("jsplugin", type=Path)
    pack.add_argument("output", type=Path)
    pack.add_argument("--selected", action="store_true")
    diff = commands.add_parser("compare")
    diff.add_argument("reference", type=Path)
    diff.add_argument("actual", type=Path)
    diff.add_argument("--case", action="append", default=[])
    host = commands.add_parser("prepare")
    host.add_argument("exe", type=Path)
    host.add_argument("output", type=Path)
    video = commands.add_parser("media")
    video.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.command == "media":
        media(args.output)
        return
    if args.command == "prepare":
        prepare(args.exe, args.output)
        return
    if args.command == "compare":
        expected, actual = load(args.reference), load(args.actual)
        compare(PACK, expected["pack"], "reference.pack")
        compare(PACK, actual["pack"], "actual.pack")
        compare(expected["context"], actual["context"], "context")
        if not expected["cases"]:
            raise ValueError("No reference observations")
        if args.case:
            for name in args.case:
                if name not in expected["cases"] or name not in actual["cases"]:
                    raise ValueError(f"Missing observation for {name}")
                compare(expected["cases"][name], actual["cases"][name], name)
        else:
            compare(expected["cases"], actual["cases"])
        print("Exact match:", len(args.case or actual["cases"]), "cases")
        return
    with tempfile.TemporaryDirectory() as name:
        temp = Path(name)
        cli = args.cli.resolve()
        if sys.platform == "win32" and not cli.suffix:
            cli = cli.with_suffix(".exe")
        if args.command == "check":
            negative_controls()
            compare(load(ROOT / "vsf-controls.json"), controls(cli, temp))
            print("Historical fix and offline VSF probes passed")
            return
        if args.output.exists():
            raise ValueError(f"Choose a new output file: {args.output}")
        copy_pack(args.jsplugin, temp)
        cases = capture(cli, temp, args.selected)
        compare(cases, capture(cli, temp, args.selected), "repeat")
        write(args.output, {"host": f"VSF {platform.platform()}",
                            "sha256": hashlib.sha256(cli.read_bytes()).hexdigest(),
                            "context": load(ROOT / "context.json"),
                            "pack": PACK, "cases": cases}, mode="x")
        check_widths(cases)
        print(len(cases), "cases repeated exactly")


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        sys.exit(str(error))
