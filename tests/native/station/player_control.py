"""Stand-alone libmpv control for #470. No VSF window or transport worker."""
from concurrent.futures import ThreadPoolExecutor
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

    def initialize(self, vo, offset):
        for name, value in {
            "config": "no", "vo": vo, "ao": "pulse",
            "hwdec": "no", "vd-lavc-threads": "4", "hr-seek-demuxer-offset": offset,
            "pause": "yes", "keep-open": "yes", "idle": "yes",
        }.items():
            if self.lib.mpv_set_option_string(self.ctx, name.encode(), value.encode()) < 0:
                raise RuntimeError(name)
        if self.lib.mpv_initialize(self.ctx) < 0:
            raise RuntimeError("mpv_initialize failed")

    def start(self, video):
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
        return start, log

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


def capture(player, video, raw):
    player.start(video)
    print("Control", raw, player.get("mpv-version"), player.get("current-ao"),
          player.get("current-vo"), player.get("hr-seek-demuxer-offset"),
          "sid", player.get("sid"), "video-sync", player.get("video-sync"), flush=True)
    with subprocess.Popen([sys.executable, HERE.parent / "pulse-stream-capture.py",
                           str(os.getpid()), "20", raw], stdout=subprocess.PIPE) as monitor:
        try:
            if not monitor.stdout.readline().startswith(b"READY "):
                raise RuntimeError("Pulse monitor failed to start")
            return player.play(raw)
        finally:
            monitor.terminate()
            if monitor.wait(timeout=5):
                raise RuntimeError("Pulse capture failed")


def render_capture(player, video, raw, mode, library):
    # Never wait for the client from the advanced-control GL thread.
    gtk = ct.CDLL(library)
    gtk.control_init.restype = gtk.control_run.restype = gtk.control_stop.restype = None
    gtk.control_init(player.ctx, int(mode.startswith("immediate")), int(mode == "queued-skip"),
                     int(mode.endswith("-scaled")),
                     os.fsencode(raw.with_suffix(".frames.csv")))
    with ThreadPoolExecutor(max_workers=1) as executor:
        future = executor.submit(capture, player, video, raw)
        future.add_done_callback(lambda _: gtk.control_stop())
        gtk.control_run()
        return future.result()


def timeline(start, events, frame_path):
    # Both GLib and Python use CLOCK_MONOTONIC on Linux. Log the draw calls
    # surrounding each client-observed seek, including any queued before it.
    frames = []
    if frame_path:
        frames = np.loadtxt(frame_path, dtype=np.int64, delimiter=",", ndmin=2).tolist()
        if not len(frames):
            raise ValueError("No rendered frames")
    rows = []
    for (event, seek, _), (following, restart, _) in zip(events, events[1:]):
        if (event, following) != (20, 21):
            continue
        draws = []
        for ready, begin, end, flags in frames:
            if (start + seek - .005) * 1e6 <= end and begin <= (start + restart + .005) * 1e6:
                draws.append(dict(
                    updateMs=round((ready / 1e6 - start - seek) * 1000, 3),
                    queueMs=round((begin - ready) / 1000, 3),
                    renderMs=round((end - begin) / 1000, 3),
                    flags=int(flags)))
        rows.append(dict(restartMs=round((restart - seek) * 1000, 3), draws=draws))
    return rows


def run(video, raw, offset, mode="null", library=None):
    if mode not in ("null", "immediate", "queued", "queued-skip",
                    "immediate-scaled", "queued-scaled"):
        raise ValueError(mode)
    player = Player(os.environ["VSF_EXPECT_MPV"])
    try:
        player.initialize("null" if mode == "null" else "libmpv", offset)
        if mode == "null":
            start, events = capture(player, video, raw)
        else:
            start, events = render_capture(player, video, raw, mode, library)
    finally:
        player.close()
    report = dict(startMonotonicSeconds=start)
    report["timeline"] = timeline(start, events,
                                  raw.with_suffix(".frames.csv") if mode != "null" else None)
    print(json.dumps(report["timeline"]), flush=True)
    try:
        report.update(compare(raw))
    finally:
        raw.with_suffix(".summary.json").write_text(json.dumps(report, indent=2))
    print(report["left"], flush=True)
    if report["left"] != report["right"]:
        print("Right channel", report["right"], flush=True)


if __name__ == "__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
