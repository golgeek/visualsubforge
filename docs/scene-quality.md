# Scene-aware quality and timing repair

The scene-quality milestone is complete within the evidence below (2026-10-17).
This is an authoring aid over heuristic visual scene data; platform release and
physical GPU/audio acceptance remain separate.

## Local scene search

The Rust [selection search](../crates/media-analysis/src/scenes/selection.rs)
returns suggestions only. It does not change Quick or Full coverage, saved
markers or the current video position. The desktop backend can search the
current video. The editor has no search or audition controls yet.

The typed `scenesSearch` client takes the current media session, a positive
sequence number increasing within that session, and `startUs` and `endUs`.
Rust selects the open video and track. A successful response echoes the
request and includes the media identity, video stream and ranked candidates
with `atUs` and `strength`. Results apply only to that request. A later
admission supersedes older searches. `scenesSearchCancel(session, sequence)`
stops searches through that sequence, including a start still awaiting
admission. Discard a null response and any reply for an obsolete selection.
Errors such as changed media or missing tools reject the request. Reopen
changed media. The command cannot accept a marker or confirm the playback
clock.

Direct Rust calls to `selection::candidates` also supply the absolute FFmpeg
video stream index. Select a nonempty range of at most ten seconds on the
project timeline. Times use integer microseconds.
Include the start and exclude the end. A result marks the incoming picture.
The reader uses presentation timestamps and subtracts the container start
once, including on variable-rate material.

The decoder seeks one second before the selection, clamped to zero. It
discards pictures before the first decoded keyframe because their reference
pictures may be missing. The reader rejects a first keyframe more than five
seconds before the seek. Filtering stops one second past the end.
The first three pictures cannot win. At media start, audio can precede the
first video picture. After a nonzero seek, the reader needs three pictures
before the selection and the first must precede the start by **more than**
200 ms. This gives a flash at the edge of that interval a predecessor.

Two pictures must also fall in the second starting at the selection end.
Try moving the end earlier if the video ends too soon. For very low frame
rates, sparse keyframes or transport streams with unreliable seeks, use
a separate full scan. There is no automatic fallback. An unsupported seek
or insufficient context is an error.

The search uses Full's Standard scale and 8×6 color grid. The central
difference must reach 3.5 and be at least 2.5 times each of the two
differences on either side. Subtract the absolute shifts in mean Y, U and V
using the same weights as the grid difference, `(Y + (U + V) / 2) / 2.56`.
Require at least 3.5 remaining. This discounts uniform exposure and color
changes. Reject a peak if another difference within 200 ms
reaches both 3.5 and 40% of the peak. This checks for pulses even when
one edge lies outside the selection or lacks a full scoring window. Sort by remaining strength, then
whole-picture score, then earlier time. Return up to eight candidates.
A successful empty result means no strong isolated change was found.
This conservative heuristic can miss short shots, gradual transitions and
real cuts dominated by a brightness step. A sustained flash, rapid motion
or a strong exposure change across differently colored areas can still
produce a suggestion. Check the pictures on both sides before accepting.

The probe and decoder share a deadline of at most 15 seconds. The decoder
uses two threads, one filter thread, a bounded input duration and a streaming
reader capped at 4,096 frames and 8 MiB of metadata. Decoder buffering and
read-ahead can include additional pictures. Cancellation or an error returns
no partial results.

Run `python3 scripts/scene-fixtures.py` and
`cargo test --locked -p media-analysis --test scenes selected_search -- --ignored`.
The generated clips cover stream selection, irregular timestamps with a
nonzero origin, audio preceding video, a flash at the seek boundary,
selection edges, a short reversal, exposure, fade and a single long group
of pictures that cannot support a late seek.

## Endpoint policy

The active quality profile's existing `sceneBeforeMs` and `sceneAfterMs` values
define open exclusion windows `(cut - before, cut + after)`. Both cue endpoints
are checked. Exact outer boundaries are allowed, including a point where two
windows merely touch. Strictly overlapping windows merge. Negative left bounds
remain negative: a cut at zero with a positive before buffer can exclude time
zero. Zero/zero disables these checks. A cue crossing a cut has no finding unless
one of its endpoints lies inside an exclusion window.

