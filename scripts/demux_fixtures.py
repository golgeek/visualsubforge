"""Shared intact and prematurely ended Matroska fixtures."""
import subprocess


def generate_demux_fixtures(output, ffmpeg):
    # A scene cut at 3s, video ending at 6s, audio ending at 8s and sparse subtitles.
    # The prefix ends on a cluster boundary while the declared duration is still 8s.
    captions = output / "demux-captions.srt"
    captions.write_text("1\n00:00:00,500 --> 00:00:01,000\nFirst\n\n"
                        "2\n00:00:04,000 --> 00:00:05,000\nLater\n", encoding="utf-8")
    intact = output / "demux-intact.mkv"
    subprocess.run([ffmpeg, "-v", "error", "-y",
                    "-f", "lavfi", "-i", "color=black:s=128x96:r=25:d=3",
                    "-f", "lavfi", "-i", "color=white:s=128x96:r=25:d=3",
                    "-f", "lavfi", "-i", "anullsrc=r=8000:cl=mono:d=8", "-i", str(captions),
                    "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
                    "-map", "[v]", "-map", "2:a", "-map", "3:s",
                    "-c:v", "ffv1", "-c:a", "pcm_s16le", "-c:s", "copy",
                    "-cluster_time_limit", "500", str(intact)], check=True)
    data = intact.read_bytes()
    cluster = bytes.fromhex("1f43b675")
    offset = 0
    for _ in range(5):
        offset = data.index(cluster, offset + 1)
    (output / "demux-incomplete.mkv").write_bytes(data[:offset])
