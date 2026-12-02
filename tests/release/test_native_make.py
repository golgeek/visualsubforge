"""Failure/publication controls and native Make profile contracts, without SDKs."""
import os
import plistlib
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]


@unittest.skipIf(os.name == 'nt', 'POSIX shell controls; Windows needs an MSYS2 run')
class NativeMakeTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.output = self.root / 'app with spaces'
        self.backups = self.root / '.app with spaces.backups'
        self.marker = self.backups / '.visualsubforge-publisher'

    def run_script(self, name, *arguments, check=True, env=None):
        return subprocess.run(['bash', str(ROOT / 'scripts' / name), str(self.output),
                               *arguments], cwd=ROOT, capture_output=True, text=True,
                              check=check, env=env)

    def publish(self, version, **options):
        return self.run_script('native-publish.sh', 'bash', '-ec',
                               'mkdir "$1"; echo "$2" > "$1/version"', '_',
                               '{output}', version, **options)

    def stub(self, name, script):
        path = self.root / name
        path.write_text('#!/bin/sh\n' + script + '\n')
        path.chmod(0o755)
        return {**os.environ, 'PATH': str(self.root) + os.pathsep + os.environ['PATH']}

    def test_publish_creates_private_directories_without_a_later_chmod(self):
        # MSYS2 on NTFS can create the directory and then fail mkdir -m's chmod.
        env = self.stub('mkdir', 'if [ "$1" = -m ]; then\n'
                        '    "$REAL_MKDIR" "$3" || exit 1\n'
                        '    echo "cannot change permissions" >&2; exit 1\n'
                        'fi\nexec "$REAL_MKDIR" "$@"')
        env['REAL_MKDIR'] = shutil.which('mkdir')
        lock = self.root / '.app with spaces.publish-lock'
        mode = self.root / 'lock-mode'
        first = self.run_script('native-publish.sh', 'bash', '-ec',
                                'ls -ld "$2" > "$3"; mkdir "$1"; echo one > "$1/version"',
                                '_', '{output}', lock, mode, env=env, check=False)
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(mode.read_text()[:10], 'drwx------')
        self.publish('two', env=env)
        self.assertFalse(lock.exists())
        self.assertEqual(self.backups.stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.output / 'version').read_text(), 'two\n')
        previous, = self.backups.glob('previous-*')
        self.assertEqual((previous / 'version').read_text(), 'one\n')

    def test_stage_and_publish_keep_literal_output_names(self):
        for script in ('native-stage.sh', 'native-publish.sh'):
            with self.subTest(script=script):
                self.output = self.root / f'{script} & path'
                self.run_script(script, 'mkdir', '-p', '{output}/nested')
                self.assertTrue((self.output / 'nested').is_dir())

    def test_stage_failed_attempt_is_preserved_and_retry_completes(self):
        result = self.run_script('native-stage.sh', 'bash', '-c',
                                 'mkdir "$1"; echo broken > "$1/log"; exit 7', '_',
                                 '{output}', check=False)
        self.assertEqual(result.returncode, 7)
        self.assertFalse((self.output / '.complete').exists())
        self.run_script('native-stage.sh', 'mkdir', '{output}')
        self.assertTrue((self.output / '.complete').exists())
        failures = list(self.root.glob('*.failed-*'))
        self.assertEqual(len(failures), 1)
        self.assertEqual((failures[0] / 'log').read_text(), 'broken\n')
        # The successful SDK is reused instead of running a new command.
        self.run_script('native-stage.sh', 'false')

    def test_failed_assembler_preserves_output_backup_and_pending_evidence(self):
        self.publish('one')
        self.publish('two')
        backup, = self.backups.glob('previous-*')
        result = self.run_script('native-publish.sh', 'bash', '-c',
                                 'mkdir "$1"; echo failure > "$1/log"; exit 8', '_',
                                 '{output}', check=False)
        self.assertEqual(result.returncode, 8)
        self.assertEqual((self.output / 'version').read_text(), 'two\n')
        self.assertEqual(set(self.backups.iterdir()), {self.marker, backup})
        self.assertEqual((backup / 'version').read_text(), 'one\n')
        pending, = self.root.glob('*.pending-*')
        self.assertEqual((pending / 'log').read_text(), 'failure\n')

    def test_concurrent_publishers_share_the_destination_lock(self):
        for existing in (False, True):
            with self.subTest(existing=existing):
                self.output = self.root / f'package-{existing}'
                if existing:
                    self.publish('old')
                staged = self.root / f'staged-{existing}'
                release = self.root / f'proceed-{existing}'
                command = ['bash', str(ROOT / 'scripts/native-publish.sh'), str(self.output),
                           'bash', '-ec', 'mkdir "$1"; echo first > "$1/version"; touch "$2"; '
                           'while [[ ! -e "$3" ]]; do sleep 0.02; done', '_',
                           '{output}', str(staged), str(release)]
                with subprocess.Popen(command, stderr=subprocess.PIPE, text=True) as first:
                    try:
                        deadline = time.monotonic() + 5
                        while not staged.exists() and time.monotonic() < deadline:
                            time.sleep(0.02)
                        self.assertTrue(staged.exists())
                        second = self.publish('second', check=False)
                    finally:
                        release.touch()
                        _, errors = first.communicate(timeout=5)
                    self.assertEqual(first.returncode, 0, errors)
                self.assertNotEqual(second.returncode, 0)
                self.assertIn('busy', second.stderr.lower())
                self.assertEqual(list(self.output.iterdir()), [self.output / 'version'])
                self.assertEqual((self.output / 'version').read_text(), 'first\n')
                versions = self.root.glob(f'.{self.output.name}.backups/previous-*/version')
                self.assertEqual([p.read_text() for p in versions], ['old\n'] if existing else [])

    def test_three_publishes_retain_only_immediate_predecessor(self):
        self.publish('one')
        self.assertFalse(self.backups.exists())
        self.publish('two')
        oldest, = self.backups.glob('previous-*')
        note = self.backups / 'keep-me'
        note.write_text('untouched')
        self.publish('three')
        previous, = self.backups.glob('previous-*')
        self.assertFalse(oldest.exists())
        self.assertEqual((previous / 'version').read_text(), 'two\n')
        self.assertEqual((self.output / 'version').read_text(), 'three\n')
        self.assertEqual(set(self.backups.iterdir()), {self.marker, previous, note})
        self.assertTrue(self.marker.is_file())
        self.assertEqual(note.read_text(), 'untouched')
        self.assertFalse(list(self.output.rglob(self.marker.name)))

    def test_missing_output_keeps_newest_backup_by_mtime(self):
        self.publish('one')
        self.publish('two')
        newest, = self.backups.glob('previous-*')
        older = self.backups / 'previous-1'
        older.mkdir()
        os.utime(older, (1, 1))
        self.output.rename(self.root / 'moved aside')
        self.publish('three')
        self.assertEqual(set(self.backups.iterdir()), {self.marker, newest})
        self.assertEqual((newest / 'version').read_text(), 'one\n')
        self.assertEqual((self.output / 'version').read_text(), 'three\n')

    def test_failed_final_rename_restores_working_package(self):
        self.publish('one')
        self.publish('working')
        previous, = self.backups.glob('previous-*')
        env = self.stub('rename-python', 'case "$3" in *.pending-*) exit 1;; esac\nexec python3 "$@"')
        env['VSF_NATIVE_PYTHON'] = str(self.root / 'rename-python')
        result = self.publish('failed', check=False, env=env)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.output / 'version').read_text(), 'working\n')
        self.assertEqual(set(self.backups.iterdir()), {self.marker, previous})
        self.assertEqual((previous / 'version').read_text(), 'one\n')
        pending, = self.root.glob('*.pending-*')
        self.assertEqual((pending / 'version').read_text(), 'failed\n')

    def test_numeric_legacy_siblings_survive_rotation(self):
        siblings = [self.root / f'{self.output.name}.previous-{pid}' for pid in (12345, 1)]
        for sibling in siblings:
            sibling.mkdir()
            (sibling / 'data').write_bytes(sibling.name.encode() + b'\x00\xff')
        for version in ('one', 'two', 'three'):
            self.publish(version)
        previous, = self.backups.glob('previous-*')
        self.assertEqual((previous / 'version').read_text(), 'two\n')
        for sibling in siblings:
            self.assertEqual((sibling / 'data').read_bytes(), sibling.name.encode() + b'\x00\xff')

    def assert_refused_before_assembly(self):
        sentinel = self.root / 'assembler-ran'
        result = self.run_script('native-publish.sh', 'touch', sentinel, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(str(self.backups), result.stderr)
        self.assertFalse(sentinel.exists())
        self.assertEqual((self.output / 'version').read_text(), 'working\n')

    def test_unmarked_backup_directory_blocks_assembler(self):
        self.publish('working')
        self.backups.mkdir()
        foreign = self.backups / 'previous-12345'
        foreign.write_bytes(b'foreign data')
        self.assert_refused_before_assembly()
        self.assertEqual(list(self.backups.iterdir()), [foreign])
        self.assertEqual(foreign.read_bytes(), b'foreign data')

    def test_symlink_to_marked_backup_directory_blocks_assembler(self):
        self.publish('working')
        target = self.root / 'elsewhere'
        target.mkdir()
        (target / self.marker.name).touch()
        data = target / 'previous-12345'
        data.write_bytes(b'foreign data')
        self.backups.symlink_to(target, target_is_directory=True)
        self.assert_refused_before_assembly()
        self.assertEqual(self.backups.readlink(), target)
        self.assertEqual(set(target.iterdir()), {target / self.marker.name, data})
        self.assertEqual(data.read_bytes(), b'foreign data')

    def test_file_at_backup_path_blocks_assembler(self):
        self.publish('working')
        self.backups.write_bytes(b'foreign file')
        self.assert_refused_before_assembly()
        self.assertEqual(self.backups.read_bytes(), b'foreign file')

    def test_symlink_marker_blocks_assembler(self):
        self.publish('working')
        self.backups.mkdir()
        foreign = self.backups / 'previous-12345'
        foreign.write_bytes(b'foreign data')
        self.marker.symlink_to(foreign)
        self.assert_refused_before_assembly()
        self.assertEqual(self.marker.readlink(), foreign)
        self.assertEqual(set(self.backups.iterdir()), {self.marker, foreign})
        self.assertEqual(foreign.read_bytes(), b'foreign data')

    def test_mkdir_loser_does_not_claim_foreign_directory(self):
        self.publish('working')
        # Insert a foreign directory just before the publisher's mkdir.
        env = self.stub('mkdir', 'for last do :; done\n'
                        'if [ "$last" = "$BACKUPS" ]; then "$REAL_MKDIR" "$last"; fi\n'
                        'exec "$REAL_MKDIR" "$@"')
        env.update(BACKUPS=str(self.backups), REAL_MKDIR=shutil.which('mkdir'))
        result = self.publish('candidate', env=env, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(str(self.backups), result.stderr)
        self.assertEqual(list(self.backups.iterdir()), [])
        self.assertEqual((self.output / 'version').read_text(), 'working\n')

    def test_cleanup_failure_keeps_successful_package_and_retries(self):
        self.publish('one')
        self.publish('two')
        locked, = self.backups.glob('previous-*')
        # Model a locked Windows backup without depending on host permissions.
        env = self.stub('rm', 'if [ "$1" = -rf ]; then exit 1; fi\nexec "$REAL_RM" "$@"')
        env['REAL_RM'] = shutil.which('rm')
        result = self.publish('three', env=env)
        self.assertIn(f'Could not remove old package: {locked}', result.stderr)
        self.assertEqual((self.output / 'version').read_text(), 'three\n')
        self.assertEqual((locked / 'version').read_text(), 'one\n')
        self.assertCountEqual([p.read_text() for p in self.backups.glob('previous-*/version')],
                              ['one\n', 'two\n'])
        self.publish('four')
        previous, = self.backups.glob('previous-*')
        self.assertEqual((previous / 'version').read_text(), 'three\n')
        self.assertEqual((self.output / 'version').read_text(), 'four\n')

    def test_success_without_output_cannot_replace_app(self):
        self.output.mkdir()
        (self.output / 'old').touch()
        self.assertNotEqual(self.run_script('native-publish.sh', 'true', check=False).returncode, 0)
        self.assertTrue((self.output / 'old').exists())
        self.assertFalse(self.backups.exists())

    def test_nested_mac_package_output(self):
        self.run_script('native-publish.sh', 'mkdir', '-p', '{output}/VisualSubForge.app')
        self.assertTrue((self.output / 'VisualSubForge.app').is_dir())

    def test_invalid_job_limits_fail_before_build_or_package_changes(self):
        for jobs in ('0', '17', '-1', 'oops'):
            result = subprocess.run(['bash', str(ROOT / 'scripts/native-env.sh'),
                                     'make', 'release', jobs, 'python3', 'build'],
                                    cwd=ROOT, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('JOBS must be 1–16', result.stderr)
        result = subprocess.run(['bash', str(ROOT / 'scripts/build-ffmpeg-windows.sh'),
                                 str(self.output), '0'], cwd=ROOT, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(self.output.exists())

    def test_root_default_and_debug_install_profile(self):
        default = subprocess.check_output(['make', '-n'], cwd=ROOT, text=True)
        self.assertIn('"release"', default)
        self.assertNotIn('build-install', default)
        debug = subprocess.check_output(['make', '-n', 'debug', 'install'], cwd=ROOT, text=True)
        self.assertEqual(debug.count('"debug"'), 2)
        self.assertNotIn('"release"', debug)
        self.assertNotIn('build-install', debug)
        install = subprocess.check_output(['make', '-n', 'install'], cwd=ROOT, text=True)
        self.assertIn('build-install', install)

    def test_each_platform_builds_native_gui_and_matching_cli(self):
        # cygpath is used at Make parse time on Windows; no SDK is needed to
        # inspect that graph on a POSIX development host.
        cygpath = self.root / 'cygpath'
        cygpath.write_text('#!/bin/sh\nprintf "%s\\n" "$2"\n')
        cygpath.chmod(0o755)
        for platform in ('macos', 'linux', 'windows'):
            for profile in ('release', 'debug'):
                with self.subTest(platform=platform, profile=profile):
                    env = {**os.environ, 'PATH': str(self.root) + os.pathsep + os.environ['PATH'],
                           **{f'VSF_{lib}_BUILD': f'target/native/test-no-sdk/{lib}'
                              for lib in ('ANGLE', 'PLACEBO', 'MPV', 'FFMPEG', 'DOVI', 'MPV_SDK')},
                           'VSF_NATIVE_PLATFORM': platform, 'VSF_NATIVE_PROFILE': profile,
                           'VSF_NATIVE_PYTHON': 'python3', 'VSF_NATIVE_JOBS': '2',
                           'CARGO_TARGET_DIR': 'target/native/test-target'}
                    plan = subprocess.check_output(['make', '-n', '-f', 'build/native.mk', 'build', 'PYTHON=wrong-interpreter'],
                                                   cwd=ROOT, env=env, text=True)
                    features = 'macos-angle' if platform == 'macos' else 'media-prototype'
                    self.assertIn('--features ' + features + ',bundled-tools', plan)
                    self.assertIn('-p vsf-cli --features bundled-tools', plan)
                    self.assertIn('--mpv-build-receipt', plan)
                    self.assertNotIn('wrong-interpreter', plan)
                    self.assertIn('package-' + platform + '.py', plan)
                    self.assertNotIn('desktop-e2e', plan)
                    if platform == 'windows':
                        self.assertIn('env CC=clang CXX=clang++ python3 scripts/check-mpv-build.py', plan)
                    if profile == 'release':
                        self.assertIn('cargo build --locked --release', plan)
                        self.assertNotIn('build --debug', plan)
                    else:
                        self.assertIn('build --debug', plan)
                        self.assertNotIn('cargo build --locked --release', plan)

    @unittest.skipUnless(shutil.which('ditto'), 'macOS installation uses ditto')
    def test_install_copies_self_contained_app_to_selected_parent(self):
        package = self.root / 'package'
        executable = package / 'VisualSubForge.app/Contents/MacOS/visualsubforge'
        executable.parent.mkdir(parents=True)
        executable.write_text('#!/bin/sh\nexit 0\n')
        executable.chmod(0o755)
        destination = self.root / 'Applications with spaces'
        subprocess.run(['bash', str(ROOT / 'scripts/native-install.sh'), 'macos', str(package)],
                       cwd=ROOT, env={**os.environ, 'INSTALL_DIR': str(destination)},
                       check=True, capture_output=True)
        self.assertEqual((destination / 'VisualSubForge.app/Contents/MacOS/visualsubforge').read_bytes(),
                         executable.read_bytes())

    @unittest.skipUnless(shutil.which('codesign') and shutil.which('ditto'),
                         'strict macOS signature verification needs codesign and ditto')
    def test_signed_installs_and_restored_backup_pass_strict_verification(self):
        package = self.root / 'package'
        app = package / 'VisualSubForge.app'
        contents = app / 'Contents'
        executable = contents / 'MacOS/visualsubforge'
        executable.parent.mkdir(parents=True)
        shutil.copy('/usr/bin/true', executable)
        (contents / 'Info.plist').write_bytes(plistlib.dumps({
            'CFBundleExecutable': executable.name, 'CFBundleIdentifier': 'org.example.vsf',
            'CFBundlePackageType': 'APPL',
        }))
        resource = Path('Contents/Resources/version')
        (app / resource).parent.mkdir()
        destination = self.root / 'Applications with spaces'
        installed = destination / app.name
        backups = destination / '.VisualSubForge.app.backups'
        verify = ['codesign', '--verify', '--strict', '--deep', str(installed)]
        for version in ('one', 'two'):
            (app / resource).write_text(version)
            subprocess.run(['codesign', '--force', '--sign', '-', app], check=True)
            subprocess.run(['bash', 'scripts/native-install.sh', 'macos', package], cwd=ROOT,
                           env={**os.environ, 'INSTALL_DIR': str(destination)}, check=True,
                           capture_output=True)
            subprocess.run(verify, check=True)
            self.assertEqual((installed / resource).read_text(), version)
        previous, = backups.glob('previous-*')
        self.assertFalse(previous.name.endswith('.app'))
        self.assertTrue((backups / self.marker.name).is_file())
        self.assertFalse(any(p.suffix == '.app' for p in backups.parents))
        self.assertEqual(list(self.root.rglob(backups.name)), [backups])
        installed.rename(destination / 'second.app')
        subprocess.run(['mv', previous, installed], check=True)
        subprocess.run(verify, check=True)
        self.assertEqual((installed / resource).read_text(), 'one')
        self.assertEqual(list(backups.iterdir()), [backups / self.marker.name])

    def test_windows_installs_rotate_under_localappdata_and_preserve_foreign_sibling(self):
        package = self.root / 'package'
        executable = package / 'VisualSubForge/visualsubforge.exe'
        executable.parent.mkdir(parents=True)
        local = self.root / 'Local AppData'
        programs = local / 'Programs'
        installed = programs / 'VisualSubForge/visualsubforge.exe'
        foreign = programs / 'VisualSubForge.previous-1'
        foreign.mkdir(parents=True)
        (foreign / 'data').write_bytes(b'foreign')
        self.stub('cygpath', 'for last do :; done\nprintf "%s\\n" "$last"')
        env = self.stub('powershell.exe', 'exit 0')
        env.pop('INSTALL_DIR', None)
        env['LOCALAPPDATA'] = str(local)
        for version in ('one', 'two'):
            executable.write_text(version)
            subprocess.run(['bash', 'scripts/native-install.sh', 'windows', package], cwd=ROOT,
                           env=env, capture_output=True, check=True)
            self.assertEqual(installed.read_text(), version)
        backups = programs / '.VisualSubForge.backups'
        previous, = backups.glob('previous-*')
        self.assertEqual(set(backups.iterdir()), {backups / self.marker.name, previous})
        self.assertEqual((previous / executable.name).read_text(), 'one')
        self.assertEqual((foreign / 'data').read_bytes(), b'foreign')