The Issues inspector identifies the cut behind each endpoint finding and gives
the open bounds in milliseconds. When buffers merge, it lists the contributing
cuts. The checker and timing review both round the allowed edges outward to the
subtitle format's precision before merging. For ASS/SSA this can join two
windows when their gap contains no representable endpoint. A chain of more than 16 cuts shows
its exact count and the first and last cut timecodes.

The media adapter converts actual scene timestamps from seconds to integer
milliseconds once, rounding to nearest with positive ties upward, then removes
duplicates. No nominal frame rate is inferred from profile names. For example,
1001/24000 seconds becomes 42 ms. Source timestamps remain unchanged in caches.

Issues offers **Start near shot change** and **End near shot change** filters.
Inspecting a finding validates pending cue edits before framing its cue. Coverage
is separate from findings and profile limitations. Missing media, unavailable
analysis and partial/running scans are not passing scene results. Completed
Standard and Reduced scans can supply checks; both remain heuristic, and Reduced
can miss cuts. A completed empty scan is different from unavailable data.

## Editing during a scan

When Quick finishes on a first scan, its known cuts become available for navigation, snapping, Issues, Statistics and timing review. The evidence label distinguishes a pending scan, unsupported Quick, Quick with zero cuts, and a completed scan with zero cuts. The Full pass can report progress while the Quick capture stays fixed. The progress display does not certify any interval as clear.

A known cut can already produce a finding. For example, a 10.050 s cut falls within a 130 ms buffer of a 9.950 s endpoint. During incomplete coverage, Issues also counts the cues still awaiting complete scene evidence. Later cuts trigger a new check of the accepted document. The user can review and undo any subsequent timing change.

On a matching rescan, the timeline and editing tools continue to use the previous completed scan and its original detail level. Cancellation or detector failure retains that baseline, or the published Quick capture on a first scan. A file-identity failure withdraws the working cuts and shows an error. Project saves and the legacy plugin scene API use matching completed cuts only. Statistics and recent-work counts retain the evidence from their own check. Recent Work reuses historical video counts on reopening a saved pairing only when the recorded file identity, selected stream and saved subtitle bytes match. Entries written before scene identity was recorded remain readable.

### Checking publication and Apply

The Rust worker and planner tests use deterministic scene captures. They exercise a completed baseline during rescan, cancellation and failure, Quick-to-Full promotion on either side of Apply, and whole-selection validation. The integration test reads short synthetic media through FFmpeg and checks the Quick publication at the transition into Full.

```sh
cargo test --locked -p visualsubforge scenes::context
cargo test --locked -p visualsubforge promotion
cargo test --locked -p vsf-application provisional
python3 scripts/scene-fixtures.py
cargo test --locked -p media-analysis --test scenes -- --ignored --test-threads=1
cargo test --locked -p visualsubforge scenes::scan_tests -- --ignored --test-threads=1
```

## Visual scan completion

Desktop scans use the video stream selected by mpv, including when a later video track is the container default. Project caches record the absolute FFmpeg stream index. A cache from an older project can restore only when the first non-artwork stream matches playback. If the first stream cannot be checked or differs from playback, the project opens with empty scene data and a note to rescan. Saving the project omits that unverified cache.

When **Scan when opening video** is enabled, VSF can reuse the last completed
detection for the same file path, media identity, video stream, detail and
analysis version. The local app cache keeps up to 32 completed scans. It
contains detector timestamps and checksums, with hashed filenames. It holds
no video frames, subtitles or manual edits. A missing or unreadable cache
falls back to detection. **Scan scene changes** always starts fresh, and a
cancelled or failed scan leaves any completed result intact. A matching scan
saved in a project takes priority when the project opens.

Both detail levels decode every picture in the selected video stream. Standard
scores at a width of up to 640 pixels. Reduced uses bilinear scaling to a height
of up to 64 pixels. A detail score of 10 or more marks a cut. Full also looks
for a change in the layout of brightness and color. It averages the scaled
picture into an 8×6 grid and compares corresponding cells with the previous
picture. The grid score is `(YDIF + (UDIF + VDIF) / 2) / 2.56`, using 8-bit
mean absolute differences in luma and the two chroma channels. A score of at
least 3.5 adds a marker when it is at least 2.5 times each of the two preceding
and two following scores. The marker uses the first picture of the new shot.
Grid decisions require all four neighbors in increasing presentation time.

