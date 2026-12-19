#!/usr/bin/env python3
"""Run the production package's existing native smoke diagnostic and ordered exit.

Checks commands, timing, replacement and native render readiness. This does not
observe displayed pixels, speaker output, interactive dialogs or device latency.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import tempfile
import subprocess
import sys
import time


def color_patches(rgb):
    if len(rgb) != 384 * 128 * 3:
        raise ValueError('Expected a 384x128 RGB frame')
    patches = []
    for channel, x in enumerate((64, 192, 320)):
        offset = 3 * (64 * 384 + x)
        patch = list(rgb[offset:offset+3])
        # Generous margin for tone mapping, dithering and JPEG rounding.
        if patch[channel] - max(patch[:channel] + patch[channel+1:]) < 50:
            raise ValueError(f'Wrong primary at x={x}: {patch}')
        patches.append(patch)
    return patches


def windows_colors(root, ffmpeg, log, env):
    mapped = 'VSF Windows video: vo=gpu-next context=d3d11 profile=5 matrix=dolbyvision hwdec='
    if log.count(mapped) != 2 or mapped + 'no' not in log:
        raise ValueError('Expected mapped Profile 5 on D3D11 with automatic and software decode')
    if 'Falling back to software screenshot' in log:
        raise ValueError('Expected captures from the video renderer')
    result = {}
    for case in ('profile5-auto', 'profile5-software', 'profile81-auto', 'hdr10-auto', 'sdr-auto'):
        for second in (0, 1):
            image = root / 'rendered' / f'{case}-{second}.jpg'
            rgb = subprocess.check_output([ffmpeg, '-v', 'error', '-nostdin', '-i', image, '-frames:v', '1',
                                           '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], timeout=10, env=env)
            result[image.name] = color_patches(rgb)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ['executable', 'fixture', 'output']:
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--environment', required=True, help='Describe the actual runner/display/audio setup')
    parser.add_argument('--windows-colors', action='store_true', help='Check synthetic bars in mpv D3D11 captures')
    parser.add_argument('--library-audit', action='store_true', help='Check the Linux GUI loader trace and mappings')
    parser.add_argument('--console-recorder', type=Path, help='Windows event recorder for installed analysis')
    args = parser.parse_args()
    recorder = None
    if args.console_recorder:
        if os.name != 'nt':
            parser.error('--console-recorder requires Windows')
        from windows_console import Recorder, DETACHED_PROCESS
        recorder = Recorder(args.console_recorder.resolve(strict=True), args.output.resolve())
    executable = args.executable.resolve(strict=True)
    fixture = args.fixture.resolve(strict=True)
    args.output.mkdir(parents=True, exist_ok=False)
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(('VSF_', 'LD_', 'DYLD_', 'PKG_CONFIG_'))}
    env['PATH'] = str(Path(env['SYSTEMROOT']) / 'System32') if os.name == 'nt' else '/usr/bin:/bin'
    env['VSF_MEDIA_SMOKE'] = str(fixture)
    env['VSF_DIAGNOSTIC_EXIT'] = '1'
    if args.windows_colors:
        if os.name != 'nt':
            parser.error('--windows-colors requires Windows')
        colors = args.output.resolve() / 'colors'
        colors.mkdir()
        for fixture_path in (Path(__file__).parents[1] / 'fixtures/video-color').glob('*.mp4'):
            shutil.copyfile(fixture_path, colors / fixture_path.name)
        env['VSF_MEDIA_SMOKE_COLOR'] = str(colors)
    evidence = {'status': 'incomplete', 'environment': args.environment,
                'scope': __doc__.strip(), 'executable_sha256': hashlib.sha256(executable.read_bytes()).hexdigest(),
                'fixture_sha256': hashlib.sha256(fixture.read_bytes()).hexdigest()}
    trace = None
    if args.library_audit:
        if not sys.platform.startswith('linux'):
            parser.error('--library-audit needs the Linux dynamic loader')
        trace = tempfile.TemporaryDirectory()
        env.update(LD_DEBUG='files,bindings',
                   LD_DEBUG_OUTPUT=str(Path(trace.name) / 'loader'))
    process, mapped = None, set()
    try:
        if recorder:
            recorder.start(executable.with_name('ffprobe.exe'))
            env['VSF_ANALYSIS_SMOKE'] = '1'
        with (args.output / 'stdout.log').open('wb') as stdout, (args.output / 'stderr.log').open('wb') as stderr:
            process = subprocess.Popen([executable], cwd=args.output, env=env, stdout=stdout, stderr=stderr,
                                       start_new_session=os.name != 'nt', creationflags=DETACHED_PROCESS if recorder else 0)
            if recorder:
                recorder.observe_gui(process.pid)
            deadline = time.monotonic() + 90
            while process.poll() is None:
                if time.monotonic() > deadline:
                    raise TimeoutError('Packaged GUI did not complete native smoke and ordered shutdown in 90 seconds')
                maps = Path(f'/proc/{process.pid}/maps')
                try:
                    for line in maps.read_text().splitlines():
                        parts = line.split(None, 5)
                        if len(parts) == 6 and parts[5].startswith('/') and '.so' in parts[5]:
                            mapped.add(parts[5])
                except FileNotFoundError:
                    pass  # Windows/macOS have no procfs; not claimed as coverage.
                time.sleep(0.1)
        evidence['exit'] = process.returncode
        log = (args.output / 'stderr.log').read_text(errors='replace')
        if trace:
            from linux_library_bindings import audit
            with (Path(trace.name) / f'loader.{process.pid}').open(errors='replace') as lines:
                audit(lines, mapped, executable.parent.parent / 'lib', args.output / 'library-bindings.json')
        if process.returncode != 0 or 'VSF GPU SMOKE: PASS' not in log or 'VSF GPU SMOKE: FAIL' in log:
            raise ValueError(f'Packaged native smoke failed (exit {process.returncode}); inspect stderr.log')
        if recorder and 'VSF ANALYSIS SMOKE: PASS' not in log:
            raise ValueError('Missing waveform and scene analysis completion')
        if hashlib.sha256(fixture.read_bytes()).hexdigest() != evidence['fixture_sha256']:
            raise ValueError('Native smoke changed its input fixture')
        if sys.platform.startswith('linux'):
            private = executable.parent.parent / 'lib'
            mpv = [Path(path) for path in mapped if Path(path).name.startswith('libmpv.so')]
            if len(mpv) != 1 or not mpv[0].is_relative_to(private):
                raise ValueError(f'GUI did not load exactly the packaged mpv: {mpv}')
            evidence['observed_libraries_sha256'] = {path: hashlib.sha256(Path(path).read_bytes()).hexdigest()
                                                     for path in sorted(mapped)}
        if args.windows_colors:
            evidence['rendered_rgb'] = windows_colors(colors, executable.with_name('ffmpeg.exe'), log, env)
        evidence['status'] = 'passed'
    finally:
        if process and process.poll() is None:
            if os.name == 'nt':
                subprocess.run(['taskkill', '/pid', str(process.pid), '/T', '/F'], check=False)
            else:
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=10)
        if trace:
            trace.cleanup()
        (args.output / 'packaged-gui-check.json').write_text(json.dumps(evidence, indent=2) + '\n')
        if recorder:
            recorder.finish()


if __name__ == '__main__':
    main()
