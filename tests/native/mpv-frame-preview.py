#!/usr/bin/env python3
"""Verify the packaged mpv point-preview contract on vfr-offset.mkv (POSIX null VO/AO)."""
import argparse
import bisect
import json
import socket
import subprocess
import time
from pathlib import Path


def run(mpv, ffprobe, fixture):
    probe = subprocess.check_output([
        ffprobe, "-v", "error", "-select_streams", "v:0", "-show_frames",
        "-show_entries", "frame=best_effort_timestamp_time", "-of", "json", str(fixture),
    ])
    pts = [float(frame["best_effort_timestamp_time"]) for frame in json.loads(probe)["frames"]]
    if not all(t in pts for t in (2.0, 2.1)):
        raise ValueError("Expected the generated vfr-offset.mkv fixture")
    client, child = socket.socketpair()
    with client, child, subprocess.Popen([
        mpv, "--no-config", "--pause", "--keep-open=yes", "--vo=null", "--ao=null",
        "--no-terminal", f"--input-ipc-client=fd://{child.fileno()}", str(fixture),
    ], pass_fds=[child.fileno()]) as process:
        child.close()
        client.settimeout(5)
        with client.makefile("rb") as response:
            def command(*args):
                client.sendall((json.dumps({"command": args, "request_id": 1}) + "\n").encode())
                while line := response.readline():
                    result = json.loads(line)
                    if result.get("request_id") == 1:
                        return result
                raise RuntimeError("mpv closed the test socket")

            def checked(*args):
                result = command(*args)
                if result["error"] != "success":
                    raise RuntimeError(f"{args}: {result}")
                return result.get("data")

            def displayed(expected):
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    result = command("get_property", "video-frame-info/vsf-pts")
                    if result["error"] == "success":
                        actual = result["data"]
                        if abs(actual - expected) > 1e-7:
                            raise AssertionError(f"Exposed {actual} while awaiting {expected}")
                        return
                    time.sleep(.005)
                raise TimeoutError(f"No settled VO frame at {expected}")

            try:
                if checked("get_property", "vsf-frame-preview-version") != 1:
                    raise ValueError("The supplied mpv lacks the frame-preview patch")
                displayed(pts[0])
                for click in [2.0, 2.001, 2.05, 2.099, 2.1, 2.15, .351, pts[-1] + .002]:
                    checked("seek", click, "absolute+containing")
                    expected = pts[bisect.bisect_right(pts, click) - 1]
                    displayed(expected)
                    print(f"click {click:.3f}s -> VO PTS {expected:.3f}s")
                for click in [3.05, .37, 2.25, 1.9, 2.05]:
                    checked("seek", click, "absolute+containing")
                displayed(2.0)
                checked("frame-step")
                displayed(2.1)
                checked("frame-back-step")
                displayed(2.)
                print("Latest of five seeks and forward/back VFR steps matched decoded PTS")
            finally:
                process.terminate()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mpv", required=True)
    parser.add_argument("--ffprobe", default="ffprobe")
    parser.add_argument("fixture", type=Path)
    options = parser.parse_args()
    run(options.mpv, options.ffprobe, options.fixture)