This can pick up a reverse shot in a dim room where the overall brightness
hardly changes. An abrupt lighting change in a continuous shot can also produce
a marker. Use **Suppress detected scene change** in the waveform context menu
to correct it. Scaling can give Standard and Reduced different results.

Both levels also include every eligible H.264 candidate with a score of at least
5 at width 320. The header pass requires a non-key I picture with an unambiguous
slice type and presentation timestamp. In presentation order, three pictures on
either side must fit the existing two-second seek window. Verification scores
the candidate at its PTS with both immediate predecessors present. The scanner
maps both passes to seconds from the container origin, sorts their union and
deduplicates timestamps within one microsecond.

A scan completes after the detail pass, the supported header pass and one
verification per eligible candidate have finished on the same input and stream.
If a verifier exits successfully but lacks an unambiguous score at the candidate
PTS with both predecessors, that candidate contributes no cut. The scan note
reports how many candidates could not be verified. Other codecs and unsupported
H.264 header layouts, including a successful header pass with no parseable
packets, use the detail pass alone. The first failed verifier cancels its siblings. FFmpeg can conceal decode errors. An explicit demux error during the full pass, including premature end of input with a successful process exit, leaves the scan incomplete. The selected video may end before the audio. A child
that fails to start or exits unsuccessfully, a read error, the whole-job timeout,
cancellation or media replacement leaves the new scan incomplete.

Quick verification reports progress and publishes its editing capture on transition to Full. The detector’s intermediate preview budget is 30 seconds or 2,000 candidates.

Completed Standard scans use analysis version 9 and Reduced scans use version 10.
Visual results from versions 1–8 load with their original detail level and remain
available to the timeline, quality checks and timing repair. Scene status shows
**Older scan** and offers **Rescan**. Opening the project preserves its bytes.
Project Save and the existing automatic save on quit write the current completed result. An unknown analysis
version requests a rescan.

The candidate pass uses half the available logical CPUs for verification workers.
The full pass uses one third for software decoder threads and one filter thread.
Both counts are rounded to the nearest integer and limited to 2–8.
On macOS/Linux the scan increases FFmpeg niceness by 5 when `/usr/bin/nice`
is available and uses normal priority otherwise. It uses below-normal priority on
Windows.

## Reviewing shot changes

**Snap to shot changes…** opens the shot preset. The review applies the active profile’s exclusion windows and protects other timing rules. [Review workflow and coverage](timing-repair-all.md)

## Headless reports

This milestone introduced quality-report schema 2 with `sceneCoverage`.
Current language tools extend it to [schema 3](language-tools.md), retaining that field.
`complete` requires both complete profile coverage and available scene input
when buffers are nonzero. `vsf check` does not decode media or invent scene data;
it reports `noMedia` and exit 3 for such profiles, even with zero findings.
For intentionally text-only CLI checks, use a custom profile with both scene
buffers zero. This is an explicit coverage change from the previous checker.
The desktop uses `evaluate_with_scenes`; headless callers can supply the same
bounded, immutable scene input directly through the shared Rust API.

## Desktop timing preview at 10,000 cues

On 2026-11-25, build `49fd211` ran on an Apple M3 Max (Mac15,10, 36 GiB,
macOS 27.0 build 26A428) with Rust 1.98.1 and Node 24.21.0. The scene fixture
has 10,000 cues and 10,000 cuts. The scene stopwatch starts once WebDriver sees
the review panel and stops when it observes **Apply 10000 changes**. WebDriver
polls the visible control every 100 ms.

| Build | Scene preview, release (ms) | Scene preview, debug (ms) | Duration preview, release (ms) |
| --- | --- | --- | ---: |
| `0fc109e` | 207, 210, 208 | 1,250 | 113 |
| `49fd211` | 104, 110, 105 | 523, 520, 519 | 107 |

Both profiles use the 1,000 ms preview budget. The three release scene runs
and the release duration run passed through acceptance, Undo and invalidation
to normal shutdown. All three debug scene runs passed the timing checks,
then exceeded the separate release-build budget for the quality index.
Windows and Linux timings are unverified.

