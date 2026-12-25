# Version comparison

**Preview in development and 0.4.0 beta builds.** VSF 0.3.1 supports basic
comparison. The new review controls, independent encoding choices and
`--strict`, `--scene-changes`, `--original-encoding` and `--revised-encoding`
require a newer build.

The headless comparison engine compares immutable original and revised subtitle
captures without changing either file. Desktop review attaches an independent
original to the ordinary editable document.

```sh
vsf compare original.srt revised.srt --json --html comparison.html
```

The CLI accepts UTF-8 SRT, WebVTT, ASS and SSA. Except for WebVTT, it also
accepts BOM-marked UTF-16 and explicit legacy encodings. Choose each side
independently, for example

```sh
vsf compare original.srt revised.srt --original-encoding iso-8859-15 --revised-encoding windows-1252 --json
```

Other legacy choices are windows-1250, windows-1251 and cp932. Omit a flag
for a Unicode input. A conflicting BOM or invalid byte sequence fails before
publication. Comparison uses decoded text. Review packages and embedded reports
retain original bytes, fingerprints and legacy encoding choices.

In **Compare Files**, check the preview of each detected legacy file after
choosing the order. Inspect accents and currency symbols, select the correct
reading and choose **Use this encoding**. If you already confirmed the open
file’s encoding, Compare Files keeps it when the path and bytes still match,
even if you swap the files. A separate file with identical bytes still gets
its own choice. For **Compare with Original**, the
working document keeps its current reading and edits. Cancel at a preview to
keep the current review. If the file changes before confirmation, select it
again. If an edit cannot be represented when saving, save a UTF-8 copy.

Exit 0
means compared, including files with changes; 2 means invalid input/comparison
limit, 5 means IO failure, 130 means cancellation. HTML publication is atomic to
a new path. When both package and HTML are requested, compare checks both paths
and stages both files before publishing the package followed by the report.
An existing destination exits 5 and leaves both paths untouched. Colliding new
names exit 2, including names equivalent under canonical Unicode normalization and full case folding on all hosts (for example, `Straße` and `STRASSE`).
If another writer claims the HTML path during publication, compare exits 5 and
reports the path of the package it already published. CLI HTML is readable only by default. Add `--embed-package` to include both complete files. `--tolerance-ms`, `--ignore-tags`, `--ignore-line-breaks` and
`--include-unchanged` control comparison/reporting. Including unchanged cues in an identical-file report displays their rows alongside the zero-change summary. Whitespace-only differences
are ignored by default. Tolerance defaults to the original format's tick (1 ms
SRT/WebVTT, 10 ms ASS/SSA). Both endpoints must be within tolerance.

Choose **Changes → Comparison options → Use strict comparison** or pass
`vsf compare original.srt revised.srt --strict --json` to detect even a single
tick or extra space. The preset sets tolerance to zero and clears all three
ignore options. It compares parsed cue text, including tags and line breaks.
File encoding and line-ending conventions alone do not count as cue edits.
Matching can still pair shifted cues. Desktop controls show the effective
settings and can be adjusted individually afterward. Projects and review
packages save those settings. The CLI rejects combining `--strict` with
`--tolerance-ms`, `--ignore-tags` or `--ignore-line-breaks`.

Ignore Line Breaks compares physical newlines as spaces. On each ASS or SSA side,
it also treats native hard breaks (`\N`) and soft breaks (`\n`) as spaces outside
override and comment blocks. Escaped braces remain literal. With tags included,
override syntax, comments and `\h` remain in the compared text. Ignore Tags
compares visible reading text, where native breaks appear as newlines. With both
options enabled, those newlines compare as spaces. Literal backslashes in SRT
and WebVTT stay literal, including when the other side is ASS or SSA.

### Compare timing against scene cuts

Expand **Timing diagram** on a change with Enter or Space. Both subtitle
versions share the same scale. Each bar lists its endpoints, and the signed
deltas compare the earliest start and latest end of each group. To overlay
cuts without media, choose **Changes → Comparison options → Load scene
cuts…** and select a VisualSubSync `.scenechange` file. Replace or detach it
in the same place. A failed replacement leaves the previous cuts in place.

