#!/usr/bin/env python3
"""Generate synthetic hard-cut fixtures; run from the repository root."""
import os
from pathlib import Path
import subprocess

from demux_fixtures import generate_demux_fixtures

output = Path("tests/fixtures/generated")
output.mkdir(parents=True, exist_ok=True)
ffmpeg = os.environ.get("VSF_FFMPEG", "ffmpeg")
for name, variable_rate in [("scene-cfr", False), ("scene-vfr", True)]:
    filters = "[0:v][1:v][2:v]concat=n=3:v=1:a=0,"
    if variable_rate:
        # Keep both exact cut frames while dropping other frames irregularly.
        filters += "select='eq(mod(n,3),0)+eq(n,25)+eq(n,50)',"
    filters += "setpts=PTS+5/TB[v]"
    command = [ffmpeg, "-v", "error", "-y"]
    for color in ["black", "white", "black"]:
        command += ["-f", "lavfi", "-i", f"color={color}:s=320x180:r=25:d=1"]
    command += ["-filter_complex", filters, "-map", "[v]", "-fps_mode",
                "passthrough", "-c:v", "ffv1", str(output / f"{name}.mkv")]
    subprocess.run(command, check=True)
for name, source, codec in [
    ("scene-flat.mkv", "color=black:s=320x180:r=25:d=1", "ffv1"),
    ("scene-audio.wav", "sine=duration=0.2", "pcm_s16le"),
]:
    subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", source,
                    "-c", codec, str(output / name)], check=True)

# H.264 with fixed GOP and B frames: visual cuts deliberately between keyframes.
command = [ffmpeg, "-v", "error", "-y"]
for source in ["testsrc2=s=1280x720:r=25:d=1.12",
               "smptebars=s=1280x720:r=25:d=1.12",
               "color=white:s=1280x720:r=25:d=1.12"]:
    command += ["-f", "lavfi", "-i", source]
command += ["-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0,setpts=PTS+5/TB[v]",
            "-map", "[v]", "-fps_mode", "passthrough", "-c:v", "libx264",
            "-threads", "2", "-g", "250", "-keyint_min", "250", "-sc_threshold", "0",
            "-bf", "3", str(output / "scene-fixed-gop.mkv")]
subprocess.run(command, check=True)
# Alternate video angles: the first is flat; the default second angle cuts at 1 s.
subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=64x64:r=10:d=2",
                "-f", "lavfi", "-i", "color=black:s=64x64:r=10:d=1",
                "-f", "lavfi", "-i", "color=white:s=64x64:r=10:d=1",
                "-filter_complex", "[1:v][2:v]concat=n=2:v=1:a=0[angle]",
                "-map", "0:v", "-map", "[angle]", "-c:v", "ffv1",
                "-disposition:v:0", "0", "-disposition:v:1", "default",
                str(output / "scene-two-angles.mkv")], check=True)
# Two equal-luma color panels trade sides at 1 s on the second track. At 2 s
# they flick back for one picture. The fixed GOP has no key at either change.
subprocess.run([
    ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=s=96x64:r=25:d=3",
    "-filter_complex",
    "[0:v]geq=lum=80:cb='if(lt(X,W/2),96,160)':cr=128,"
    "select='not(eq(mod(n,5),2))',setpts=PTS+5/TB,split[still][base];"
    "[base]hflip=enable='gte(t,6)*not(between(t,7,7.01))'[edit]",
    "-map", "[still]", "-map", "[edit]", "-c:v", "libx264", "-threads", "1",
    "-crf", "12", "-g", "250", "-sc_threshold", "0", "-fps_mode", "passthrough",
    str(output / "scene-color-layout.mkv"),
], check=True)
# Continuous synthetic motion with periodic keyframes should not turn into cuts.
subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i",
                "testsrc2=s=720x1280:r=25:d=3", "-c:v", "libx264", "-threads", "2",
                "-g", "25", "-keyint_min", "25", "-sc_threshold", "0",
                str(output / "scene-motion-portrait.mkv")], check=True)

