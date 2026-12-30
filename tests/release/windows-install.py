#!/usr/bin/env python3
"""Exercise the actual NSIS installer on a hosted Windows runner.

This is a fresh install path with a scrubbed PATH, not a clean consumer Windows
image. Native render/audio acceptance remains a separate manual gate.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def association(key, name=""):
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, key) as handle:
            return winreg.QueryValueEx(handle, name)[0]
    except FileNotFoundError:
        return None


def check_associations(installed, previous):
    expected = f'"{installed / "visualsubforge.exe"}" -- "%1"'
    if association(".vsfproject") != (previous[".vsfproject"] or "VisualSubForge.Project"):
        raise ValueError("Missing or overwritten project association")
    for key in ("VisualSubForge.Project", "VisualSubForge.File"):
        if association(key + r"\shell\open\command") != expected:
            raise ValueError(f"Incorrect open command for {key}")
    for ext in (".mkv", ".srt"):
        if association(ext) != previous[ext]:
            raise ValueError(f"Installer replaced the default for {ext}")
        if association(ext + r"\OpenWithProgids", "VisualSubForge.File") is None:
            raise ValueError(f"Missing Open with registration for {ext}")
        if association(rf"SystemFileAssociations\{ext}\shell\VisualSubForge\command") != expected:
            raise ValueError(f"Incorrect context menu command for {ext}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("package", "installer-dir", "probe", "output"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--fixtures", type=Path, default=ROOT / "tests/fixtures/generated/resync")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    installed = args.output.resolve() / "Installed Preview"
    installers = list(args.installer_dir.glob("*.exe"))
    if len(installers) != 1:
        raise ValueError(f"Expected one installer: {installers}")
    # NSIS requires /D last and without quotes, even when the directory has spaces.
    # Pass the exact Windows command line rather than subprocess's argv quoting.
    command = f'"{installers[0].resolve()}" /S /D={installed}'
    # The standalone runtime workflow also accepts historical installers
    # without associations. Only a fresh build has the installer recipe.
    config = args.package / "tauri.bundle.json"
    if config.exists():
        previous = {ext: association(ext) for ext in (".vsfproject", ".mkv", ".srt")}
        subprocess.run(command, timeout=300, check=True)
        check_associations(installed, previous)
        # Default updates and silent uninstalls must preserve both app data
        # locations. Create only fresh, uniquely named files in the runner.
        bundle_id = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())["identifier"]
        markers = []
        try:
            for variable in ("APPDATA", "LOCALAPPDATA"):
                directory = Path(os.environ[variable]) / bundle_id
                directory.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=directory, delete=False) as marker:
                    marker.write(b"preserve user settings")
                    markers.append(Path(marker.name))
            # Exercise the updater's silent reinstall and the ordinary uninstall.
            # NSIS requires both /D and _?= last and unquoted.
            update = f'"{installers[0].resolve()}" /S /UPDATE /D={installed}'
            uninstall = f'"{installed / "uninstall.exe"}" /S _?={installed}'
            for operation in (update, uninstall):
                subprocess.run(operation, timeout=300, check=True)
                if any(marker.read_bytes() != b"preserve user settings" for marker in markers):
                    raise ValueError(f"Installer changed application data during {operation}")
                if operation == update:
                    check_associations(installed, previous)
        finally:
            for marker in markers:
                marker.unlink(missing_ok=True)
        for ext, original in previous.items():
            if association(ext) != original:
                raise ValueError(f"Uninstaller changed the default for {ext}")
        for key in (r"VisualSubForge.Project\shell\open\command", r"VisualSubForge.File\shell\open\command",
                    r"SystemFileAssociations\.mkv\shell\VisualSubForge\command"):
            if association(key) is not None:
                raise ValueError(f"Uninstaller left a stale registration for {key}")
    subprocess.run(command, timeout=300, check=True)
    if config.exists():
        check_associations(installed, previous)
    receipt = json.loads((args.package / "assembly-receipt.json").read_text())
    for item in receipt["files"]:
        actual = hashlib.sha256((installed / item["path"]).read_bytes()).hexdigest()
        if actual != item["sha256"]:
            raise ValueError(f"Installer changed or omitted {item['path']}")
    # Native closure checks alone cannot detect missing source inventories or
    # license resources. Compare every assembled file with its installed copy.
    assembled = args.package / "VisualSubForge"
    installed_files = 0
    for source in sorted(assembled.rglob("*")):
        if not source.is_file():
            continue
        relative = source.relative_to(assembled)
        expected = hashlib.sha256(source.read_bytes()).digest()
        actual = hashlib.sha256((installed / relative).read_bytes()).digest()
        if actual != expected:
            raise ValueError(f"Installer changed or omitted resource {relative}")
        installed_files += 1
    # The PowerShell owner verifies and restores its temporary firewall rules.
    # Each CLI child has its own timeout; killing this owner prematurely would
    # bypass that cleanup. The hosted job still has an overall deadline.
    subprocess.run(["pwsh", "-NoProfile", "-NonInteractive", "-File",
                    ROOT / "tests/release/windows-offline.ps1", "-Bundle", installed,
                    "-Fixtures", args.fixtures.resolve(strict=True),
                    "-Output", args.output / "offline"], check=True)
    probe_bundle = args.output / "Unload Control"
    shutil.copytree(installed, probe_bundle)
    shutil.copy2(args.probe, probe_bundle / "dll-reload-probe.exe")
    mpv = list(probe_bundle.glob("*mpv*.dll"))
    if len(mpv) != 1:
        raise ValueError(f"Expected one installed mpv DLL: {mpv}")
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("VSF_", "LD_", "DYLD_", "PKG_CONFIG_"))}
    env["PATH"] = str(Path(env["SYSTEMROOT"]) / "System32")
    probe = subprocess.run([probe_bundle / "dll-reload-probe.exe", mpv[0], "reload", "unchanged"],
                           env=env, capture_output=True, text=True, timeout=60)
    (args.output / "dll-unload.log").write_text(probe.stdout + probe.stderr)
    if probe.returncode or "ggml_loaded=1" in probe.stdout or probe.stdout.count("handler_unchanged=1") != 10:
        raise ValueError(f"DLL unload control failed: {probe.returncode}: {probe.stdout}")
    modules = {Path(line.split(' ', 2)[2]).resolve(strict=True)
               for line in probe.stdout.splitlines() if line.startswith('loaded_module ')}
    if mpv[0].resolve() not in modules:
        raise ValueError('Loader module evidence does not include the packaged mpv')
    system = Path(env['SYSTEMROOT']).resolve(strict=True)
    expected = {item['path'].lower(): item['sha256'] for item in receipt['files']}
    loaded = []
    for path in sorted(modules):
        checksum = hashlib.sha256(path.read_bytes()).hexdigest()
        if path.is_relative_to(probe_bundle.resolve()):
            if path.name != 'dll-reload-probe.exe' and expected.get(path.name.lower()) != checksum:
                raise ValueError(f'Loaded private DLL does not match the package: {path}')
            origin = 'package or isolated probe'
        elif path.is_relative_to(system):
            origin = 'Windows runtime'
        else:
            raise ValueError(f'Loaded module escaped the package/Windows runtime: {path}')
        loaded.append({'path': str(path), 'sha256': checksum, 'origin': origin})
    evidence = {"status": "passed", "scope": "Hosted Windows Server 2022 runner; no clean-OS or GPU/audio claim",
                "installer_sha256": hashlib.sha256(installers[0].read_bytes()).hexdigest(),
                "installed_native_files_verified": len(receipt["files"]),
                "installed_files_verified": installed_files,
                "dll_unload_cycles": 3, "ggml_loaded": False,
                "observed_modules": loaded,
                "cli": "offline/cli/packaged-cli-check.json",
                "network_isolation": "offline/network-isolation.json"}
    (args.output / "install-check.json").write_text(json.dumps(evidence, indent=2) + "\n")


if __name__ == "__main__":
    main()
