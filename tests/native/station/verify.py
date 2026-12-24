"""Independently check the synthetic signal and FFmpeg/libass reference frames. Requires Pillow, NumPy and FFmpeg."""

from pathlib import Path
import numpy as np
import subprocess as sp
import json, os, sys
from unittest import TestCase
import verify_audio
from verify_frames import check_text

os.chdir(sys.argv[1])


def read(*args):
    return sp.check_output(
        ["ffmpeg", "-v", "error", "-threads", "2", "-i", "station.mkv", *args, "-"]
    )


pulses = [0, 60, 174, 177, 360, 420, 540, 600, 606, 657, 708, 720, 780, 810, 900]
samples = np.frombuffer(read("-vn", "-f", "s16le"), dtype="<i2").reshape((960, 800))
hits = np.flatnonzero(np.max(abs(samples), axis=1) > 1000)
assert list(hits[::2]) == pulses and list(hits[1::2]) == [f + 1 for f in pulses]
for f in pulses:
    p = np.argmax(abs(np.fft.rfft(samples[f : f + 2].flatten(), 48000)))
    assert abs(p - (880 if f in [177, 780, 810, 900] else 440)) <= 1
markers = read(
    "-vf",
    "crop=4:2:220:144,format=rgb24",
    "-an",
    "-f",
    "rawvideo",
    "-fps_mode",
    "passthrough",
)
flashes = np.flatnonzero(
    np.frombuffer(markers, dtype=np.uint8)
    .reshape((960, 2, 4, 3))[:, :, :, 0]
    .mean(axis=(1, 2))
    > 160
)
assert list(flashes) == pulses, flashes
at = [
    30,
    177,
    359,
    360,
    419,
    420,
    480,
    539,
    540,
    599,
    600,
    606,
    657,
    708,
    719,
    720,
    779,
    780,
    809,
    810,
    855,
    899,
    900,
]


def frames(sub=""):
    sel = "select='" + "+".join("eq(n," + str(f) + ")" for f in at) + "'"
    raw = read(
        "-vf",
        sel + (",ass=" + sub if sub else ""),
        "-an",
        "-pix_fmt",
        "rgb24",
        "-fps_mode",
        "passthrough",
        "-f",
        "rawvideo",
    )
    return dict(
        zip(at, np.frombuffer(raw, dtype="uint8").reshape((len(at), 360, 640, 3)))
    )


base = frames()


def bounds(arr):
    y, x = np.where(arr)
    return [int(x.min()), int(y.min()), int(x.max()), int(y.max())] if x.size else []


def box(im, f):
    return bounds(np.max(abs(im[f].astype(int) - base[f]), axis=2) > 45)


a = frames("E03.ass")
b = frames("word-only.ass")
c = frames("edited/E03.ass")
for n in [360, 419, 540, 599, 720, 779, 900]:
    assert not box(a, n), n
for n in set(at) - {360, 419, 540, 599, 720, 779, 900}:
    assert box(a, n), n
motion = [box(a, n) for n in (600, 606, 657, 708, 719)]
assert motion[0] == motion[1] and motion[-2] == motion[-1]
assert 287 <= motion[3][0] - motion[1][0] <= 293
assert abs((motion[3][0] + motion[1][0]) / 2 - motion[2][0]) < 2
assert box(a, 30) == box(b, 30) and box(a, 30)[3] < 100 and box(c, 30)[1] > 270
assert np.any(a[30] != b[30])


def red(im):
    x = im[280:350, 240:400, :]
    return int(
        np.count_nonzero((x[:, :, 0] > 150) & (x[:, :, 1] < 110) & (x[:, :, 2] < 110))
    )


counts = {n: red(a[n]) for n in (780, 809, 810, 855, 899, 900)}
assert counts[810] > counts[855] > counts[899] and not counts[900]
assert (
    Path("edited/input.ass").read_text(encoding="cp932")
    == Path("station.ass").read_text()
)
assert "Příští vlak" in Path("E02.ansi.srt").read_text(encoding="cp1250")
# Exercise the evidence checks on the independent decode and negative controls.
test = TestCase()
pictures = {f"frame-{n}": image for n, image in a.items()}
check_text(pictures)
for n in (177, 810):
    with test.assertRaises(AssertionError):
        check_text({**pictures, f"frame-{n}": base[n]})

phrase = samples[780:900].flatten() / 32768
audio = np.tile(phrase, 2)
blocks = [dict(byte_offset=0, bytes=8 * len(audio), received_monotonic_seconds=4)]
edges = np.array([0, 0.5, 2, 2.5])
events = verify_audio.pulses(audio)
verify_audio.validate(verify_audio.compare(events, blocks, edges))
for shift in (-0.2, 0.2):
    with test.assertRaisesRegex(ValueError, "offset"):
        verify_audio.validate(verify_audio.compare(events, blocks, edges + shift))
# A shared seek delay is observable even when synchronization is preserved.
delayed = [(peak + (1440 if i >= 2 else 0), attack, decay)
           for i, (peak, attack, decay) in enumerate(events)]
later = edges + [0, 0, .03, .03]
long_blocks = [dict(byte_offset=0, bytes=8 * 240000, received_monotonic_seconds=5)]
shared = verify_audio.compare(delayed, long_blocks, later)
verify_audio.validate(shared)
assert shared["audioWrapDelayMs"] == [30]
# The stop request can complete just after the next first syllable.
extra = [*events, (events[0][0] + 192000, *events[0][1:])]
five = np.append(edges, 4)
verify_audio.validate(verify_audio.compare(extra, long_blocks, five))
with test.assertRaisesRegex(ValueError, "paired"):
    verify_audio.compare(extra, long_blocks, edges)
with test.assertRaisesRegex(ValueError, "drifted"):
    verify_audio.validate(verify_audio.compare(extra, long_blocks, np.append(edges, 4.05)))
with test.assertRaisesRegex(ValueError, "drifted"):
    verify_audio.validate(verify_audio.compare(delayed, long_blocks, edges))
with test.assertRaisesRegex(ValueError, "excessive"):
    stalled = [(peak + (9600 if i >= 2 else 0), a, d)
               for i, (peak, a, d) in enumerate(events)]
    verify_audio.validate(verify_audio.compare(stalled, long_blocks, edges + [0, 0, .2, .2]))
with test.assertRaisesRegex(ValueError, "Mistimed"):
    shifted = [(peak + (1440 if i == 1 else 0), a, d)
               for i, (peak, a, d) in enumerate(events)]
    verify_audio.validate(verify_audio.compare(shifted, blocks, edges))
audio[len(phrase) : len(phrase) + 576] = 0  # Remove 40% of the wrapped pulse.
with test.assertRaisesRegex(ValueError, "Truncated"):
    verify_audio.validate(verify_audio.compare(verify_audio.pulses(audio), blocks, edges))

result = {
    "scope": "FFmpeg/libass control only. Native VSF playback and physical audio/display are unverified.",
    "videoFrames": 960,
    "samples": int(samples.size),
    "matchingPulseFrames": pulses,
    "boundsAt30": {"default": box(a, 30), "word": box(b, 30), "edited": box(c, 30)},
    "maskAt480": box(a, 480),
    "motionAt600_606_657_708_719": motion,
    "redLyricPixels": counts,
}
print(json.dumps(result, indent=2))
