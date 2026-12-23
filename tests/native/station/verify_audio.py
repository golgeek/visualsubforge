"""Measure the synthetic station syllable spacing in the editor's Pulse stream."""

import json
from pathlib import Path
import sys

import numpy as np


def pulses(samples):
    # Join peaks across each 30 ms tone's zero crossings. Measure the strongest
    # sample, ignoring silence before/after playback and tiny resampling noise.
    active = np.flatnonzero(np.abs(samples) > 0.008)
    events = []
    for group in np.split(active, np.flatnonzero(np.diff(active) > 480) + 1):
        if len(group) < 120:
            continue
        chunk = samples[group[0] : group[-1] + 1]
        hz = int(np.argmax(np.abs(np.fft.rfft(chunk, 48000))))
        if abs(hz - 880) > 5:
            raise ValueError(f"Unexpected lyric frequency {hz} Hz")
        events.append(int(group[0] + np.argmax(np.abs(chunk))))
    return events


def verify(path):
    meta = json.loads(Path(str(path) + ".json").read_text())
    if (
        meta["capture_kind"],
        meta["sample_rate"],
        meta["channels"],
        meta["format"],
    ) != ("pulse-single-stream-receive-time", 48000, 2, "float32le"):
        raise ValueError("Expected isolated 48 kHz stereo editor capture")
    audio = np.fromfile(path, dtype="<f4").reshape((meta["frames"], 2))
    if not np.isfinite(audio).all():
        raise ValueError("Non-finite PCM")
    report = {
        "scope": "Editor stream only. No physical or presentation latency measurement."
    }
    for index, channel in enumerate(("left", "right")):
        events = pulses(audio[:, index])
        gaps = np.diff(events) / 48
        report[channel] = {"peaks": events, "spacingMs": gaps.tolist()}
        print(channel, report[channel], flush=True)
        # 50 cs Next, 150 cs train, then the 50 cs syllable again. Allow one
        # video frame of peak jitter on this software-rendered diagnostic sink.
        if len(events) != 4 or np.max(np.abs(gaps - [500, 1500, 500])) > 1000 / 60:
            raise ValueError(
                f"Missing, extra or mistimed station syllable on {channel}"
            )
    path.with_suffix(".audio.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
