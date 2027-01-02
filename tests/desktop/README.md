# Desktop and browser workflow tests

Run commands from the repository root using the [pinned toolchains and Tauri
prerequisites](../../CONTRIBUTING.md#commands-and-toolchains). This guide describes
how to reproduce checks and interpret their scope. Record exact commands, source
and runtime identities, results, failures and unavailable checks in the PR
description. Keep dated receipts and task histories outside public documentation.

## Default desktop suite

```sh
npm ci
npm run build:desktop-test
npm run test:desktop
```

On headless Linux, install `xvfb`, `xauth` and `dbus`, then run:

```sh
GDK_BACKEND=x11 xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' dbus-run-session -- npm run test:desktop
```

The build enables `desktop-e2e` and uses [tauri.test.json](tauri.test.json).
It builds the editor and its sibling `vsf` CLI. The runner defaults to
`target/debug/visualsubforge` and `target/debug/vsf` (with `.exe` on Windows).
Override them with `--binary /absolute/path/to/editor` and
`--cli /absolute/path/to/vsf`. Rebuild normally before using the debug executable
as an ordinary editor; never distribute the instrumented app.

The suite runs production components in Tauri's actual WebView and sends real
Rust commands. It covers:

- Unicode/BOM/CRLF SRT editing, stable cue IDs, complete Undo/Redo restoration,
  cancelled/failed Save As, exact save/reopen and external-writer protection.
- Durable accepted-state recovery after terminating an owned process, a separate
  recovery Save As and normal shutdown. This does not prove power-loss durability.
- VSS folder review and trust, retained preferences across the same restart,
  a real helper finding and rejection of a changed shared script.
- Quality Settings import/export, failed persistence, stale-dialog rejection,
  restart restoration, accepted/draft metrics, protected Problems navigation,
  usable list/editor layout and executable CLI parity.
- Read-only minimum-gap proposals, no-media acknowledgment, atomic acceptance
  and Undo/Redo; tag-aware text search/replacement, join/reflow skips and formatting
  that remains a draft until Apply.
- Command palette and searchable shortcut sheet through the actual WebView,
  generated key input, focus restoration and palette bounds at requested
  1100×720 / 1440×900 window sizes.
- Refresh-only stale-edit reconciliation that retains the draft without replaying
  the mutation or adding history.

Run `npm run test:desktop -- --shift` with the default instrumented build to
exercise list-context shifts and the native menu action event in the WebView.
The lane generates six unsorted ASS rows, checks format precision, disjoint
selection, filtered and following-file-row scopes, and compares every cue
before and after Undo. File choices and pointer events are supplied by the driver.

## Interface language

Run `npm run test:desktop -- --localization` with the same instrumented build.
On headless Linux, append `-- --localization` to the virtual display command above.
The test starts in English, selects French in Settings and reopens the same
isolated profile. On a beta build it checks inheritance from stable, writes
the series profile and compares the stable file byte for byte after each run.
It simulates a concurrent change to Automatic and checks
that reading the saved settings preserves both the file and the draft until
an explicit retry. In both languages it checks the labels, editing, Undo, Redo
and a failed Save As to a missing folder before saving a Unicode SRT copy.
A duplicate VisualSubSync setting reports its line number without changing
the source file. The same dialog then accepts a different project for review.
Settings also reports the original field name from a timing preset with a
duplicate key. The test verifies that both the INI file and the saved
preferences are unchanged after the rejected import.
A legacy project with missing media cannot be imported. The test checks the
localized reason, the original settings and the active subtitle after closing
the review without publishing.
After a second edit reaches the recovery checkpoint, the runner stops its own
test process and changes the copy on disk. It restarts VSF, recovers the edit,
checks that saving over the external edit is refused and saves to a new file.
It compares the original, external edit and recovered file byte for byte.
It checks the localized refusal for an existing project name and verifies the
other file stayed intact. It then creates a project in each language and compares the stored settings
and references after accounting for the different subtitle filenames.
An external edit to the project forces a partial save. Retrying after the
conflict is resolved must preserve a newer edit to the subtitle file.
Contributors can add translations without writing a new desktop workflow.

The same test opens two fresh profiles for Automatic and an unavailable language
(the private-use tag `qaa-ZZ`). Each receives a synthetic history file with
an unsupported version and a damaged recovery snapshot. The test checks both
warnings, verifies that VSF kept the files intact and disabled recovery for
the damaged snapshot, then replaces the history fixture and reloads the list. A read-only probe
in the instrumented build reads the attached native menu. The receipt includes
the native and webview language preferences,
formatting region, native titles and checkmarks. The test compares VSF labels
with the catalogs, checks the theme, density and Undo/Redo states, and verifies
the titles of predefined Edit roles and macOS application items. Check the visible menus,
shortcut legends and native role behavior on each OS as well.

On macOS or Windows with Canadian French first in the user's preferred
languages, run `npm run test:desktop -- --automatic-language fr-CA`.
This checks the first native preference, an absent override, the selected
language, Start and the attached menu labels. The test command never changes
system preferences. CI temporarily sets French first only on disposable
GitHub-hosted accounts and restores the original list after the check.

On GitHub-hosted Windows runners, the localization test also asks the test
process to paint its seven top-level dropdowns at each window size. The helper
targets the application's menu bar by process ID and sends arrow keys to
that window only. It checks the popup's thread, owner and menu handle before
using PrintWindow. It does not move the system pointer or invoke a command.
Inspect the `menu-*.png` files and the capture warnings in the receipt. An
absent, blank or incomplete image leaves that visual check open, even when
the item assertions passed. Webview text enlargement does not change
Windows menu fonts.

On the hosted Mac, the helper checks existing Accessibility and screen
capture permissions. It never prompts for access. It opens only VSF menu
headings matching the selected language. ScreenCaptureKit targets a new
popup belonging to that test process. Check `menu-*.png` against the
receipt, including the shortcuts and checkmarks. The separate preflight
in `desktop-menu/permissions.txt` records the runner's permissions even if
the image helper fails. Missing images still require a visual check.

### Offline startup of preview packages

Run **Optional desktop workflows** manually on the same branch as a
successful, manually started preview package build. Select Linux (amd64
Debian package), macOS (arm64 unsigned app) or Windows (x64 portable
archive) and enter the package run ID in `localization_run`. The build
commit must be an ancestor of the selected branch tip. Leaving the ID
empty runs the usual desktop tests. Use only disposable hosted runners.

The check starts the packaged executable with English, French, Automatic
and an unsupported saved language. Compare each `startup` screenshot
with its receipt, including the native File heading and Start text. Linux
uses fr-CA in a network namespace with only loopback. Windows applies
the package test's temporary outbound blocks to VSF and installed WebView2
executables. macOS denies outbound IP connections for the app process.
The latter two checks leave the runner online. They do not prove isolation
of independently launched system services. A passing job alone cannot
confirm the displayed language or rule out a blank webview screenshot.

On hosted Mac and Windows runners, the English and French trials also
invoke Open Subtitles through the packaged app's File menu. Check the
`*-picker.png` pair against the expected titles in the receipt. Windows
checks the dialog owner and title before closing it. The Mac helper looks
for one new modal panel or sheet and uses its Cancel button or accessibility
Cancel action. An attached sheet may appear in the main window capture.
AppKit can hide the title or render the panel in another process. A missing
capture leaves that check open. Neither helper selects a file or changes
the OS text size.

Two more launches on those runners open the same Unicode SRT and the
two-second SDR color bars from `tests/fixtures/video-color`. Compare
`video-en.png` and `video-fr.png` with their `-playing.png` captures.
Check the subtitle text, the transport clock and the change from Play
to Pause. The helper invokes the localized Playback command and checks
that the SRT bytes survive both runs. The clip has no audio. On macOS,
compare the additional `-playing-later.png` and `-playing-end.png` samples.
The first capture can show Playing while the clock is still at zero.
A missing video layer or a clock that never advances needs separate
investigation.

### Redraw checks

At each window size the test enters an incomplete time, a time outside the valid
range and the original time. It samples control positions, focus, scroll offsets
and the hit target at the field center on animation frames. It repeats with 16 px
editor controls and 20 px cue text. Other views repeat at 16 px for toolbar,
Start, recovery, status and dialog text. Each enlarged capture records the
computed font size of the active surface. The runner removes the temporary
stylesheet before the next action. This checks webview text enlargement.
System display scaling and physical pointer input need separate verification.

The desktop CI jobs retain screenshots of Start, the editor, subtitle and project errors,
timing validation, recovery and Settings at 1100×720 and 400×300 (requested) in
`desktop-workflow-results-<os>` for seven days. The receipt records the actual
viewport. The runner scrolls to the status, recovery or language controls before
capture, including the restart hint. Inspect the screenshots for clipping and
misplaced controls. These runs
use unpackaged builds and supply file choices and menu events through the driver.

## The test boundary

The pinned embedded WebDriver serves a loopback port for the owned application;
no external driver or native media SDK is needed for the default suite. Normal
builds exclude the driver. The harness supplies queued file selections and an
isolated app-data directory, not document replies or a second accepted-state
owner. `VSF_E2E_ROOT` confines fixture paths; it is not an OS sandbox.

The runner waits for the application document, Tauri APIs, editor and completed
workspace initialization. Waits are bounded. It terminates only processes it
spawned and retains failure evidence. A startup timeout is not a completed
workflow. On Windows CI the first launch allows 30 seconds for a WebDriver
status reply and up to 60 seconds total for WebView2 to become ready. Subsequent
launches have a 30-second readiness budget. CI's default runtime step has its
own five-minute deadline.

Each invocation creates an ignored `test-results/desktop-*` directory containing
inputs, isolated recovery/settings data, process logs, `receipt.json`, screenshots
and failure DOM where available. Optional lanes add their own JSON reports.
These are generated outputs, not files supplied by a fresh clone. Attach relevant
receipts to the PR or link its CI artifacts, with their retention limits; do not
use a local output path as public proof that a check passed.

Generated DOM events exercise components and IPC, not physical input delivery.
The arrangement lane requests WebDriver pointer actions and records whether a
`pointerdown` was delivered. The pinned embedded driver can dispatch only
`MouseEvent`s; in that case the receipt marks the pointer trial unavailable and
checks the accessible click route. Browser pointer tests and a separate native
mouse trial are required for drag acceptance.
The default suite does not cover native menu clicks, OS file dialogs, media
playback, GPU/audio output or installation. WebView screenshots can omit the
native video sibling. Compilation, a zero-test harness, a preview acknowledgment
and a state-only audio report each prove less than an observed native frame or
verified audio content.

## Native-feature build

Optional media lanes require the [Mac build recipe](../../docs/build-macos.md) or
the experimental [Windows/Linux native recipes](../../docs/native-runtime.md),
including an explicitly selected SDK/runtime and FFmpeg/FFprobe. After configuring
the native dependencies:

```sh
npm run tauri -- build --debug --no-bundle --features desktop-e2e,media-prototype --config tests/desktop/tauri.test.json -- --locked
cargo build --locked -p vsf-cli
npm run test:desktop -- --duration
```

For a Mac private dylib selected through `DYLD_LIBRARY_PATH`, invoke the pinned
Node executable directly; npm's shell can remove that environment variable:

```sh
DYLD_LIBRARY_PATH=/absolute/runtime/directory /absolute/pinned/node tests/desktop/run.mjs --duration --binary /absolute/path/to/instrumented/editor --cli /absolute/path/to/matching/vsf
```

Keep the intended app foreground when observing native input/focus. Identify any
foreground driver or generated-input conditioning in the PR; it does not establish
physical input, speaker output, native composition or other-platform acceptance.

## Optional feature suites

Append flags to `npm run test:desktop --`, or to the direct Node command above.
The native preview checks match the media session and accepted document generation
and revision after a seek settles. They also require configured video output and
a positive swap count on adapters that expose it. Windows delegates presentation
to mpv and acknowledges the revision with the swap counter unavailable. A
screenshot or separate native-window observation is needed to verify pixels.

The extraction checks run standalone. Most other feature flags extend the ordinary
persistence/quality/text/recovery workflow. Use the default test build for the
plugin editor and extraction checks, and the native-feature build for playback. Generate the resync fixture
with `python3 scripts/resync-fixtures.py` before lanes that consume it.

The scene and duration lanes reopen the edited subtitle copy with **Open without
project** and keep the video loaded for the rescan. Their 10k timing requests
wait for worker admission if an automatic cue preview is still finishing after
Undo.

| Flag | Coverage and additional prerequisites |
| --- | --- |
| `--stl` | Run alone on the default desktop test build. Edit text and revision from a synthetic EBU STL, save and reopen the project, review the teletext proof and verify the exact exported bytes. Uses the system language unless `VSF_STL_UI_LANGUAGE=fr` or `VSF_STL_UI_LANGUAGE=en` is set for the isolated profile. See [independent STL check](#independent-stl-check) for optional IRT validation. |
| `--extraction=accept` | Selects the second embedded SRT track, opens it outside the attached project, saves it, closes it and reopens it. Checks provenance, exact SRT bytes and reopened cues. Uses the default test build and FFmpeg/ffprobe on PATH. |
| `--extraction=cancel` | Cancels at the project confirmation after FFmpeg prepares the selected track. Checks the previous Rust document snapshot, project attachment and original files. Same prerequisites as acceptance. |
| `--scene-quit-save` | Opens a version 3 scene cache, runs a Standard rescan, quits normally and checks the new version and cuts on disk. |
| `--scenes` | Generated known-cut media/caches, actual FFmpeg rescanning, protected drafts, mapped coverage, timed-tag refusal, exact save/Undo and stale media/scene rejection. Includes a 10k-cue/cut paging, acceptance, cancellation and invalidation case. |
| `--duration` | Selected/all duration proposals, fixed starts and static tags, timed-tag skips, exact save/history and rescan rejection; includes its own 10k-cue/cut fixture. Can combine with `--scenes`. See [duration policy](../../docs/duration-repairs.md). |
| `--statistics` | Desktop/CLI parity with an empty personal lexicon (the CLI accepts no personal words), scope/exclusions, unavailable populations, protected navigation, unchanged history/source, profile/media/rescan invalidation and 10k paging/cancellation. Can combine with scenes/duration. |
| `--uppercase-project` | Open an existing uppercase project, save a changed layout to its original name, change it again, quit and restore the saved layout by passing the project path at launch. |
| `--ass` | ASS/SSA precision, styles, text/time edits, exact saves, project/recovery, tagged-SRT timing and native preview acknowledgments. The font case requires the explicitly named installed Mac font. See [format scope](../../docs/ass-ssa-documents.md). |
| `--batch` | Paused-playhead/disjoint alignment, tagged SRT, exact saves and Undo/Redo; also runs the ASS performance/batch gate. Generate ASS fixtures first. |
| `--resync` | ASS/SSA/tagged-SRT CLI parity, timed-effect refusal, protected save/history and preview acknowledgment. Generate resync fixtures first. |
| `--language` | English/French reviewed edits, personal-word persistence and failure handling, history, project/recovery and protected source. Generate resync fixtures first. See [language tools](../../docs/language-tools.md). |
| `--styles` | ASS/SSA create/copy/edit/rename, exact references, history, save failure, project and source-property recovery. Generate resync fixtures first. |
| `--fonts` | ASS/SSA attachment inventory/add/replace/remove, invalid import, picker cancellation, exact saves/history/project/recovery and preview revisions. Generate resync fixtures first. |
| `--conversion` | Six SRT/ASS/SSA export directions, loss review, cancelled/failed destinations, unchanged source/history/project, reopen/recovery and timed rounding. Generate resync fixtures first. |
| `--webvtt` | Millisecond edits, formatting drafts, protected timestamps, CSS/region preservation, exact saves, CLI metrics, project/recovery and external conflicts. See [preview limits](../../docs/webvtt.md). |
| `--localized-playback` | Standalone English and French playback with a generated H.264 clip, two named PCM tracks, one unnamed PCM track and Unicode subtitles. Changes the track through a DOM event and verifies the active stream against the player. Checks that only the unnamed track gets a translated label. Requires the native-feature build, FFmpeg with libx264 and a working audio backend. Samples control positions, focus, pointer target and scrolling through cue gaps at both window sizes with default and enlarged transport text. Capture the native window separately for video review. |
| `--legacy-import` | Reviewed SRT/ASS/SSA/WebVTT and WAV-only legacy project publication/restoration, relocation, stale inputs, protected opening, exact save/recovery and unchanged active state. See [supported subset](../../docs/legacy-project-import.md). |
| `--translation` | Manual reference/target copies across formats, offsets, missing/changed references, source protection, exact history, project/recovery and target preview. See [manual translation](../../docs/manual-translation.md). |
| `--plugins` | Modern/VSS checker/fix cases across formats, cancellation/reaping, package changes, exceptions, exact state/history/save/recovery and native preview. Needs the sibling CLI and FFmpeg. |
| `--plugins-editor` | Same plugin editor cases without media/FFmpeg/native preview. Choose this or `--plugins`, not both. |
| `--plugin-language` | Run the [localized plugin examples](../plugin-localization/README.md) in separate English and French profiles with preview, acceptance and Undo. Run this lane separately. |

### Desktop CI coverage

[Checks](../../.github/workflows/checks.yml) runs the default `npm run test:desktop` suite on Ubuntu 24.04 (X11/Xvfb), macOS 15 and Windows Server 2022 on eligible pull requests, pushes to main and tag pushes. Its seven-day artifacts are named `desktop-workflow-results-<runner>`. The [path filters](../../CONTRIBUTING.md#focused-validation) describe which changes trigger desktop CI.

[Optional desktop workflows](../../.github/workflows/desktop-lanes.yml) builds the instrumented editor and sibling CLI with `npm run build:desktop-test`. Each row runs in its own Ubuntu 24.04 job under X11/Xvfb. To reproduce headlessly, use the Linux wrapper under [Default desktop suite](#default-desktop-suite) with the listed arguments.

| Job | Cadence | Command |
| --- | --- | --- |
| Plugin editor | Eligible pull requests and pushes to main | `npm run test:desktop -- --plugins-editor` |
| Extraction acceptance | Eligible pull requests and pushes to main | `npm run test:desktop -- --extraction=accept` |
| Extraction cancellation | Mondays at 05:23 UTC, or manual dispatch | `npm run test:desktop -- --extraction=cancel` |
| WebVTT save and reopen (10k) | Mondays at 05:23 UTC, or manual dispatch | `python3 scripts/webvtt-fixtures.py`, then `npm run test:desktop -- --webvtt-performance` |

A failed optional job uploads its `test-results/desktop-*/` directory as `desktop-<flag-without-leading-dashes>-ubuntu-24.04-<run_attempt>` for seven days. Its `receipt.json` records the runner arguments, platform, completed steps and error. The artifact includes app logs, a failure screenshot and captured DOM when available. The 10k lane also writes per-workload measurements to `webvtt-performance.json`. Failures during setup or build appear in the job log.

Run the plugin editor manually on macOS and Windows. Hosted arm64 capacity limited qualification on macOS. The Windows Server 2022 PowerShell plugin-process observer intermittently timed out waiting for a fresh CIM sample.

The remaining native media lanes are manual. Ubuntu
24.04's distro libmpv 0.37 builds the adapter but lacks the
`clipboard-backends` initialization option; media open reports
`option not found`. The Windows adapter requires an mpv SDK and matching
runtime DLLs. On macOS use a compatible libmpv, the installed font for
`--ass`, and the release ANGLE build for the full `--scenes` index budget
below. These optional jobs do not build the private media runtimes.

These synthetic inputs and supplied choices do not prove real chooser behavior,
large-video detection accuracy, physical input or GPU/audio acceptance. Contracts
for [styles/fonts](../../docs/style-authoring.md), [conversion](../../docs/format-conversion.md)
and [plugins](../../docs/plugin-desktop.md) define additional limits.

## Large-document suites

Run performance lanes separately to avoid competing benchmark CPU work. The
runner verifies fixture hashes where it consumes the shared corpus. Generate it
before the relevant lanes:

```sh
python3 scripts/ass-fixtures.py
python3 scripts/webvtt-fixtures.py
npm run test:desktop -- --ass-performance
```

| Flag | Workload and scope |
| --- | --- |
| `--extraction-performance` | The same 10k SRT quality/interaction budget, after FFmpeg muxing and production CLI extraction. Requires FFmpeg on PATH and the sibling CLI. |
| `--performance` | Generated 10k SRT: quality checks, report/DOM bounds, typing, pause, cancellation, revision guards, gap review and text proposals with full-batch acceptance and Undo. |
| `--ass-performance` | Exact ASS/SSA 10k inputs: open, text/time/style edits, Undo, navigation, typing, cancellation, source preservation and bounded pages. Uses the default test build without media. |
| `--style-performance` | Exact ASS/SSA 10k form/accept/Undo, cancellation and stale guards. |
| `--font-performance` | Five add/replace/remove cycles for both 10k formats, inventory, Undo, cancellation and stale guards. |
| `--language-performance` | Six generated language/format 10k workloads, reviewed editing and cancellation; whole worker duration is separate from interaction latency. |
| `--conversion-performance` | Six 10k export workloads, five review/export cycles, exact repeated output, bounded review, cancellation and reopen. |
| `--webvtt-performance` | Plain/styled/timed 10k WebVTT: five edit/history/save cycles, full reopen/recovery, virtual navigation and stale/cancel guards. |
| `--legacy-import-performance` | Exact WebVTT and ASS 10k inputs, repeated review/publication, full project restoration/history/save/recovery and stale/cancel guards. Loads generated video. |
| `--translation-performance` | Five exact reference/target workloads, all reference pages, repeated offset/edit/history/save/project cycles and captured-reference recovery. Loads no media. |
| `--plugin-performance` | Five exact inputs with both plugin APIs, all finding/change pages, repeated check/fix/accept/history/save cycles, cancellation, source protection and recovery. Loads no media; requires sibling CLI. |

Both `--performance` and `--scenes` finish with a release-build budget on the
original 10,000-cue fixtures and a distinct-text English variant. The variant
numbers the subtitle line in each cue, preserving timings, markup and the
50,000-finding workload. Keep the window in front. Each cell runs 20 editor
commits and restores the original cues with Undo between samples. The desktop
receipt records the samples and commit-to-complete-index p95 in milliseconds.
The limit is 100 ms in every cell. Both distinct-text lanes and the original
SRT English lane also record a separate commit after cancelling a warm check.
Use the release desktop-e2e binary and sibling CLI with `--binary` and `--cli`.
On macOS the scenes lane also needs `macos-angle`.

For diagnosis, append `--index-only` to either lane to run just its three
index workloads. A latency miss fails the command after recording all three
cells. Fixture or correctness failures still stop immediately. Run both full
lanes without this flag for acceptance.

To measure warm cache occupancy, set `VSF_INDEX_BUDGET_DIR` to the receipt’s
`data/index-performance-english-distinct` or `data/index-scenes-english-distinct`
directory and run the probe below. It replays the language pass twice using the
recorded SRT and settings, verifies 30,000 language findings, and prints the
entry count, accounted bytes and number of cues that bypassed storage.

```sh
cargo test --locked -p vsf-application --lib distinct_desktop_cache_occupancy -- --ignored --nocapture
```

Use the feature's native-build recipe for authoring/translation/plugin benchmark
bundles, even when a particular workload loads no media. Most interaction gates
are one second; background preparation is recorded separately and retains its
own bounded deadline. Reports record individual measurements, identities and
scope. App-process RSS observations exclude WebView subprocesses; debug WebView/IPC
measurements do not replace release engine benchmarks or physical presentation
latency measurements. Diagnostic subsets and instrumented profiles cannot replace
a complete uninstrumented acceptance run.

For an optimized Linux translation run, generate the ASS and WebVTT fixtures
above and configure the [native dependencies](#native-feature-build). The test
uses English labels. The command below requests English for this run only.
Project reopen and recovery time the entire interaction through the next
animation frame. Each document wait checks workspace readiness and any
expected footer message before and after requesting all 10,000 cues.
In `translation-performance.json`, each workload’s `statusFetches` lists the
action and number of document requests per wait in order. These counts
exclude separate correctness checks and have no pass limit.
The lane checks the recovered project path, then detaches and reattaches the reference.
Reattachment has ten seconds to display **Matching cues**. Switching to
**Browse all** then has its own one-second limit, even when both views show
100 rows on the first page.

```sh
npm run tauri -- build --no-bundle --features desktop-e2e,media-prototype --config tests/desktop/tauri.test.json -- --locked
cargo build --locked --release -p vsf-cli
LANGUAGE=en LC_ALL=C.UTF-8 node tests/desktop/run.mjs --translation-performance --binary "$PWD/target/release/visualsubforge" --cli "$PWD/target/release/vsf"
```

## Independent native observations

Where supported, a capture flag writes `capture-request.json` and waits up to
60 seconds for `capture-ack.json` with the same `label`. Inspect and save an actual
native-window image before acknowledging it. Never acknowledge from WebView
screenshots or backend readiness alone.

| Lane | Capture flag | Optional label filter |
| --- | --- | --- |
| ASS | `VSF_ASS_DESKTOP_CAPTURE=1` | None |
| Fonts | `VSF_FONT_DESKTOP_CAPTURE=1` | `VSF_FONT_DESKTOP_CAPTURE_LABELS` |
| Conversion | `VSF_CONVERSION_CAPTURE=1` | `VSF_CONVERSION_CAPTURE_LABELS` |
| WebVTT | `VSF_WEBVTT_CAPTURE=1` | `VSF_WEBVTT_CAPTURE_LABELS` |
| Legacy import | `VSF_LEGACY_IMPORT_CAPTURE=1` | `VSF_LEGACY_IMPORT_CAPTURE_LABELS` |
| Translation | `VSF_TRANSLATION_CAPTURE=1` | `VSF_TRANSLATION_CAPTURE_LABELS` |
| Plugins | `VSF_PLUGIN_CAPTURE=1` | `VSF_PLUGIN_CAPTURE_LABELS` |

Filters are comma-separated labels. Record actual runtime identity, display scale,
observation method and uncovered cases in the PR description.

## Native audio re-entry and replacement (macOS and Linux)

`--native-audio` uses the native-feature bundle and selected private libmpv. It
generates two stereo WAVs and checks looping, seeking past B through EOF,
re-entry, before-A seeks, playing-media replacement, old-session refusal and
unchanged subtitles/source. The before-A lead-in and Linux loop-clear clock check
are status observations, not complete PCM captures of those boundaries.

On macOS 14.2 or newer, build the process-only capture helper:

```sh
mkdir -p tests/fixtures/generated
clang++ -std=c++17 -fobjc-arc -mmacosx-version-min=14.2 -Wall -Wextra -Werror \
  tests/native/process-audio-capture.mm -framework Foundation -framework CoreAudio \
  -Wl,-sectcreate,__TEXT,__info_plist,tests/native/audio-capture-info.plist \
  -o tests/fixtures/generated/process-audio-capture

VSF_PROCESS_AUDIO_CAPTURE="$PWD/tests/fixtures/generated/process-audio-capture" \
VSF_AUDIO_ANALYSIS_PYTHON=/absolute/path/to/python-with-numpy \
VSF_EXPECT_MPV=/absolute/path/to/selected/libmpv.2.dylib \
DYLD_LIBRARY_PATH=/absolute/path/to/selected/library-directory \
/absolute/pinned/node tests/desktop/run.mjs --native-audio \
  --binary /absolute/path/to/native/editor --cli /absolute/path/to/native/vsf
```

Install `tests/native/requirements.txt` in the selected Python environment. The
Mac helper may require audio-capture consent; it records only the owned editor PID
through a private tap, not a microphone or a whole system device. On Linux use
`tests/native/pulse-stream-capture.py`, `pactl`, `parec` and a server supporting
single-stream monitoring. Exactly one sink input must match the owned editor PID;
a whole-sink recording is not a substitute. Record the selected runtime identity.

For a VM without NumPy, add `--native-audio-capture-only` alongside `--native-audio`,
then analyze the unchanged files on a host with NumPy:

```sh
/absolute/path/to/python-with-numpy tests/native/audio-editor-content.py \
  --report /host/shared/evidence/native-audio.json \
  --output /host/shared/evidence/native-audio-content.json \
  --path-map /guest/shared /host/shared
```

The analyzer verifies hashes, process identity, format, complete PCM blocks and
both channels. State/capture completion is not a content pass; an incomplete
workflow cannot pass content analysis. Linux receive times are not presentation
timestamps. This does not establish physical pointer, real-sheet, DAC/speaker,
changing-rate or other-platform acceptance. See [native reliability limits](../../docs/native-reliability.md).

## Subtitle plugins

The `--plugins-editor` lane also exercises Issues & Fixes with an approved quote
checker. It checks the mixed batch, exact Undo and Redo, exclusions across
**Apply & next** and **Reset filters**, and the choice between reflow and a
linked checker fix on the same text. It also checks that applying the checker
restores eligible reflows without restoring a rejected timing fix.
These cases use real desktop IPC with
supplied file choices and WebView input.

Use `--plugins` or `--plugins-editor` from the feature table, and
`--plugin-performance` for the complete scale lane. To test process observation
independently with a real sibling CLI helper:

```sh
node --test tests/desktop/plugin-processes.test.mjs
```

This checks live observation and a fresh empty snapshot after EOF, not live-loop
UI cancellation. The production plugin owner must cancel and reap its helper;
the observer must not signal it.

### Optional VSS typography benchmark

On a quiet Linux or macOS host with `ps`, use the pinned public scripts from
the [live benchmark](#optional-live-vss-benchmark) and run this lane alone.
This opts in to running third-party JavaScript. The test verifies the script
digest before use. Keep the staged scripts in the private `data` folder.

```sh
npm run tauri -- build --no-bundle --features desktop-e2e --config tests/desktop/tauri.test.json -- --locked
cargo build --release --locked -p vsf-cli
VSF_PUBLIC_JSPLUGIN=/path/to/vss-plugins/jsplugin npm run test:desktop -- --typography-performance --binary target/release/visualsubforge --cli target/release/vsf
```

The editor imports the folder directly. The sibling CLI uses a generated
manifest for the same typography rule and a three-second execution limit.
Both use the [host timing test](../../docs/plugin-host.md#reproduce-large-file-timings)
dialogue at 1,500 and 10,000 cues. The driver starts with the normal desktop
limit. If the editor offers a timeout retry, the driver checks the unchanged
document and clicks the three-second retry once. It compares all findings
and proposed edits with the CLI, verifies expected punctuation and output
bytes, accepts once, checks every cue and restores the original with one
Undo. This checks VSF behavior independently of the Windows VSS reference.

Read `receipt.json` for the outcome and `typography-performance.json` for
script, binary and input identities, CLI wall time, desktop time to the
first frame and to the preview or timeout, acceptance and Undo. Each preview
attempt samples app and helper RSS separately from WebKit. A short-lived
helper may fall between samples. Record the build profile, host and load
with the results. Use the optimized pair above for timing comparisons.

### Optional live VSS benchmark

On Linux or macOS with `ps`, build the instrumented editor and its sibling CLI.
Check out [the public VSS collection](https://github.com/hiddenspirit/vss-plugins/tree/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf)
at that commit without line-ending conversion. Run this lane alone on a quiet host.

```sh
VSF_PUBLIC_JSPLUGIN=/path/to/vss-plugins/jsplugin npm run test:desktop -- --live-performance
```

This opts in to running third-party JavaScript. The lane verifies the digest
of the scripts before trusting the staged copy in the test profile. Keep the
`data` folder private when sharing results. The lane imports the folder,
checks the general entry, then compares feedback off, status alone and status
with all eight columns in a 10,000-cue SRT. It checks focus and draft text,
compares live results with manual inspection and verifies a second cue.

Read `receipt.json` for the outcome and `live-performance.json` for binary
and input identities, individual samples, median and p95. Each pass measures
24 ArrowDown events, End and Home, then 20 text inputs. Times run from DOM
dispatch to the next animation frame with the expected editor value. Peak
RSS samples include the app and its plugin helper and exclude WebKit
processes. Review `live-dark.png` and `live-light.png` alongside the numbers.
By default this uses generated input without media. For a second run with
playback, use the native media build above with FFmpeg and add
`VSF_LIVE_PLAYBACK=1` to the same command. A mapped audio track is required
for waveform decoding. Report whether you used an audio device or a null sink.

Each mode then exercises a 12-second 640×360 24 fps test pattern with PCM audio
loaded alongside the same subtitles. The lane double-clicks two waveform cue
bodies, checks preview acknowledgment, clears the range and plays from cue 1
into cue 2. It checks automatic following, rejects old values while feedback
is pending and verifies the new values after pausing. The report includes
native renderer and drop counts where available. Linux counts successful
renderer calls and macOS counts buffer swaps. Neither these counters nor the
WebView screenshots establish physical presentation, speaker output, physical
input latency or parity with Windows VSS.

After the timed samples the playback lane scrolls down to cue 10,000,
back to cue 5,000 and down again while video plays. It checks row height,
cell widths, focus, scroll position and CPS while recycled rows update.
It then seeks via media IPC and waits for the video scrubber and native
player to agree on the paused position in cue 1 near 1.8 seconds.
It opens the registered split action from the command palette, saves
`live-split.png`, checks that preview leaves the document intact, accepts
both parts, compares the other 9,999 cues and verifies that one Undo
restores the complete document and selection.

## ASS/SSA documents and tagged SRT

Use `--ass` for the native feature workflow and `--ass-performance` for the
media-free scale lane described above. ASS/SSA precision is 10 ms; tagged SRT
retains millisecond precision. Native preview acknowledgments and WebView PNGs
do not prove native composition. The ASS capture flag supports separate observation.

## Browser workflow checks

```sh
npm ci
npx playwright install chromium webkit
npm run test:browser
```

To run a single browser, use `npm run test:browser -- --project=chromium` or
`npm run test:browser -- --project=webkit`. CI runs these commands in parallel
jobs named `Browser workflows (modeled IPC, chromium)` and `Browser workflows
(modeled IPC, webkit)`, each with one worker. Their artifacts are
`browser-workflow-results-chromium` and `browser-workflow-results-webkit`.
Playwright allows 20 minutes for a run, including a local run of both browsers.
Each CI job allows 25 minutes for setup, tests and artifact upload.

On Linux, use `npx playwright install --with-deps chromium webkit` for system
prerequisites. The runner starts its own Vite server on port 1421 (override with
`VSF_BROWSER_TEST_PORT`) and refuses to reuse an existing server. It runs the
component and workspace lifecycle pages in both engines, including project save
failures, recovery ordering, focus and gesture cancellation. FAIL rows, page errors,
incomplete/empty results and inconsistent counts fail the run; negative controls
exercise those failure modes.

Reports, failure screenshots and traces are generated under ignored
`playwright-report/` and `test-results/browser/`; CI uploads them. Browser cleanup
preserves desktop receipts. These tests use production components with modeled
IPC and synthetic events; they do not establish native WebView, filesystem,
physical keyboard, GPU or audio-device behavior.

The canonical desktop run requests 1100×720 and 1440×900 windows, switches all
five workspace presets, and records ten screenshots plus requested/actual sizes.
Some hosted displays clamp window height. The receipt lists unavailable sizes;
a clamped run does not establish acceptance at the requested larger size. Timing
requires four rows in the smaller tested client area and eight when the host
supplies the requested 900-pixel window. Exact-size browser cases cover the smaller
and larger client budgets independently. Every preset checks two editor text
lines and video-placeholder separation. When a client shorter than 693 pixels
cannot fit a custom swap, the test verifies the exact height warning and unchanged
panel order, captures it, hides Transport and repeats the swap. The receipt
records the budget and any hidden panel. Closing Arrange must preserve the exact
video bounds in both cases. Playback-free runs verify DOM bounds;
the browser layout harness checks modeled hide/bounds acknowledgments. Neither
establishes physical native-video composition acceptance.

The cue-columns browser harness records 120 animation-frame intervals while
scrolling 10,000 generated cues, plus the maximum mounted-row count and browser
identity. Interpret mean/p95/max as an observation of that test environment, not
a portable performance threshold or native-video/real-waveform benchmark. Column
fit measures only mounted rows; both fixed row densities retain virtualization.


Cue-editor fixtures use `editor-input.mjs` for generated Ctrl+Enter and clicks
on **Discard draft** through the production component handlers. These helpers
never invoke document mutations directly. Individual
workflows still wait for accepted snapshots, exact fields or inline rejection.
Pause/blur/IME triggering has separate browser coverage; generated keyboard events
do not establish physical native-input acceptance.


The default desktop workflow also inspects the empty Start screen, platform menu
and caption geometry, light/comfortable workspace geometry, persisted recent work,
and light appearance after an actual process restart. Linux additionally enables
the custom-caption preference before restart and checks native decoration state
and caption controls afterward. These are WebView/IPC and persistence checks;
physical title-bar dragging, Windows snap hover, window-manager behavior and
native playback require separate platform trials.

For a reproducible dialog visual review, start `npm run dev`, then run
`node scripts/audit-dialogs.mjs /tmp/vsf-dialog-audit`. The opt-in `?visual=light`
fixture checkpoints use production components, bundled fonts and global tokens;
they pause while the driver records screenshots and geometry receipts, including
all Settings pages, text-operation variants and scrollable lower content. The
fixture then resumes its normal behavioral assertions. Normal browser checks do
not pause. These modeled-IPC captures establish appearance, not native playback.
Optional trailing fixture names narrow a review (for example `font-authoring`).


### Media-free review checks

Run `node tests/desktop/version-comparison.mjs --binary /absolute/path/to/visualsubforge`
with one of the following options after `npm run build:desktop-test`. Use the
Linux wrapper above where applicable. Each run creates a fresh profile and
writes its steps, outcome and exit code to `test-results/comparison-*/receipt.json`.

| Option | Real WebView checks |
| --- | --- |
| `--detection` | Rewrite pairing, cue numbers, reading time, time and kind filters, revert, Undo and strict project reopen |
| `--legacy` | Independent legacy encodings, cancellation and source preservation |
| `--context` | Attached translation reference and export privacy |
| `--scenes` | Review scene cuts and timing diagram |

On Linux, use `--detection --clipboard` with `GDK_BACKEND=x11`, a private Xvfb
display and `xclip` installed. This **replaces the display clipboard**. It checks
the exact plain text from a second process and restarts the editor to verify
display preferences in the same profile.

### Version comparison release lane

`node tests/desktop/version-comparison.mjs --binary /absolute/path/to/visualsubforge --root /private/tmp/vsf-029-review`
runs synthetic reviewer/author workflows through real Rust and the WebView. Pass `--removals 10000` to measure the first and last removed cues before a single survivor in the real WebView. The receipt records mounted details, table checkboxes and the largest observed animation-frame interval. This lane also runs on the media-free desktop-test build.
Build with `desktop-e2e` and the platform native media feature first; use a separate
bundle identifier and test data directory. The lane generates subtitles and FFmpeg
media, supplies chooser results, and records screenshots and a JSON receipt in a
new directory under `--root`. `--hold` leaves the isolated window open briefly for
independent native-window inspection. It never opens recent files. This lane uses
DOM input and does not establish physical-key or real-chooser behavior.

## Status announcements while editing

After building the desktop test app, run `npm run test:desktop -- --status-updates`.
This uses fresh English and French profiles, generated keyboard and input
events, and real settings persistence. It checks the empty palette and saved
status with focus held in the field, then focuses the Close button that
describes each status. Local receipts mark speech as unmeasured.

The **Desktop screen readers** workflow runs on changes to its harness,
the status helper, the action browser or the Settings dialog. It can also
run on manual dispatch. It uses disposable GitHub-hosted macOS and
Windows accounts. The pinned Guidepup test dependencies and reader assets
are isolated under `tests/desktop/readers`. Avoid running the setup commands
on personal machines because they configure reader preferences.

For each language, inspect the stationary and Close observations separately.
The workflow looks for one localized announcement on each transition and
none after continuing an already empty search. It counts the other language’s
status separately, ignoring punctuation and surrounding system roles.

NVDA reports speech requests. Its job repeats both languages with fresh
profiles to check for intermittent duplicates. On Windows and macOS the
visible result updates immediately and the live region waits for 600 ms of quiet.

The macOS runner reads VoiceOver captions with on-device text recognition
and existing screen capture access. Only the reader's windows are sampled.
Sampling can miss brief changes or merge consecutive identical phrases,
and recognition can misread text. An empty capture is inconclusive. Confirm
unexpected counts with the reader before changing the app. No images, audio
or full transcripts are archived. These tests do not establish pronunciation
or physical keyboard behavior.

## Native station playback

Use **Actions → Native station playback → Run workflow** on the revision
under test. The workflow also runs on PRs that edit the lane. It generates
a 16-second 640 × 360 clip at 60 fps, with a frame counter and matching
48 kHz pulses. It uses synthetic inputs only. The unsigned desktop test build
uses this revision's Rust and Svelte code, the 0.3.1 x86-64 Linux package's
checksum-pinned private playback libraries and a dedicated Xvfb display with
software GL. The runtime recorder checks the loaded library in the editor
process. Ubuntu 24.04's libmpv development package supplies the headers.
The workflow also loads that library into a plain libmpv control with
software decoding and null video output. It runs twice with the editor's
one-second high-resolution seek preroll and twice with zero preroll on the
generated keyframe at 13 seconds. Only the control varies that option.
Five more controls keep the one-second preroll and use the libmpv OpenGL
render API on a GtkGLArea without WebKit or editor commands. Compare
the 640 × 360 source size with the editor's 478 × 221 letterboxed surface
at this display size. Confirm actual surface dimensions in the editor log.
Each runs twice, in reverse order on the second pass. They use the same
advanced-control update and nonblocking draw options as the Linux surface.
Two fresh editor launches exercise the unchanged Lyrics command.
As in the Linux package check, a separate silent client keeps the virtual
sink running. The latency logs must show five consecutive observations with
actual and configured latency at or below 100 ms before the editor starts.
Each monitor captures only the test process by PID. The monitor requests 4 ms blocks for the
15 ms attacks. This excludes cold sink startup.

To generate the same controls locally, install FFmpeg with libx264, libass
and drawtext, Pillow, NumPy and a Japanese font. Use a fresh output directory.
These commands do not need a display.

```sh
mkdir -p test-results
export VSF_RELEASE_FIXTURES="$PWD/test-results/station"
cargo test --locked -p vsf-application --test release export_episode_for_external_review -- --ignored
python3 tests/native/station/make_station.py "$VSF_RELEASE_FIXTURES"
python3 tests/native/station/verify.py "$VSF_RELEASE_FIXTURES" > test-results/control.json
```

With a compatible native runtime, the media-enabled desktop test build
described above, the sibling CLI and an English interface, run
`npm run test:desktop -- --station`. Set `VSF_EXPECT_MPV` to the absolute path
of the loaded library for an identity check. Local WebView screenshots can
omit native video. Use the private CI display for automated desktop capture.

Inspect the `station-linux-<commit>-<attempt>` artifact within 14 days.

- `default-*` and `keyframe-*` include raw float stereo PCM, monitor metadata,
  peak spacings and attack/decay summaries. The first seek starts the run.
  Later pairs of 20 (seek) and 21 (playback restart) in the events file
  measure client observation times in monotonic seconds. Compare both launches
  with each other, the source and the editor. A delay in the null-video control
  can occur without GTK rendering. Server arrival and client events cannot
  measure audible latency. Preserve all traces if the host stalls.
- `immediate-*` renders at the first GTK idle after notification, without
  waiting for a paint. `queued-*` waits for GTK paint like the editor.
  `queued-skip-*` waits for the same paint but tells mpv to skip drawing.
  The `immediate-scaled-*` and `queued-scaled-*` runs repeat the two draw
  paths at the letterboxed size. The frame CSV records the first pending
  update, render call start and
  return (monotonic microseconds), then libmpv's next-frame flags. The
  summary file gives the monotonic event origin and the draws around each
  seek. Compare the seek-to-restart interval with the wait before the
  render call and time inside the call, including draws already pending
  when the client observed the seek. These host intervals
  cannot measure GPU completion or display time.
- `control.json` verifies 960 frames, the 15 audio pulses, mask, motion,
  single-word color and karaoke against FFmpeg/libass. It is an independent
  rendering control. `station/` includes the clip and exported subtitle files.
- Under `desktop-*/`, compare baseline, selected word, cancelled placement,
  placed sign and both Undo images. Check the paused picture in the modal,
  return focus in `station.json` and the unobstructed native picture after it
  closes. Review the numbered captures at cuts, the mask at frame 480,
  motion at 606/657/708 and lyrics at 780/810/855/899. The report pairs
  requested frames with the current document generation and revision,
  measured seek offsets and observed playback across the 13–15 second loop.
- `station.frames.json` compares the native video region in X11 captures.
  For the sign and overlapping dialogue comparisons the Linux driver waits
  for a fresh submission at the requested time and three consecutive polls
  at the same render count. This lets the paused redraw finish. The pixel
  comparison after Cancel and Undo remains exact.
  It checks the word-only change, relative position, unchanged surrounding
  picture after Cancel and Undo, mask, motion, cuts, two white dialogue lines
  at frame 177 and both the white and red portions of the lyrics.
  To replay it install Pillow and NumPy, then run
  `python3 tests/native/station/verify_frames.py <evidence>/station.json`.
- The station uses the Lyrics dialog’s `startRun` and `stopRun` commands on the
  actual cue bounds. The WebView polls the native session and stops after
  observing both sides of the wrap and the second attack, all in one
  WebDriver call. No keyboard taps are simulated. On the isolated CI
  display, `watch_picture.py` samples the white square left of the counter.
  `station.flashes.json` records at least four rising edges across a wrap.
  A slow stop may capture more. Every observed pulse and flash must match.
- `station.audio.json` pairs those edges with peaks from the editor’s isolated
  Pulse stream, compensating for the source’s 15 ms attack. Both observers use
  the host monotonic clock. A median offset over 100 ms in either direction
  indicates gross skew. This diagnostic includes polling and buffer delivery,
  so it cannot establish physical synchronization. Check both channels for
  shortened attacks or decays. Within each phrase the spacing must be 500 ms
  within one frame. Across the seek, compare the interval between first pulses
  with the interval between first flashes. A difference over one frame fails.
  The expected loop period is 2 s. A shared delay over one frame is reported
  in the job summary under #470. A stall over 100 ms fails even in sync.
  Replay the CI evidence with NumPy and
  `python3 tests/native/station/verify_audio.py <evidence>/station.f32`.
  See [#470](https://github.com/golgeek/visualsubforge/issues/470) for hardware checks.
- The separate `--native-audio` check exercises legacy A/B behavior. At EOF,
  seeking alone must leave the range cleared. The test explicitly arms it
  again before measuring re-entry and media replacement. After Clear the last
  audio timestamp can precede EOF. Require the run to drain and match the last
  second of the replacement file against the captured audio on both channels.

Record results and link evidence on [#453](https://github.com/golgeek/visualsubforge/issues/453).
Review screenshots before claiming correct rendering. Physical scaling, human
tap timing, output latency, GPU-specific artifacts, other platforms, French
layout and external players still require separate acceptance.

## Independent STL check

Set `VSF_STL_SCF_ROOT` to a local [IRT SCF](https://github.com/IRT-Open-Source/scf/tree/dc839a1d9178986a313f687eb8742bae53b41535)
checkout at `dc839a1d9178986a313f687eb8742bae53b41535` with `python3` and
`xmllint` available. For example, on macOS or Linux:

```sh
VSF_STL_SCF_ROOT=/path/to/scf VSF_STL_UI_LANGUAGE=fr npm run test:desktop -- --stl
```

This test downloads nothing. It checks the converter and schema hashes, decodes
`data/reviewed.stl` (not the input), validates its XML offline and checks the
revision, country, display mode, block count and both texts. `receipt.json`
records the output and XML digests. A missing or mismatched tool fails this
opt-in check. Without the variable the byte comparison still runs, but no IRT
result is claimed. XML validation alone cannot prove binary equivalence or
receiver compatibility.
