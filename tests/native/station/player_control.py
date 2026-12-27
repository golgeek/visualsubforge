"""Stand-alone libmpv control for #470. No VSF window, render API or transport worker."""
import ctypes as ct
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import numpy as np
from verify_audio import pulses

HERE = Path(__file__).resolve().parent


class Player:
    def __init__(self, path):
        self.lib = lib = ct.CDLL(path)
        lib.mpv_create.restype = ct.c_void_p
        lib.mpv_get_property_string.restype = ct.c_void_p
        lib.mpv_wait_event.restype = ct.POINTER(ct.c_int)
        self.ctx = ct.c_void_p(lib.mpv_create())
        if not self.ctx:
            raise RuntimeError("mpv_create failed")

    def get(self, name):
        value = ct.c_void_p(self.lib.mpv_get_property_string(self.ctx, name.encode()))
        if value:
            try:
                return ct.string_at(value).decode()
            finally:
                self.lib.mpv_free(value)

    def command(self, *args):
        data = (ct.c_char_p * (len(args) + 1))(*(v.encode() for v in args))
        if self.lib.mpv_command(self.ctx, data) < 0:
            raise RuntimeError(args)

    def start(self, video, offset):
        for name, value in {
            "config": "no", "vo": "null", "ao": "pulse",
            "hwdec": "no", "vd-lavc-threads": "4", "hr-seek-demuxer-offset": offset,
            "pause": "yes", "keep-open": "yes", "idle": "yes",
        }.items():
            if self.lib.mpv_set_option_string(self.ctx, name.encode(), value.encode()) < 0:
                raise RuntimeError(name)
        if self.lib.mpv_initialize(self.ctx) < 0:
            raise RuntimeError("mpv_initialize failed")
        self.command("loadfile", str(video.resolve()))
        self.wait_restart()
        # Park in silence first, to exclude any queued file-start attack.
        self.command("seek", "12.5", "absolute+exact")
        self.wait_restart()

    def wait_restart(self):
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            if self.lib.mpv_wait_event(self.ctx, ct.c_double(.1))[0] == 21:
                return
        raise RuntimeError("Missing playback restart")

    def play(self, output):
        self.command("set", "ab-loop-a", "13")
        self.command("set", "ab-loop-b", "15")
        self.command("seek", "13", "absolute+exact")
        self.command("set", "pause", "no")
        log = []
        start = time.monotonic()
        while time.monotonic() - start < 7.3:
            event = self.lib.mpv_wait_event(self.ctx, ct.c_double(.05))[0]
            if event in (20, 21):  # MPV_EVENT_SEEK, MPV_EVENT_PLAYBACK_RESTART
                log.append([event, time.monotonic() - start, self.get("time-pos")])
        self.command("set", "pause", "yes")
        output.with_suffix(".events.json").write_text(json.dumps(log, indent=2))

    def close(self):
        self.lib.mpv_terminate_destroy(self.ctx)


def compare(raw):
    data = np.fromfile(raw, dtype="<f4").reshape((-1, 2))
    result = {}
    for label, samples in zip(("left", "right"), data.T):
        events = pulses(samples)
        if len(events) < 6:
            raise ValueError(f"Too few pulses for repeated wraps: {events}")
        peaks, attacks, decays = zip(*events)
        result[label] = dict(attackSamples=attacks, decaySamples=decays,
                             spacingMs=(np.diff(peaks) / 48).tolist(),
                             wrapDelayMs=(np.diff(peaks[::2]) / 48 - 2000).tolist())
    return result


def run(video, raw, offset):
    player = Player(os.environ["VSF_EXPECT_MPV"])
    try:
        player.start(video, offset)
        print("Control", raw, player.get("mpv-version"), player.get("current-ao"),
              player.get("current-vo"), player.get("hr-seek-demuxer-offset"), flush=True)
        with subprocess.Popen([sys.executable, HERE.parent / "pulse-stream-capture.py",
                               str(os.getpid()), "20", raw], stdout=subprocess.PIPE) as monitor:
            try:
                if not monitor.stdout.readline().startswith(b"READY "):
                    raise RuntimeError("Pulse monitor failed to start")
                player.play(raw)
            finally:
                monitor.terminate()
                if monitor.wait(timeout=5):
                    raise RuntimeError("Pulse capture failed")
    finally:
        player.close()
    report = compare(raw)
    raw.with_suffix(".summary.json").write_text(json.dumps(report, indent=2))
    print(report["left"], flush=True)


if __name__ == "__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])
