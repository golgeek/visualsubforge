# Tag-aware text tools

## Format selection

From VSF 0.4.0, select part of an ASS or SSA cue and choose **Format
selection**. Choose complete characters in either the source or visible text.
Set one font, size or color, or ASS opacity. The other view follows the range.
Apply restores the surrounding property after the span and leaves the shared
style alone. Mixed values, local overrides and style resets can affect the
result. Check it in playback. Use source editing for protected effects,
drawings and ambiguous commands. For basic SRT use bold, italic and underline.

## Color one line

Place the cursor on a line in **Subtitle text** or select part of that line.
Choose **Line color** and pick white, yellow, cyan, green, magenta, red or
blue. The whole line changes, not just the selection. Choosing another color
replaces the first one. Pending typing is committed first, so **Undo** can
remove the color without undoing that typing. Save as usual.

- In ASS and SSA, `\N` starts a new line. A typed line break becomes `\N`
  when the edit is accepted. `\n` only starts a line when the active wrap
  mode is 2 (`WrapStyle: 2` or `\q2`). Automatic wrapping to fit the screen
  does not create another editable line.
- In plain SRT, check **Use extended SRT** before choosing a color. The box
  starts checked on cues with recognized tags. In an imported STL working copy,
  line color is available directly. The tags are
  saved in the cue, and some players show or ignore them. Physical line
  breaks separate lines. An existing complete override also enables ASS
  escapes in that cue. If adding a tag would reinterpret literal text such
  as `C:\New`, the edit is refused. WebVTT has no **Line color** control.

The command writes a primary color such as `{\1c&H00FFFF&}` for yellow. It
restores the previous color or uses `{\1c}` for the active style, without
changing the shared style or other lines. In ASS and SSA, uppercase `\1C`
and `\C` are preserved but do not count as primary color changes. Use source
editing for conflicting colors, resets inside the line, drawings or timed
effects. For a smaller span in ASS or SSA, use **Format selection** instead.

## Find a recurring word

Press Ctrl/Cmd+F to open **Find** above the cue list. The query is selected
so you can type a new one. Press Enter or Shift+Enter in the query to step
forward or back. Search wraps in document order, including repeated matches
in the same cue. Stepping pauses cue following and keeps playback in place.
Escape in Find closes the bar and restores focus. In a short list the bar
temporarily replaces list controls. If a custom layout hides the entire list,
Ctrl/Cmd+F opens the Find query in Text Tools.

Click **Next match** or **Previous match** to select the source text in the
editor for correction. The bar stays open. Use the arrows again to continue,
or press Ctrl/Cmd+F to return to the query. A step waits for the current cue
to commit. A rejected edit keeps its draft and stops navigation. Correct the
fields or use **Discard draft**. When the source changes, Find uses fresh
results from the caret. Selecting another cue resumes at that cue.

**Replace…** carries the query and **Match case** into Text Tools for review.
Ctrl/Cmd+Shift+F opens replacement review directly. Cmd+H keeps its ordinary
Mac behavior.

## Review replacements and repairs

Choose **Edit → Text Tools…** for a paged preview of Find, Find and replace,
Join lines or Reflow lines. Resolve an unapplied cue draft with Apply, Discard
or Cancel before creating a preview. **Go to match** closes this dialog,
selects its cue and highlights the original Unicode source range.

Find is literal, across individual cues in document order, with optional case
sensitivity. Case-insensitive search uses Unicode simple case folding. It does
not normalize composed/decomposed characters or equate `ß` with `ss`. Regex and
cross-cue matches are not supported. Replacement is literal too: `$1` has no
special meaning. An empty replacement deletes a safe match. Queries/replacements
are limited to 4096 UTF-8 bytes; replacement excludes markup delimiters
`< > { }`, backslashes, carriage returns and NUL. Edit tags directly when needed.

For SRT, balanced `<b>`, `<i>` and `<u>` and complete ASS/SSA override blocks are protected
source tokens. A cue containing a complete override uses the same ASS text
escapes as native preview. Search maps breaks/nonbreaking spaces to readable
characters, but replacements crossing tags or escapes are skipped with a reason.
Unknown overrides, karaoke, drawings, transforms, unsupported HTML and malformed
formatting need manual review. Plain SRT backslashes remain literal. A final
token comparison also rejects replacements that would accidentally form markup.
This source mapping is separate from the historical quality-counting policy.
Full ASS/SSA documents always interpret escapes, protect brace comments and treat
HTML-looking text literally. Replacement also excludes new line breaks there;
use the cue editor or Join/Reflow to change breaks explicitly.

