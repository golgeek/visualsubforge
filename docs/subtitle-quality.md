# Subtitle quality

The first quality milestone is implemented and validated (2026-10-17): shared
checker, CLI, desktop profile Settings, live cue metrics, Problems review and
explicit gap proposal acceptance. Checking is
read-only and never makes a subtitle document unsavable.
The subsequent [scene-quality milestone](scene-quality.md) adds endpoint findings,
explicit scene coverage and previewable inward timing repairs.
[Duration and reading-speed repairs](duration-repairs.md) add selected/all
previews that keep starts fixed and choose the nearest safe end, with shared
whole-document checking and one atomic Undo/Redo operation.

## Metrics and source evidence

The named `vss_utf16_v1` text algorithm independently follows source observations
from VisualSubSync `71778b9115e57c03e9be85234318c2004ac427b3`:
`MiscToolsUnit.pas::TagSplit/StripTags`,
`JavaScriptPluginUnit.pas::GetStrippedText`, and `SRTParserUnit.pas`.
Complete `<...>` and `{\...}` sequences are removed. Other braces, unmatched
openers and entities remain literal. CRLF and LF are normalized; each retained
line break counts as two UTF-16 units for speed, as in the historical host's
CRLF text. Spaces/punctuation count; supplementary characters count twice and
combining marks separately. Per-line lengths exclude newline units. No Unicode
normalization or entity decoding occurs. These are behavioral specifications,
not a claim of exhaustive executed VSS equivalence.

Counting and rendering are separate. SRT video preview renders balanced
bold/italic/underline tags and now passes complete ASS/SSA override blocks to
libass without rounding cue times. See the [tag contract](subtitle-tags.md) for
cue opt-in, literal/malformed handling and fixed SRT preview defaults. The VSS
counting policy can exclude syntax which preview renders literally; it counts
ASS text escapes and drawing instructions outside blocks as source characters,
not rendered layout. Settings → Advanced → Text counting calls it **Source (VSS)**. SRT
preserves original tags on save. [Full ASS/SSA documents](ass-ssa-documents.md)
retain styles and metadata while sharing this same named counting policy.

### Measuring dialogue in styled subtitles

In **Settings → Quality profile**, customize a profile. Then choose **Advanced →
Text counting → Visible text**. The saved preset records `visible_utf16_v1`.
Use the same preset with the CLI's `--profile` option. Existing presets keep
their previous counts.

- In ASS and SSA, VSF skips comments, override blocks and drawing paths. For
  example, `{\p1}m 0 0 l 20 20{\p0}East\NGate` has two four-unit lines and ten
  units for speed. A style reset also ends drawing mode. Karaoke syllables
  count once. A drawing by itself has no speed and no empty-cue warning.
  Statistics include it in the count of cues without readable text.
- A comment alone or whitespace alone still counts as empty. A hard space
  counts as one unit. Both `\N` and `\n` count as line breaks in this estimate.
  The renderer can lay out soft breaks differently.
- SRT recognizes balanced bold, italic and underline tags and interprets ASS
  escapes in cues with overrides. A plain path such as `C:\New` stays literal.
  WebVTT keeps its decoded caption count under either setting.
- An uncertain count makes the report incomplete and adds a manual review
  advisory. Inspect the source before acting on those line lengths or rates.

This setting measures UTF-16 units. Use the picture to check pixel width,
wrapping and whether another sign obscures the words.

For count N and effective duration D milliseconds, CPS = N*1000/D and
RS = N*1000/(D-500). Empty/whitespace-only text, invalid duration and RS durations
at or below 500 ms have explicit unavailable states, never NaN/Infinity JSON.
Actual duration always uses accepted cue endpoints. `ordinary_v1` uses that
duration for speed. `vss_overlap_v1` uses the chronological preceding cue's
adjusted reading start plus ceil(N*1000/34.95 + 500), clamped to its end and the
current cue interval. Evaluation is iterative, bounding overlap chains without
recursion. Equal starts use stable document order; this ordering is explicit
for otherwise unsorted SRT documents.

