#!/usr/bin/env bash
# Mirror the Linux release lane's ready-default setup. Keep the null sink
# clock running across media replacement. Only the editor PID is recorded.
set -euo pipefail
pacat --playback --raw --rate=48000 --channels=2 --format=s16le \
  --device=station --latency-msec=160 --process-time-msec=20 \
  --client-name='VSF diagnostic clock' < /dev/zero &
clock=$!
trap 'kill "$clock" || true; wait "$clock" || true' EXIT

/usr/bin/python3 - "$1" <<'PY'
import json
import subprocess
import sys
import time

deadline = time.monotonic() + 5
settled = 0
with open(sys.argv[1], "x") as log:
    while time.monotonic() < deadline:
        sinks = json.loads(subprocess.check_output(
            ["pactl", "--format=json", "list", "sinks"], timeout=2))
        sink = next(s for s in sinks if s["name"] == "station")
        latency = sink["latency"]
        print(sink["state"], latency, file=log)
        ready = sink["state"] == "RUNNING" and all(
            0 <= latency[k] <= 100_000 for k in ("actual", "configured"))
        settled = settled + 1 if ready else 0
        if settled == 5:
            break
        time.sleep(0.05)
    else:
        raise RuntimeError("Station sink failed to settle")
PY
shift
kill -0 "$clock"
"$@"
