# Compare a VSS pack on the same subtitles

The [original probe](../vss-contract/README.md) remains unchanged. This directory
contains original dialogue, styled ASS and a width probe under the repository
license. Keep acquired scripts, installers, binaries and private packs outside
the checkout.

## Offline controls

Run from the repository root with Python 3.11 or newer.

```sh
cargo build --locked -p vsf-cli
python scripts/vss-reference.py check target/debug/vsf
```

This uses the real CLI and helper. `historical-fix.json` transcribes the
[documented Windows save](../../../../docs/plugin-api.md#historical-vss-comparison--2026-10-18)
as decoded cue text and exact millisecond endpoints. The check compares all
three VSF proposals with those observations. `vsf-controls.json` freezes
**VSF** findings, including the intentional numeric zero selection count,
callback order, scene and neighbor context, and raw widths. Negative controls
require a one-millisecond change and a change of selected word to fail at
`changes.1.endMs` and `changes.1.text` respectively.

## Public pack

Use an external working copy at
[4a1a08de](https://github.com/hiddenspirit/vss-plugins/tree/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf).
Disable Git newline conversion for that clone. Set `PACK` to its `jsplugin`
directory. The command checks every JavaScript path and file byte against
the pinned inventory, creates temporary manifests, and runs each case twice
in separate helpers. Choose a new output file for every capture.

```sh
python scripts/vss-reference.py capture target/debug/vsf "$PACK" vsf.json --selected
python scripts/vss-reference.py compare observations/windows.json vsf.json --case neighbor
python scripts/vss-reference.py compare observations/windows.json vsf.json
```

Use `--selected` to include [text selection](https://github.com/golgeek/visualsubforge/issues/351).
Compare two VSF captures using the same command
to check for regressions. A complete comparison checks every case and the
context. A named comparison checks only the requested cases and fails if a case
is missing. Array order, tags, whitespace and times are exact. Only the two
literal opening VSF notices about estimated widths and unsupported split
dispatch are removed from script logs. The repeat detects nondeterminism across
fresh helpers. Repeated actions in a long-lived Windows process need a separate
observation.

## Windows session

1. Use a disposable, offline Windows account with a trusted, separately
   obtained VisualSubSync installation. Place a clean copy of the pinned pack
   at `jsplugin` beside the executable. Before adding probes run
   `python scripts/vss-reference.py prepare C:\VSS\VisualSubSync.exe observations`.
   This verifies the script inventory and creates UTF-16LE BOM copies with
   CRLF and an empty `observations/windows.json`. It records the executable
   and adjacent DLL hashes. Add the build, hash any additional loaded plugin
   DLLs and record the actual DPI and font substitution. The
   [source](https://github.com/hiddenspirit/visualsubsync/tree/8a04347e42606c5e2c709308e22b1dceeda8f833)
   alone cannot identify a binary.
2. Open fresh working copies of each file. Confirm decoded text, including
   the two spaces on dialogue cue 2 and literal ASS escapes. Run
   `python scripts/vss-reference.py media clip` with FFmpeg for a 24-second
   25 fps video and VSS scene file. Keep `quai.scenechange` beside `quai.avi`. Set the exact playhead, thresholds,
   visible cuts and offsets in [context.json](context.json). Verify their
   effective values in the host. Record differences before interpreting results.
3. Populate `cases` from independent observations. Start with
   `check.overlapping` on all of `dialogue.srt`, selecting cue 1. Run
   `neighbor` with ParamMode 3. Record the finding on cue 1 and any timing
   change to cue 2. Next highlight **attends** on cue 1 (UTF-16 offsets
   [5,12)) for `selected.ToggleCase` and `selected.MaskText`. Use a caret at 5
   for `selected.SplitAtCursor` and 17 for `selected.atEnd` (intentional no-op).
   Reset the source before each run. Undo each edit once and inspect the cue
   contents, times and selection. Repeat in the same process, then after a
   restart, saving each observation separately.
4. For each additional rule use `check.<filename without .js>` and
   `fix.<name>` for Fix All at default settings. Record ordered findings as
   `[[cue, message], ...]`, script `logs` as ordered strings and `changes`
   as a map from one-based position to the complete resulting
   `{"startMs": 1000, "endMs": 1820, "text": "..."}`. Normalize decoded
   CRLF to LF. Include every changed neighbor. Use empty arrays and maps
   for measured no-ops. Keep unavailable APIs, unexpected no-ops and missing
   observations separate in the session notes. Repeat each checker and
   fixer with `clean.srt`, naming the cases `clean.check.<name>` and
   `clean.fix.<name>`. These are intentional no-ops in VSF. Every checker
   reports at least one finding on `dialogue.srt`, and every fixer proposes
   at least one edit there.
5. Record script-registered action ID to caption maps under `actions` (cues
   2 and 3) and `editorActions` (highlighted word). Exclude VSF's four
   built-in hook captions. Record `selection`, `editor` and
   `styled` (ASS cue 2) with the same findings, changes and logs, plus
   `status` and ordered `columns` pairs. Split text at cursor is covered
   in step 3. Run the other actions by ID on cue 4,
   except Remove line breaks, Toggle dialogue and the timed split
   hook on cue 3. For the latter, pause at 3200 ms and record the two new
   parts at positions 3 and 4, including any gap around the cut. Repeat
   with the positioned, italic dialogue in `split.ass` (`split.styled`).
   Compare both positions and tag placement. Include the
   modification and boundary hooks on cue 4. Record status and columns
   for `OnSubtitleModification`. Preserve log-only output such as Quick
   stats. Test the two resync passes separately on the original input.
   Then run the two passes together as described below.
6. In a separate copy of the host, use the original probe with `styled.ass`
   and selection 2,3 for `callbackOrder`. Use [width.js](width/width.js)
   on `width.srt` for `rawWidths`. Both values are ordered arrays of
   `[cue, message]` from Check Errors. Revert to the unmodified pack for
   `pixels.1` through `pixels.11` (select one cue at a time, same shape as
   `selection`). Run `line.js` in modes 2 and 3 with Arial and VSF Absent Font,
   each 18 pt bold. Record `width.<mode>.<family>` as a fix case.

### Spirit’s two-pass Resync

Open `resync.srt` with `quai.avi` and its sidecar. Select cue 1. Run
`JSAction_Resync1`, save a fresh SRT and record the log and all six changes
as `resync.marked`. Reopen that saved file with `destination.avi` and
`destination.scenechange` from the same media command. The fourth cut
moves 440 ms later and all others move 400 ms later. Keep both offsets at
130 ms. Select cue 1, run `JSAction_Resync2` and record `resync.finished`.
Save, reopen and compare decoded dialogue and millisecond endpoints again.
Check Undo and Redo before closing each pass.

The VSF capture runs both actions twice through preview and apply, checks
the digests and compares the saved files with [marked](resync-marked.srt)
and [finished](resync-finished.srt) plus the final SRT separator.

The [Windows 11 report](https://github.com/golgeek/visualsubforge/issues/397#issuecomment-7753690652)
for [VisualSubSync 1.0.2016.1204](../vss-contract/README.md) matched both
saves after removing the VSS UTF-8 BOM and converting CRLF to LF. Pass 1
logged a minimum-blank warning. Pass 2 reopened the marked save, reported
a 0.4 s delay and removed the markers. Undo restored each input and Redo
reproduced the saved bytes. Reopening preserved the final six cues.

### Sibling column probe

Create `column_speed.js` before `column_rating.js` beside a general script
that calls `LoadScript("column_*.js")`. Have each module contribute its
title and the first letter of that title followed by the cue index.
The same Windows session loaded Rating before Speed. Grid paint callbacks
returned R1/S1 through R6/S6 in that order. The offscreen screenshot was
blank. With both files removed, execution continued with no extra columns.
VSS enumerates the directory, so the observed order can depend on the
filesystem. VSF sorts captured siblings by filename.

## Evidence and limits

Two differences are predictable from source. Check these independently in
the Windows application. The comparison retains both differences.

- [VSS registers the selection methods unconditionally](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/JavaScriptPluginUnit.pas#L1837-L1838).
  In VSF, `JSAction_SplitAtCursor` appears in `editorActions` only.
- [VSS expands ASS hard breaks on load](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/main.pas#L2317).
  VSF preserves literal `\N` in `callbackOrder` and expands it for timed splits.

| Pack / feature | Scope |
| --- | --- |
| Original three-cue probe | Verified saved text and timing. Empty-selection count differs on the historical build. |
| Public 4a1a08de rules | [VSF on Windows, macOS and Linux](https://github.com/golgeek/visualsubforge/actions/runs/49265795119) agreed on 15 checkers and 12 fixers. Original VSS checker and fixer behavior for this pack remains unverified ([#360](https://github.com/golgeek/visualsubforge/issues/360)). |
| General script | Manual status, columns, actions and hooks can be compared. Beyond the two probes above, selection, state, callback order and Undo in the original host remain unverified ([#351](https://github.com/golgeek/visualsubforge/issues/351), [#352](https://github.com/golgeek/visualsubforge/issues/352), [#353](https://github.com/golgeek/visualsubforge/issues/353), [#354](https://github.com/golgeek/visualsubforge/issues/354)). Timed split is exercised when registered and still needs Windows comparison ([#355](https://github.com/golgeek/visualsubforge/issues/355)). |
| Widths | Approximate. [pack-widths.json](pack-widths.json) records the VSF decisions and exact proposed line breaks verified on all three platforms. Windows VSS results remain unverified ([#356](https://github.com/golgeek/visualsubforge/issues/356)). |
| Other or private packs | Untested. |

### Widths and line breaks

The [independent GDI probe](https://github.com/golgeek/visualsubforge/actions/runs/49260633220/job/151553418915)
on Windows Server 2022 reported 96 DPI, Arial Bold at 18 pt and Arial
substitution for the missing face. The sum of isolated advances matched
`GetTextExtentPoint32W` for all 15 lines. GDI reported missing glyphs
in the selected face for the Japanese text. Linked fonts affect the result.

Run `python scripts/vss-gdi.py` on Windows to inspect actual widths, effective
faces, DPI and substitutions. Use `--profile` on a 96 DPI device with
Arial installed. It prints the measured
advances grouped by width for comparison with
[VSF’s fixed profile](../../../../crates/vsf-application/src/plugins/arial-18-bold.json).
The probe measures original inputs via GDI. No font files or plugin tables
are included. The profile covers Windows-1250 through 1258, common punctuation
and kana. VSF estimates Han characters at one em. This portable approximation
uses the same fallback face for every family requested at 18 pt bold.
It ignores contextual shaping, kerning and display scaling.

| Cue | Windows GDI maximum | Previous Linux VSF pack | Updated Linux VSF pack |
| --- | ---: | ---: | ---: |
| 1 (calibration) | 465 | 465 | 465 |
| 2 | 181 | 181 | 181 |
| 3 | 161 | 161 | 161 |
| 4 (Japanese and French) | 438 | 497 | 438 |
| 5 | 428 | 428 | 428 |
| 6–8 | 453 / 454 / 455 | 453 / 454 / 455 | 453 / 454 / 455 |
| 9–11 | 499 / 500 / 501 | 499 / 500 / 501 | 499 / 500 / 501 |

The calibration phrase now measures 465 instead of 475 raw pixels, so
the public pack uses the helper directly. Pixel mode flags 1, 8 and 11
with both requested faces. It no longer inserts a break on cue 4 or adds
warnings for 6, 7, 9 and 10 with the absent face. Combined mode still
flags long character counts. See [the exact edits](pack-widths.json).
Only execution in the actual Windows VSS host can verify its plugin decisions.

The Linux helper separates both speakers at the hard break in
`split.ass`. The pinned pack keeps both positions but moves the opening
italic tag after “Tu” on the first cue and leaves the closing tag on the
second. Its [tag postprocessing](https://github.com/hiddenspirit/vss-plugins/blob/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/jsplugin/common/difflib.js#L518-L523)
can move adjacent tags. Both rows flag formatting loss. Record the Windows
result independently and compare both raw texts before accepting.

The **Public VSS pack on VSF** workflow performs the external pack check in
optimized VSF builds on Windows, macOS and Linux. It compares all three
captures, including findings, pixel decisions and exact edits, and retains
the JSON for 14 days. The pack itself stays outside the artifacts. The
ordinary **Checks** workflow uses only offline probes. A matching Windows
VSF capture does not establish a match with the historical VSS application.
