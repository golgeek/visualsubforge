# Cue selection and batch timing

Task 019 is complete within the available Mac environment. Rust owns accepted subtitles and
history; selection, the primary editing cue, range anchor and review controls are
transient frontend state.

## Selection

Click a cue to select it. Shift+click selects an inclusive range in file order;
Ctrl/Cmd+click toggles membership. Ctrl/Cmd+Shift+click adds a range to the existing
selection. In cue rows, arrows/Home/End move selection, Shift extends a range,
Ctrl/Cmd moves keyboard focus without changing selection, Ctrl/Cmd+Space toggles
the focused cue and Ctrl/Cmd+A selects all. Ranges work across virtualized rows.
The editor shows the primary cue; existing single-cue editing controls still
operate on that cue. Failed draft application leaves selection and text intact.

Text, number, issue and review filters keep the selection. If a filter hides
selected cues, the list shows the selected and hidden counts with the hidden
cue numbers in file order. Scrolling a row out of view does not hide it from
the selection. The group menu repeats the hidden numbers before Merge or
Delete. **Keep visible only** removes filtered-out cues from the selection
without changing the filter. If none match, it clears the selection.

Surviving selected IDs remain selected after acceptance, Undo/Redo and edits.
Replacement documents start with their first cue selected. Deleted IDs are removed;
the existing structural-operation policy chooses the next primary editing cue.
Selection is not saved in subtitle files or recovery history.

## Shift / align cues

Choose **Cue → Shift / Align Cues…**, find it in Commands, or press
**Cmd/Ctrl+D** with a bundled shortcut preset. With one primary cue, the dialog
starts at that row and includes every later row in file order, including rows
hidden by a filter. With multiple selected cues, it starts with that selection.
Right-click a cue in the list to shift just that row or, if it is already
selected, the selected group. Both the context menu and dialog show the count.

Choose **Scope** to use the list selection, filtered list, whole file, current
cue onward, or cues starting at or after a captured paused playhead. **Capture
scope playhead** updates that temporal scope. Enter a signed whole-millisecond
offset to preview the change. Positive offsets move cues later and negative
offsets move them earlier. An unapplied cue edit can be applied in the dialog
or kept for further editing by closing the dialog.

Alignment moves the earliest scoped start to a captured, paused and settled
playhead. It preserves every selected cue's relative offset. The playhead is
captured in milliseconds and rounded to the nearest source-format tick, with
ties later; review shows the resulting target and offset. SRT and WebVTT use 1 ms ticks, and ASS/SSA uses 10 ms ticks.
WebVTT cues with absolute timestamp markers keep their [timing protections](webvtt.md). Entered shift offsets must already match the format tick.
The captured target stays fixed if playback later moves. Replacing media requires
a fresh proposal.

Review shows exact before/after endpoints in pages of 100 rows. Acceptance applies
the checked subset across all pages as one history operation. Dashed waveform
ghosts and list deltas display at most 200 visible cue IDs; the full proposal
stays in Rust. Empty/unknown/duplicate selection,
zero change, negative time, overflow or unrepresentable endpoints reject the
whole proposal. Saving remains separate and existing failed-save/Save As guards
apply. No timing is silently clamped. Intentional new overlaps or gaps are allowed
and remain visible in Problems; these explicit shifts are not automatic repairs.

Uniform shifts leave duration, text, cue identities, order, styles, metadata and
attachments unchanged. Cue-relative karaoke, fades, motion and transforms move
with their cue; tag parameters and event-effect fields are preserved exactly.
Duration-changing resynchronization is a separate milestone with its own policy.

## Ownership walkthrough

`DocumentSession` owns only the accepted projection, immutable selection sets and
unapplied draft. `WorkspaceDialogsState` captures the invocation’s primary cue, selected IDs, document generation and media position. The modal's `ReviewShift` uses the existing `TimingRepairSession` cancellation and late-result guards. Request comparison uses
values, so recomputing a derived object does not invalidate an unchanged proposal.

Typed IPC translates the request on a blocking worker. The existing single timing
proposal owner captures the accepted document/format under its mutex and computes
outside locks with per-cue cancellation and a ten-second deadline. Batch, scene
and duration jobs have distinct purpose checks and share a bounded slot with no
queue. Media → scene → document guard order remains unchanged. Current document,
profile and media/scene context are rechecked before reads and acceptance; the
conservative scene/profile guards apply even though uniform shifts do not depend
on those settings. No additional worker or native resource is introduced.

The pure `vsf_application::batch_timing` planner creates an immutable proposal.
Acceptance uses the existing `Edit::Retime` whole-document transaction and source
serialization validation. Only its successful reply replaces the frontend
projection. Cancellation and shutdown join outside the document mutex.

## Validation evidence

The Shift dialog's macOS desktop checks use the real WebView, document owner
and history. The media-free lane opens a temporary six-row, unsorted ASS file
through the normal workspace. The media-enabled lane uses a generated 24 fps
video, tagged SRT and hash-checked 10,000-cue ASS and SSA copies.