The preview shows exact original/proposed source, match counts, skipped reasons,
the effective profile and whole-plan quality finding totals. **Replace this
match** accepts one safe occurrence. **Accept Replace All** accepts all safe
replacements across all pages. The preview skips cues whose replacements would create invalid format payloads, such as an empty line in WebVTT. If delivery of an acceptance reply fails, Text Tools refreshes the accepted document and retains any unapplied cue draft. A failed read offers **Refresh accepted subtitles** before another operation. **Accept text repairs** accepts all safe line
changes. Each acceptance creates one Undo step. Saving is separate; recovery
and resynchronization Save As protections remain in force.

## Concurrent cue edits

Cue edits now commit on pause, ordinary blur, navigation or a cue command.
A stale-version refusal or unknown outcome refreshes accepted state once and
retains current fields without replay. A failed refresh requires a read-only retry
and review before another mutation. Escape commits valid fields and focuses
the waveform. **Discard draft** restores confirmed fields. A missing or
replaced target retains text without attaching it to another cue.
See [cue editing](cue-editor.md) for IME, modal focus, history and retry behavior.

## Formatting and line repairs

Select a span in the cue text editor, then use **Bold**, **Italic**, **Underline**
or Ctrl/Cmd+B/I/U. The shortcut wraps plain selected source with the matching
HTML style in SRT; selecting exactly the text inside that wrapper toggles it off. It
first commits pending fields, then accepts the formatted text as a separate
history step and restores its selection. Empty selections, partial Unicode characters,
tag/escape boundaries and conflicting existing same-style markup are rejected
with an explanation. ASS/SSA overrides remain byte-for-byte intact; a style
already controlled by ASS needs manual tag editing.
For full ASS/SSA, shortcuts insert override spans and restore the assigned style's
base value. Existing property controls or style resets require manual editing,
except toggling an exact generated span. Rust validates the document/cue version
and resolves the accepted style after pending fields are committed.

Join lines replaces safe physical line breaks/space runs with single spaces only
when the result fits the profile's preferred single-line and maximum width.
Reflow prefers one line within that preference, otherwise a balanced two-line
split where possible, then greedy wrapping up to the allowed number of lines.
SRT uses UTF-16 source counts under the active quality profile and verifies the
resulting stored source against its enabled line limits. Full ASS/SSA wrapping
uses visible UTF-16 lengths and emits `\N`; before/after quality reports retain
their named historical source-counting policy. These tools never split words,
nonbreaking spaces or Unicode characters. There is no linguistic or pixel-width
claim. Previewed text may still have other quality findings.

Dialogue/list markers, positioned/animated text, SRT cues with ASS text escapes, blank lines,
tabs, leading/trailing whitespace and breaks crossing formatting boundaries are
conservative skips. A long unbreakable word or text that cannot fit the enabled
line limits is also skipped. Tags are never stripped to construct replacement
text. Full ASS/SSA can explicitly change hard/soft break whitespace while retaining
every other tag/escape and event metadata; nonempty event effects remain manual
skips. See the [ASS/SSA workflow validation and limits](ass-ssa-documents.md).

## Ownership, limits and validation

`vsf-application::text` owns pure token mapping, literal search, formatting and
immutable proposals. `subtitle-core::Edit::TextBatch` validates a complete ordered
set of cue texts without allowing timing/identity changes. The existing history
and application size validator publish the whole operation or restore its prior
state, including saved-state identity and redo. A proposal additionally checks
its full source baseline before creating the edit.

The desktop document owner admits one text worker, with no pending queue and a
10-second cooperative deadline. It captures a document/source-format/profile under the mutex,
computes outside it, and guards generation, revision and profile epoch during
publication/acceptance. Accepted edits/history/profile changes invalidate old
results. Shutdown cancels and joins outside the document mutex. Quality and gap
workers remain separately bounded, so at most three such workers can coexist.
All handlers dispatch blocking work away from the UI thread.

The frontend owns dialog inputs, selection, drafts and response ordering. An
input change disables acceptance immediately; late replies cannot revive a
disposed or obsolete preview. Closing during admission cancels its eventual ID.
During acceptance the dialog stays protected until `DocumentSession` reconciles
the Rust snapshot. Accepted changes invalidate the checker and request a fresh
quality check when its view is enabled.

