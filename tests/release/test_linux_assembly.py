"""Real ELF relocation control; source licensing/install tests are separate."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
SPEC = importlib.util.spec_from_file_location("package_linux", ROOT / "scripts/package-linux.py")
PACKAGER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PACKAGER)


class LddGraph(unittest.TestCase):
    def test_loader_without_arrow_is_part_of_the_graph(self):
        actual = PACKAGER.parse_ldd("""
        linux-vdso.so.1 (0x00007ffe8cdaa000)
        libc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x00007f18800d0000)
        /lib64/ld-linux-x86-64.so.2 (0x00007f18802e0000)
        """)
        self.assertEqual(actual, {
            "libc.so.6": Path("/lib/x86_64-linux-gnu/libc.so.6"),
            "ld-linux-x86-64.so.2": Path("/lib64/ld-linux-x86-64.so.2"),
        })
        with self.assertRaisesRegex(ValueError, "Unresolved ELF"):
            PACKAGER.parse_ldd("libmedia.so => not found")


class RuntimeProviders(unittest.TestCase):
    def test_partial_or_duplicate_package_mappings_fail(self):
        with tempfile.TemporaryDirectory() as directory:
            mapping = Path(directory) / "providers.tsv"
            row = "libasound.so.2\tlibasound2\tlibasound2t64\talsa-lib\talsa-lib"
            for invalid in (row.rsplit("\t", 1)[0], row + "\n" + row):
                with self.subTest(invalid=invalid):
                    mapping.write_text(invalid + "\n")
                    with self.assertRaises(ValueError):
                        PACKAGER.read_system_providers(mapping)

    def test_direct_system_edge_cannot_be_omitted(self):
        files = [{"path": "bin/vsf", "needed": ["libasound.so.2", "libmpv.so.2"]},
                 {"path": "lib/libmpv.so.2", "needed": ["libc.so.6"]}]
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "libasound"):
                PACKAGER.write_runtime_packages(Path(directory) / "providers.tsv", files, {"libc.so.6": "/lib/libc.so.6"})

    @unittest.skipUnless(os.name == "posix", "The Linux launcher executes POSIX shell programs")
    def test_launcher_passes_every_checked_soname_and_preserves_app_arguments(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            doc = root / "share/doc/visualsubforge"
            doc.mkdir(parents=True)
            names = sorted(PACKAGER.SYSTEM_PROVIDERS)
            (doc / "runtime-packages.tsv").write_text("".join(
                "\t".join([name, *PACKAGER.SYSTEM_PROVIDERS[name]]) + "\n" for name in names))
            binaries = root / "bin"
            binaries.mkdir()
            shutil.copy2(ROOT / "scripts/linux-portable/visualsubforge", binaries / "visualsubforge")
            for program, output in (("check-runtime", "checked"), ("visualsubforge.real", "opened")):
                script = binaries / program
                script.write_text(f'#!/bin/sh\nprintf "%s\\n" "$@" > {output}\n')
                script.chmod(0o755)
            subprocess.run([binaries / "visualsubforge", "with spaces", "*.srt"], cwd=root, check=True)
            self.assertEqual((root / "checked").read_text().splitlines(), names)
            self.assertEqual((root / "opened").read_text().splitlines(), ["with spaces", "*.srt"])


@unittest.skipUnless(sys.platform == "linux", "Requires Linux ELF and Debian package tools")
class LinuxAssembly(unittest.TestCase):
    def portable_fixture(self, root):
        home, distribution = root / 'My home', root / "package"
        home.mkdir()
        for command in ("bin/vsf", "bin/visualsubforge"):
            path = distribution / command
            path.parent.mkdir(exist_ok=True, parents=True)
            if command == "bin/visualsubforge":
                path.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/opened"\n')
            else:
                path.write_text("#!/bin/sh\nexit 0\n")
            path.chmod(0o755)
        for file in ("share/doc/visualsubforge/native-runtime.json",
                     "share/applications/visualsubforge.desktop",
                     "share/mime/packages/visualsubforge.xml",
                     "share/icons/hicolor/512x512/apps/visualsubforge.png"):
            path = distribution / file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
        for relative in ("applications/visualsubforge.desktop", "mime/packages/visualsubforge.xml"):
            shutil.copy2(ROOT / "scripts/linux-portable" / Path(relative).name, distribution / "share" / relative)
        for script in ("install.sh", "uninstall.sh"):
            shutil.copy2(ROOT / "scripts/linux-portable" / script, distribution / script)
        members = sorted(p for p in distribution.rglob("*") if p.is_file())
        (distribution / "FILES.sha256").write_text("".join(
            f"{PACKAGER.digest(p)}  {p.relative_to(distribution)}\n" for p in members))
        return home, distribution

    def test_matrix_checks_a_fresh_home_after_portable_removal(self):
        check = ROOT / "tests/release/linux-matrix-install.sh"
        with tempfile.TemporaryDirectory() as directory:
            home, package = self.portable_fixture(Path(directory))
            command = ["bash", check, "check-removal", home]
            for script in ("install.sh", "install.sh", "uninstall.sh"):
                subprocess.run([package / script], env={**os.environ, "HOME": str(home)}, check=True)
            subprocess.run(command, check=True)
            mime = home / ".local/share/mime"
            mime.mkdir(parents=True, exist_ok=True)
            (mime / "mime.cache").write_bytes(b"shared database")
            applications = home / ".local/share/applications"
            applications.mkdir(parents=True, exist_ok=True)
            # Newer desktop-file-utils on Arch also writes this second index.
            (applications / "intent.cache").write_bytes(b"shared database")
            subprocess.run(command, check=True)
            for entry in (home / "unexpected", mime / "types", mime / "dangling",
                          applications / "visualsubforge.desktop"):
                if entry.name == "dangling":
                    entry.symlink_to(home / "missing")
                else:
                    entry.write_text("application/x-visualsubforge-project" if entry.name == "types" else "data")
                self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)
                entry.unlink()

    def test_user_launcher_uses_installed_executable_and_checks_ownership(self):
        with tempfile.TemporaryDirectory() as directory:
            home, package = self.portable_fixture(Path(directory))
            home = home.rename(home.with_name('My "$' + chr(92) + '`% home'))
            env = {**os.environ, "HOME": str(home)}
            install = package / "install.sh"
            subprocess.run([install], env=env, check=True)
            public = home / ".local/share/applications/visualsubforge.desktop"
            executable = home / ".local/opt/visualsubforge/bin/visualsubforge"
            escape = {chr(92): chr(92) * 4, '"': chr(92) * 2 + '"',
                      '$': chr(92) * 2 + '$', '`': chr(92) * 2 + '`', '%': '%%'}
            quoted = ''.join(escape.get(c, c) for c in str(executable))
            self.assertIn(f'Exec="{quoted}" -- %F', public.read_text().splitlines())
            self.assertIn('Exec=visualsubforge', (package / 'share/applications/visualsubforge.desktop').read_text())
            subprocess.run([install], env=env, check=True)
            held = public.rename(public.with_suffix(".held"))
            public.write_text("user-owned entry")
            blocked = subprocess.run([package / "uninstall.sh"], env=env, capture_output=True)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertEqual(public.read_text(), "user-owned entry")
            public.unlink()
            held.rename(public)
            unrelated = public.with_name("another.desktop")
            other = "[Desktop Entry]\nType=Application\nName=Other\nExec=/bin/true\n"
            unrelated.write_text(other)
            subprocess.run([package / "uninstall.sh"], env=env, check=True)
            self.assertFalse(public.exists() or public.is_symlink())
            self.assertEqual(unrelated.read_text(), other)

    @unittest.skipUnless(all(shutil.which(command) for command in
                             ("gio", "update-mime-database", "update-desktop-database")),
                         "Requires desktop MIME utilities")
    def test_project_opens_from_file_manager_and_preserves_video_default(self):
        with tempfile.TemporaryDirectory() as directory:
            home, package = self.portable_fixture(Path(directory))
            data = home / ".local/share"
            config = home / ".config"
            config.mkdir()
            env = {**os.environ, "HOME": str(home), "XDG_DATA_HOME": str(data),
                   "XDG_CONFIG_HOME": str(config), "LC_ALL": "C.UTF-8"}
            # Keep the association check independent of a running desktop session.
            env.pop("DBUS_SESSION_BUS_ADDRESS", None)
            applications = data / "applications"
            applications.mkdir(parents=True)
            (applications / "movie.desktop").write_text(
                "[Desktop Entry]\nType=Application\nName=Movie\nExec=/bin/true %f\nMimeType=video/x-matroska;\n")
            defaults = config / "mimeapps.list"
            defaults.write_text("[Default Applications]\nvideo/x-matroska=movie.desktop\n")
            subprocess.run([package / "install.sh"], env=env, check=True)

            def handlers(mime):
                return subprocess.check_output(["gio", "mime", mime], env=env, text=True)

            self.assertIn("movie.desktop", handlers("video/x-matroska").splitlines()[0])
            self.assertIn("visualsubforge.desktop", handlers("video/x-matroska"))
            self.assertIn("visualsubforge.desktop", handlers("application/x-visualsubforge-project").splitlines()[0])
            project = home / "Épisode 01.vsfproject"
            project.write_text("{}")
            subprocess.run(["gio", "open", project], env=env, check=True, timeout=10)
            opened = home / "opened"
            for _ in range(100):
                if opened.is_file() and opened.read_text().splitlines() == ["--", str(project)]:
                    break
                time.sleep(0.02)
            self.assertEqual(opened.read_text().splitlines(), ["--", str(project)])
            subprocess.run([package / "uninstall.sh"], env=env, check=True)
            self.assertNotIn("visualsubforge.desktop", handlers("video/x-matroska"))
            self.assertIn("movie.desktop", handlers("video/x-matroska").splitlines()[0])
            self.assertFalse((data / "mime/packages/visualsubforge.xml").is_symlink())

    def test_system_launcher_links_the_verified_desktop_entry(self):
        # Exercise the real fixed system paths only inside a private mount namespace.
        unshare = shutil.which("unshare")
        if not unshare or os.geteuid() != 0 or subprocess.run(
                [unshare, "--mount", "true"], capture_output=True).returncode:
            self.skipTest("requires an isolated Linux mount namespace with root privileges")
        with tempfile.TemporaryDirectory() as directory:
            _, package = self.portable_fixture(Path(directory))
            subprocess.run([unshare, "--mount", "--propagation", "private", "sh", "-ec", """
                mount -t tmpfs tmpfs /usr/local
                mount -t tmpfs tmpfs /opt
                "$1/install.sh" --system
                entry=/usr/local/share/applications/visualsubforge.desktop
                test "$(readlink "$entry")" = /opt/visualsubforge/share/applications/visualsubforge.desktop
                cmp "$entry" "$1/share/applications/visualsubforge.desktop"
                "$1/uninstall.sh" --system
                test ! -L "$entry"
            """, "_", package], check=True)

    def test_reinstall_checks_command_permissions(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            home, distribution = self.portable_fixture(root)
            def install():
                return subprocess.run([distribution / "install.sh"], env={**os.environ, "HOME": str(home)},
                                      capture_output=True, text=True)
            self.assertEqual(install().returncode, 0)
            self.assertEqual(install().returncode, 0)
            public_cli = home / ".local/bin/vsf"
            subprocess.run([public_cli], check=True)
            public_cli.resolve().chmod(0o644)
            result = install()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("bin/vsf", result.stderr)
            public_cli.resolve().chmod(0o755)
            subprocess.run([public_cli], check=True)
            (distribution / "bin/vsf").chmod(0o644)
            result = install()
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("bin/vsf", result.stderr)

    def test_reinstall_verifies_launcher_without_diffutils(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            home, package = self.portable_fixture(root)
            commands = root / "commands"
            commands.mkdir()
            for name in ("awk", "cat", "chmod", "cp", "cut", "dirname", "find", "ln", "mkdir", "mktemp",
                         "mv", "printf", "readlink", "rm", "rmdir", "sha256sum", "wc"):
                executable = shutil.which(name)
                self.assertIsNotNone(executable, f"Missing test prerequisite: {name}")
                (commands / name).symlink_to(executable)
            env = {**os.environ, "HOME": str(home), "PATH": str(commands)}
            install = package / "install.sh"
            uninstall = package / "uninstall.sh"
            subprocess.run([install], env=env, check=True)
            subprocess.run([install], env=env, check=True)

            launcher = home / ".local/opt/visualsubforge/.install-desktop"
            original = launcher.read_bytes()
            changed = original + b"\n"
            launcher.write_bytes(changed)
            for script, message in ((install, "Refusing to overwrite"), (uninstall, "modified installation")):
                with self.subTest(script=script.name):
                    result = subprocess.run([script], env=env, capture_output=True, text=True)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(message, result.stderr)
                    self.assertEqual(launcher.read_bytes(), changed)

            launcher.write_bytes(original)
            # Emit the exact expected bytes, then fail the generator.
            awk = commands / "awk"
            awk.rename(commands / "real-awk")
            awk.write_text('#!/bin/sh\nreal-awk "$@" || exit $?\n'
                           '[ "$2" != ./share/applications/visualsubforge.desktop ]\n')
            awk.chmod(0o755)
            failed = subprocess.run([install], env=env, capture_output=True, text=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertIn("Refusing to overwrite", failed.stderr)
            self.assertEqual(launcher.read_bytes(), original)
            (commands / "real-awk").replace(awk)
            subprocess.run([uninstall], env=env, check=True)
            self.assertFalse(launcher.exists())

    def test_private_library_survives_sdk_removal_and_inputs_stay_unchanged(self):
        with tempfile.TemporaryDirectory(prefix="vsf ELF assembly ") as directory:
            root = Path(directory)
            sdk = root / "sdk"
            sdk.mkdir()
            (sdk / "answer.c").write_text("int answer(void) { return 42; }\n")
            subprocess.run(["cc", "-shared", "-fPIC", str(sdk / "answer.c"), "-Wl,-soname,libanswer.so.1",
                            "-o", str(sdk / "libanswer.so.1")], check=True)
            (sdk / "main.c").write_text('#include <stdio.h>\nextern int answer(void);\n'
                                       'int main(void) { printf("%d\\n", answer()); return 0; }\n')
            main = sdk / "visualsubforge"
            subprocess.run(["cc", str(sdk / "main.c"), str(sdk / "libanswer.so.1"),
                            f"-Wl,-rpath,{sdk}", "-o", str(main)], check=True)
            binaries = {"visualsubforge": main}
            for name in ("vsf", "ffmpeg", "ffprobe"):
                binaries[name] = sdk / name
                shutil.copy2(main, binaries[name])
            originals = {path: PACKAGER.digest(path) for path in sdk.iterdir()}
            platform = set(PACKAGER.dependencies(Path("/bin/true"), os.environ).values())
            args = argparse.Namespace(**binaries, output=root / "output", library_dir=[sdk],
                                      native_source=[], native_notices=[])
            # This fixture has no distro media libraries. Keep source download
            # checks in the real hosted package, not in a network-dependent unit test.
            def no_sources(packages, destination, notices):
                self.assertEqual(packages, {})
                destination.mkdir()
            # Even a resolved dependency must have a reviewed provider. Exercise
            # both failure paths with the same real SDK library and RUNPATH.
            for name, system, search, error in (
                ("unreviewed", platform, [], "Unreviewed system library"),
                ("overlap", platform | {root / "system/libanswer.so.2"}, [sdk], "overlaps system runtime"),
            ):
                with self.subTest(name=name), patch.object(PACKAGER, "platform_runtime", return_value=system):
                    trial = argparse.Namespace(**{**vars(args), "library_dir": search, "output": root / name})
                    with self.assertRaisesRegex(ValueError, error):
                        PACKAGER.assemble(trial)
            with patch.object(PACKAGER, "platform_runtime", return_value=platform), \
                    patch.object(PACKAGER, "collect_distro_sources", side_effect=no_sources), \
                    patch.object(PACKAGER, "release_version", return_value="0.3.2-beta.10"):
                PACKAGER.assemble(args)
            self.assertEqual(originals, {path: PACKAGER.digest(path) for path in originals})
            sdk.rename(root / "hidden-sdk")
            private = args.output / "root/usr/lib/visualsubforge"
            env = {key: value for key, value in os.environ.items() if not key.startswith("LD_")}
            result = subprocess.check_output([str(private / "bin/vsf")], env=env, text=True)
            self.assertEqual(result, "42\n")
            receipt = json.loads((args.output / "assembly-receipt.json").read_text())
            self.assertIn("libc6 (>= 2.35)", receipt["platform_dependencies"])
            deb = args.output / receipt["artifact"]["file"]
            description = subprocess.check_output(["dpkg-deb", "-f", deb, "Description"], text=True)
            self.assertEqual(description.splitlines()[0], "VisualSubForge subtitle editor and resync CLI")
            for item in receipt["files"]:
                self.assertEqual(PACKAGER.digest(private / item["path"]), item["sha256"])
            self.assertEqual(PACKAGER.digest(args.output / receipt["artifact"]["file"]), receipt["artifact"]["sha256"])
            extracted = root / "tar"
            with tarfile.open(args.output / receipt["tarball"]["file"]) as tar:
                tar.extractall(extracted, filter="data")
            distribution, = extracted.iterdir()
            self.assertEqual(receipt["version"], "0.3.2-beta.10")
            self.assertEqual(subprocess.check_output(["dpkg-deb", "-f", deb, "Version"], text=True).strip(),
                             "0.3.2~beta.10")
            subprocess.run([sys.executable, ROOT / "tests/release/linux-runtime-receipt.py",
                            distribution, deb], check=True)
            payload = {p.relative_to(private): p.read_bytes() for p in private.rglob("*") if p.is_file()}
            self.assertEqual(payload, {p.relative_to(distribution): p.read_bytes()
                                       for p in distribution.rglob("*") if p.is_file()})
            home = root / "home with spaces"
            home.mkdir()
            installed = home / ".local/opt/visualsubforge"
            install_env = {**env, "HOME": str(home)}
            for _ in range(2):
                subprocess.run([distribution / "install.sh"], env=install_env, check=True)
                self.assertEqual((home / ".local/bin/vsf").resolve(), installed / "bin/vsf")
            (installed / "my file").touch()
            blocked = subprocess.run([distribution / "uninstall.sh"], env=install_env, capture_output=True)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertTrue((installed / "my file").exists())
            (installed / "my file").unlink()
            subprocess.run([installed / "uninstall.sh"], env=install_env, check=True)
            self.assertFalse(installed.exists())
            # Shared MIME and desktop databases may remain after removal.
            self.assertFalse((home / ".local/bin").exists())
            self.assertFalse((home / ".local/opt").exists())
            self.assertFalse(any("visualsubforge" in p.name for p in home.rglob("*")))
            unrelated = home / ".local/bin/visualsubforge"
            unrelated.parent.mkdir(parents=True)
            unrelated.write_text("existing program")
            blocked = subprocess.run([distribution / "install.sh"], env=install_env, capture_output=True)
            self.assertNotEqual(blocked.returncode, 0)
            self.assertEqual(unrelated.read_text(), "existing program")
            self.assertFalse(installed.exists())
