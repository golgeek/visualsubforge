"""Compare editor PCM with the synthetic station flashes observed in Xvfb."""

import json
import os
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
        peak = int(np.argmax(np.abs(chunk)))
        # A complete attack and decay each span about 590 samples above
        # threshold. Measure both halves, including short attacks after wrap.
        events.append((int(group[0]) + peak, peak, len(chunk) - 1 - peak))
    return events


def peak_time(blocks, frame):
    # Both observers use time.monotonic() on the same host. Count back
    # from receipt of this block, not from an assumed stream start time.
    for block in blocks:
        start = block["byte_offset"] / 8
        end = start + block["bytes"] / 8
        if start <= frame < end:
            return block["received_monotonic_seconds"] - (end - frame) / 48000
    raise ValueError("No receive timestamp for peak")


def compare(events, blocks, flashes):
    if len(events) != 4 or len(flashes) != 4:
        raise ValueError(f"Expected four pulses and flashes, got {events}, {flashes}")
    peaks, attacks, decays = zip(*events)
    # The source envelope peaks 15 ms after the corresponding frame.
    offsets = [(peak_time(blocks, p) - t) * 1000 - 15 for p, t in zip(peaks, flashes)]
    # Measure like-for-like first syllables. A seek can stall both streams.
    # Retain this delay separately from differential audio/picture drift.
    return dict(
        peaks=peaks,
        attackSamples=attacks,
        decaySamples=decays,
        spacingMs=(np.diff(peaks) / 48).tolist(),
        audioMinusPictureMs=offsets,
        audioWrapDelayMs=(peaks[2] - peaks[0]) / 48 - 2000,
        pictureWrapDelayMs=(flashes[2] - flashes[0]) * 1000 - 2000,
    )


def validate(result):
    # Fail on a missing third or more of either half. Preserve the measured
    # spans for investigating smaller losses, especially on loop re-entry.
    if min(*result["attackSamples"], *result["decaySamples"]) < 390:
        raise ValueError("Truncated station pulse")
    frame = 1000 / 60
    if any(abs(gap - 500) > frame for gap in result["spacingMs"][::2]):
        raise ValueError("Mistimed station syllable")
    audio = result["audioWrapDelayMs"]
    picture = result["pictureWrapDelayMs"]
    if abs(audio - picture) > frame:
        raise ValueError("Audio and picture drifted across the loop")
    if audio < -frame or max(audio, picture) > 100:
        raise ValueError("Early restart or excessive station loop stall")
    offsets = np.array(result["audioMinusPictureMs"])
    # Coarse guard for sustained skew. X11 polling and Pulse delivery are
    # asynchronous, so an isolated scheduling stall is not a sync estimate.
    if not np.isfinite(offsets).all() or abs(np.median(offsets)) > 100:
        raise ValueError("Sustained station audio/picture offset")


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
    flashes = json.loads(path.with_suffix(".flashes.json").read_text())
    report = {
        "scope": "Pulse receive time vs Xvfb. No physical latency measurement."
    }
    for index, channel in enumerate(("left", "right")):
        report[channel] = compare(pulses(audio[:, index]), meta["blocks"], flashes)
        print(channel, report[channel], flush=True)
    path.with_suffix(".audio.json").write_text(json.dumps(report, indent=2) + "\n")
    for channel in ("left", "right"):
        validate(report[channel])
    delay = report["left"]["audioWrapDelayMs"]
    picture = report["left"]["pictureWrapDelayMs"]
    if max(delay, picture) > 1000 / 60:
        message = (
            f"Station loop restart exceeded one frame (#470). "
            f"Audio {delay:+.2f} ms, picture {picture:+.2f} ms. "
            "Check on physical hardware before stable."
        )
        print("::warning::" + message)
        if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(summary, "a") as out:
                print(message, file=out)


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
