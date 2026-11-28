"""Join WMI process lifetimes and WinEvents from one installed GUI and its controls."""
import ctypes
import json
import os
from pathlib import Path
import subprocess
import sys
import time

DETACHED_PROCESS = 0x00000008
HOSTS = {'conhost.exe', 'openconsole.exe'}
TOOLS = {'ffmpeg.exe', 'ffprobe.exe'}


def process_tree(events, root):
    """Use process lifetimes, since Windows may recycle a PID during a trace."""
    active = {}
    lifetimes = {}
    tree = []
    members = set()
    for event in sorted(events, key=lambda e: e.get('time', 0)):
        pid = event.get('pid')
        if event['kind'] == 'exit':
            process = active.pop(pid, None)
            if process:
                process['exit'] = event['time']
        elif event['kind'] == 'start':
            process = dict(image=event['image'], pid=pid, parent=event['parent'],
                           start=event['time'], exit=None, windows=[])
            parent = active.get(event['parent'])
            if (pid == root and not tree) or (parent is not None and (parent['pid'], parent['start']) in members):
                tree.append(process)
                members.add((pid, process['start']))
            lifetimes.setdefault(pid, []).append(process)
            active[pid] = process

    # WinEvent ticks have coarser resolution than WMI timestamps. Join against
    # all lifetimes, including unrelated processes which later reused a PID.
    for event in events:
        if event['kind'] not in ('create', 'show'):
            continue
        owners = lifetimes.get(event['pid'], [])
        if not owners:
            continue
        process = min(owners, key=lambda p: max(p['start'] - event['time'], 0,
                                                event['time'] - (p['exit'] or event['time'])))
        if event['windowClass'] == 'ConsoleWindowClass':
            process['windows'].append(event)
    return tree


def child_observation(tree, child):
    hosts = [p for p in tree if p['image'].lower() in HOSTS and p['parent'] == child['pid']
             and child['start'] <= p['start'] <= (child['exit'] or float('inf'))]
    windows = child['windows'] + [w for host in hosts for w in host['windows']]
    return dict(pid=child['pid'], image=child['image'], start=child['start'], exit=child['exit'],
                console_host_count=len(hosts), console_host_pids=[p['pid'] for p in hosts],
                console_window_event_count=len(windows), console_window_events=windows,
                visible=any(w['visible'] for w in windows))


def summarize(events, controls, gui):
    problems = []
    summary = dict(controls={}, gui=gui, problems=problems,
                   criteria={'positive': 'At least one console host and one console window create/show event',
                             'negative_and_fixed_children': 'Zero console window create/show events; console hosts allowed and recorded'})
    for name, control in controls.items():
        tree = process_tree(events, control['pid'])
        children = [p for p in tree if p['pid'] == control['child'] and p['parent'] == control['pid']]
        entry = dict(helper=control, tree=tree)
        summary['controls'][name] = entry
        if len(children) != 1 or children[0]['exit'] is None:
            problems.append(f'{name} control child lifetime missing')
            continue
        seen = child_observation(tree, children[0])
        entry['observation'] = seen
        if name == 'positive':
            if not seen['console_host_count'] or not seen['console_window_event_count'] or control['elapsed_ns'] >= 1_000_000_000:
                problems.append('Positive control needs a console host and console window events for a sub-second child')
        elif seen['console_window_event_count']:
            problems.append('Negative control recorded console window events')
    tree = process_tree(events, gui['pid'])
    children = [child_observation(tree, p) for p in tree if p['image'].lower() in TOOLS]
    summary.update(processes=tree, analysis_children=children)
    if not tree:
        problems.append('Missing GUI lifetime')
    else:
        for process in tree:
            if process['exit'] is None:
                problems.append(f"Missing exit event for {process['image']} PID {process['pid']}")
    if {c['image'].lower() for c in children} != TOOLS or any(c['exit'] is None for c in children):
        problems.append('Missing analysis tool lifetime')
    if any(c['console_window_event_count'] for c in children):
        problems.append('Analysis child recorded console window events')
    return summary


