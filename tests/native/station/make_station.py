"""Generate a synthetic 16-second test signal. Requires Python 3 and FFmpeg with libx264 and drawtext."""

import math, pathlib, struct, subprocess, sys, tempfile, wave

P = pathlib.Path(sys.argv[1]).resolve()
FPS, RATE = 60, 48000
# No media content or fonts are embedded from a user's machine.
frames = [0, 60, 174, 177, 360, 420, 540, 600, 606, 657, 708, 720, 780, 810, 900]
with tempfile.TemporaryDirectory() as d:
    track = pathlib.Path(d) / "ticks.wav"
    pcm = bytearray(RATE * 16 * 2)
    for frame in frames:
        sample = frame * (RATE // FPS)
        frequency = 880 if frame in [177, 780, 810, 900] else 440
        for i in range(1440):
            value = (
                4000
                * math.sin(math.pi * i / 1440) ** 2
                * math.sin(2 * math.pi * frequency * i / RATE)
            )
            struct.pack_into("<h", pcm, 2 * (sample + i), round(value))
    with wave.open(str(track), "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    expression = "+".join(f"eq(n,{v})" for v in frames)
    font = "font=monospace"
    video = ",".join(
        [
            "drawgrid=w=80:h=45:t=1:c=0x465775@0.52",
            "drawbox=x=0:y=0:w=iw:h=ih:c=0x78b5c5:t=2",
            # Hold each lyric flash for 250 ms so live sampling can see its
            # leading edge even if the single-frame amber border is dropped.
            "drawbox=x=115:y=165:w=30:h=30:c=white:t=fill:enable='between(n,780,794)+between(n,810,824)'",
            "drawbox=x=189:y=139:w=262:h=82:color=0x101723:t=fill",
            f"drawtext={font}:text='VSF    640 x 360    60 fps':x=(w-tw)/2:y=153:fontsize=13:fontcolor=0x9ecfd7",
            f"drawtext={font}:text='FRAME  %{{n}}':x=(w-tw)/2:y=181:fontsize=22:fontcolor=white",
            f"drawbox=x=194:y=143:w=252:h=74:c=0xffbf55:t=3:enable='{expression}'",
        ]
    )
    subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-n",
            "-f",
            "lavfi",
            "-i",
            "color=c=0x202c40:s=640x360:r=60:d=16",
            "-i",
            str(track),
            "-vf",
            video,
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-threads",
            "2",
            "-crf",
            "15",
            "-g",
            "60",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "pcm_s16le",
            str(P / "station.mkv"),
        ],
        check=True,
    )

# Compare the actual VSF exports against a separate, single-word control.
source = pathlib.Path(__file__).resolve().parents[2] / "fixtures/subtitles/station.ass"
(P / "station.ass").write_bytes(source.read_bytes())
baseline = (P / "E03.ass").read_text()
assert baseline.count("West Gate") == 1
(P / "word-only.ass").write_text(
    baseline.replace("West Gate", r"{\1c&HEFCDAB&}West{\1c&H0000FF&} Gate")
)