The release lanes use the macOS ANGLE build environment.

```sh
npm run tauri -- build --no-bundle --features desktop-e2e,macos-angle --config tests/desktop/tauri.test.json -- --locked
cargo build --locked --release -p vsf-cli
node tests/desktop/run.mjs --scenes --binary target/release/visualsubforge --cli target/release/vsf
node tests/desktop/run.mjs --duration --binary target/release/visualsubforge --cli target/release/vsf
```

The debug measurement uses the development media adapter.

```sh
npm run tauri -- build --debug --no-bundle --features desktop-e2e,media-prototype --config tests/desktop/tauri.test.json -- --locked
node tests/desktop/run.mjs --scenes --binary target/debug/visualsubforge --cli target/release/vsf
```

## Historical validation

Development Mac arm64, Rust 1.98.1, Node 24.21.0/npm 11.19.0, FFmpeg 9.0.2.
The full Rust workspace passes 236 tests, excluding empty harnesses; 39 frontend
unit tests and 42 Chromium/WebKit cases pass. The scene workflow runs ten checks
per engine, including draft protection, unavailable/partial/reduced coverage,
all-skipped proposals, paging, failed acceptance and late/stale replies. Strict
Clippy, Svelte/TypeScript, lint, formatting, generated IPC and default desktop
build checks pass. The media-enabled instrumented Mac app also builds and runs.

Shared/desktop tests cover exact open boundaries, merged/touching windows,
zero/negative edges, fractional PTS rounding, unsorted/nested cues, whole-document
speed regressions, Unicode/static/timed/unknown tags, atomic Undo/Redo, failed
saves and recovery/resync protection. Worker tests cover no-queue admission,
active cancellation, late cancellation after scene replacement, failure/retry,
shutdown and document/profile/scene invalidation.

The actual Mac webview/IPC workflow restores synthetic projects with known cuts,
checks protected Problems navigation and preview acceptance, preserves static
ASS tags, skips karaoke, verifies failed-save preservation and exact BOM/CRLF
save/reopen, and exercises one Undo/Redo. An actual FFmpeg rescan invalidates an
old proposal; media replacement rejects another. Detaching media reports missing
coverage. All ordinary Settings/text/save/restart/recovery steps still pass.

Predeclared scale budgets: 10,000 cues/940,000 source bytes and 10,000 cuts;
release check/proposal p95 <500 ms over 20 warm runs; additional sampled RSS
<96 MiB; desktop interaction/cancellation/invalidation <1 second. Final release
results at that checkpoint were 7.124 ms check p95, 22.531 ms repair p95
and 37,257,216 added RSS bytes. The stress profile permits all 10,000 repairs.
Ordinary profile safety has independent correctness fixtures.

```sh
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
npm test
npm run lint
npm run format:check
npm run ipc:check
npm run test:browser
npm run tauri -- build --debug --no-bundle -- --locked
cargo build --locked --release -p vsf-application --example scene-benchmark
python3 scripts/scene-quality-benchmark.py
npm run tauri -- build --no-bundle --features desktop-e2e,media-prototype --config tests/desktop/tauri.test.json -- --locked
cargo build --locked --release -p vsf-cli
npm run test:desktop -- --scenes --binary target/release/visualsubforge --cli target/release/vsf
```

The initial workspace run exposed two CLI assertions assuming full coverage
without scenes. Updated assertions and an explicit zero-buffer passing control
now verify schema 2 and exit 3; the complete rerun passes. A benchmark wrapper
initially reused the existing scene-analysis script's name; the original script
is preserved and the new wrapper is `scene-quality-benchmark.py`.

Ignored evidence is under `tests/fixtures/generated/scene-quality/`: the full
workspace log `workspace-v1.log`, final check logs, `benchmark-final.json`,
`artifact-identities.json`, and `desktop-final/` with receipts, synthetic inputs,
outputs and screenshots. The native run uses the Mac OpenGL development adapter
and Homebrew libmpv (pkg-config 2.5.0), not the ANGLE candidate. Screenshots were
inspected for review rows and accessible acceptance/paging controls. Generated
webview events and supplied file choices do not measure physical input or native
dialogs. Known-cut caches are not cut-detection accuracy evidence. RSS samples
measure the proposal process, not WebKit/native child memory or all allocations.
Full ASS/SSA document/style editing, Windows/Linux feature execution, installation
and physical GPU/audio acceptance remain separate milestones.

