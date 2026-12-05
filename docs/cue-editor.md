# Cue editing

Text, style and exact time fields commit after a 700 ms typing pause, ordinary
blur, moving to another cue or a cue command. Split/Merge/Delete commit pending
fields first. IME composition holds commits until completion. Saving the subtitle
file remains a separate action; “Unsaved changes” means accepted edits have not
been saved to disk.

If the working document or its unsaved context changes while **Open Subtitles**
reads another file, VSF keeps the current work and asks you to open the file again.

Escape discards unsent fields, waits for any already dispatched commit, restores
the latest confirmed accepted cue and returns focus to the waveform. It does not
undo an accepted edit. A rejected edit stays visible with an outline and one-line
reason. Retry never blindly replays an unknown outcome: it first refreshes Rust's
state, then asks you to review before another mutation. If the target was removed
or replaced, retained text remains available to copy without attaching to a new cue.

Right-clicking the waveform (or Control-clicking on macOS) seeks on press,
including during playback, and keeps the selected range. Choose **Split at
Cursor** to split the cue at the right-click point, even when another cue is
selected. Opening the menu from the keyboard targets the cue and range at the
playhead without moving it. **Split at Cursor** then uses the paused, settled
playhead. The split point rounds to the format’s time step and must fall
strictly inside the cue. The menu opens when an action applies and explains
when a split is unavailable. The new second half is selected, and one Undo
restores the original cue.

On the waveform, a hand marks a cue that a click will select along with its exact
range. Its timing edges show a horizontal resize cursor. A crosshair inside that
selected range means a click seeks to the pointer and clears the range and any
loop. Playback continues past the cue end if playing, or stays paused. The
cue stays selected. Clicking it again selects its range. Dragging inside a cue
selects a range.

Following a cue link from Issues, Timing or Statistics commits the current draft
before selecting and revealing the target, just like selecting a cue in the list.
The dock stays on the same tab. If the commit is rejected, the editor stays on
the original cue with the draft, its outline and the rejection reason.

After a paused seek, cue following and **Split at Playhead** wait for the
displayed frame to settle. A click that clears a range can land on the frame
already displayed. VSF can confirm that frame when the player returns from
seeking to idle. If status checks miss that transition, VSF accepts the repeated
time after 400 ms of idle status. You can then use **Split at Playhead** or open
the waveform menu from the keyboard and choose **Split at Cursor**. Starting
playback or turning Follow back on also resumes cue following.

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
Errors come first and CPS/reading-speed findings share a chip.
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

“Fix N” applies an immutable Rust plan as one Undo step. It combines available
reflow, deterministic language replacements and timing repairs for this cue,
without splitting or changing neighboring cues. Fix N runs the same timing engine as the dock with all three families ticked,
Current cue scope and the saved priority, start tolerance and shot-edge policy.
A text correction that changes counted length can be validated together with
its timing adjustment. The planner checks neighbours when validating the result.
A spacing trade-off follows the selected priority. With no video, shot checks
are unavailable. With partial scene evidence, Fix N can still correct the selected cue and labels a proposed timing change as provisional.
Ambiguous markup and spelling choices remain manual. Preparation considers up
to 200 deterministic language replacements. [Timing policy](timing-repair-all.md)

An open timing review keeps its proposal when background cue fixes are requested. The cue strip explains the wait. Cue fixes resume automatically when the timing review is accepted, cancelled or invalidated. Other preview failures offer **Retry fixes**.

Preparation shares the existing timing-review worker, has no pending queue and a
ten-second deadline. Changing document/profile/media/scenes/selection or entering
another modal retires the plan. Native video, variable-rate timing and physical
platform input require separate desktop validation; browser fixtures model IPC.

Waveform cue edges within six pixels can start a timing drag even when the cue
is not selected, after more than three pixels of pointer movement. A plain click
keeps cue selection and seek behavior. Pending fields commit before selecting that cue; the captured
pointer is checked again before starting. Edges use the existing snap, preview,
Escape-cancel and single-Undo timing operation. A drag outside the edge tolerance
continues to select a range. When you drag or arrow-nudge a selected boundary
past the visible window, its handle stays at the edge until you finish the edit.

Play runs from the selection start to its end once. A second Play replays the
range. Pausing inside it lets you resume. Selecting another cue during one-shot
playback moves playback to that cue. Clicking empty waveform space clears the
range and seeks. Escape on the focused waveform clears the range at the current
cursor. Use **Loop range** to repeat a selected interval.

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

**Paste Cues at Cursor** shifts the group together so the first cue in clipboard order starts at the anchor. A pointer-opened waveform menu uses the point you clicked. A keyboard-opened waveform menu, the cue list, the Cue menu, command discovery and an assigned shortcut use the paused, settled playhead. After a paused seek, cursor commands use the displayed frame once it settles. If the player keeps reporting the same position without seeking, the commands use that position after 400 ms. Turning Follow back on can select the displayed cue while a cursor command is still waiting. Set Start, Set End and the editor’s **Start here** and **End here** buttons use the same position. A shift outside the supported time range is refused.

Paste also accepts an ASS/SSA script, an Events fragment with named Format columns, or bare Aegisub Dialogue lines. A fragment Format needs Start, End and a final Text column. Bare records use the standard ten fields, including integer margins; commas after the ninth belong to the caption. Both paste modes use the same fansub mapping as Copy Cues. Cursor placement anchors on the first retained dialogue after skipping Comment and empty events. Errors identify the source line and reject the entire paste.

Use a blank line between cues in pasted SRT text. A complete SRT timing line inside cue text is ambiguous and is rejected. When combining files containing such text, pass separate paths to `vsf combine`. Clipboard input is limited to 16 MiB, cue text to 64 KiB, and the resulting document to 100,000 cues. Copy checks that Paste can read back every selected cue’s text and times before replacing the clipboard.

Whole-cue clipboard actions are available on macOS, Windows and Linux. On Linux, use a Wayland compositor with data-control support or an accessible X11 clipboard (XWayland also works). Without either, the clipboard operation fails and the document keeps its current state. After VSF quits on Linux, copied text survives only if another clipboard owner or manager takes it over.

VSF exchanges plain SRT text in both directions with VisualSubSync 1.0.2016.1204 on Windows. Both applications anchor cursor paste on the first cue in clipboard order. VisualSubSync trims trailing whitespace from the text it copies. In VSF, a waveform right-click seeks and keeps the selection range. **Paste Cues at Cursor** has no default shortcut.