class Recorder:
    def __init__(self, executable, directory):
        self.executable = executable
        self.directory = directory
        self.stop = directory / 'stop-recorder'
        self.raw = directory / 'console-events.jsonl'
        self.process = None
        self.controls = {}
        self.gui = {}

    def start(self, tool):
        with self.raw.open('wb') as log:
            self.process = subprocess.Popen([self.executable, 'record', self.stop], stdout=log,
                                            creationflags=DETACHED_PROCESS)
        deadline = time.monotonic() + 20
        while not any('"kind":"ready"' in line for line in self.raw.read_text().splitlines()):
            if self.process.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError('Windows event subscriptions did not start')
            time.sleep(0.05)
        # pythonw is a GUI-subsystem helper. Both launches use the installed
        # ffprobe, the supervisor's stdio layout, and explicit CreateProcess flags.
        pythonw = Path(sys.executable).with_name('pythonw.exe')
        for name in ('positive', 'negative'):
            receipt = self.directory / f'{name}-control.json'
            subprocess.run([pythonw, __file__, name, tool, receipt], creationflags=DETACHED_PROCESS,
                           stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           timeout=15, check=True)
            self.controls[name] = json.loads(receipt.read_text())

    def invoke(self, *arguments):
        result = subprocess.run([self.executable, *arguments], stdout=subprocess.PIPE,
                                creationflags=DETACHED_PROCESS, timeout=15, check=True)
        return json.loads(result.stdout)

    def observe_gui(self, pid):
        self.gui = self.invoke('probe', str(pid))

    def finish(self):
        if not self.process:
            return
        # WMI may batch events. WebView2 helpers can also outlive the GUI.
        # Keep the subscriptions active until the entire recorded tree exits.
        deadline = time.monotonic() + 120
        time.sleep(2)
        while self.gui and self.process.poll() is None:
            # Use only complete JSON lines while the recorder is appending.
            lines = self.raw.read_bytes().split(b'\n')[:-1]
            tree = process_tree([json.loads(line) for line in lines], self.gui['pid'])
            if (tree and all(p['exit'] is not None for p in tree)) or time.monotonic() >= deadline:
                break
            time.sleep(0.5)
        self.stop.touch()
        try:
            if self.process.wait(timeout=10):
                raise RuntimeError('Windows console recorder failed')
        finally:
            self.process.kill()
            self.process.wait()
            self.stop.unlink(missing_ok=True)
        events = [json.loads(line) for line in self.raw.read_bytes().splitlines()]
        if self.gui:
            summary = summarize(events, self.controls, self.gui)
        else:
            summary = dict(controls=self.controls, problems=['GUI console probe did not complete'])
        (self.directory / 'console-summary.json').write_text(json.dumps(summary, indent=2) + '\n')
        if summary['problems']:
            raise RuntimeError('; '.join(summary['problems']))

if __name__ == '__main__':
    # Called only by Recorder.start using a detached GUI-subsystem pythonw.
    name, tool, receipt = sys.argv[1:]
    flags = {'positive': 0, 'negative': subprocess.CREATE_NO_WINDOW}[name]
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.GetConsoleWindow.restype = ctypes.c_void_p
    if kernel.GetConsoleWindow():
        raise RuntimeError('Control helper has a console')
    started = time.perf_counter_ns()
    with subprocess.Popen([tool, '-version'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, creationflags=flags) as child:
        stdout, stderr = child.communicate(timeout=10)
        elapsed = time.perf_counter_ns() - started
        if child.returncode or not stdout.startswith(b'ffprobe version'):
            raise RuntimeError(f'Control ffprobe failed: {stderr!r}')
        Path(receipt).write_text(json.dumps(dict(pid=os.getpid(), child=child.pid, detached=True,
                                                tool=tool, creationflags=flags, elapsed_ns=elapsed)))
