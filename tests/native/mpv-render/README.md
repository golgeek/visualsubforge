# mpv rendering corrections and frame preview

[series.json](series.json) pins upstream `master` commit
`c1529642089bfebfc928a1c1664638a7a5d219ba`, which already contains the
[f74adc4 fix](https://github.com/mpv-player/mpv/commit/f74adc4243bd9e1a8ee96d187c939e6232510650).
The original backport is retained as provenance, outside the applied patch list.
This prevents creation of internal swapchain fences when the embedder owns
presentation. It changes no VSF API, timing policy or renderer ownership.
Modified upstream source retains its LGPL-2.1-or-later license; see the adjacent
[audio experiment's upstream license copy](../mpv-clock/LICENSE.LGPL).

The local `0002-guard-vulkan-metal-layer.patch` guards a Swift reference with
the same `HAVE_VULKAN` condition that controls compilation of `MetalLayer`.
Without it, the pinned source cannot compile its Cocoa player against a
libplacebo build with Vulkan disabled (`cannot find type 'MetalLayer' in scope`).
The Vulkan branch is unchanged; OpenGL views retain the existing opaque fallback.
Mac preview packages select ANGLE/OpenGL, so this configuration must build.
Recheck whether upstream contains the guard when updating the pinned revision.

The local `0003-containing-frame-preview.patch` adds a paused absolute
`seek ... absolute+containing`. It keeps the preceding decoded frame when the
target lies between presentation timestamps. At a boundary it selects that
frame. A later preview replaces any queued seek immediately. The first attempt
seeks from the preceding random access point. If decoding starts after the
click with no preceding frame, it retries once with the configured demuxer
preroll. An already queued newer request takes priority. Ordinary playback
and frame stepping retain their original seek policies. `video-frame-info/vsf-pts` reads the current video-output image and is
unavailable during seek, step, or presentation handover. This is the player's
VO timestamp. Physical display latency requires a separate measurement. A
system libmpv without `vsf-frame-preview-version` can perform a normal exact
seek; its displayed-frame timestamp is unavailable. The app retains the edit
cursor in either case.

With a newly built mpv executable and the generated VFR fixture, this POSIX
check compares the null VO's PTS against FFmpeg's decoded frame timestamps:

```sh
python3 tests/native/mpv-frame-preview.py --mpv /path/to/mpv /path/to/vfr-offset.mkv \
  --gop-fixture /path/to/h264-1080p.mp4 --gop-fixture /path/to/hevc-4k.mp4
```

The desktop's existing GPU smoke also accepts `VSF_WAVEFORM_SMOKE=1` with the
patched player and VFR fixture to exercise worker commands on its native surface.

The preparation script verifies that this correction is in the pinned base. Its default
also applies the nine experimental audio patches and the separate
[CoreAudio cleanup series](../mpv-coreaudio-cleanup/README.md); `--render-only`
omits both audio-related series and applies the rendering and frame-preview corrections:

```sh
python3 scripts/prepare-mpv-clock.py --source /tmp/mpv-upstream --output /tmp/vsf-mpv-render --render-only
```

The script verifies both manifest and patch hashes, copies committed source into
a new directory and records each applied series in `manifest.json`. It does not
build, install or modify the source clone. The historical script name remains
for existing audio-investigation commands. Existing prepared builds are not
updated; prepare and build a new directory. Do not infer this correction from
`vsf-audio-clock-version`: that marker describes the separate audio experiment.

On Linux with development dependencies available:

```sh
meson setup /tmp/vsf-mpv-render/build /tmp/vsf-mpv-render/source -Dlibmpv=true -Dcplayer=false -Dtests=false -Dmanpage-build=disabled
meson compile -C /tmp/vsf-mpv-render/build -j 2
cc -Wall -Wextra -Werror tests/native/mpv-render-fence-probe.c -o /tmp/vsf-render-fences $(pkg-config --cflags --libs epoxy mpv)
LD_LIBRARY_PATH=/tmp/vsf-mpv-render/build timeout 45 /tmp/vsf-render-fences
```

The probe requires an accessible EGL display (`DISPLAY`/`XAUTHORITY` for the
recorded XWayland test). It counts Linux `sync_file` descriptors every 100 calls,
allows 16 above baseline and checks 2,400 empty render calls. Exit 0 passes;
1 detects accumulation; 2 indicates setup/driver failure; timeout is a failure.
A stock 0.41.0 negative control fails after 100 calls on the supplied virgl VM.
Drivers need not represent GL fences as these descriptors, so a pass on another
driver is not proof of all GPU resource lifetimes. This is not video playback,
UI responsiveness, hardware-decoding, audio timing or macOS validation.

Historical bounded before/after checks also covered independent Mac CGL and
ANGLE/Metal fence controls, Mac editor command smokes and a two-minute 4K
playback/lifecycle soak. These observations do not establish sustained Linux
editor playback or corrected-library interaction. Follow the [native runtime
contract](../../../docs/native-runtime.md#remaining-adoption-gates) for current
platform and adoption requirements.
