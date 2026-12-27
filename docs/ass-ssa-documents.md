# ASS/SSA document integration

Task 016 is **complete within the policy below**. Format/history, desktop
persistence, style controls and format-aware text/timing tools pass shared,
owner/browser, actual Mac and 10,000-cue validation. Subsequent [style/font authoring](style-authoring.md) and
[reviewed conversion](format-conversion.md) are implemented within their recorded
Mac scopes. Font
availability is runtime-dependent; Windows/Linux installation and physical
GPU/audio acceptance remain separate.

## Reuse a sequence

In a development or 0.4.0 beta build, open the destination ASS, choose **Tools → Import
ASS sequence** in the cue editor and choose another UTF-8 ASS file.
Count Dialogue and Comment events from 1. Select up to 1,000 contiguous
records. Map a reference time to the destination time on the 10 ms grid.
Mapping 1,000 to 17,000 ms shifts every selected event by 16 seconds without
stretching the song. Review the layer offset, shots, style conflicts and
named resets. Conflicts receive distinct names unless you choose to reuse
matching destination styles. Attachments stay in the source. Check the
destination fonts and confirm any estimated or differing script resolutions.
Coordinates stay in their original units. Undo removes the entire import.

**Sign motion and clipping** handles one position or linear move, relative
millisecond bounds, static rotation, X/Y tilt, scale and a rectangular clip.
Position and motion accept fractional coordinates such as `\pos(600,337.5)`.
Time bounds stay in whole milliseconds. Rotating or scaling a sign with
inherited placement keeps its style margins.
Link co-timed positioned events for this operation only. Check the offsets
and confirm the stack. Each layer retains its own transforms and clip.
Sampled anchor proximity can miss a collision. Check actual start, middle,
end and cut frames after shifting or changing resolution. Edit competing
paths, animated transforms and vector clips in source.

Paste [five tracking samples](../tests/fixtures/subtitles/station-track.csv)
into **Import track samples** for cue 5 of [station.ass](../tests/fixtures/subtitles/station.ass).
Each line gives an increasing cue-relative millisecond, X and Y in script
units. A single move joins the endpoints, including fractional coordinates. The sample deviates by up
to four units between them. The limit is 2,048 samples and 65,536 characters.

## Preservation policy

