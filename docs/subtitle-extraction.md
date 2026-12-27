# Embedded subtitle extraction

`vsf extract --list video.mkv --json` lists every subtitle stream, including
unavailable picture-based and teletext tracks. `vsf extract video.mkv --track 2
-o video.fr.srt` extracts one text track to a new file. Existing outputs and source
aliases are refused. FFmpeg and ffprobe follow the same packaged/development tool
discovery as other analysis operations. With `--json`, the
`output` field contains the resolved path of the published subtitle.

SRT, ASS/SSA and WebVTT use FFmpeg stream copy; MP4 `mov_text` converts to SRT
and styling may differ. ASS/SSA headers and restored event order are retained.
The preserved ScriptType selects `.ass` or `.ssa`; FFmpeg reports both under
the ASS codec/muxer.
WebVTT header blocks already lost by the container muxer cannot be recovered.
Picture tracks require OCR; OCR, teletext, in-video closed captions and remuxing
are outside this feature.

Extraction omits `-copyts`: FFmpeg rebases packets to container start, matching
waveform and playback project time zero. ASS header comments remain untouched.
Text must be UTF-8 (optional BOM), and extracted output is capped at 16 MiB.
FFmpeg writes structure with LF but copies packet text verbatim, so tracks
authored with CRLF can mix endings inside multi-line cues. Extraction unifies
such mixed output to LF; uniform CRLF is kept and bare CR is still rejected.
Opening a mixed-ending file directly remains an error.
The default deadline is thirty minutes. Cancellation terminates and reaps the
owned child. A demux error, including premature end of input reported with a successful FFmpeg exit, discards the partial subtitles before publication. A sparse track whose last cue ends early can still be extracted in full.

An equal SRT/ASS/WebVTT endpoint is repaired to the next strictly later cue start,
capped at five seconds; the last such cue gets five seconds. Repairs are reported
by one-based cue number. WebVTT accepts both MM:SS.mmm and HH:MM:SS.mmm. Only actual timing headers are repaired; timestamp-like
cue text and metadata stay unchanged. Reversed ranges remain errors. Overlaps and source order
are retained. Empty tracks produce valid empty documents.

Suggested names use the video stem, language code and `.forced`/`.sdh` flags.
Common ISO 639-2 language codes normalize to their ISO 639-1 forms. Untrusted
language metadata cannot introduce path separators.

Generate only original synthetic fixtures:

```sh
python3 scripts/media-fixtures.py
cargo test --locked -p media-analysis -p vsf-application -p vsf-cli
cargo test --locked -p vsf-application --test subtitle_extraction -- --ignored
```

Native playback, embedded-font appearance and physical timing alignment require
separate desktop observation; headless tests do not establish those properties.

## Desktop workflow

From VSF 0.4.0, choose **File → Extract Subtitles from Current Video…** or search
the command palette for “current video”. You can reopen the chooser after
dismissing the offer, cancelling or opening another subtitle document.
The command is available once VSF detects tracks, including unsupported
tracks. It is disabled without a video, while checking for tracks or when
the video has none. If the check fails, use the same command to retry
without reopening the video.

To pick another video, choose **File → Open Subtitles from Video…**, or search the command palette for
extract, embedded, mkv or track. The chooser lists every subtitle stream and
preselects a usable default. Save/Discard/Cancel protection runs before extraction.
Use **Cancel** or Escape while reading or extracting a track. Once **Opening
subtitles…** appears, the app has submitted the track for acceptance and you can
no longer cancel. Acceptance opens unsaved subtitles that need a new filename,
then opens the source video if playback is available. Existing media is unchanged
on extraction failure or cancellation.
With an attached project, accepting the extracted subtitles asks which project
to use. Extracting from its own video offers **Use in project**, **Open without
project** and **Cancel**. A different video offers **Open without project** and
**Cancel**. This choice is your last chance to cancel before acceptance.
See [project subtitle references](projects.md).

A dismissible result notice reports cue count, conversion, repaired durations and fonts.
It stays with the document while the source video opens and scene detection runs.
With a video open and no subtitle document, the empty cue list offers **Choose track…** and counts usable text tracks. If none of the detected tracks are usable, **View tracks…** shows why. Videos without tracks offer **Open subtitles…** and cue creation. Cancelling leaves the marked range and the track offer in place. The notice appears at most once per video path per session. With the cue list hidden, the footer offers **Extract…** for usable tracks.

The recovery list identifies an unsaved extraction by its suggested subtitle name
and source video filename.
Choose **Save** to create a project and working subtitle file together.
The suggested destination is the source video's folder. Choose **Save subtitles only…**
if you just need a separate subtitle file. Saving hides provenance in the working title; it does not write anything into the
video. Embedded default subtitles are disabled before media load so only accepted
editor subtitles appear in the preview.

## Fonts from video

In an ASS/SSA document, **Manage fonts… → Embed Fonts from Video…** lists
font attachments from the extraction source, or from the current video. Use
**Choose another video…** to select a different source. You can close the dialog while VSF reads the video.
Choose one font, preview its validated
metadata, then accept it as one Undo step. Repeat for additional fonts. The
existing 4 MiB single-font, 8 MiB aggregate and 32-font limits apply. Unsupported
or malformed fonts are rejected by the same TTF/OTF checks as file imports.
Attachment filenames are display labels only: bytes are read through a bounded
pipe and assigned a generated `video-font-<stream>.ttf`/`.otf` name. Preview fonts
loaded by the media player do not automatically become document attachments.

Additional generated edge, CLI, lifecycle and performance checks:

```sh
python3 scripts/subtitle-edge-fixtures.py
cargo test --locked -p media-analysis --test subtitle_extraction_lifecycle
cargo test --locked -p vsf-cli --test extraction -- --ignored
cargo test --release --locked -p vsf-application --test subtitle_extraction_edges -- --ignored --nocapture
cargo test --locked -p visualsubforge video_font_uses_validated_review_and_exact_undo -- --ignored
npm run test:browser -- --grep 'extraction|font-authoring'
npm run build:desktop-test
npm run test:desktop -- --extraction-performance
```

The generated corpus uses original test patterns and an original fixture font.
Zlib-compressed Matroska subtitle verification additionally requires a generator
such as mkvmerge; it is not implied by the ordinary uncompressed corpus.

The desktop chooser binds the selected stream to its listing and media identity. If the source changes while the chooser or a confirmation is open, extraction refreshes the listing so you can choose again. The previous document remains open.
