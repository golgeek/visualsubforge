"""Check the real Linux video surface independently from VSF's status clock."""

import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image


def surface(path):
    # Find the station background rather than depending on window decorations
    # or the size of the waveform and cue list. Ignore sparse matches in UI text.
    with Image.open(path) as image:
        rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    field = np.all(np.abs(rgb - [32, 44, 64]) < 7, axis=2)
    rows = np.flatnonzero(field.sum(axis=1) > 110)
    cols = np.flatnonzero(field.sum(axis=0) > 60)
    if not rows.size or not cols.size:
        raise ValueError(f"No native picture in {path.name}")
    crop = rgb[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]
    height, width = crop.shape[:2]
    if abs(width / height - 16 / 9) > 0.05:
        raise ValueError(f"Unexpected aspect ratio in {path.name}")
    return crop.copy(), int(cols[0]), int(rows[0])


def picture(path):
    return surface(path)[0]


def white(image):
    return image[image.shape[0] * 3 // 4 :].min(axis=2) > 160


def check_text(images):
    # Two distinct lines overlap for six frames. Ignore isolated bright pixels.
    rows = np.flatnonzero(white(images["frame-177"]).sum(axis=1) > 1)
    lines = np.split(rows, np.flatnonzero(np.diff(rows) > 2) + 1)
    assert len(lines) == 2 and all(len(line) >= 3 for line in lines), "Dialogue"
    counts = [int(white(images[f"frame-{n}"]).sum())
              for n in (779, 780, 809, 810, 855, 899, 900)]
    before, first, held, boundary, mid, last, after = counts
    assert before == after == 0 < first == held == boundary < mid < last, counts
    return counts


def red(picture, *, bottom=False):
    height = picture.shape[0]
    # Exclude the center counter and amber pulse indicator.
    band = picture[height * 3 // 4 :] if bottom else picture[: height // 4]
    r, g, b = band.transpose(2, 0, 1)
    return (r > 145) & (g < 100) & (b < 105)


def left(mask):
    return int(np.nonzero(mask)[1].min())


def verify(path):
    shots = json.loads(path.read_text())["captures"]
    images = {
        s["label"]: picture(path.with_name(s["label"] + "-x11.png")) for s in shots
    }
    width = images["baseline"].shape[1]
    assert images["minimum"].shape[1] < width and red(images["minimum"]).any()
    for before, after in (
        ("word", "cancelled"),
        ("word", "word-undo"),
        ("baseline", "restored"),
        ("frame-177", "dialogue-after-loop"),
    ):
        np.testing.assert_array_equal(images[before], images[after], err_msg=after)
    title, gate = red(images["baseline"]), red(images["word"])
    assert title.sum() > gate.sum() > 0
    assert left(title) < width / 2 < left(gate)
    change = np.max(abs(images["word"] - images["baseline"]), axis=2) > 20
    y, x = np.nonzero(change)
    assert x.max() < left(gate) and y.max() < title.shape[0]
    assert not red(images["placed"]).any()
    assert left(red(images["placed"], bottom=True)) > width * 0.75

    def band(frame, bottom=False):
        return red(images[f"frame-{frame}"], bottom=bottom)

    for frame in [360, 540, 599, 720, 779, 900]:
        assert not band(frame).any() and not band(frame, True).any(), frame
    assert band(359).any()
    for frame in [420, 480, 539]:
        assert band(frame).sum() > title.sum(), frame
    start, early, mid, late, end = [left(band(n)) for n in (600, 606, 657, 708, 719)]
    assert start == early and end == late
    assert abs((end - start) / width - 290 / 640) < 0.02
    assert abs(mid - (start + end) / 2) <= 2
    lyrics = [int(band(n, True).sum()) for n in (780, 809, 810, 855, 899, 900)]
    assert lyrics[0] == lyrics[1] == lyrics[2] > lyrics[3] > lyrics[4] == lyrics[5] == 0
    result = dict(
        width=width,
        lyricWhitePixels=check_text(images),
        changedWordPixels=int(change.sum()),
        motionLeft=[start, early, mid, late, end],
        lyricRedPixels=lyrics,
    )
    print(result)
    path.with_suffix(".frames.json").write_text(json.dumps(result, indent=2) + "\n")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