The [desktop importer](episode-release.md#check-the-encoding) decodes legacy
bytes before calling the format adapter. It retains the original byte baseline.

The pure `subtitle-formats` adapter accepts UTF-8 ASS v4.00+ and SSA v4.00 with an
optional BOM. No-op serialization preserves all bytes, including mixed LF/CRLF,
final-newline choices, comments, unknown fields/sections and attachment source
records. Edited dialogue changes only its changed fields. Physical editor line
breaks become literal `\N` when accepted into an ASS/SSA cue. SRT retains its
existing physical-newline and cue-local escape policy.

Declared columns can be reordered and case-insensitive; Text must be last. Start,
End, Style and Text are required. Unsupported versions, invalid UTF-8/NUL, bare
CR, malformed dialogue and ambiguous layouts fail before replacing the document.
ASS/SSA timestamps use a 10 ms grid; unrepresentable edits are rejected rather
than rounded at save. SRT retains 1 ms precision.

Rust cues own accepted event metadata. Existing range-based history therefore
restores styles, layer, margins, actor, effect and unknown fields together with
text/timing. A combined style/text/timing edit is one transaction. Assigning a
different style preserves the field’s leading spaces and tabs, including the
delimiter space when Style is the first event column. A trailing space belongs
to the style name. Leading spaces or tabs supplied during assignment never accumulate. Explicit assignment replaces the complete name with the
selected definition’s name. Cross-script export keeps these names in style
definitions, event references and inline resets. The Actor column, comparison
and cross-script export read the event’s Name or Actor field, skipping leading
spaces and tabs. When both columns are declared, Name takes precedence even
when empty. Editing other fields preserves the original bytes.
The adapter shares immutable original records through an Arc, without a mutable
metadata sidecar. No frontend, filesystem or native dependency enters the domain
or format adapter.

Cue metadata fields also share immutable storage across document captures and
history. Style replacement copies that cue's fields before changing them, so old
snapshots retain their original values. This avoids repeatedly allocating every
event field during large reviewed batches; it adds no mutable owner or lock.
`Edit::UpdateBatch` accepts combined text/timing replacements for the complete
ordered set of existing cue IDs. It preserves these metadata values and document
properties, validates before publication and records one Undo/Redo operation.

New cues use Default, or the first existing style, with zero layer/margins,
Marked=0 for SSA and otherwise empty metadata. Splits copy metadata. Merges require
matching metadata and insert an ASS line break/style reset. Structural operations
reject cue-relative effects, ambiguous markup and unsafe merged positioning or
mixed SRT/ASS contexts. Commands after a comment inside a brace block, such as
`{note\fad(1000,0)}`, carry the same restrictions as a leading command. The [resynchronization operation](resynchronization.md) also supports ASS/SSA
with direct source-grid rounding and refusal of unsafe timed-effect duration changes.

## Style editing and safe tools

The cue editor's **Cue style** selector changes a draft. **Apply** commits
style, text and timing together, so one Undo restores all three. **Inspect styles…**
shows original style fields and script settings without assigning or editing them;
opening it preserves the current draft. Undefined existing style names remain
preserved but must be replaced with an existing definition before using formatting
shortcuts. See the [style editor and font manager](style-authoring.md).

Typed endpoints must be representable exactly. Playhead, creation, splitting and
waveform gestures quantize to the source grid before committing; waveform previews
retain at least one format tick. File pickers accept SRT/ASS/SSA on Open and offer
only the current format on Save As. Linux portal changes have not run on Linux.

Full ASS/SSA text uses escape syntax even without an override block. Brace comments
and tags are protected; HTML-looking text is literal. Find/Replace maps visible
text to its original source and refuses replacements crossing protected tokens.
Replacement cannot introduce breaks; use the editor or line tools. Join/Reflow can
change hard/soft break whitespace, emits `\N`, and preserves other tags, escapes
and event metadata. Its wrapping uses visible UTF-16 lengths; the historical
quality-counter policy remains unchanged and does not model rendered typography.
Timed/drawing/unknown markup, positioned layout and nonempty event effects are
manual-review skips. Existing tagged-SRT behavior remains covered separately.

Bold/Italic/Underline shortcuts insert ASS override spans and restore the assigned
style's base value afterward. Rust resolves that value using a captured document
generation, revision, cue and draft style. Existing controls of that property or
style resets require manual editing, except toggling an exact generated span.
Formatting changes only the frontend draft; stale results cannot replace it.

Gap repair floors the latest permissible end to the format grid. Duration/speed
repair intersects exact bounds with that grid and selects the closest valid end,
preferring the earlier endpoint on a tie; an empty intersection is an explicit
precision skip. Scene repair moves endpoints inward to representable safe edges.
Exclusion windows are expanded to adjacent grid points and strictly overlapping
expansions merged once, retaining every representable safe point. All three
operations preserve metadata, skip timing-sensitive tags/nonempty event effects
and retain whole-document safety validation and atomic Undo/Redo. Source format
is captured alongside the document under the existing lock; evaluation stays on
the existing cancellable workers.

`vsf check` and `vsf stats` use the same format-aware read boundary. They preserve
the named metric policy and never rewrite the input. Missing scene coverage remains
explicit, as for SRT.

## Save, projects and recovery

Source format is retained by Save and Save As. A conflicting known extension
fails before touching files; ASS/SSA requires its matching extension. Cross-format
conversion uses a separate [reviewed export](format-conversion.md). Existing atomic-save, external-change and recovery
Save As protections apply.

Projects gain an optional subtitleFormat field, validated against their path and
referenced content. Old projects infer identity from the referenced file. Rust
captures identity under the existing document-to-project publication lock; an
unsaved, pathless document does not create a project subtitle reference.

Recovery version 4 carries explicit ASS/SSA identity and exact saved/accepted
source text. The legacy saved_srt/accepted_srt JSON names remain for compatibility;
their content follows the declared format. Existing SRT versions 1–3 remain
readable, and ordinary new SRT records retain version 3. Validation precedes
atomic checkpoint replacement. Recovery preserves the source and requires Save As.

## Native preview and current evidence

The final increment passes 300 ordinary workspace Rust tests, 41 frontend
unit tests, 48 Chromium/WebKit cases, strict Clippy/lint/format/type/IPC checks and
the default desktop build. These include format-aware public APIs, desktop owners
and CLI parity; browser interactions use modeled IPC. Final receipts are under
`tests/fixtures/generated/ass-ssa/final-v1/`; the earlier style/tool increment and
its retained failures remain in `tools-v1/`. Actual Mac evidence is described below.

Full documents use their own script information/styles and normalized event
packets through the existing bounded Matroska memory transport. The
[Matroska subtitle mapping](https://www.matroska.org/technical/subtitles.html#ssaass-subtitles)
defines packet order independently of source Format order; SSA has an empty layer.
Unknown source fields remain saved even when the renderer does not use them.
[Attachment management](style-authoring.md) is implemented. The later [font milestone](preview-fonts.md)
validates embedded-font rendering/replacement and generic CJK fallback on the Mac
runtime; historical observations below retain their original scope.
The 4 MiB preview transport cap is unchanged and never prevents editing/saving.

2026-10-17 backend tests cover both formats, selective edits, style assignment,
Undo/Redo, save/reopen, extension/grid/style errors, external-change protection,
project identity, recovery, metadata-preserving structure and timed-effect refusal.
FFprobe independently validates ASS/SSA headers/events and tagged SRT's exact
millisecond packets. Software mpv/libass composition shows source-defined red
top titles, white bottom text, line breaks and expiry for both document variants.
The tagged-SRT regression also passes mixed HTML/SSA, motion, color, expiry and
30 track replacements. These are not actual desktop/GPU/audio acceptance.

The generic sans-serif fixture cannot resolve the two CJK glyphs on this Mac
runtime: software and actual desktop images show fallback boxes, and native logs
record inaccessible PingFangUI fallback. A separate desktop control explicitly
declaring installed Hiragino Sans GB renders `世界` correctly. Unicode source and
packet preservation pass; font availability remains runtime-dependent. VSF does
not replace the original document's font declarations to mask missing fonts.

The actual Mac `--ass` workflow passes both formats' inspection, combined
style/text/time edit, precision rejection, Undo/Redo, cancelled/failed/successful
Save As, exact-byte reopen, project restore and abrupt-process recovery. A newer
external edit survives rejected recovery publication. The tagged-SRT sequence
passes exact BOM/CRLF/tag preservation, Undo/Redo/save/reopen and exact
1.001/2.999-second endpoints.

Evidence: `test-results/desktop-qySk8l/ass-documents.json`, its native observation
records and `native-runtime.json` (46 mapped images, none unavailable). CUA native
window screenshots were inspected for source style color/alignment, edited
position, hard breaks, restored project appearance, mixed HTML/ASS SRT, advancing
motion and cue expiry. The separate CJK control was inspected too. WebKit PNGs
omit native composition and cannot substitute for those observations. One first
project-restored capture was black; the follow-up native observation showed the
correct frame. Backend readiness therefore is not proof of visible presentation.
The timed-tail frame is after fade-in and does not measure the fade duration.

This uses a debug `desktop-e2e,media-prototype` Mac OpenGL build with the private
`audio-integration-master-v1` runtime. Test file choices and app-data directories
are isolated; Svelte, Rust IPC and native preview are real. A temporary test config
used the ordinary bundle identifier so native inspection could bind the owned
app. This is feature evidence, not ANGLE, release packaging, audio or physical
Windows/Linux GPU acceptance. See [desktop reproduction](../tests/desktop/README.md#assssa-documents-and-tagged-srt).

The workflow exposed and now guards against loss of Style field padding during
assignment. Commit `8f1bfba` preserves that padding; domain and exact-byte owner
regressions pass. Earlier desktop failures remain retained: npm's shell stripped
DYLD_LIBRARY_PATH, the temporary test bundle could not be bound for native
inspection, an inspector assertion incorrectly required whitespace between cells,
and the exact-save assertion found the padding bug. No failing receipt is counted
as a passing native workflow.

Reproduce independent native checks after the ordinary Rust tests:

```sh
cargo test --locked -p visualsubforge native_demux -- --ignored --nocapture
python3 scripts/check-ass-documents.py --mpv /absolute/path/to/mpv --output ./tests/fixtures/generated/ass-ssa/composition-new
python3 scripts/check-ass-preview.py --mpv /absolute/path/to/mpv --output ./tests/fixtures/generated/ass-ssa/tagged-srt-new
```

Evidence is retained under `tests/fixtures/generated/ass-ssa/`. Fixtures in
`tests/fixtures/subtitles/` are synthetic, authored in this repository.

## Predeclared format performance

`scripts/ass-fixtures.py` produces 10,000-cue ASS (1,266,177 bytes) and SSA
(1,245,925 bytes) inputs with two styles, Unicode, tags/escapes, event metadata and
opaque records. The exact hashes and recipe were recorded before measurement.
Only raw input bytes are loaded before the RSS baseline. The release example
times application parsing, one accepted style/text/timing edit with source-format
validation and serialization, then verifies exact Undo outside the CPU timer.

One warmup and 20 measured runs per variant pass the unchanged p95 <500 ms budget.
After the style-padding fix, the rebuilt example records ASS 29.723 ms and SSA
25.165 ms, with 46,333,952 additional sampled RSS bytes, below 96 MiB, across
124 observations. `final-v1/budget-v2.json` retains hashes/results; the preceding
`budget-v1.json` also passed. This measures format CPU/RSS separately from desktop
interaction and native presentation.

Actual Mac 10,000-cue desktop measurements pass the unchanged <1,000 ms gate for
both exact inputs. The final `--ass-performance` run verifies accepted values and
complete Undo restoration, source bytes, six virtualized cue rows and 200-row
proposal pages. It loads no media. Open includes filesystem time; generated DOM
events and webview clocks do not measure physical input latency.

| Interaction | ASS ms | SSA ms |
| --- | ---: | ---: |
| Open | 260 | 285 |
| Text acceptance | 53 | 53 |
| Style acceptance | 105 | 104 |
| Timing acceptance | 56 | 54 |
| Slowest Undo | 95 | 96 |
| Navigate to cue 10,000 | 27 | 24 |
| Type during a query | 1 | 1 |
| Cancel query | 15 | 14 |
| Invalidate query with an edit | 54 | 59 |

`test-results/desktop-BbyWKt/ass-performance.json` retains all raw timings and
input/binary hashes. The preceding combined native/scale run also passed; the
follow-up added explicit timing edits and accepted-value assertions. These are
bounded observations, not a latency distribution. Pure format p95/RSS remains
the independent 20-run measurement reported above.

```sh
python3 scripts/ass-fixtures.py
cargo build --locked --release -p vsf-application --example ass-benchmark
python3 scripts/ass-benchmark.py
```

## Historical status receipt: ASS/SSA document milestone complete (2026-10-17)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**ASS/SSA document milestone complete (2026-10-17):** loss-preserving UTF-8
ASS v4.00+/SSA v4.00 parsing and same-format serialization retain original script
headers, styles, event fields, comments, attachments and unknown content. Rust owns
metadata/history; style inspection/assignment and safe text/timing tools share
existing owners. Save/Save As, projects and recovery retain format identity.
Fansub SRT with inline ASS/SSA tags retains exact text and millisecond endpoints.

Final validation passes 300 ordinary Rust tests, 41 frontend tests, 48 Chromium/
WebKit cases, strict Clippy/lint/format/type/IPC checks and the default desktop
build. Actual Mac ASS/SSA inspection/edit/Undo/Redo/save/reopen/project/crash-recovery
workflows and tagged-SRT native/save/history regression pass. Native window
observations show source-defined style/alignment, position, hard breaks, motion
and expiry. Generic sans-serif CJK fallback still produces boxes on this runtime;
an explicit installed Hiragino Sans GB control renders the glyphs correctly.

The exact 10,000-cue desktop gate passes: open 260/285 ms (ASS/SSA), text/style/time
acceptance <=105 ms, Undo <=96 ms, navigation <=27 ms, cancellation <=15 ms and
invalidation <=59 ms. Rebuilt release format p95 is 29.723/25.165 ms with 46,333,952
additional sampled RSS bytes, within unchanged 500 ms/96 MiB budgets. Measurements
and retained failures are in the [ASS/SSA integration guide](ass-ssa-documents.md).
Style design, attachment management and conversion were deferred at that milestone;
their subsequent increments and ASS/SSA resync are recorded above. Windows/Linux feature execution, Linux picker
filters, installation and physical GPU/audio acceptance remain unverified.

### Legacy SubRip rectangles

A timing line may end with four ordered, nonnegative coordinates such as
`X1:48 X2:144 Y1:36 Y2:108`. VSF preserves the suffix on the original cue.
Right and bottom cannot precede left and top. Incomplete, reversed or extra
fields prevent opening. A rectangle has no declared reference image size.
VSF does not translate it into an inline anchor. Reviewed ASS and SSA
conversion warns before omitting it.

## Positioning a sign

Use **Place…** in the cue editor. Playback pauses. The list includes the
selected subtitle and cues on this frame. Choose the sign, then pick one of
the nine anchors. Drag its handle or click the picture to set an exact
position. Arrow keys move one script unit, Shift and an arrow move one grid
step. Turn on **Snap** to use that grid while dragging. You can also type X
and Y. The origin is at the top left. The label marks the anchor and is
approximate. Check playback after applying. If no picture is available, the
dialog shows a reference canvas.

ASS and SSA use the script resolution. Check estimated values when PlayRes
is missing. You can change event margins and, in ASS, the layer. Explicit
positions can override margins. **Reset placement** removes the inline
anchor and position. Escape cancels. Applying creates one Undo step.
Edit existing motion or competing commands in source.

For SRT, explicitly enable extended placement. VSF uses a 384 × 288 canvas.
At 93.75% across and down, bottom right writes
`{\an3}{\pos(360,270)}`. Existing `{\a3}` also means bottom right.
Players vary. FFmpeg 7.1.5 retained separate modern blocks in a decoder test
and dropped both the combined block and legacy alignment. See also
[legacy rectangles](#legacy-subrip-rectangles).