```sh
vsf compare original.srt revised.srt --scene-changes episode.scenechange --json --html timing.html
```

Use one timestamp per line, for example `00:00:01.100`. Hours have two to
four digits, minutes and seconds range from 00 to 59 and the fraction has
three digits. Use UTF-8 with or without a BOM or BOM-marked UTF-16LE/BE.
Surrounding whitespace and blank lines are ignored. Empty, invalid or
oversized inputs fail as a whole. Limits are 4 MiB and 100,000 nonblank
lines before sorting and removing duplicates.

Each diagram shows up to the first 32 cuts from the first start through the
last end, with a count when more are present. A cut at a cue's start is
inside. One at its end is outside. A cut between split parts can be outside
both versions. The text below the diagram states which version covers each cut.

Review cuts last for this comparison session. They leave accepted project
cuts, detection, repairs and undo alone. HTML includes displayed markers.
CLI JSON includes the complete sorted `scene_changes_ms` array when supplied.
Packages, embedded review data, projects and recovery omit review cuts.
Run the desktop comparison script below with `--scenes` to exercise this workflow.

### Check a translation against its source

Use **View → Translation Reference** to attach the source language. Use the
panel’s **Options** to replace or detach it or change the offset. Return to
**Changes** and toggle **Show translation reference** to hide or show the
read-only text without affecting the comparison or comment drafts.

A reference cue appears once per change if its time plus the signed offset
overlaps any revised cue in that change. Removals use original times. Touching
endpoints and gaps between split parts are excluded. Results follow reference
time and file order, with an explicit message for missing matches. Projects
retain both independent attachments.

HTML export excludes this context by default. Choose **Include matching
translation reference text** on each export to disclose the matching source
lines to readers. This never adds the reference to a review package, even when
embedded. Alignment stops with an error above 4 million candidate visits or
16 MiB of matched UTF-8 text including 64 bytes per line per page or export.

For a desktop regression check, use a desktop-test build with FFmpeg on PATH
and run `node tests/desktop/version-comparison.mjs --binary target/debug/visualsubforge --detection`.
This exercises short rewrites, both filters, Revert and Undo, strict options, scoped batch revert
and project reopen. Run the same command with `--legacy` in place of `--detection` for independent encoding choices, cancellation and project reopen. Use `--context` for dual attachments, HTML export and project reopen. See the [desktop prerequisites](../tests/desktop/README.md).

## Alignment and output

Cues sort by start, end and source position. Identical normalized text within
tolerance supplies greedy ordered anchors. Within each gap a second pass searches
eight positions either side of the expected index for equal normalized text and
duration. An offset anchor must be unique in both the original and revised
search windows. Two ordered, locally unique matches that agree within tolerance
establish an offset. Cuts, edits and repeated lines may intervene. The next
locally unique match can follow the established offset or propose a replacement.
Repeated lines are aligned with the surrounding timing evidence by the bounded
dynamic program.

Alignment is monotone in time. If a shift carries cues across earlier cues that
remain in place, crossing cues are represented by removals and additions.
Between anchors, dynamic programming
allows matched pairs, additions, removals, splits into two/three and merges of
two/three. Candidate intervals must overlap or be within
`CANDIDATE_WINDOW_MS = 10000`. The callable pure `pair_score` uses interval IoU
(`TIME_WEIGHT = 0.4`) and multiset token Dice similarity on minimal timed text (start, end, and the caller-supplied visible reading text) using the shared reading
projection (`TEXT_WEIGHT = 0.6`). This emphasizes language while distinguishing
simultaneous dialogue. `MIN_PAIR_SCORE = 0.25` excludes weak candidates.
Group steps require `GROUP_TEXT_THRESHOLD = 0.75` and 75% token containment for each part (tokens consumed once). The part intervals must cover at least half of the single cue. Groups earn the same matched-pair credit as one pair, with `GROUP_PENALTY = 0.1` per extra part.
Unmatched cues cost `GAP_COST = 0.65`. Among equally scoring paths at a
prefix boundary, prefer the one with less accumulated variation in the start
offset of successive matches. Fixed traversal order breaks remaining ties.
For Han, Hiragana, Katakana, Thai, Lao, Khmer and Myanmar text, pairing,
split/merge detection and highlighting compare individual characters with
their following combining marks. Korean and other spaced scripts retain the
existing word boundaries.