# Scene-driven non-key I pictures, including irregular presentation intervals
# and a nonzero container origin. Keep GOP minimum above the cut positions.
for rate in ["cfr", "vfr"]:
    subprocess.run([ffmpeg, "-v", "error", "-y", "-copyts", "-i",
                    str(output / f"scene-{rate}.mkv"), "-c:v", "libx264",
                    "-threads", "2", "-g", "250", "-keyint_min", "250",
                    "-sc_threshold", "40", "-fps_mode", "passthrough",
                    str(output / f"scene-intra-{rate}.mkv")], check=True)

# One non-key I at 1 s. The 2 s return to gray is only visible at Standard.
def encode_luma(name, width, height, pictures, gop=250):
    with subprocess.Popen([
        ffmpeg, "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "yuv420p",
        "-s", f"{width}x{height}", "-r", "25", "-i", "-", "-c:v", "libx264",
        "-crf", "12", "-threads", "2", "-x264-params",
        f"keyint={gop}:min-keyint={gop}:scenecut=40", str(output / name),
    ], stdin=subprocess.PIPE) as encoder:
        chroma = bytes([128]) * (width * height // 2)
        for luma, count in pictures:
            frame = luma + chroma
            for _ in range(count):
                encoder.stdin.write(frame)
        encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(f"Could not encode {name}")


gray = bytes([128]) * (640 * 360)
stripes = bytes([96, 96, 160, 160]) * (640 * 360 // 4)
encode_luma("scene-stripes.mkv", 640, 360, [(gray, 25), (stripes, 25), (gray, 25)])

# Short shots alternate every eight frames. Periodic IDRs bound seek distance.
shades = [bytes([level]) * (64 * 64) for level in (16, 235)]
encode_luma("scene-dense.mkv", 64, 64,
            ((shades[i % 2], 8) for i in range(2401)), gop=160)

generate_demux_fixtures(output, ffmpeg)

# Local search: nonzero origin, irregular PTS and two real layout changes.
# A three-picture reversal, a uniform exposure step and a gradual fade are controls.
# The same pictures with a single GOP must fail a late bounded seek.
for name, gop in [("local", 20), ("deep", 1000)]:
    graph = ",".join([
        "drawbox=x=0:y=0:w=48:h=64:color=white:t=fill",
        "negate=enable='between(n,320,359)'",
        "negate=enable='between(n,340,342)'",
        "eq=brightness=0.15:enable='between(n,100,139)'",
        "fade=t=out:start_frame=180:nb_frames=30:enable='lt(n,211)'",
        "select='not(eq(mod(n,4),3))'",
        "setpts=PTS+5/TB",
    ])
    subprocess.run([
        ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=96x64:r=20:d=20",
        "-vf", graph, "-fps_mode", "passthrough", "-c:v", "libx264", "-threads", "1",
        "-g", str(gop), "-sc_threshold", "0", str(output / f"scene-{name}.mkv"),
    ], check=True)

# A uniform gain on colored material changes chroma as well as luma.
subprocess.run([
    ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x700000:s=96x64:r=25:d=2",
    "-vf", "drawbox=color=0xe00000:t=fill:enable='gte(n,25)'", "-c:v", "ffv1",
    str(output / "scene-color-gain.mkv"),
], check=True)

# Audio leads the first picture by one frame. The incoming cut is at 2.04 s.
subprocess.run([
    ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=96x64:r=25:d=4",
    "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=4",
    "-vf", "drawbox=w=48:h=64:color=white:t=fill,negate=enable='gte(n,50)',setpts=PTS+1",
    "-fps_mode", "passthrough", "-c:v", "ffv1", "-c:a", "pcm_s16le",
    str(output / "scene-audio-first.mkv"),
], check=True)

# A TS seek can land on the first picture of a 200 ms flash at a keyframe.
subprocess.run([
    ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=black:s=96x64:r=25:d=12",
    "-vf", "drawbox=w=48:h=64:color=white:t=fill,negate=enable='between(n,200,204)'",
    "-c:v", "libx264", "-threads", "1", "-g", "100", "-sc_threshold", "0",
    str(output / "scene-flash.ts"),
], check=True)
