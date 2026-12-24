# Cue editing

## Cue tools

**Preview in development and 0.3.2 beta builds.**

The editor’s **Tools** list groups placement and export for SRT, ASS and SSA.
ASS also offers sequence import, motion and lyrics. For a single styled word,
select the text and choose [Format selection](text-editing.md#format-selection).
See the [station example](episode-release.md) for all three outputs.

## Time lyrics

Choose **Tools → Time lyrics** for a plain ASS cue or separate `\k` and
`\kf` segments. Split at the cursor or join adjacent segments. Keep a blank
segment for a rest. Divide Japanese text manually and time romanization and
translation on their own cues. Check the duration in centiseconds. Use
**Loop phrase**, tap **T** outside text fields, then drag or nudge a boundary.
When audio analysis is ready the ruler shows this phrase’s waveform.
The orange handle sets the selected segment’s end. The other markers show
boundaries and the listening position. Without audio, the same time ruler
and arrow keys work. **Sweep** changes the highlight. The local sample
estimates playback.

Apply records a single edit. A timing lock protects existing segment durations.
Review gaps or overruns after changing cue length. Composite commands and
other effects stay in source. SRT releases keep words without the timing tags.

## Commit a draft

Text, style and exact time fields commit after a 700 ms typing pause, ordinary
blur, moving to another cue or a cue command. Split/Merge/Delete commit pending
fields first. IME composition holds commits until completion. Saving the subtitle
file remains a separate action; “Unsaved changes” means accepted edits have not
been saved to disk.

You can keep typing or change an endpoint while a blur commit is pending. The
editor keeps those fields and commits them after the typing pause. Commands
such as Close Media wait for the pending edit before changing the workspace.

If the working document or its unsaved context changes while **Open Subtitles**
reads another file, VSF keeps the current work and asks you to open the file again.

Press **Escape** in the text, Start, End or Style field to commit the cue and return
to the waveform. You can press it immediately after typing. If the pause already
committed the edit, Escape returns to the waveform without adding another Undo step.

To drop an uncommitted edit, click **Discard draft** beside Redo. From the keyboard,
press Ctrl/Cmd+K and choose **Discard Uncommitted Edit**. Both restore the last
confirmed cue. Once the edit has been recorded, use **Undo**.

If the edit fails, Escape keeps focus in the field and shows the reason beside
**Retry edit**. Correct the fields and press Escape again, or discard the draft.
If VSF cannot confirm the outcome, Retry first refreshes the cue and asks you
to review it before applying again. If the target was removed or replaced,
retained text remains available to copy without attaching to a new cue.

## Create the first cue

Open a video and drag across the waveform to mark an interval. The empty cue list shows the planned start and end on the subtitle format’s time grid. Choose **Create cue from range** to start typing. With no range, **Create cue at playhead** uses two seconds from the settled playback position. During a seek you can still create a cue from a marked range. An empty subtitle file without media starts at zero.

When you open a video alone, look in the empty cue list for a matching SRT, ASS, SSA or VTT in the same folder. For example, `Episode 01.mkv` matches `Episode 01.srt` and `Episode 01.fr.srt`. If several files match, choose one and click **Open**. **Dismiss** keeps just the video. Opening from a file manager or dropping a video works the same way. When the cue list is hidden, the offer appears in the footer.

The search accepts a two- or three-letter language suffix with optional script and region, such as `.fr`, `.eng`, `.pt-BR` or `.zh-Hant-TW`. VSF skips links and subfolders. For a folder with more than 65,536 entries or 32 matches, use **Open subtitles…**. Projects, explicit pairs, pending recovery and open subtitles keep their usual workflows.

**Open subtitles…** loads a file alongside the video. **Choose track…** opens the [embedded subtitle chooser](subtitle-extraction.md#desktop-workflow) when a text track is available. If you opened subtitles first, use **Open media…** in the video preview or waveform header. For a missing [project video](projects.md), reopen the project to relink it.

For live timing, turn on **Timing** and play the video. With the default shortcuts and focus on the waveform or a cue row, hold Space for at least 400 ms during playback. Release it to create a cue and stay on the waveform for the next one. A shorter tap pauses playback. In the text editor, Space still types a space.

## Waveform and list interaction

Click the waveform to place the edit cursor and clear the marked range. An active interval loop keeps its editable range when you click. Snap can align the point to a cue edge or cut. Hold Alt/Option for an unsnapped point. A stopped click previews the frame containing the snapped edit cursor on the bundled player. A click during playback or a paused run preserves the run and its resume position. Click the pressed **Clear loop** button to release looping. The Loop menu command and its shortcut restart the loop.

Double-click a cue body to mark its interval, reveal the row and focus its text at the current zoom. A single list click loads the row for editing. When playback follows a cue outside a selected group, an outline and the accessible description “Editing cue” identify the target of single-cue edits. Following into a gap clears a single selection and retains a group. A list double-click also frames its interval using the saved zoom setting. A right-click or macOS Control-click captures the pointer millisecond and preserves the range for the menu. A keyboard waveform menu captures the edit cursor. **Split at Cursor** rounds that captured time to the subtitle format’s grid. **Split at Playhead** rounds the settled playback position.

Double-click a cue's end to **Fit Cue End to Reading Speed**. The same command is available in the cue context menu and Commands. It shortens or extends the end toward RS 20, keeping the start and neighbors fixed. It uses the format's time step, the next cue's gap, shot buffers, the media end, and the active quality profile. If a shortening cannot both improve RS and meet the gap, it can still improve both RS and the existing gap without leaving an overlap. An extension stops before the next known cut even with the markers hidden. The footer reports the achieved RS and any limit. A provisional result from incomplete scene evidence shows an outline and awaits **Apply cue end**. Cancel, Escape, or changed scene or profile evidence dismisses it. An accepted change takes one Undo step. Timed effects and ambiguous overlap groups need manual timing.

An optional [VSS timing gesture](plugin-desktop.md#choose-a-timing-gesture) replaces the corresponding double-click or **Split at Playhead** with a preview for the selected cue. The explicit **Fit Cue End to Reading Speed** command continues to use VSF timing.

Dragging marks a free interval. Shift adjusts the nearer endpoint. On a cue-bound range, dragging the endpoint retimes that cue through one Undo operation. Free ranges shorter than 40 ms clear on release. An equal-sized free range keeps its own identity even when both endpoints coincide with a cue.

Following a finding or timing proposal commits the current draft before showing
the target cue in the editor, cue list and waveform. The edit cursor, range, playback and any
disjoint list selection stay in place. A rejected edit keeps the original cue, draft,
focus and inline reason. Statistics links activate and frame the cue, bind its interval and preview its start when stopped.

During playback, list follow reveals the active cue and retains a disjoint batch selection. A focused or dirty editor keeps its fields and keyboard focus. A clean, unfocused editor clears in a gap. The waveform pages when the playing position leaves the view. Holding the pointer freezes paging.

Consecutive text-only commits to the same cue in one focus session coalesce into
one Rust Undo step, with a five-second maximum idle interval between commits.
Timing/style changes, other cues, commands, Undo/Redo and file-save checkpoints
break the group. Formatting first commits pending fields, then records the
formatted text separately. Explicit history buttons use document history;
ordinary native/text-input Undo shortcuts retain their existing text-focus policy.
The interaction defaults are implemented for owner trial and remain adjustable.

A tooltip or subtitle action menu hides native video when it overlaps the picture. Opening a cue menu dismisses any tooltip and blocks new ones until the menu and its command finish. Choosing a menu command preserves that visibility until the edit finishes. Dragging a panel splitter hides the picture until release. Dialogs hide it wherever they open.

A modal or Save/Discard decision retains its existing draft-protection controls.
Its focus transfer does not implicitly commit underneath the decision. Closing
it restarts the pause interval. Ctrl/Cmd+Enter can still commit immediately.

Start/end fields accept exact timecodes. Minus/plus nudge one *nominal* frame at
the container-declared frame rate, rounded to the format's precision (1 ms for
SRT/WebVTT, 10 ms for ASS/SSA). Nudges are disabled when cadence is unavailable.
This is not a variable-frame-rate boundary guarantee; review timing against video.

The selected cue's issue strip stays the same height for one or many issues.
Errors come first. Select a chip to see its measurement, limit, next step
and review action. CPS (characters per second) and reading speed (RS, which
allows 500 ms before reading starts) share a chip when both are high or both
are low. After a check the same finding stays selected if it is still visible.
Otherwise the first remaining chip becomes active.
Start near shot change and End near shot change identify the affected endpoint.
Both +N and All explanations… open the selected cue’s accepted findings. Close returns
focus to the button that opened the dialog. Show all issues in file opens the Issues dock. Meters and per-source-line character
counts come from Rust; wrapped display lines do not change source-line counts.
Cue metrics show the meters and source-line counts by default. Turn off **Cue metrics** to hide them. Draft and accepted
metrics are labelled separately. During a refresh the meters and source-line
gutter keep their size. The last measurements for the same cue show their
source and dim in place if the read takes longer. Issue chips and both
explanation controls remain available while typing. With the issues filter
on, a selected cue whose last issue resolves stays in place with a check mark
until you select another cue.

The **Fix** count covers issue groups across the selected cue. Read the
summary beside the button for line reflow, language corrections, exact start
and end changes and any issues left to review. Choosing another chip changes
the review action and leaves that plan intact. **Fix 2 issues**, for example,
applies the whole plan in one Undo step. It keeps neighboring cues intact
and never splits the cue.

The planner uses the same timing engine as the dock with all three families ticked,
Current cue scope and the saved priority, start tolerance and shot-edge policy.
A text correction that changes counted length can be validated together with
its timing adjustment. The planner skips a correction if it makes an already flagged
line longer or turns a line-length advisory into a violation. Other safe
corrections on the same cue can still apply. The planner checks neighbours when
validating the result.
A spacing trade-off follows the selected priority. With no video, shot checks
are unavailable. With partial scene evidence, the summary labels any timing change as provisional.
Ambiguous markup and spelling choices remain manual. Preparation considers up
to 200 deterministic language replacements. [Timing policy](timing-repair-all.md)

A status refresh at the same document revision keeps the prepared fix available for the same cue, media session and quality context.

An open timing review keeps its proposal when background cue fixes are requested. The cue strip explains the wait. Cue fixes resume automatically when the timing review is accepted, cancelled or invalidated. Other preview failures offer **Retry fixes**.

Preparation shares the existing timing-review worker, has no pending queue and a
ten-second deadline. Changing document/profile/media/scenes/selection or entering
another modal retires the plan. Native video, variable-rate timing and physical
platform input require separate desktop validation; browser fixtures model IPC.

Waveform cue edges within six pixels can start a timing drag even when the cue
is not selected, after more than three pixels of pointer movement. Pending fields commit before the drag changes editor target. Escape and pointer capture loss cancel the preview. The accepted retime uses the document’s format grid and one Undo step. When a keyboard boundary edit moves outside the visible window, its handle stays at the edge until release.

The waveform ruler shows a single-line timing preview while a cue edge moves.
It measures the snapped time on the format grid, using the same reading policy
as the checker. Signed values show spacing before and after the cue. A positive
value is a gap and a negative value is an overlap. From one minute, duration and
spacing use `m:ss.sss` and `m:ss`, with an hour field when needed. Spacing
rounded to 100 hours or more shows `100+ h`. RS and CPS show `999+` when rounded
to 1000 or above. As the pane narrows, the ruler hides
CPS, then the rating, then duration. Below 245 px, `◂` and `▸` stand for before
and after, and the text stays at least 9 px. Reading speed and spacing stay
visible once measured. The ruler shows duration while it waits for the first
measurement, and dims previous readings while an update is pending. Screen
readers have the full measurements and pending status. Release or cancel to
dismiss the preview. Turn off **Cue metrics** to hide it. Cue-list metrics and
Issues still describe the accepted revision.

Play and Loop start at the marked interval or at the edit cursor through EOF. Pause/Resume keeps the run. Stop ends it and preserves the edit cursor for replay. **Play Selection Start** and **Play Selection End** audition the first or last 500 ms, clipped to the selection. A replacement range retargets a selection-based run. An in-range position continues. Outside the replacement interval a one-shot stops and a loop jumps to its new start, preserving pause. Clearing a range leaves the existing run intact. Cursor-to-EOF playback ignores later selections.

## Cue list context menu

Right-click a selected cue to act on the selection. Right-clicking a different
cue commits any pending draft and selects that row. The context-menu key and
Shift+F10 open the focused row’s menu. Escape returns focus to that row.

One cue offers Edit cue text, Split in half, Merge with previous, Merge with next and Delete.
**Split in Half** in the Cue menu performs the same edit. Both halves keep the full
text. Rust rounds the midpoint to the nearest millisecond for SRT/WebVTT or
centisecond for ASS/SSA. An exact tie gives the first half the extra tick. Both
menus explain when the cue is too short or its format prevents splitting.
One Undo restores the original cue. **Split at Playhead** remains available for
choosing a different boundary.
For a group, Merge needs consecutive cues in file order, including cues hidden by
filters. Delete accepts a discontinuous selection. Each operation takes one Undo
step. A merge keeps the first cue’s ID, the earliest start and the latest end.
The cues must have compatible metadata and pass the source format’s merge checks.
The group menu shows the format’s reason beside each unavailable action.
The 64 KiB text-tool limit applies to the complete formatted merge, including
line breaks, ASS style resets and WebVTT voice closers.

**Merge as Dialog** joins two adjacent cues into two speaker lines. Each cue needs visible text after formatting. It flattens
line breaks within each side and keeps existing hyphens and en/em dashes.
ASS/SSA retain leading overrides before each speaker prefix and use `\N{\r}`
between the two sides.

## Combine SRT files in the CLI

`vsf combine part3.srt part1.srt part2.srt -o combined.srt` writes a new
UTF-8 SRT with LF endings, contiguous numbering and no BOM. Cue times stay
absolute. The result sorts by start and end time. Exact ties retain input order,
including duplicate cues. Each named input supplies its own file boundary.

With no paths, pipe UTF-8 SRT to `vsf combine -o combined.srt`. A blank line
is required between cues when piping, including where parts meet. Stdin accepts
mixed LF/CRLF and a BOM before a part's first label. A timing line inside cue
text is ambiguous on stdin and is rejected with a line number. Pass paths
instead to preserve literal timing-line dialogue. Existing output files are
refused. Exit codes are 0 for success, 2 for invalid arguments, input or limits,
5 for IO errors and 130 for cancellation.


## Copy and paste whole cues

In an SRT document, select one or more rows and choose **Copy Cues** to put numbered SRT text on the clipboard in document order. Use **Paste Cues** to keep the original times. Each successful paste sorts the whole destination, including previously unsorted cues, by start and then end. Exact ties keep existing rows first and pasted rows in clipboard order. Duplicate cues and overlaps survive. Paste selects every inserted row, reveals the first, and is one Undo step.

In an ASS or SSA document, **Copy Cues** copies the selected dialogue as numbered fansub SRT. Overrides, drawings, karaoke and inline escapes follow Export As. The notice gives the retained cue count and span, the omitted script and event fields, and the count of selected empty events. Hover over a shortened footer notice to read it in full. WebVTT copy is unavailable. Paste requires an SRT destination.

**Paste Cues at Cursor** shifts the group together so the first cue in clipboard order starts at the anchor. A pointer-opened waveform menu uses the point you clicked. Keyboard, cue-list, menu and shortcut invocation use the edit cursor. The invocation captures the anchor before pending text settles. Set Start/End at Playhead and the editor’s **Start here** and **End here** buttons use the settled native play position. A shift outside the supported time range is refused.

Paste also accepts an ASS/SSA script, an Events fragment with named Format columns, or bare Aegisub Dialogue lines. A fragment Format needs Start, End and a final Text column. Bare records use the standard ten fields, including integer margins; commas after the ninth belong to the caption. Both paste modes use the same fansub mapping as Copy Cues. Cursor placement anchors on the first retained dialogue after skipping Comment and empty events. Errors identify the source line and reject the entire paste.

Use a blank line between cues in pasted SRT text. A complete SRT timing line inside cue text is ambiguous and is rejected. When combining files containing such text, pass separate paths to `vsf combine`. Clipboard input is limited to 16 MiB, cue text to 64 KiB, and the resulting document to 100,000 cues. Copy checks that Paste can read back every selected cue’s text and times before replacing the clipboard.

Whole-cue clipboard actions are available on macOS, Windows and Linux. On Linux, use a Wayland compositor with data-control support or an accessible X11 clipboard (XWayland also works). Without either, the clipboard operation fails and the document keeps its current state. After VSF quits on Linux, copied text survives only if another clipboard owner or manager takes it over.

VSF exchanges plain SRT text in both directions with VisualSubSync 1.0.2016.1204 on Windows. Both applications anchor cursor paste on the first cue in clipboard order. VisualSubSync trims trailing whitespace from the text it copies. In VSF a waveform right-click captures its own time and keeps the selection range. **Paste Cues at Cursor** has no default shortcut.
