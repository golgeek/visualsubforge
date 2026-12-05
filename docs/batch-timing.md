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

Core and owner tests cover scope/precision/invalid arithmetic, relative effects,
one-step history, cancellation/stale/kind guards, exact SRT/ASS/SSA/embedded-font
save/reopen, failed Save As and accepted-state recovery. Browser selection and
review workflows pass in Chromium and WebKit. The actual Mac workflow and full regression suite pass; no Windows/Linux feature
execution is claimed yet.

Predeclared 10k budgets remain 500 ms release CPU, 96 MiB additional sampled RSS
and one second per desktop interaction. Run:

```sh
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo build --locked --release -p vsf-application --example batch-benchmark
python3 scripts/batch-benchmark.py
npm test
npm run test:browser
npm run lint
npm run format:check
npm run build
npm run ipc:check
node tests/desktop/run.mjs --shift --binary /absolute/path/to/instrumented/visualsubforge
node tests/desktop/run.mjs --batch --binary /absolute/path/to/media-enabled/instrumented/visualsubforge
```

The release example includes document capture, proposal, acceptance validation,
serialization and Undo on Task 016's unchanged 10k ASS/SSA fixtures. Initial
receipt `tests/fixtures/generated/batch-timing/benchmark-v1.json` passes: all/half
selection p95 46.586/34.881 ms for ASS and 41.238/30.107 ms for SSA; sampled RSS
increase 54,018,048 bytes. These measurements are application-library evidence.
Native compilation or IPC acknowledgment alone cannot establish visible video,
physical-input latency or platform acceptance.


Final checks pass 308 ordinary Rust tests, 44 frontend tests and all 50 Chromium/
WebKit cases. Strict workspace and native-feature Clippy, lint, formatting,
Svelte/type/build and generated IPC checks pass. This counts ordinary tests,
not zero-test harnesses or ignored diagnostics.

Actual Mac receipt: `test-results/desktop-jZBnT6`. The OpenGL instrumented binary
SHA256 is `4c3808ef8442465a3a1d347d32311a790080f867e1ddcb46e4b2deee607bee42`.
Build and launch used the same private `audio-integration-master-v1` runtime as
the font milestone, selected with process-local pkg-config and DYLD paths:

```sh
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" npm run tauri -- build --debug --bundles app --features desktop-e2e,media-prototype --config "$PWD/tests/fixtures/generated/fonts/tauri.native.json" -- --locked
DYLD_LIBRARY_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build" "$HOME/.nvm/versions/node/v24.21.0/bin/node" tests/desktop/run.mjs --batch --binary target/debug/bundle/macos/VisualSubForge.app/Contents/MacOS/visualsubforge
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" cargo clippy --locked -p media-player -p visualsubforge --all-targets --features desktop-e2e,media-prototype -- -D warnings
```

The native paused playhead settles at 5.042s after a requested 5.015s seek on the
24fps synthetic video. Review visibly aligns the earliest selected SRT cue from
1.001s to that captured 5.042s, moving two disjoint cues by exactly 4041ms. Native
preview revision acknowledgment, Undo/Redo, failed Save As and exact tagged-SRT
output pass; the original file remains unchanged. `batch-native-review.png` was
inspected for readable controls, target/offset and before/after rows. That WebKit
image and preview acknowledgment do not prove native video composition.

The 10k ASS/SSA desktop gate passes with unchanged source hashes and one-second
budget: Select All 21/16 ms, preview 317/316 ms, accept 161/156 ms, Undo 57/106 ms,
typing 1/1 ms, cancellation 6/5 ms and stale invalidation 73/61 ms. Review renders 100
rows, backend pages cap at 200, and the cue list retains 6 virtualized rows. The
existing text/style/time/navigation gates also pass. Normal shutdown exits 0.
These are generated DOM events through the real WebView and Rust IPC, not physical
input measurements, ANGLE acceptance or physical Windows/Linux GPU/audio checks.

Retained failures: browser-v1–v8 exposed harness waits and matching of the hidden
save-confirmation dialog; browser-v9 and the full suite pass after targeting the
open dialog and waiting for enabled controls. Native desktop-jQsJ0W required an
unrepresentable exact video seek; desktop-QYgX7B retained that requested time in
its expected output. Corrected tests use the actual settled/captured playhead;
no product rounding policy or budget was relaxed. Lint/Clippy failures were fixed
with immutable selection helpers and the idiomatic integer multiple check.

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