The RS allowance/ratings and overlap formula come from
Google Code vss-plugins Hg `48928de4cfa6f28c4b90b51a8c65f30803aab650`,
`jsplugin/common/common.js::{getRsFromLengthDuration,getStartIfOverlapping,
READING_SPEED_DEF}`. Strict rating upper bounds are 5,10,13,15,23,27,31,35.
RS minimum is inclusive and maximum exclusive; CPS/duration/line/gap limits
are inclusive. Display rounding never drives comparisons. Enabled speed checks
report unavailable nonempty metrics as problems. Empty cues have a separate rule.

## Profiles and coverage

Version 2 `.vsfpreset` with kind `quality` is a strict, data-only bounded format.
It declares identity/revision, publisher/source/language, named metric policies,
all rule switches/thresholds, gap and scene timing values, and unsupported
semantics. Unknown versions, fields or algorithms fail before application.
Version 1 carries timing only. Changing a shared gap or cut threshold
customizes the current profile while preserving its other rules.

`vsf-default` supplies VSF's general authoring rules. The twelve SW2, SW3 and SW4
presets originated at [Subfactory](https://www.subfactory.fr/). VSF uses the
versions in the recovered `VisualSubSync.zip` FR/EN distribution.
Each row below has both a French (FR) and an English (EN) variant.
The CLI uses IDs such as `sw2-uk-en-subset` and `sw4-us-fr-subset`. About this
profile identifies the source INI and the distribution's SHA-256.

| Preset | Minimum gap | Margin on each side of a cut | Strict duration | Reading speed (RS) | FR preferred / strict line length | EN preferred / strict line length |
| --- | ---: | ---: | --- | --- | --- | --- |
| SW2 UK | 120 ms | 80 ms | 800–5000 ms | 5 ≤ RS < 35 | 36 / 38 | 37 / 40 |
| SW2 US | 125 ms | 83 ms | 792–5005 ms | 5 ≤ RS < 35 | 36 / 38 | 37 / 40 |
| SW3 UK | 160 ms | 120 ms | 800–5000 ms | 5 ≤ RS < 35 | 37 / 40 | 37 / 40 |
| SW3 US | 167 ms | 125 ms | 792–5005 ms | 5 ≤ RS < 35 | 36 / 38 | 37 / 40 |
| SW4 UK | 240 ms | 120 ms | 800–5000 ms | 5 ≤ RS < 31 | 36 / 38 | 37 / 40 |
| SW4 US | 250 ms | 125 ms | 792–5005 ms | 5 ≤ RS < 31 | 36 / 38 | 37 / 40 |

Each preset uses overlap-aware reading speed, disables CPS bounds and allows up
to two lines. The preferred length applies to a single-line cue. The strict
limit applies to each line. UK and US select the pack's timing values in
milliseconds. FR and EN select the language variant. Optional VSF language
tools start switched off. A customized copy can enable them with the bundled
French or US English dictionary.

The [Spirit and Baguette SW2_UK_FR examples](timing-presets.md#compare-editions)
use 37 / 40 characters. The archived SW2 UK FR subset uses 36 / 38.
With [these sample captions](../tests/fixtures/subtitles/preset-boundaries.srt),
the archived profile reports an advisory for the first 37-character line
and a violation for the second cue's 39-character line. Customize a copy to 37 / 40 and both
line findings disappear. The 119 ms gap and RS of 35 still trigger findings.
Importing the INI alone leaves the current line limits unchanged.

All twelve report **partial coverage**. Historical duration exemptions, scene
filters, sticky blanks, linguistic splitting and language plugins have only
partial or no equivalents in VSF. SW3 and SW4 also specify consecutive-fast-cue
checks, and SW4 specifies a 454-pixel line limit. Those checks remain unavailable.
Built-ins have immutable identities. Customize a copy to edit their rules.

**SW3 UK EN** replaces the earlier **SW3 UK VO — archived subset**. Existing
projects, preferences and exported presets using that built-in load as SW3 UK EN.
Its supported thresholds and overlap-aware speed calculation match the earlier
profile. Reading an old file upgrades it in memory. A subsequent save or export
writes the new identity. Custom copies keep their own settings. The old CLI ID
resolves to SW3 UK EN. The recovered pack includes SW2 through SW4.

Settings → Quality profile selects a built-in or imports a version-2 profile.
Its unsupported rules and source/counting policy remain visible. **Customize a
copy** assigns a new identity and enables rule editing. Export writes the complete
draft, including provenance and limitations, independently of instant preference acceptance. A blank speed
bound disables that bound; the rule switches are separate.

Profile selection also changes the three shared cue/scene timing thresholds.
A version-1 preset or INI import creates a custom profile only if a threshold
changes. Other quality rules and coverage limitations stay intact. Interaction
options such as snapping stay in Timing and snapping. Valid edits apply after a
short pause. Settings edits the global defaults. Rust validates the profile and
timing together and atomically saves them. An attached project keeps its own
effective rules, even when those rules originally matched the defaults. Dismissing an uncertain Settings draft clears cached quality results
until Rust reports the current policy. If two instances edit the default policy
differently, Settings identifies the conflict and leaves the file intact.
**Check saved settings** retains your pending edits for review. Choose **Retry
save** to apply them against the values just read. **Undo settings change**
reverses the sections and dictionary entries changed by your last save. A later
edit to the same policy can also conflict during Undo. Invalid inputs and failed
writes retain their drafts without changing subtitle history. Live per-rule counts describe distinct cues in the
accepted report, including related cues, and are unavailable while checks are stale.

With a project attached, choose **Edit project rules** on the Quality profile,
Timing and snapping, or Spelling and language page. **Rules for this project**
opens the same controls with the project’s effective values. **Cancel** drops
the draft. **Apply project rules** changes the active checks and timing.
Fill in all four timing values, including zero where allowed. If an entry
is invalid, Apply opens its page and focuses the first field to correct.
Save
Project writes the snapshot. Closing or switching with unsaved rules offers a
project save. Discard restores the saved project rules if the project stays
attached. To revise an applied change, reopen the editor. Settings Undo
covers global preferences, and subtitle Undo covers subtitle edits.

Projects save Rust's accepted effective profile snapshot, including its source,
revision and limitations. Restoring one applies that snapshot only after its media
and document restoration succeeds; it never rewrites global defaults. New media
and project detachment restore defaults. Old settings and projects without quality
rules use the VSF default rules with their existing timing values; reading them
does not rewrite their files. Different legacy thresholds get an explicitly named
custom profile, not an inferred historical broadcaster norm.

Overlaps are half-open intervals: touching is allowed when minimum gap is zero.
Chronological neighbors supply gap metrics. A sweep additionally identifies
nested overlaps against the preceding cue with the furthest endpoint, avoiding
quadratic all-pairs expansion. Each later overlapping cue gets a representative
pair finding. Reports retain stable cue IDs and document-order indices; related
cues are explicit. Profile snapshots and their canonical SHA-256 identify results.

## Desktop checking

Use **Columns** in the list header to show accepted metrics. **Cue metrics**
toggles the selected-cue editor readout: duration, speed/rating, character count, line lengths and next
gap. Settings controls the startup default. Unapplied text/time edits get a
separate **Draft · not applied** readout; invalid drafts show an explanation.
Draft calculations use the same full-document overlap policy, but never replace
accepted findings or enter Undo history. Line details show at most 20 lengths;
the total line count and longest line still cover the whole cue.

**Review → Issues & Fixes** opens beside the cue list. From VSF 0.4.0, the tab
counts findings, the list counts affected cues, and Apply counts distinct
proposals. A proposal can address several findings. The affected-cue count
includes every cue a visible proposal changes, even when the checker reported
only one finding. Linked changes list their cue numbers together. Select a finding to inspect
the cue, see any proposed edits and expand **Measurements and checker details**.
Drag the divider between Cues and Review or focus it and use the arrow keys.
Double-click or press Home to restore the default split.

Narrow the list by rule, severity or source. The selected checker stays selected
when you reorder plugins. If you disable it or it has no findings, choose
**All sources** to see the other results. **Fixable only** shows findings
with an eligible correction. Use the scope menu for the whole file, selected
cues, filtered cue rows or the current cue. All matching pages participate,
including rows outside the 100 visible findings. Partial groups and changes
that require a hidden prerequisite are excluded. If checking is paused or a
checker is still running, the list and F4 navigation wait for results matching
your filters. **Check again** resumes a paused check.

Eligible proposals start checked. Uncheck an edit to exclude it. **Skip**
excludes that proposal and moves to the next finding. While this file stays
open, exclusions survive **Apply & next**, edits, Undo, Redo and filter changes.
For example, if you decline a trim, a different trim to the same cue end
stays unchecked. A different way to fix the same timing finding also stays
unchecked, even if it moves the other end. Tick it again to include it.
**All eligible fixes** selects
eligible corrections across the current scope, including ones you unchecked.

When a built-in fix and a checker propose different edits to the same text,
you can choose one if both pass the safety checks. Selecting one clears the
other for this revision. For example, after a checker straightens quotes,
line breaks that no longer conflict start checked unless you explicitly
excluded them. A checker group stays together across all its cues. Check an optional
decision only after reading the explanation. **Show changes** previews the
selected edits without changing the subtitles. **Apply All**, **Apply filtered**
or **Apply selected** immediately commits the checked changes together.
**Apply & next** commits the current proposal and its checked prerequisites.
One Undo restores the entire batch. Redo reapplies it. Save separately.
If a draft is pending, finish it first. If the document, project rules,
plugin permissions or scene evidence have changed, use **Check again** before
trying to apply. See [trusted plugin checks](plugin-desktop.md) and
[timing repair options](timing-repair-all.md).

**Next cue / Previous
cue** (F4 / Shift+F4) visit distinct affected cues in document order, including
related cues in overlap/gap pairs, and wrap at the ends. Navigation selects the
cue and frames its interval. With stopped video it previews the cue start. A running selection follows the usual range-update rule. Pending cue fields commit before selection. A rejected edit keeps the draft,
selection and inline rejection reason. The selected cue’s findings are highlighted.
Click the finding’s explanation, measurement or row background to follow its cue.
Related cue and language actions have their own buttons.
Following a finding keeps its focus and position while metrics and selection refresh.
During a report or filter change, the last page stays visible. If an edit takes at least 150 ms to recheck, its issue marker and
findings dim while the other cues and waveform stripes retain their displayed state. During deletion, the cue’s own findings and findings that reference it dim. If a check read fails, the footer shows the error and the last markers, stripes and metrics stay visible until a successful read replaces them. Cue links still navigate, and report-specific actions wait for
the new page. When an edit resolves the anchored finding, its nearest surviving
neighbour takes its place.

Checks run on one cancellable Rust worker. Document edits, Undo/Redo and policy
or workspace/scene replacement retire old results; late replies cannot publish into a
new context. Checking does not occupy the UI thread. **Pause checking** retains
the last accepted results, cancels the worker and stops polling until **Check again**. Editing a cue while paused marks its retained metrics **Last checked** until a fresh check returns. The mandatory
issue column keeps accepted-state checking enabled while a document is loaded,
even when editor metrics and Issues & Fixes are hidden. A ready report supplies the complete issue index in one read, including related cues.
The Issues & Fixes list and visible cue metrics use bounded pages. **Issues**
filters the list independently of the Issues & Fixes filters.
Profile and check actions leave subtitle history, subtitle dirty state and subtitle save policy unchanged.

In a short dock, choose **Filters** to adjust the list, then return to the findings with **List**.
**Partial coverage** opens the list of unsupported rules.
Expand **Check details** for the active profile, scan and language coverage,
limitations and the control for clearing session-ignored words.

The desktop and CLI share the same engine and profile snapshot/hash. Executable
parity is checked by the real desktop workflow using an exported accepted
profile and the same SRT input, comparing every metric and finding. The desktop
projects bounded pages; the CLI streams the complete report. Partial-profile
limitations remain visible even when there are no findings.

## Timing groups

A sign may stay visible through several lines of dialogue. To check the
spacing between those lines, open **Timing → Timing groups**.
Right-click selected rows to assign just that selection. For a reported overlap, choose **Intentional overlap? Manage timing groups…** to inspect the cue. Nothing changes until you choose **Apply groups**.

1. Choose a sample by style or enter a cue number. Review the role, timing
   group and lock. The sample time and approximate frame help locate the cue.
2. Choose the style under **Apply to** and click **Assign**. For example, give
   both speakers group 1 and a sign group 2. Lock the sign to exclude it from
   automatic timing repairs. Assign different groups to speakers when they
   should overlap freely. For an exception, choose the individual cue.
3. Choose **Apply groups**. This creates one Undo step. Save the project to
   retain the assignments. **Unassign** returns a cue to the common group
   for all unassigned cues. ASS layers, event fields and styles stay intact.
4. Open **On screen** to review cues at the playhead. Step through shared
   intervals and jump to a cue to see the picture. Simultaneous events can
   occupy different parts of the frame. Masks and labels often overlap
   intentionally.

The checker, live timing preview and timing repairs compute neighbors within
each group. An unassigned file keeps the original whole-file behavior.
A standalone subtitle file contains no group assignments. Checking that
file directly with the CLI therefore uses the common group.

## Previewing minimum-gap changes

**Fix gaps and overlaps…** filters Issues & Fixes to gaps and overlaps. The unified planner protects speed, duration and scene constraints while validating the selected subset. [Fix all timing](timing-repair-all.md)

## Headless check

Build with `cargo build --locked -p vsf-cli`. The checker requires an explicit
profile; it does not read desktop preferences, launch a GUI or discover FFmpeg.

```sh
vsf check --subtitles episode.srt --profile vsf-default
vsf check --subtitles episode.srt --profile sw4-us-fr-subset --json
vsf check --subtitles episode.srt --profile ./publisher.vsfpreset --json
```

JSON schema 3 contains the effective profile/hash, complete-coverage flag,
explicit `sceneCoverage` and `languageCoverage`,
accepted cue metrics, findings and distinct affected-cue count. Cue identities
are decimal strings; indices are zero-based, while human output uses cue numbers
starting at one. Numeric times are exact millisecond projections of the domain's
bounded timestamps. Displayed rounded rates never determine findings.
Optional [language checks](language-tools.md) carry original-source UTF-16 ranges
and reviewed correction metadata. Unsupported markup and skipped words make
coverage incomplete. CLI language checking uses bundled dictionaries without
desktop personal/session words; human output identifies the word and source range.

Exit 0 means no findings with complete requested coverage; 1 means findings;
3 means incomplete coverage, possibly with findings; 2 invalid input/limits;
5 file/output IO failure; 130 cancellation. Unsupported historical rules remain
listed even with zero findings. There is no implicit repair or output SRT.
Nonzero scene buffers require completed scene input for complete coverage.
The CLI does not collect scenes, so these profiles (including `vsf-default`)
report `noMedia` and exit 3 even without findings. For deliberately text-only
checks, use a custom profile with both scene buffers zero. Shared Rust callers
can provide immutable scenes to `evaluate_with_scenes`.

Pure/CLI checks: `cargo test --locked -p vsf-application -p vsf-cli`.
The 10,000-cue benchmark declares p95 <500 ms over 20 warm release runs,
<64 MiB additional sampled RSS, and <16 MiB serialized report. Run:

```sh
cargo build --locked --release -p vsf-application --example quality-benchmark
python3 scripts/quality-benchmark.py
```

The Python RSS sampler uses macOS/Linux `ps`. It samples the benchmark process
after document construction and includes report serialization, excluding compiler
memory. This does not measure native input, UI interaction or GPU behavior.

Initial development-Mac evidence (2026-10-17, pinned Rust 1.98.1): the 10,000-cue,
1,050,000-byte text fixture passes at p95 5.833 ms over 20 warm release runs,
11,010,048 bytes additional sampled RSS, and 7,824,921 serialized bytes. An
earlier benchmark allocated a full JSON vector on every iteration and failed
the memory gate (162,414,592 bytes additional RSS). The retained comparison
uses the production CLI's streaming serializer and counts the same 7,824,921
bytes without allocating a complete output buffer. Budgets remain unchanged;
this establishes streaming performance, not full-buffer allocation performance.
Ignored pure-engine receipts:
`tests/fixtures/generated/quality/benchmark-v1.json` and
`benchmark-streaming-v2.json` and `benchmark-streaming-v3.json` (final source).

The real Mac desktop lane has an optional large-document measurement:

```sh
npm run tauri -- build --no-bundle --features desktop-e2e --config tests/desktop/tauri.test.json -- --locked
cargo build --locked --release -p vsf-cli
npm run test:desktop -- --performance --binary target/release/visualsubforge --cli target/release/vsf
```

It runs the ordinary Settings/checking/gap/history/save/recovery workflow, then
opens 10,000 cues with the same 1,050,000 text bytes. The final debug-app run
measures 101 ms p95 over 20 warm check IPC round trips, 16 ms for generated draft
input to become usable, 181 ms for worker cancellation (15 ms for visible pause),
and 56 ms for stale-revision rejection plus accepted edit reconciliation. The
three interaction checks pass the previously declared one-second budget.
The modal reviews 9,999 safe gap candidates in approximately 423 ms with 100 DOM
rows, then closes without changing the document. Check IPC pages cap at 200;
201-row requests fail. The largest sampled check page is 120,929 serialized bytes.

The measurement records binary/input hashes, the effective profile, raw timings,
screenshots and rAF intervals (26 ms p95 / 73 ms maximum). Additional sampled
main-process RSS across checking, edits and gap review is 70,696,960 bytes. This
is a separate desktop observation, not the pure-engine 64 MiB memory gate; it
excludes WebKit subprocesses and does not prove absence of leaks. The lane uses
generated webview events and supplied file choices, so it does not measure
physical input or GPU/audio presentation. Its RSS sampler uses macOS/Linux `ps`.
Final ignored evidence is `quality/performance-layout-final/`; earlier trials
and the reproduced compact-window layout failure are retained. The workspace
now reserves enough height for metrics and history buttons when recovery is shown.

## Historical status receipt: Quality milestone complete (2026-10-17)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Quality milestone complete (2026-10-17):** shared pure Rust metrics/rules,
strict version-2 data-only profiles, default/partial archived SW profiles, and
`vsf check` now have tests. Desktop Settings supports profile selection,
import/export, customization and transactional Apply; Rust owns the accepted
policy and project snapshots. Accepted/labeled draft metrics and Problems now
support filters, paged findings and protected distinct-cue navigation, including
without media. One cancellable worker rejects obsolete document/profile results;
checking leaves history and save policy unchanged. Explicit immutable gap proposals
now have protected desktop review, bounded pages, context guards and one-step
Undo/Redo acceptance. Safe changes and skipped reasons are shown before acceptance.
Inline ASS/SSA tag preservation
and native preview are implemented, with exact millisecond demux and software
composition checks; full ASS/SSA files/styles remain separate. See the
[tag contract and validation limits](subtitle-tags.md). The 10,000-cue streaming CPU/report/RSS benchmark passes its declared
budgets; full-buffer benchmark memory failed and remains recorded. See the
[quality contract and commands](subtitle-quality.md). Native-platform release
acceptance remains separate.

At its closeout, the quality milestone passed 203 Rust tests, 39 frontend unit tests and all 38
Chromium/WebKit workflows, strict Clippy/lint/type/IPC checks and a real Mac
Settings/metrics/Problems/gap-acceptance/save/restart/recovery workflow. That run compares every
desktop metric/finding and profile hash with the actual CLI on the same input.
Its native media configuration compiles. The 10,000-cue debug desktop run measures
101 ms p95 check IPC round trips, 16 ms draft interaction, 181 ms cancellation and
56 ms edit/result invalidation; the interaction checks pass the declared one-second
budget. It also reviews 9,999 gap candidates in bounded pages. A reproduced compact
window overlap with metrics/recovery is fixed; final browser and desktop checks
keep history controls reachable. New Windows/Linux quality UI execution and physical
GPU/audio checks remain unverified. Full ASS/SSA file import remains out of scope.