## Historical status receipt: Scene-quality milestone complete (2026-10-17)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Scene-quality milestone complete (2026-10-17):** shared Rust endpoint checks
use active profile buffers and current completed scenes. Exact outer buffer
boundaries are allowed; crossing a cut alone is valid. Problems distinguishes
missing, partial and heuristic coverage. Immutable previews show inward repairs,
before/after metrics and explicit skips. Whole-document validation protects
duration, speed, overlap, gap and scene constraints; text/tags, cue identities,
order and save/recovery protections are preserved. Each accepted batch is one
Undo/Redo. Media/scene changes invalidate checks and proposals independently of
document revisions; bounded workers reject stale/late work.

Validation passes 236 Rust tests, 39 frontend unit tests, 42 Chromium/WebKit cases,
strict Clippy/lint/type/format/IPC checks and the default desktop build. The actual
media-enabled Mac workflow verifies Problems, static/timed tag handling,
preview/acceptance, failed saves, exact save/reopen, Undo/Redo, rescan/media
invalidation and the existing restart/recovery workflow. Quality report
schema 2 adds scene coverage: the CLI returns incomplete coverage for nonzero
scene buffers because it supplies no scene data. See [scene quality](scene-quality.md)
for exact commands, retained evidence and the Mac OpenGL runtime scope. New
Windows/Linux feature execution and physical GPU/audio acceptance are unverified.

## Manual scene changes

Open the waveform context menu in a cue or a gap to add a scene change. With
the waveform focused, press Shift+F10 or the Context Menu key. The menu shows
the time it captured, even if playback continues. For a pointer
invocation, the editor checks the nearest decoded frame boundary in the
selected video track. A timestamp marked **frame unmeasured** uses the
captured millisecond. Audio-only media also uses that fallback. A paused
keyboard invocation takes the displayed frame when the seek has settled.
Otherwise the menu names the edit cursor or the playback position captured
during a run. The editor records whether the timestamp was measured.

**Remove manual scene change** removes an addition. If a later scan also
found that cut, its automatic mark becomes visible again. **Suppress detected
scene change** hides the automatic PTS, including after another scan. Remove
chooses the nearest effective cut within the waveform's snap distance. Exact
duplicate additions leave history unchanged.

Navigation, waveform snapping and timing checks use the effective cuts.
A manual mark takes precedence over an automatic timestamp within half the
observed adjacent frame spacing. An unmeasured mark coalesces only with its
exact timestamp. With a 130 ms before-cut buffer, a cut at 141.000 s can
produce a finding for a start at 140.950 s. A cue that crosses 141.000 s can
still have an independent finding at its start near another cut.

Manual cuts are usable before a scan. Timing review treats those cuts as
provisional evidence and rechecks the selected repairs if the evidence changes.

The quit prompt lists unsaved subtitle and project changes. Replacing only media keeps the current subtitles and cue draft.

After a playback error, unsaved scene changes remain visible. Close, open and quit offer Cancel or Discard while the video is unavailable. If quitting or opening a project would also discard subtitle edits, **Save subtitles** writes them and leaves the workspace open with the scene changes still unsaved.

Use **Save** to keep additions and suppressions with the video. Undo
and Redo follow cue edits and marker edits in order, including when no
subtitles are open. Saving the subtitle file only writes subtitle content.
Crash recovery does not restore unsaved manual scene changes. After a crash,
only the additions and suppressions kept with **Save** survive.

The Rust marker tests cover detector collisions, project identity, failed saves
and Undo order. The browser tests cover menu admission and focus in Chromium
and WebKit using modeled IPC. The frame lookup test uses a generated VFR video
with a nonzero presentation origin.

```sh
cargo test --locked -p visualsubforge marker
npm run test:browser -- scene-markers.spec.ts waveform-context.spec.ts
python3 scripts/scene-fixtures.py
cargo test --locked -p media-analysis --test scenes marker_frame_lookup -- --ignored
```