After scoring, a short rewrite can still pair inside a remaining unmatched gap.
Both actual endpoints must differ by less than 200 ms, the overlap must exceed
half the longer duration, and each cue must be the only start within 200 ms of
the opposite start. This final pass cannot displace an existing match or
change the discussion similarity threshold. Older comments on separate removal
and addition rows retain their one-sided snapshots in detached discussions
when there is no compatible row.

These constants are implementation policy, not user preferences.

Sparse dynamic programming uses prefix maxima and delayed group publication;
ordinary anchor-free files do not allocate a quadratic matrix. At a transition,
search around both the previous and incoming offsets. Each candidate uses one
signed offset for proximity, part coverage and the interval overlap in its score.
When both offsets pass all gates, the higher score wins. An exact boundary
supplies offset zero. At end of file the last confirmed offset still applies.
The search considers at most 16 candidate starts per original cue, split evenly
between distinct windows. The public pair scorer uses the supplied times directly
and emitted changes always retain their actual endpoints. Cooperative checkpoints
support cancellation.
The budget for two 10,000-cue documents with 5% edits is **2 seconds**, including
snapshots, metrics, alignment, keys and word diffs. Workers must enforce their
own generation/revision/context guards; the engine never owns accepted state.

Kinds are unchanged, text, timing, text-and-timing, added, removed, split, merged
and style. ASS/SSA dialogue Style and Name (actor) changes set the style flag,
including when the same cue also changes text or timing. Each original counts once toward the style total when any aligned part has a different assignment or actor. Dialogue style names ignore leading ASCII spaces and tabs and retain trailing whitespace.
Text/timing/total percentages divide affected original cues by original count;
empty-original percentages are zero. Added cues have their own count. Removed
and split/merged original cues count as text and timing changes. Style-only
changes count in total, separately from text. The desktop, CLI and HTML label these measures as a share of the original cues.

When there are additions, a second summary shows text, timing and total
changes **including additions**. Each numerator and its denominator increase
by the number of added cues. One unchanged cue plus one addition gives
0% of originals and 50% including additions. A new file with additions
and no originals gives 100% including additions. Both summaries cover the
entire comparison regardless of filters, paging or collapsed blocks.

Schema 2 keeps the original fields. When additions exist, the optional
`statistics.including_additions` object contains `denominator`, `text_cues`,
`timing_cues`, `changed_cues`, `text_percent`, `timing_percent` and
`total_percent`. Readers of older JSON can derive these from the original
counts and `added_cues`. With no additions, use the existing measures.

### Identifiers and readability

Changes and HTML show the identifier from each SRT file, including leading
zeroes and duplicate labels. The original and revised sides can have different
numbers. Only the working file’s cue identity and order determine whether its
imported labels still apply. A structural edit that would renumber the SRT on
save uses one-based positions until the original order is restored. Cues without
SRT labels also show positions. Numbering has no effect on matching, navigation,
discussion anchors or revert.

