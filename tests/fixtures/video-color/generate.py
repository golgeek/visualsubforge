"""Rebuild original 384x128 synthetic HEVC bars. See docs/native-runtime.md."""
from pathlib import Path
import struct
import subprocess
import tempfile

# Columns are the red, green and blue patches respectively. Rows hold the
# 10-bit plane values. Profile 5 uses IPT-PQ, the controls use limited YCbCr.
IPT = [[367, 461, 360], [707, 387, 465], [657, 665, 292]]
HDR = [[367, 475, 304], [469, 441, 620], [586, 477, 519]]
SDR = [[317, 568, 247], [453, 315, 767], [767, 280, 489]]


def signal_profile(data, profile):
    # FFmpeg 7.1 does not copy a container configuration record from raw HEVC.
    # Append dvcC/dvvC to the single sample entry in the trailing moov box.
    config = (b'dvcC\x01\x00\x0a\x0d\x00' if profile == '5' else b'dvvC\x01\x00\x10\x0d\x10')
    box = struct.pack('>I', 32) + config + bytes(19)
    start = data.index(b'mdat')
    for tag in [b'moov', b'trak', b'mdia', b'minf', b'stbl', b'stsd', b'dvh1' if profile == '5' else b'hvc1']:
        start = data.index(tag, start) - 4
        size, = struct.unpack_from('>I', data, start)
        struct.pack_into('>I', data, start, size + len(box))
    data[start+size:start+size] = box


def generate(name, planes, tags, profile=None):
    raw = b''.join(b''.join(struct.pack('<H', n) * width for n in row) * width
                   for width, row in zip([128, 64, 64], planes))
    with tempfile.TemporaryDirectory() as work:
        root = Path(work)
        (root / 'bars.raw').write_bytes(raw)
        subprocess.run(['ffmpeg', '-v', 'error', '-stream_loop', '7', '-f', 'rawvideo', '-pix_fmt',
                        'yuv420p10le', '-s', '384x128', '-r', '4', '-i', 'bars.raw', '-c:v', 'libx265',
                        '-crf', '10', '-x265-params', 'keyint=4:bframes=0:info=0:pools=none:log-level=error:' + tags,
                        'bars.hevc'], cwd=root, check=True)
        if profile:
            (root / 'config.json').write_text('{"profile":"' + profile + '","length":8}')
            subprocess.run(['dovi_tool', 'generate', '-j', 'config.json', '-o', 'RPU.bin'], cwd=root, check=True)
            subprocess.run(['dovi_tool', 'inject-rpu', '-i', 'bars.hevc', '--rpu-in', 'RPU.bin',
                            '-o', 'dv.hevc'], cwd=root, check=True)
        subprocess.run(['ffmpeg', '-v', 'error', '-r', '4', '-i', 'dv.hevc' if profile else 'bars.hevc',
                        '-c', 'copy', '-strict', 'unofficial', '-tag:v', 'dvh1' if profile == '5' else 'hvc1',
                        'bars.mp4'], cwd=root, check=True)
        data = bytearray((root / 'bars.mp4').read_bytes())
        if profile:
            signal_profile(data, profile)
        Path(__file__).with_name(name + '.mp4').write_bytes(data)


if __name__ == '__main__':
    pq = ('colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:'
          'master-display=G(8500,39850)B(6550,2300)R(35400,14600)WP(15635,16450)L(10000000,1):max-cll=104,50')
    generate('profile5', IPT, 'range=full:dolby-vision-profile=5', '5')
    generate('profile81', HDR, pq, '8.1')
    generate('hdr10', HDR, pq)
    generate('sdr', SDR, 'colorprim=bt709:transfer=bt709:colormatrix=bt709')