```sh
npm run build:desktop-test
node tests/desktop/run.mjs --shift --binary target/debug/visualsubforge

# Use a pkg-config on PATH that can read the runtime’s meson-uninstalled metadata.
# Point runtime at the build directory of the private audio-integration-master-v1 libmpv.
runtime="$PWD/tests/fixtures/generated/audio-integration-master-v1/build"
PKG_CONFIG_PATH="$runtime/meson-uninstalled" npm run tauri -- build --debug --bundles app --features desktop-e2e,media-prototype --config tests/desktop/tauri.test.json -- --locked
DYLD_LIBRARY_PATH="$runtime" node tests/desktop/run.mjs --batch --binary target/debug/bundle/macos/VisualSubForge.app/Contents/MacOS/visualsubforge
```

The media-free receipt is `test-results/desktop-EgLkqj/receipt.json`.
The binary SHA-256 is `a93540b5c479752b3b08df22e6e5adca8e88dc39140c2975ab229d2ad86def13`.
The dialog rejected a −13 ms ASS offset and moved only cues 2 and 4 by
−120 ms. One Undo restored all six rows. With an unapplied text edit, the
menu event opened the draft guard. Applying the draft and then shifting the
file suffix produced two revisions. The first Undo restored every cue’s
pre-shift timings by ID and retained the edited text. The second Undo removed
the text edit and restored the six original cues. The original ASS bytes survived
the run.

The media-enabled receipt is `test-results/desktop-KGwwIX/receipt.json`.
The binary SHA-256 is `0519a8f391bee0446376c66fa1b05e4bbbc9e4d9b054c33fa5f1695beac5229c`.
The requested 5.015 s seek settled at 5.042 s. The dialog aligned cue 1
from 1.001 s to 5.042 s and moved cue 3 by the same 4,041 ms. The run
verified native subtitle-preview revision acknowledgment, exact Undo/Redo,
failed Save As preserving accepted state, byte-exact saved tagged SRT, and
normal shutdown. The WebView screenshot `batch-native-review.png` shows the
captured target, signed offset and both endpoint pairs.

The same receipt's `ass-performance.json` records these times in milliseconds
against the existing **1,000 ms per interaction** budget. Preview measures from the Shift action click to enabled Apply plus one rendered frame.
The earlier 42/32 ms figures started after the dialog opened and cannot be compared directly.
A cancelled or stale proposal releases its slot. The benchmark also recognizes
a released ID when automatic cue fixes have already claimed the slot. It checks
that the invalidating edit advanced the revision and stale acceptance failed.
Each format’s `batch.paths` records `cancellation`, `invalidation` and `staleAccept`.
A `replaced` value means another job took the slot. If `staleAccept` is `replaced`,
that run did not exercise the stale-acceptance guard covered by
`batch_cancel_revision_replacement_and_shutdown_reject_late_acceptance`.

| Operation | 10k ASS | 10k SSA |
| --- | ---: | ---: |
| Select all | 21 | 19 |
| Preview | 64 | 64 |
| Apply | 129 | 127 |
| Undo | 124 | 121 |
| Type during work | 4 | 4 |
| Cancel | 3 | 2 |
| Invalidate stale proposal | 78 | 82 |

The dialog rendered 100 changes per page and the backend page cap was 200.
These desktop runs measure generated WebView input and real Rust IPC.
Physical input latency and native video composition require separate observation.

An Ubuntu 26.04 ARM64 Wayland development shell on this branch also exercised
the shipped bindings with compositor-generated keyboard events. Ctrl+D opened
Shift from a focused cue row and from Subtitle text, Escape closed both dialogs,
plain d typed, and Ctrl+Shift+D deleted the selected fixture cue. The GTK Cue
menu published both accelerators. Windows shortcuts and native IME composition
remain unverified. The Ubuntu IBus session listed the installed Cangjie table
but could not activate its engine.

The independent release-library benchmark covers capture, proposal, acceptance,
serialization and Undo. Its earlier `batch-timing/benchmark-v1.json` receipt
measured all/half-selection p95 of 46.586/34.881 ms (ASS) and 41.238/30.107 ms
(SSA), and 54,018,048 bytes of additional sampled RSS. Its budgets remain
500 ms and 96 MiB. The following commands reproduce the benchmark.

```sh
cargo build --locked --release -p vsf-application --example batch-benchmark
python3 scripts/batch-benchmark.py
```

## Historical status receipt: Selection and batch timing complete (2026-10-17)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Selection and batch timing complete (2026-10-17):** mouse/keyboard ranges and
disjoint selection retain surviving cue IDs through edits/history. Explicit
selected/all/following-row/from-playhead shifts and selection alignment show exact
before/after timings. Rust rejects invalid batches atomically and accepts each as
one Undo step, retaining text/tags/styles/metadata/attachments and format precision.
The existing bounded timing worker handles cancellation and stale contexts.

308 ordinary Rust tests, 44 frontend tests, all 50 browser cases and strict
static/build/IPC checks pass. Actual Mac disjoint alignment, save/error/history and
10k ASS/SSA workflows pass: preview <=317ms, accept <=161ms, Undo <=106ms; release
p95 <=46.586ms and additional sampled RSS 54,018,048 bytes meet unchanged budgets.
See [batch timing and exact evidence](batch-timing.md). Windows/Linux execution,
physical input/presentation and distribution acceptance remain separate gates.
