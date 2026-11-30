"""Build-path transport must preserve exact paths without injecting CI variables."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('native_build_paths', Path(__file__).resolve().parents[2] / 'scripts/native-build-paths.py')
paths = importlib.util.module_from_spec(spec)
spec.loader.exec_module(paths)


class BuildPathTests(unittest.TestCase):
    def test_record_and_export_exact_absolute_paths(self):
        for platform, libraries in paths.LIBRARIES.items():
            with self.subTest(platform=platform), tempfile.TemporaryDirectory() as temporary:
                root = Path(temporary).resolve()
                (root / 'target/native' / platform).mkdir(parents=True)
                env = {'VSF_NATIVE_PLATFORM': platform, 'CARGO_TARGET_DIR': 'cargo'}
                for library in libraries:
                    env[f'VSF_{library}_BUILD'] = f'{library} sdk with spaces'
                    env[f'VSF_{library}_KEY'] = 'a' * 64
                old = Path.cwd()
                try:
                    os.chdir(root)
                    paths.record(env)
                finally:
                    os.chdir(old)
                manifest = root / 'target/native' / platform / 'build-paths.json'
                output = root / 'github-env'
                paths.export(manifest, output)
                expected = {name: str(root / value) if name in paths.PATH_FIELDS else value
                            for name, value in env.items() if name != 'VSF_NATIVE_PLATFORM'}
                self.assertEqual(dict(line.split('=', 1) for line in output.read_text().splitlines()), expected)

    def test_invalid_manifest_cannot_partially_append_environment(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            output = root / 'env'
            manifest = root / 'manifest.json'
            values = {'CARGO_TARGET_DIR': str(root)}
            for lib in paths.LIBRARIES['macos']:
                values[f'VSF_{lib}_BUILD'] = str(root / lib)
                values[f'VSF_{lib}_KEY'] = 'a' * 64
            for field, invalid in [('CARGO_TARGET_DIR', item) for item in
                                   ('relative', str(root) + '\nINJECTED=yes', str(root) + '\rX=yes', 1)] + [
                                       ('VSF_ANGLE_KEY', 'not-a-key'), ('VSF_ANGLE_KEY', 'a' * 64 + '\nX=y')]:
                with self.subTest(field=field, invalid=invalid):
                    output.write_text('unchanged')
                    manifest.write_text(json.dumps({**values, field: invalid}))
                    with self.assertRaises(ValueError):
                        paths.export(manifest, output)
                    self.assertEqual(output.read_text(), 'unchanged')
            manifest.write_text(json.dumps({'UNEXPECTED': str(root)}))
            with self.assertRaises(ValueError):
                paths.export(manifest, output)

    def test_release_compilation_uses_make_without_changing_signing_job(self):
        root = Path(__file__).resolve().parents[2]
        for platform in ('macos', 'linux', 'windows'):
            workflow = (root / '.github/workflows' / f'{platform}-package.yml').read_text()
            self.assertIn('make app JOBS=3 PYTHON=python', workflow)
            self.assertNotIn('npm run tauri -- build', workflow)
            self.assertNotIn('cargo build --locked', workflow)
            self.assertIn('scripts/application-sources.py', workflow)
            self.assertIn(f'scripts/package-{platform}.py', workflow)
            self.assertIn('native-build-paths.py github', workflow)
        mac = (root / '.github/workflows/macos-package.yml').read_text()
        self.assertIn('scripts/sign-macos.py', mac)
        self.assertIn("github.ref == 'refs/heads/main'", mac)
        self.assertIn('${{ env.VSF_ANGLE_KEY }}', mac)
        self.assertNotIn("hashFiles('target/native/macos/build-paths.json')", mac)

    def test_cold_and_warm_angle_cache_paths(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / '.github/workflows/macos-package.yml').read_text()
        package = workflow.split('  package:\n', 1)[1].split('  decoder-parity:', 1)[0]
        restore = package.split('uses: actions/cache/restore@', 1)[1].split('      - ', 1)[0]
        self.assertNotIn('fail-on-cache-miss: true', restore)
        audit = package.index('python scripts/package-macos.py')
        save = package.index('uses: actions/cache/save@')
        self.assertLess(package.index('run: make app'), audit)
        self.assertLess(audit, save)
        save_step = package[:save].rsplit('      - name:', 1)[1] + package[save:].split('      - ', 1)[0]
        self.assertIn("github.ref == 'refs/heads/main'", save_step)
        self.assertIn("steps.angle-cache.outputs.cache-hit != 'true'", save_step)
        self.assertIn('steps.angle-cache.outputs.cache-primary-key', save_step)
        for asset in ('/sdk', '/build-receipt.json', '/.complete'):
            self.assertIn('VSF_ANGLE_BUILD }}' + asset, restore)
            self.assertIn('VSF_ANGLE_BUILD }}' + asset, save_step)

    def test_desktop_builds_strict_frontend_once(self):
        root = Path(__file__).resolve().parents[2]
        desktop = (root / '.github/workflows/checks.yml').read_text().split('  desktop:\n', 1)[1]
        scripts = json.loads((root / 'package.json').read_text())['scripts']
        self.assertIn('npm run check', scripts['build'])
        self.assertIn('svelte-check', scripts['check'])
        self.assertEqual(json.loads((root / 'src-tauri/tauri.conf.json').read_text())
                         ['build']['beforeBuildCommand'], 'npm run build')
        steps = [line.strip().removeprefix('- run: ') for line in desktop.splitlines()]
        tauri = [step for step in steps if step.startswith('npm run tauri -- build')]
        direct = ['npm run build', 'npm run build:desktop-test']
        self.assertEqual(sum(step in direct for step in steps) +
                         sum('--config .github/tauri.prebuilt.json' not in step for step in tauri), 1)
        self.assertLess(desktop.index(tauri[0]), desktop.index('npm run ipc:check'))
        self.assertIn('--features desktop-e2e --config tests/desktop/tauri.test.json', desktop)
        self.assertIn('cargo build --locked -p vsf-cli', desktop)
        overlay = json.loads((root / '.github/tauri.prebuilt.json').read_text())
        self.assertIsNone(overlay['build']['beforeBuildCommand'])
