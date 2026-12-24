"""Timestamp the station's two lyric flashes on the isolated Xvfb surface."""

import json
import os
from pathlib import Path
import signal
import sys
import time

import gi
from verify_frames import surface

gi.require_version("Gdk", "3.0")
from gi.repository import Gdk


def watch(folder):
    if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("VSF_STATION_XVFB") != "1":
        raise RuntimeError("Only sample the isolated station display")
    image, left, top = surface(folder / "frame-900-x11.png")
    x = left + round(image.shape[1] * 130 / 640)
    y = top + image.shape[0] // 2
    root = Gdk.get_default_root_window()
    deadline = time.monotonic() + 35
    flashes = []
    lit = False

    def stop(*_):
        nonlocal deadline
        deadline = 0

    signal.signal(signal.SIGTERM, stop)
    print("READY picture", flush=True)
    while time.monotonic() < deadline:
        pixel = Gdk.pixbuf_get_from_window(root, x, y, 1, 1)
        now = time.monotonic()
        bright = min(pixel.get_pixels()[:3]) > 200
        if bright and not lit:
            flashes.append(now)
        lit = bright
        time.sleep(0.008)
    (folder / "station.flashes.json").write_text(json.dumps(flashes) + "\n")


if __name__ == "__main__":
    watch(Path(sys.argv[1]))
