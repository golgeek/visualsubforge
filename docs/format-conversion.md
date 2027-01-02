# Deliberate subtitle conversion

The macOS chooser, native and 10k results below cover the original text
conversions, not EBU STL. Ordinary Save keeps its same-format restriction.
See [current coverage and remaining checks](status.md#feature-and-platform-matrix).

## Export variants

From VSF 0.4.0, choose **File → Export Variants…** or **Tools → Export variants** in the cue editor
for [an episode walkthrough](episode-release.md#write-three-releases).
Include all cues, speech with unassigned cues, or signs, masks and lyrics.
Review the omitted IDs. Choose up to four files with distinct names, each
containing `{episode}` once. Each output starts from the same accepted revision.

With the default names, exporting `E03.srt` creates `E03.export.ass`,
`E03.export.srt` and `E03.export.no-tags.srt` in the selected folder.
Enable the fourth file for `E03.export.ansi.srt`. VSF starts in the source
folder and respects saved project templates and custom names.

- ASS release copies write conventional event columns for player compatibility.
  Review the custom fields omitted during export. Save keeps the original schema.
- Extended SRT resolves basic emphasis and static placement on a 384 × 288
  canvas. No extra tags keeps bold, italic and underline. Plain text removes
  those too. SRT outputs omit drawings, timing effects, layers and attachments.
  Review overlaps, empty cues and unsupported overrides before writing.
  Blank lines inside an ASS cue cannot survive an SRT cue separator. The
  projection removes them and reports the change. Unbalanced basic emphasis
  such as `<i>Hello` becomes `<i>Hello</i>` or plain `Hello` with a warning.
  Check literal text and unknown markup in the sample.
- SRT keeps milliseconds. For ASS, **Exact** blocks incompatible endpoints.
  **Nearest 10 ms** rounds ties upward. Check durations, gaps and timed effects.
- Choose UTF-8 or an explicit legacy encoding per file. Review any characters
  that cannot round-trip. No files are published while a checked output is
  blocked. A late destination conflict can still leave individual successes.
  Retry only the failed outputs after a fresh review.

**Review substitution** replaces a run of unsupported visible text in one
output cue. To replace the same visible text throughout that output, use
**Replace all**. For example, replacing 200 occurrences of ♪ counts as
one of the 128 decisions per review. Check the count and both readings.
Enter plain text in the selected code page. Change the encoding if the
incompatible characters are in a style, header or protected tag.

Changing the sample cue keeps substitutions and replacement approvals.
Choose **Review files** again to check the new sample and revalidate the
destinations. Changing output settings clears those decisions.

Review shows each existing path. Approve replacements individually or change
the filenames. The source and its references remain protected. VSF checks
the existing files again before writing and refuses changed versions.
Each rename is atomic. Avoid editing outputs in another app during export.
A new project session can suggest the last successful folder on this device.
The project never grants permission to replace files.

## Export a single conversion

Open **File → Export Subtitles…** or use **Tools → Export subtitles…** in the cue editor.
Apply or discard an unapplied cue draft, choose a different output format, then
select **Review conversion**. Exact timing is the default. Read the loss and
blocking findings before choosing a new output filename; blocked reviews cannot
export. Changing options requires another review. Export completion shows the new
path and leaves the original document open, with its saved state and Undo/Redo
history unchanged. Text files reopen directly. Supported STL files open as
working copies, never for in-place binary editing.

### Command line

`vsf export` reads SRT, ASS or SSA, not a project or binary master. The new
filename selects the target format. For example:

```sh
vsf export --subtitles captions.srt --output delivery.stl --preview
```

A preview never writes the output. For a clean conversion, repeat without
`--preview`. For a loss, inspect the report first. To accept it, repeat without
`--preview` and add `--accept <ID>` using the returned review ID. A changed
input or destination needs a new review. Acceptance cannot bypass a blocker.
The CLI uses default STL settings. To apply delivery rules to the written
file, run [the binary checker](stl-check.md) separately.

### EBU STL (25 fps)

**Desktop Open** accepts a supported `.stl` master (CP850, STL25.01, DSC 1,
Latin CCT 00, one complete block per cue). It creates an unsaved text copy
with absolute times and line colours. Unsupported structures or ambiguous
markup are rejected instead of silently flattening them. The original is
protected. Use **Export subtitles** to write to a **new** STL destination.
Save As and text recovery cannot retain the binary origin. A [Studio project](projects.md#stl-workspace)
can refer to the original without copying it. Keep the master and working text together.

After preparing a teletext preview, pause on a visible cue and explicitly enable
placement editing. Drag on the 40 × 23 grid or focus the block and use the arrows.
The safe-area guides are visual aids, not delivery checks. Reset or undo placement
locally; colour changes use the text editor. Check the new proof before export.
For specifications that prohibit padding, use justification rather than indents.
See [offline templates](studio-profiles.md) for quality versus delivery checks.

The export draft starts with the original metadata and positions. Unchanged
cues reuse their encoded fields. For edited cues, the writer first checks whether
it can reproduce the original teletext field byte for byte. It flags a risk to
spacing or controls only if this check fails. Other losses are checked separately.
Line colour and placement work directly on imported STL. For SRT, the extended
option starts checked on cues that already contain formatting or positioning tags;
plain cues still require opt-in. Open-subtitle italics
(80/81) block teletext delivery. Only select the removal option if losing
these italics on the exported copy is intended. Review again after any edit.

A required original programme title (OPT) is distinct from an episode title
(OET). Enter the real titles: neither is inferred from filenames. The last
useful picture is an independent input, not the end of the last subtitle.
Missing data prevents a complete margin check. For example, at 25 fps a
six-second zero-based clip ends at 00:00:05:24; with a final subtitle out at
00:00:04:20 the difference is 29 frames.

From SRT, ASS or SSA select **EBU STL · 25 fps**. Keep the original as the
editable master. The new `.stl` file is a binary exchange copy, not a project
or a Save As destination. This profile does not certify broadcast readiness.

- **Timing:** use absolute times. Programme start defaults to zero; no project or
  video offset is added. Exact mode requires multiples of 40 ms. Nearest frame
  rounds each boundary separately, ties up, and reports affected cues. Cues
  must be ordered, non-overlapping before rounding, last at least one frame
  after rounding and end before 24:00:00:00. Adjacent cues are allowed.
- **Presentation:** one or two non-empty lines, double height, by default bottom center
  (first row 22 or 20). Physical breaks and ASS `\N` are retained; `\n` is a
  space unless wrapping mode 2 is active. Plain SRT keeps literal backslashes.
  Explicit primary overrides (`\1c` or `\c` with `&HBBGGRR&`) can select red,
  green, yellow, blue, magenta, cyan or white. Unmarked text defaults to white,
  not to the named ASS style. Use one color per line. Extended SRT also accepts
  uppercase primary commands. Inline colors persist until changed or reset.
  For example, `{\1c&H00FFFF&}First{\1c}\NSecond` produces yellow then white.
- **Extended SRT placement:** a single static `\pos` uses the same 384 × 288
  canvas and anchor as Place Subtitle (bottom centre unless specified). The
  exporter fits the visible lines to the 40 × 23 teletext grid, reserving
  control cells and two rows per line. Placement is approximate, not pixel-exact.
  Both lines share one anchor, including near the edge of the picture. An
  alignment alone selects a row and justification. Moving a cue in extended
  SRT supersedes the old teletext position, including one inherited from an
  imported master. A subsequent manual STL placement takes priority until
  the SRT anchor changes again. Restore SRT placement to remove that override.
- **Losses and limits:** review discarded styles, comments, attachments and
  unsupported placement. Balanced SRT bold, italic and underline are removed, not emitted
  as literal tags. Ambiguous markup, drawings, timed effects, unsupported
  characters and colors block the entire export. Text is normalized to NFC
  and encoded in the supported Latin CCT 00 subset, never transliterated.
  Row limit: 40 cells including one height and two start-box commands, plus
  one cell for an explicit color. Up to 37 characters fit without a color
  command, 36 with one. End-box commands use up to two remaining cells.
  Accents can take two bytes but one cell. Each cue has 111 bytes including
  controls and row break, plus a terminator. There is no automatic reflow,
  extension block, truncation or partial export.
- **Header:** STL25.01, level 1 teletext, code page 850, one disk and
  group, 1–65,535 sequential cues. The desktop editor can set the language
  (hexadecimal, default `00`), original, episode and translated titles, translator,
  publisher, country, dates, revision number and absolute programme start.
  The CLI retains the original defaults.

#### Desktop delivery settings

Use **Programme & delivery** for optional fields and named local presets.
A preset includes metadata and profile rules, not positions or last picture.
A name replaces the previous entry. Presets are local, not part of the project.
**Position by cue** overrides the default placement. Select a first row and
left, centre, right or manual alignment. In manual mode use an indent per
line for dialogue. Indents and teletext commands consume cell space. These
overrides do not edit the subtitle text. Save the [whole project](projects.md#stl-workspace)
to retain them and the last useful picture. Neither is part of a named preset.

In **Quality profile**, keep the structural defaults, choose the example or
load/edit a [CLI profile](stl-check.md). For `min_tail_frames`, enter the
absolute last useful picture in HH:MM:SS:FF. Run **Review conversion**.
The check uses the exact proposed bytes. A failed or incomplete check blocks
STL publication; warnings alone do not. If encoding fails, only conversion
findings are available. A new JSON report can be saved even for a refusal;
it contains settings, diagnostics and potentially confidential subtitle text.
The preview is a simulation, not verification on a broadcast decoder. To see
it in playback, enable **Show on video**, then close the dialog. After edits,
review again. Check delivery on the target equipment before submission.

References: [EBU Tech 3264-E](https://tech.ebu.ch/docs/tech/tech3264.pdf),
§§4–5 and Appendix 2 (pp. 19, 24); [EBU Tech 3360](https://tech.ebu.ch/docs/tech/tech3360.pdf),
§1.4 and pp. 59–61 for teletext mapping and row limits.

## Output and loss policy

Text conversion prepares a separate UTF-8 file with LF endings, no BOM and canonical
records. It leaves the accepted document/source pair and Undo history unchanged.
The immutable proposal owns the exact prospective bytes and a report. A blocked
report has no publishable bytes. Reports group exact occurrence counts by reason
and show at most eight examples per reason, each clipped to 240 Unicode characters;
the examples are explicitly incomplete. No paths, payloads or full documents are
sent as review metadata.

| From → to | Retained/transformed | Reported differences |
| --- | --- | --- |
| SRT → ASS/SSA | Cue order, representable endpoints, Unicode and fansub override bytes. Balanced b/i/u becomes ASS overrides; line breaks become `\N`; literal braces/backslashes are protected with the same encoder as native preview. | Explicit Default style (sans-serif, 24 pt), 384×288 canvas and script defaults. Unsupported/unbalanced HTML remains literal. Literal backslashes can acquire invisible U+2060 word joiners. SSA extensions require a compatible player. |
| ASS/SSA → SRT | Cue order and exact endpoints. Override/drawing/karaoke bytes and ASS escapes are retained as fansub SRT. Escape-only cues receive neutral `\r` opt-in. | All style definitions, script settings, event metadata and attachments are lost. Named resets, positions and style-dependent effects may render differently. Braced comments are removed; contained overrides remain. Literal `<` gets U+2060 protection against accidental HTML interpretation. Players without ASS-in-SRT support can show raw syntax. |
| ASS ↔ SSA | Style names/common fields, mapped alignment/colors, event style/actor/margins/effect, script settings and unmodified encoded attachment payloads. | Missing style fields receive explicit defaults. Fields outside the target schema, Marked/Layer differences, comments, non-Dialogue events and private/unknown sections are reported as losses. Unsupported overrides remain unchanged with a compatibility notice. |

This is a canonical export, not a promise of identical renderer output. The
original source remains the preservation copy. SRT exports do not flatten drawing
commands into dialogue or pretend to reproduce a lost stylesheet. New styles and
fonts accepted through authoring overlays are included in the captured source.

ASS alignment uses numpad positions; SSA uses its historical numbering. SSA →
ASS maps AlphaLevel onto primary/secondary/outline, uses BackColour RGB for both
outline and shadow and gives shadow alpha 128. ASS → SSA uses primary alpha and
outline RGB for the corresponding shared SSA properties, reporting independent
color/alpha losses. Unsupported color/alpha/alignment values block conversion.
This mapping follows the inspected [libass 0.17.4 style parser](https://raw.githubusercontent.com/libass/libass/0.17.4/libass/ass.c);
it is a defined compatibility policy, not a claim about every historical player.
See also [Aegisub override documentation](https://aegisub.org/docs/latest/ass_tags/).

Exact timing is the default policy. Non-centisecond endpoints block ASS/SSA
output until the user explicitly chooses nearest-10-ms rounding or edits them.
Nearest rounds ties upward and reports affected cues with before/after times;
durations, gaps and overlaps may change. Collapsed/out-of-range cues block output.
A changed duration with cue-relative effects or ambiguous markup also blocks it;
equal endpoint shifts preserve duration and leave tags untouched. This uses the
same conservative markup analysis as other timing operations.

### ASS/SSA clipboard exchange

Copy Cues uses the same fansub SRT text mapping as Export Subtitles, with the selected dialogue in document order and the platform clipboard line ending. It skips selected events with empty converted text, keeps drawing-only cues, and refuses an empty result, a complete SRT timing line in dialogue or any result that cannot be read back exactly. The existing clipboard survives a refusal. A successful copy reports discarded fields and nonzero WrapStyle in the footer without opening the file-export review.

Pasting external ASS/SSA into SRT uses the same mapping and also counts skipped Comment records in the clipboard input. The clipboard reader accepts complete scripts, declared Events fragments and canonical bare Dialogue records. A numbered SRT stream keeps its own grammar, including literal `Dialogue:` caption lines.

## Bounds and ownership

The existing 16 MiB input/output ceiling applies, with at most 100,000 cues and
64 KiB input text per cue. Cross-script style translation supports 1024 styles,
64 fields/style and 1024 UTF-8 bytes/field. Cross-script attachment retention
requires a complete inventory of at most 200 attachments with known boundaries.
It copies encoded lines without decoding, installation or internal font validation.
Ambiguous boundaries block retention; SRT may deliberately discard the entire
inventory with an exact count and bounded names in its report.

Pure preparation borrows Document/Source, checks cancellation between bounded
units and retains only the finished output/report. `subtitle_text` is shared by
conversion and the existing native packet writer; the packet container remains
behind the desktop media boundary. No native dependency, new accepted-state owner,
undo stack or worker is introduced by this library increment.

The desktop owner reuses the existing text/style/font worker slot for both
preparation and subsequent publication. Each has a cooperative ten-second
deadline; no pending queue or sixth CPU worker is added. Typed start/view/cancel/
publish commands expose only bounded reports, status and the published path.
The dialog requires review before destination selection.

Publication shares immutable reviewed bytes through Arc, reserves the same job
slot and prepares/fsyncs a sibling temporary outside the document lock. It checks
cancellation between 64 KiB writes. It uses the existing cross-process writer
lease and refuses existing paths, including directories, hardlinks and dangling
symlinks. Deleted provenance paths remain protected through canonical parents and
conservative case/Unicode-normalization comparison. Namespace/source protection
is rechecked after temporary IO. Under the document lock, a final job/generation/
revision/policy/path check precedes atomic no-clobber publication. This operation
does not adopt a document or mark it saved; source contents changing on disk do not
replace the reviewed output bytes. Failure retains the review for another path.

Cancellation before commit removes the owned temporary. After successful commit,
late cancellation leaves the completed file and publication receipt intact.
Shutdown cancels and joins outside the document lock. The IO worker captures a
Weak store reference, avoiding an owner/worker cycle. It upgrades only for final
publication; if the last external owner disappears then, Job disposal must avoid
joining the current exiting thread. Ordinary blocking filesystem calls cannot be
interrupted mid-call; checkpoints run between them. Crashes may leave an orphan
temporary, and atomic publication does not promise directory power-loss durability.

`ConversionSession` manages options, review results and request epochs. For STL,
`stlLive` keeps the document's draft across dialog openings. See the
[project and preview lifetimes](../ARCHITECTURE.md#ebu-stl-exchange).
Snapshot identity, unapplied drafts and option changes disable export immediately;
Rust additionally checks its captured policy epoch and source path. The native
picker rechecks the captured frontend state before dispatch. The dialog remains
open while choosing a path or awaiting publication. Dispatch acknowledgment is
not completion: it polls the authoritative result, including after a lost reply,
and preserves successful receipts when publication wins a late cancellation race.
It never adopts a document snapshot. Closing cancels preparation or retires the
finished review; explicit draft Apply still uses `DocumentSession`.

Predeclared gates remain 10k pure preparation p95 ≤500 ms and additional sampled
RSS ≤96 MiB; native interaction/cancellation/review/publication <1000 ms, with
background preparation separately bounded by the existing worker deadline.

## Validation

Pure foundation, 2026-10-18:

```sh
cargo test --locked -p vsf-application --test conversion
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
cargo build --release --locked -p vsf-application --example conversion-benchmark
python3 scripts/conversion-benchmark.py
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" cargo clippy --locked -p visualsubforge --features desktop-e2e,media-prototype --all-targets -- -D warnings
```

All pass: eight new conversion cases, 366 ordinary Rust tests and 30 ignored
integrations/helpers. Zero-test harnesses are not feature validation. The cases
cover all six format pairs, exact/nearest precision, rounding collapse/range and
timed-effect refusal, Unicode/HTML/drawings/karaoke/escaped braces, all nine
alignment positions, SSA colors, explicit losses, original/source-overlay/history
preservation, byte-identical decoded embedded fonts, graphics, ambiguous/partial
attachment inventories, one-shot cancellation at every checkpoint, bounded report
samples, empty documents and expanded output above 16 MiB.
Strict native-feature compilation also passes; this does not execute native media.

The scale benchmark retains the existing complete 10k ASS/SSA corpora and adds an
independent 10k SRT mix (balanced HTML, fansub karaoke, literal Windows paths and
plain Unicode). Every SRT endpoint is 1 ms past a centisecond; nearest shifts both
ends equally, while exact refuses. Six output and two refusal workloads each have
20 measured runs after warmup. Timing includes validation, loss reporting and
output serialization; output reopen/count/time checks occur outside the timer.
Source bytes precede the RSS baseline; parsing, preparation and reopened outputs
count toward sampled memory. All unchanged gates pass: maximum p95 **37.489 ms**,
additional sampled RSS **81,526,784 bytes** (415 samples). SRT SHA256:
`ac467ca8e93a1f14bb97e9666e41aa602499a0d06f531d367affba8c5df1ff77`.

The first passing measurement used a temporary Document to construct the SRT
input. The final generator writes identical canonical bytes directly before the
baseline, avoiding retained construction allocations; all input hashes match and
both receipts are retained. Initial compilation corrected a metadata vector type,
the font decoder test call and the shared preview helper's visibility. No behavior
or performance budget was relaxed. Logs/receipts are retained under ignored
`tests/fixtures/generated/authoring-research/`.

No conversion dialog or native appearance acceptance is claimed by this foundation.

Desktop owner/publication increment, 2026-10-18:

```sh
cargo test --locked -p visualsubforge document::texts::conversion -- --nocapture
cargo test --locked -p vsf-application --lib
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo fmt --all -- --check
source "$HOME/.nvm/nvm.sh" && nvm use --silent
npm run ipc:generate
npm run check
npm run lint
npm run format:check
npm run build
npm run ipc:check
```

All final checks pass: **374 ordinary Rust tests, 30 ignored**. Six conversion
owner tests cover all six format pairs, exact reviewed bytes, dirty state/Redo/
paths and persisted recovery, blocked/wrong-family/admission guards, failed-path
retry, competing destination writes, writer-lease refusal/retry, changed source
bytes, deleted provenance, cancel/document/policy/Save-As/close/shutdown races and
last-owner drop. New shared tests cover cancellation at every write checkpoint
and absent-path aliases; existing resync publication tests retain their error
classification and no-clobber behavior through the shared path helper. Actual
Serde samples cover reviewable and blocked reports in generated TypeScript.

Initial tests used nonexistent capture/setter helpers; they now exercise the real
recovery image/persistence and quality operations. An invalid test profile ID
triggered abrupt owner disposal and exposed a strong store/worker cycle ending in
self-join. Weak ownership, current-thread disposal protection and the explicit
last-owner-drop regression fix that lifecycle defect. The corrected owner tests
and complete workspace pass. UI/browser/native conversion acceptance and desktop
10k interaction measurements remain pending; existing frontend unit/browser
counts still belong to the prior authoring increment.

Desktop dialog/browser increment, 2026-10-18:

```sh
source "$HOME/.nvm/nvm.sh" && nvm use --silent
npm run ipc:generate
npm run check
npm run lint
npm test
npm run build
npm run test:browser -- --grep 'workflow: (conversion|ass-documents)'
npm run test:browser
npm run format:check
npm run ipc:check
cargo test --locked -p subtitle-formats
cargo test --locked -p visualsubforge desktop::workspace_event_preserves_name_and_native_menu_payloads
cargo test --locked -p visualsubforge document::texts::conversion -- --nocapture
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets -- -D warnings
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" cargo clippy --locked -p visualsubforge --features desktop-e2e,media-prototype --all-targets -- -D warnings
cargo fmt --all -- --check
npm run tauri -- build --debug --no-bundle -- --locked
```

The full suites pass **374 ordinary Rust tests / 30 ignored**, **44 frontend unit
tests** and **56 browser cases** across Chromium and WebKit. The new conversion
page executes 13 workflow/lifetime checks per browser using actual Serde report
samples and modeled IPC. It covers draft Apply/failure/discard, exact refusal,
explicit nearest review, fansub notices, report escaping/bounds, picker cancellation,
failure/retry, all destination filters/path suggestions, original state/history,
preparation cancellation, stale options/path/drafts, single-flight polling, late
admission and picker disposal, lost dispatch/status replies and late publication
receipts. The production App fixture additionally covers toolbar/menu dispatch,
modal video occlusion and focus restoration. Browser events/IPC do not validate
native dialogs, actual filesystem publication or GPU presentation.

The initial browser run corrected a whitespace-sensitive report assertion and a
fixture which had not declared its native surface available/above the WebView.
It then exposed real shared-authoring focus restoration before the return button
was re-enabled; close now clears the modal gate and waits for that DOM update
before focusing. Type/lint corrections supplied an explicit optional-argument
default in the fixture and a stable format-option key. A full parallel Rust run
exposed an existing cleanup-test race: Stale becomes visible before the cancelled
worker has finished removing its temporary. The helper now waits for reaping
before filesystem assertions, while the controlled test separately proves stale/
cancelling status is visible with the worker still held. Production cancellation
and publication policy is unchanged. Corrected focused and full suites pass.

Strict checks, generated IPC drift, default desktop build and native-feature
Clippy pass. These compile on the development Mac; the changed Linux portal
branch has not been compiled or executed here. Conversion native workflow,
appearance, actual destination picker and desktop10k measurements remain pending.
Logs, including the initial browser/focus/lint and Rust cleanup failure receipts,
are retained under ignored `tests/fixtures/generated/authoring-research/`.

### Native workflow and desktop scale — 2026-10-18

```sh
source "$HOME/.nvm/nvm.sh" && nvm use --silent
npm run check
npm test
npm run test:browser
npm run lint
npm run format:check
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" \
  npm run tauri -- build --debug --bundles app --features desktop-e2e,media-prototype \
  --config "$PWD/tests/fixtures/generated/fonts/tauri.native.json" -- --locked
DYLD_LIBRARY_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build" \
  VSF_CONVERSION_CAPTURE=1 VSF_CONVERSION_CAPTURE_LABELS=conversion-ass-ssa-output \
  node tests/desktop/run.mjs \
  --binary "$PWD/target/debug/bundle/macos/VisualSubForge.app/Contents/MacOS/visualsubforge" \
  --conversion --conversion-performance
```

Final `desktop-ZhyYDN` passes all six directions, exact source/history/dirty and
project preservation, cancelled/missing-parent/existing destinations, separate
output reopen, attachment retention, ASS→SSA recovery and safe timed rounding.
Each native preview acknowledges the exported generation/revision. Independent
CUA imagery confirms the embedded font's green triangle/rectangle glyphs and
separate lower Unicode lines after ASS→SSA. The earlier independent ASS→SRT
image in `desktop-SIGyQy` shows ordinary glyphs, consistent with its reported
style/font losses; that run itself failed the observer-acknowledgment timeout.
WebView captures alone do not prove native-video content.

The final executable SHA256 is
`7b4f34384ff64792d62e9d151c40ef2ab577ad447b335ee255baf1c45b11f7f4`.
`conversion-runtime.json` records PID22871 and 46 loaded backing-file identities,
including the expected executable and private `audio-integration-master-v1`
libmpv, with none unavailable. This is the existing Mac OpenGL runtime; it does
not adopt ANGLE or establish physical Windows/Linux GPU/audio acceptance.

All six accepted 10k workloads pass five review/export cycles each. Maximum
open/dialog/preparation/publication/close times are **321/22/400/500/24 ms**.
Cancellation completion is **<=15 ms** and stale-edit invalidation **<=103 ms**.
The unchanged one-second interaction and separate ten-second preparation gates
pass. Reports retain at most eight examples per issue; repeated outputs are
byte-identical, rejected outputs absent, inputs unchanged and every exported file
reopens with all 10,000 cues and expected exact/explicitly rounded endpoints.
`conversion-performance.json` retains hashes and raw timings. These measure real
WebView/Rust/files with generated DOM events and supplied file choices, not
physical input or OS chooser latency. Final application shutdown is code0.

Native inspection exposed clipped wrapped authoring/history controls. The editor
now measures its control rows, reserves a usable textarea and computes pane minima
from those heights. Measurement commits on the next animation frame to avoid
ancestor-grid changes during ResizeObserver delivery; observers and pending
frames are disposed with their elements. Accepted state is unchanged. A focused
small-window regression failed before the fix; the first synchronous measurement
fix triggered a WebKit ResizeObserver error. Final 44 frontend tests, all 56
browser cases, type/lint/format checks and native build pass; native images and
geometry checks confirm the complete editor in a 1100×720 window with recovery
and font notices. The prior 374 Rust tests remain the backend baseline; no Rust
production code changed in this increment.

Retained attempts distinguish harness failures from product evidence:
`desktop-5FMuJn` needed to await the frontend's media readiness before saving its
project; `desktop-SIGyQy` missed the 60-second independent-observer acknowledgment;
`desktop-vBIhWm` passed all six directions before the layout fix. Final evidence
and the before/failing/final layout logs remain available; no deadline or
performance gate was relaxed. Actual OS chooser acceptance is separate below.

### Actual macOS chooser acceptance — 2026-10-18

```sh
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" \
  npm run tauri -- build --debug --bundles app --features media-prototype \
  --config "$PWD/test-results/conversion-picker-20261018/tauri.json" -- --locked
```

The configuration changes only the identifier to
`com.golgeek.visualsubforge.conversion-picker-20261018`, isolating recovery and
preferences. This build excludes `desktop-e2e`, global Tauri access and WebDriver;
the ordinary OS chooser executes. A byte-identical bundle copy at
`test-results/conversion-picker-20261018/VisualSubForgePicker.app` avoids the
inspection tool's stale identity for the rebuilt original path. Its executable
SHA256 is `0c129af9a469eca7f53aa6763c216ee20789ef747d174ef3855775cc00383393`.
Launch JSON and `runtime.json` identify PID24706, the executable and the same
private libmpv among 46 loaded backing files; none is unavailable.

CUA native input opens the independent SRT/ASS fixtures, reviews SRT→ASS,
SRT→SSA and ASS→SRT, and opens the actual macOS Save sheet for each. Titles,
source-directory defaults and `.converted.ass`/`.ssa`/`.srt` filenames are correct.
Cancelling the ASS sheet returns to its review; retry and all three exports
succeed. Original filenames, tags, saved state and disabled Undo/Redo remain in
the editor. Source hashes are unchanged; outputs exactly match the automated
workflow after accounting for its known accepted-text suffix. Panel images,
accessibility observations, output hashes and checks are in the same directory.
Cmd-Q closes normally with code0. No mocked chooser or supplied path queue is
used in this acceptance. Windows/Linux OS choosers remain unverified here.

The first launch could not be bound by CUA after the bundle identifier changed.
Only that verified owned process was terminated with SIGTERM before any picker
action; its -15 result and binding limitation remain recorded. The distinct
bundle's complete native run supersedes that setup attempt, not its cleanup
history. Stage5/Task022 acceptance includes the previously validated style/font
increments and these conversion/native/scale results; the umbrella goal remains
active for stages6–8.

## Historical status receipt: Conversion and stage5 complete (2026-10-18)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Conversion and stage5 complete (2026-10-18):** all six SRT/ASS/SSA directions
have explicit precision/loss/blocking review and protected separate-file export.
The open source, dirty state, Undo/Redo and recovery remain unchanged. Backend
validation passes 374 Rust tests / 30 ignored; final UI checks pass 44 frontend
and 56 browser cases. Native Mac all-six workflows, failure/retry/history/project/
recovery, safe timed rounding and embedded-font observations pass. Actual macOS
SRT/ASS/SSA destination sheets, cancellation/retry, exact output and normal quit
also pass in a build without the automated chooser. A native-discovered wrapped
editor clipping defect is fixed and covered in both browser engines.

Pure 10k workloads pass p95 <=37.489ms/+81,526,784 sampled RSS bytes. Six native
10k pairs with five cycles each pass: export confirmation <=500ms, cancellation
completion <=15ms, stale invalidation <=103ms and complete 10k reopen. Native
workflow and picker runs both quit normally with code0; identified runtimes,
retained failed attempts and exact commands are recorded. No new Windows/Linux
chooser or physical install/GPU/audio acceptance is claimed.
See [conversion policy and evidence](format-conversion.md).