Each side lists the length of every line in order. A line is flagged when it
exceeds the active profile’s maximum characters per line. A line exactly at
that limit is allowed. Desktop HTML captures this limit at export. Standalone
CLI reports use the authoring default of 42. The [quality counting policy](subtitle-quality.md#metrics-and-source-evidence)
strips recognized tags and counts UTF-16 units. Each combining mark counts
separately. Line breaks add two units to the cue total and none to either line.

At 1500 ms, `1234567890123😀` counts as 15 units here and 14 code points in
Comparo². Reading speed uses the full cue duration less a 500 ms allowance.
For nonempty cues of 500 ms or less, the review shows insufficient reading
time. Bands use the exact duration and count before rounding for display.
For example, 15 units in 1501 ms can display as 15.0 while remaining below
the 15 threshold. These review values leave quality checks and repairs unchanged.

### Copying and display

In Changes, focus **Copy change** and press Enter or Space to copy a plain-text
quote of the accepted row. Expand a shift block to reach individual changes.
The quote lists the original and revised cues in order with identifiers,
millisecond timecodes and literal text, including tags and line breaks. An
absent side is shown as a dash. When both sides exist, In and Out are the
signed differences between the earliest starts and latest ends.

**Copy with discussion** includes posted messages and status events for this
occurrence. **Copy with reference** includes the visible matching translation
lines. These are separate actions. **Copy change** always excludes both, even
immediately after a contextual copy. Drafts are excluded from all three.
Clipboard failure leaves the selection and drafts in place.

Open **Review display** to switch between separate sides and **Inline changes**,
or toggle highlighting, identifiers, counts and speed. With highlighting off,
inline edits use `[−removed]` and `[+added]` so the two readings remain distinct.
The translation reference has its own visibility switch when attached. Wait for
**Display settings saved** before quitting. These personal choices persist
across restarts and leave comparison, review marks and subtitle history alone.
HTML opens with both sides visible. **Hide highlighting** removes diff styling
on screen and in print while retaining selectable text.

For the native clipboard and restart check on Linux, install `xclip` and use
a private display. The test replaces the clipboard on its display.

```sh
GDK_BACKEND=x11 xvfb-run -a -s "-screen 0 1280x800x24 -nolisten tcp" dbus-run-session -- node tests/desktop/version-comparison.mjs --binary target/debug/visualsubforge --detection --clipboard
```

### Rendering scope

A comparison can report **No cue changes** and still show **Rendering changed**
in Changes and the HTML report. The notice names the categories that differ:

| Format | Categories and fields |
| --- | --- |
| ASS/SSA | **style definitions** (`style_definitions`) compares named styles and their parsed fields. **Script Info** (`script_info`) covers PlayResX/Y, LayoutResX/Y, WrapStyle, ScaledBorderAndShadow and YCbCr Matrix. **cue layers** (`cue_layers`), **cue margins** (`cue_margins`) and **cue effects** (`cue_effects`) cover dialogue Layer (when present), MarginL/R/V and Effect. |
| WebVTT | **STYLE blocks** (`style_blocks`) and **REGION blocks** (`region_blocks`) compare their contents in order with normalized line endings. **cue layout** (`cue_layout`) covers line, position, size, align, vertical and region settings. Spacing and order between different setting names are ignored. |
| SRT | SRT has no separately compared rendering properties. |

Cue properties are compared between aligned counterparts, including each part of
a split or merge. Added and removed cues have no counterpart. Across formats the
notice reads “Rendering properties aren't compared across formats.” This also
applies between ASS and SSA.

The notice describes stored properties. It does not render frames or resolve
CSS, fonts or player defaults. Embedded fonts and graphics, other Script Info
keys, ASS comments and comment events, WebVTT NOTE blocks, cue identifiers and
unknown settings are outside its scope. Inline markup stays subject to the cue
text comparison options. A notice has no effect on cue counts, filters, change
keys or reverts.

JSON schema version 2 contains `options`, `statistics` and ordered `changes`
(including unchanged groups). The optional `rendering_notice` has kind `changed`
and a list of `categories`, or kind `across_formats`. An absent field means no
notice was recorded. Each change has `kind`, `original`, `revised`,
`words` and independent change flags. Sides carry source positions, cue IDs,
integer millisecond endpoints, complete text/reading text, style/actor and the
existing character/CPS/reading-speed metrics. New snapshots include
`line_lengths`, plus `srt_label` and `speed_band` when available. Older JSON
can omit all three. IDs and positions are navigation
hints; snapshots remain meaningful without them. A change `key` is lowercase
SHA-256 over the JSON tuple of kind and both sides' (start, end, text) tuples,
excluding IDs and positions. Identical content produces identical keys.

Word differences use Myers over words, whitespace, punctuation, line breaks and
whole tags. A 512-edit-distance search cap bounds pathological cue allocations;
above it complete removed/added text blocks retain all content. Ignored differences
can remain visible in an included unchanged row. Source text is never interpreted.

## Reports and discussion

HTML has inline CSS, no required script or external requests, escaped names/text,
a linked timeline overview, two-column word differences and before/after reading-speed bands by cue duration. Both sides use the quality rating for each cue’s own duration. Statistics uses an overlap-adjusted interval. Timing changes show the affected endpoints and nonzero deltas. Checkboxes control kinds, unchanged rows, open threads and discussion expansion. Print expands discussions and shift blocks. CLI dates use UTC unless you pass an offset in minutes with `--utc-offset`. Change element IDs derive from
keys. The writer accepts explicit trusted extension sections for the head, each
change element ID (including the occurrence suffix for duplicates) and the end, which carry escaped discussions and optional inert review data. See [review packages](review-packages.md).

In an offline report, select **Only text and timing together** to override
the kind switches and isolate combined edits. **Keep discussed rows** brings
back rows with comments across kinds, including resolved discussions. **Only
with open threads** still limits those results. Print expands the full change
list. Browsers without CSS `:has()` show the unfiltered list. Time ranges and
the local editing baseline stay in the desktop session. HTML exports cover
the whole comparison.

Unlike Comparo², VSF groups uniform retimes into collapsible blocks. The JSON `blocks` array gives half-open `first..end` indices into the complete ordered changes, signed `delta_ms` and the union timeline span `start_ms..end_ms`, and the revised span `revised_start_ms..revised_end_ms` shown in block labels. At least three consecutive timing-only rows must agree on the offset of both endpoints within tolerance. Other kinds, including unchanged cues, break a block. Statistics, anchors and keys stay per cue.

Compared with Comparo², VSF detects splits/merges, defines its own percentages,
accepts optional VisualSubSync scene cuts and supports file-based discussions. Source code
and wording from that service are not reused.

## Desktop review context

Revert, Revert Block and Revert Changes require the working file and original to have the same format. ASS and SSA are distinct. To revert across SRT, ASS or SSA, use **File → Export Subtitles…** to make a copy in the original’s format, open the copy, then choose **Compare with Original** again. WebVTT supports cross-format comparison only.

Review → Start Review writes a separate `<stem>.reviewed.<ext>` file from saved
content and opens Changes without changing the layout preset. Normal Save then
writes that copy. The copy must use an extension compatible with the source format. Save/Discard/Cancel protects unsaved work first. Compare with
Original attaches a file to the ordinary working document; Compare Files asks for
original then revised and works from an empty workspace. If the original has a
newer modification time, Swap/Keep/Cancel makes the direction explicit. Inspection rejects identical inputs, including hard links and symlinks, before asking to discard work.

The immutable original is separate from the translation reference; both may be
attached at once. Attach, options and End Review change context rather than
subtitle history. Original and copied-source paths are protected from Save As and
conversion output, including deleted paths. Checked marks last for the current review session.
The Changes tab pages at most 200 groups (100 by default). The cue/timeline projection includes all requested working cues (up to 200 IDs) and up to 200 removed groups in the visible time range. Revert uses aligned source positions to put removed cues back in file order, including simultaneous dialogue.

Comparison captures run on one worker with no queue, a cooperative ten-second
deadline and generation/revision/review-epoch checks. The frontend debounces
accepted changes for 250 ms and polls only its current request. Media is not part
of comparison identity. Closing/opening media does not invalidate comparison.

Project version 4 adds a `review` struct containing independent reference identity,
provenance and comparison options. Older projects retain the minimum version
needed for their contents. Missing/changed originals are resolved before current
work is discarded: choose the expected file or end the review. Recovery version 7
retains original bytes as well, independently of translation; the JSON envelope
is 528 MiB including the version 8 thread budget and metadata. Version 5 projects and version 8 recovery preserve posted discussion and draft/export state. Ordinary subtitle files contain neither relationship.

## Reviewing in context

Use a quick filter to replace the current selection. **Text** and **Timing**
each include combined edits. **Text and timing** isolates those edits. In
**Combine filters**, check any combination of kinds to see their union. Leave
all kinds unchecked to see every change.

Choose **Select range on graph** and activate two buckets in either order
by click or keyboard. Both buckets are included. Alternatively enter **From**
and **Until** as HH:MM:SS.mmm and choose **Apply range**. Either end can be
blank. A change qualifies if any revised cue overlaps the interval. Removals
use their original times. A cue ending at From or starting at Until is outside.
**Clear range** keeps the other options. **Reset filters** restores All.

**Keep discussed rows** includes attached discussions, even after resolution.
**Keep local edits** compares working cues by ID against the working copy at
attachment or review start, or the first comparison after reopening. New or
modified surviving cues count. Pre-existing revisions, deleted cues and edits
undone back to that baseline do not. Both options respect the time range.
The baseline stays in memory and resets with a new review or a successful
reopen of the working file with another encoding. Correcting the reading
alone does not mark cues as local edits. Detached threads
remain accessible in All and the thread views.

Combined filters show individual timing block members. Paging and F6 follow
that same list, including rows marked **Context only**. The batch button counts
and restores only matching changes across all pages. Context rows and block
members outside the range stay untouched. Undo restores the batch in one step.


The cue list has All cues, Changed only and With threads filters. Original is a
movable, resizable column while a review is attached. A removal marks the next
surviving cue. Its tooltip previews the first removal. The table shows up to three removal checkboxes per row. Select the successor and use First, Previous, Next or Last in the editor to check or revert any individual removal. Trailing removals remain available in Changes. Checked marks
track individual change occurrences. Changing or removing a checked change
clears its mark. Export shows unchecked changes and can take you to the first
one. Marks stay outside subtitle Undo, projects and review packages.
F6 / Shift+F6 navigate changes in the active filter. Selecting a row selects its
revised cue(s), frames the time range and shows the original text/timing line.
Removed rows navigate by their original time. Without media, numeric timing
and all document operations remain available; frame tolerance and waveform
originals require media. Opening media does not restart comparison.

Cue markers and the editor diff use bounded current-revision projections. Original
waveform blocks are read-only, visually distinct, and controlled by Show Original
Timing. Revert replaces the affected group with the original text, times and
metadata; Revert Changes applies the active filter as one ordinary Undo step.
Existing IDs are reused where possible, new cues use the document's monotonic ID
allocator, and validation precedes publication. Identical duplicate content keys
use a source-position hint within the guarded capture for precise single revert.
Reattaching the same canonical original with identical bytes keeps discussion, options, and export history. Replacing the original or ending a review with pending review changes, discussion or package state offers Save project, Discard changes and Cancel. End Review removes the reference, threads and package round/export state from the working session. Subtitle edits and Undo history survive. **Save** keeps edited subtitles and project context together.
Using **Save Subtitles As…** without a project offers to create one once per
review because subtitle files cannot retain the original relationship.

The HTML report includes signed timing, character-count and reading-rate deltas.
Duplicate content keys have deterministic occurrence suffixes in HTML element
IDs. Reports publish to new paths without replacing existing files. Very long
word diffs fall back to complete removed/added blocks, without losing text.

In All and Timing, a collapsed shift block occupies one page row and one navigation stop. Expand it to navigate its cues individually. Selecting the block frames its complete span. Revert Block restores its cues in one Undo step. Text and Timing filters include only matching one-to-one changes (both include text-and-timing); their batch actions restore those entire changes. Markers, editor diffs and ghosts always refer to individual changes.

Next and Previous Change follow each removed cue in comparison order, including identical repeated removals. Selecting a removal keeps the working cue selection while the active comparison row moves. A refreshed comparison retires the old removal position.
