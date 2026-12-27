# Media provenance

Official terms and download listings checked on 2026-12-08.

| Project | Licence and credit | Material used |
| --- | --- | --- |
| *Tears of Steel* (Mango Open Movie) | CC BY 3.0. (CC) Blender Foundation \| mango.blender.org. [Sharing terms](https://mango.blender.org/sharing/) and [official downloads](https://mango.blender.org/download/). | The film frame and its crop in the social card, the video frames and English or French subtitle renditions shown in app screenshots, and the English excerpts shown in the comparison report screenshot. |
| *Sintel* (Durian Open Movie) | CC BY 3.0. © copyright Blender Foundation \| durian.blender.org. [Sharing terms](https://durian.blender.org/sharing/) and [official downloads](https://durian.blender.org/download/). | The English subtitle excerpts in the resync proposal screenshot and both versions of the video used in its analysis. |

[Blender’s film credits](https://archive.blender.org/www/features-gallery/blender-open-projects/index.html) identify both production teams.
Both projects require the full credits scroll when redistributing the complete film. These images are excerpts. The
separately distributed *Tears of Steel* soundtrack is under different terms and is unused.

The [Mango sharing terms](https://mango.blender.org/sharing/) cover project material published on the
site or DVD, and the official download page publishes [TOS-en.srt](https://download.blender.org/demo/movies/ToS/subtitles/TOS-en.srt)
and [TOS-fr-Goofy.srt](https://download.blender.org/demo/movies/ToS/subtitles/TOS-fr-Goofy.srt), the latter
credited to Goofy in the download name. The source tracks visible in the screenshots are embedded
renditions of those translations, with differences in line breaks, punctuation or timing.
The [Durian sharing terms](https://durian.blender.org/sharing/) cover published online and DVD material,
including the linked [sintel_en.srt](https://durian.blender.org/wp-content/content/subtitles/sintel_en.srt).
The Home mini comparison uses illustrative text authored for the website.

[Scene inventory](scenes.md) lists every film-derived image and what was shown during capture.
The application mark is copied from the project icon. Inter and JetBrains Mono are published under the
SIL Open Font License. The website uses the Latin and Latin Extended subsets.

## Downloadable guide samples

The release asset `VisualSubForge-guide-samples.zip` contains the following
excerpts and adaptations, plus a copy of the attribution and a checksum
manifest. The project terms and attribution above apply to each film and
subtitle. Excerpts were scaled and re-encoded with H.264 video and stereo AAC.
Source ranges use each film's clock.

| File | Source and modification |
| --- | --- |
| `tos-guide.mp4` | *Tears of Steel*, 00:00–02:00, with stereo audio. |
| `tos-guide.en.srt` | Official English track trimmed to the clip, with a deliberate typo in cue 12. |
| `tos-timing.en.srt` | Same original track and clip, with an intentionally late end for cue 8. |
| `tos-quality.fr.srt` | Goofy's French track trimmed to the clip, with an intentionally short cue 4. |
| `tos-reference.en.srt` | Unchanged English cues within the clip, used as the translation reference. |
| `tos-translation.fr.srt` | French cues within the clip, with the second line of cue 4 removed for the exercise. |
| `tos-review-original.en.srt` | Unchanged English cues within the clip, used as the common review base. |
| `tos-review-revised.en.srt` | English review revision with two text edits and one split. |
| `sintel-original.mp4` | *Sintel*, 01:20–02:38, with a stereo downmix. |
| `sintel-other-cut.mp4` | Same excerpt with its first five seconds removed. |
| `sintel-original.en.srt` | Official English captions rebased to the clip. Excludes source cue 2 (01:51.800–01:55.800), which crosses two independently matched sections. |

The sample pack does not live in this repository. Attach it to the release
before publishing, so the published-release build can include its link,
download size and SHA-256.

## Native VSS cue list

The `ui-vss-columns-*` close-ups show the Linux desktop WebView with a
generated 10,000-cue French SRT and the [public VSS pack](https://github.com/hiddenspirit/vss-plugins/tree/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/jsplugin).
The development build at `7cdb0b5` used `CueTable.svelte` (Git blob
`04582aedde86cff810df9444b43c06e4dad35655`). The [desktop benchmark](../../tests/desktop/live-performance.mjs)
at `6c30866` (Git blob `bd55fe6e0ee88639c6c49bef4e4c3d57d6d02f85`)
ran the general script through the sibling CLI helper with the RS target
index set to 0. The [capture recipe](scenes.md#native-vss-cue-list) uses
a generated 12-second test pattern at 640×360 and 24 fps with a 440 Hz PCM tone.

## Development previews

The `ui-vss-import-*` close-ups show `PluginDialog.svelte` (Git blob
`0a9ce27b75ae33b399f936fcaf07eccd5816e0be`) from the 0.3.1 development
build in Chromium 156.0.8078.79 on Linux. The plugins fixture (Git blob
`68830a5b09f6890b0716ff9457578d7d0e06547c`) supplies the fictional folder.
The modeled scan marks one checker and one shared script as Windows-1252
candidates using the [capture recipe](scenes.md#development-previews).

The `ui-vss-gestures-*` close-ups use the same component, fixture and
browser revisions as `ui-vss-import-*`. The modeled checker report registers
three timing callbacks for one fictional general plugin. Playwright selected
the plugin for all three gestures and enabled direct edits for the start
edge only. No plugin code ran during capture.

The `ui-save-menu-*` and `ui-project-*` close-ups show the Save controls
from the 0.2.2 development build. Their source components are
`WorkspaceToolbar.svelte` (Git blob `12cd24081e37c8d8e81aaf84c059f79b8c4288ae`)
and `CreateProjectDialog.svelte` (Git blob `a3b609206d4fa0b869612756b49772cb0ee21f81`).

The `ui-rich-style-*`, `ui-rich-coverage-*` and `ui-rich-lyrics-*` close-ups
show the editor at `255552ee903a237ae4e8db05e1ae4742691ce3f5` in Chromium
156.0.8078.79 on Linux. Playwright used the style-authoring, font-authoring
and lyrics fixtures with modeled desktop responses. The signs and lyric
come from the repository's synthetic `tests/fixtures/subtitles/station.ass`.
The coverage example uses the fixture's fictional font and cue number.
The waveform is synthetic. No video, audio or embedded font was loaded.

The original four `ui-rich-*` series show the development frontend at
`cefcfefafd1e90bd250058d258627c82719c9c65` in Chromium on Linux.
The selection, placement, motion and variants fixtures provide the original
station text, geometric SVG backgrounds, modeled local font list and sample
release summaries. The sizes, paths and counts in these examples are
illustrative. No native video or third-party media was used.

The `ui-issues`, `ui-inline`, `ui-checked`, `ui-timing` and refreshed `ui-palette`
series show the frontend at `255552ee903a237ae4e8db05e1ae4742691ce3f5` in Chromium
156.0.8078.79 on Linux. The issue-batch and cue-editor fixtures supply fictional
cues with modeled IPC. Before rendering, name the sample checker “Quotes”,
use “Replace curly quotes with straight quotes.” as its diagnostic and
“Cues 7 and 8 overlap by 50 ms.” for the overlap explanation. No plugin ran.
The feature examples are separate from the packaged French walkthrough.

The remaining browser `ui-*.webp` close-ups show the VisualSubForge frontend at revision
`63a10129f48583f0b7bb4fd49df6b74be4d5817d`. Playwright captured both app
themes in Chromium 156.0.8078.79 on Linux using the repository's frontend
test pages. These render the actual editor with modeled desktop responses,
including the waveform, track metadata and quality measurements. The names,
paths, interview dialogue and comment are fictional. These previews use no
film footage, audio or third-party subtitle text.

The [scene recipes](scenes.md#development-previews) identify the inputs and
interactions. Each file is a direct WebP encoding of a 1× or 2× browser
capture of the indicated area. The packaged macOS walkthroughs remain at
0.1.0. The previews document individual controls and do not establish native
playback, file operations or packaged release verification.