Documents retain the 16 MiB persistence limit. Individual cues above 64 KiB are
visibly skipped by text tools; replacement expansion cannot exceed that cue
limit. Search fails above 100,000 matches rather than applying a partial result.
Review pages contain at most 200 cues/matches; the UI requests 100 at a time.
Formatting selections are bounded and validated before processing.

Run pinned checks from CONTRIBUTING, plus:

```sh
cargo test --locked -p subtitle-core -p vsf-application
cargo test --locked -p visualsubforge document::texts
npm run test:browser -- --grep 'workflow: text-editing|find.spec.ts'
cargo build --locked --release -p vsf-application --example text-benchmark
python3 scripts/text-benchmark.py
npm run build:desktop-test
npm run test:desktop -- --performance
```

The predeclared 10,000-cue/~1 MiB release budget is p95 <500 ms over 20 warm
runs per operation and <96 MiB additional sampled process RSS. On the development
Mac, the final 940,000-byte fixture passes: Find 16.600 ms, Replace 38.144 ms,
Join 24.974 ms and Reflow 26.183 ms p95; additional RSS 30,883,840 bytes. All
three transforming workloads change 10,000 cues. RSS uses sampled `ps`, not
exhaustive allocation accounting. Receipt: ignored
`tests/fixtures/generated/text-editing/benchmark-final.json`.

Desktop interaction/cancellation/invalidation have a separately declared
one-second budget. The real Mac debug application passes with 10,000 cues:
849 ms whole preview, 114 ms atomic acceptance, 2 ms p95 paged IPC, 1 ms draft
interaction, 4 ms cancellation and 14 ms accepted-edit invalidation. The run
checks 100 visible review rows, acceptance from a later page, complete Undo,
single-match replacement, join/reflow, formatting drafts, failed saves, restart,
recovery and normal shutdown. Retained receipt/screenshots are under
`tests/fixtures/generated/text-editing/desktop-final/` (original run
`test-results/desktop-KrVREy`). The release and desktop fixtures/builds differ;
their durations measure different operations.

Final pinned checks pass: 218 Rust tests (including exact BOM/CRLF batch
save/reopen and active-worker shutdown), 39 frontend unit tests, 40 browser
workflows, strict Clippy/lint/type/format/IPC-drift checks and native-media
compilation. Logs are in the ignored `text-editing/` evidence directory:
`workspace-final.log`, `clippy-final.log`, `frontend-unit-v1.log`,
`browser-v2.log`, `ipc-final.log`, `native-compile-v1.log`, `desktop-v2.log`.
Generated browser/WebDriver input is not physical keyboard, native-dialog, GPU
or audio acceptance. Windows/Linux installation/device gates remain open.

## Historical status receipt: Text editing milestone complete (2026-10-17)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Text editing milestone complete (2026-10-17):** literal Unicode Find/Replace
maps matches back to original source; supported tags/escapes stay protected and
ambiguous replacements explain why they are skipped. Single-match and Replace
All acceptance use one atomic Rust history operation. Formatting shortcuts update
selected draft text; explicit Apply accepts it. Conservative line joining/reflow
uses the active profile, previews exact changes and leaves positioned text,
dialogue, karaoke and other ambiguous cases for manual review. Document/profile
guards, bounded cancellation, failed-save preservation and quality invalidation
are tested. Full ASS/SSA files/styles remain separate.

Final validation passes 218 Rust tests, 39 frontend unit tests, all 40 browser
workflows, strict Clippy/lint/type/format/IPC checks and native-media compilation.
The actual Mac application passes protected navigation, exact tag preservation,
single/all acceptance, line repairs, formatting, Undo/Redo, failed saves, restart,
recovery and normal shutdown. With 10,000 cues, text preview takes 849 ms,
acceptance 114 ms, cancellation 4 ms and edit invalidation 14 ms. Release proposal
p95 is 16.600–38.144 ms across four workloads, with 30,883,840 additional sampled
RSS bytes; declared CPU/RSS/interaction budgets pass. See the
[text tool contract and receipts](text-editing.md). New Windows/Linux text UI
execution, installations and physical GPU/audio acceptance remain unverified.

### Selecting complete characters

Formatting checks the selection in the displayed text as well as the source.
Select the entire character, including a combining accent or joined emoji,
even when a tag separates its parts. A partial selection is rejected before
any tags are inserted. Switch to source editing to change the tags themselves.
