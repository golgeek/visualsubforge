# Style and release one episode

**Requires a development or 0.4.0 beta build.** Allow about 15 minutes. Keep a working copy of
[station.ass](../tests/fixtures/subtitles/station.ass) and an empty output
folder. You can try the controls without video. To check motion, use a video
at least 15 seconds long and pause it on the shot you want to inspect.

For dialogue alone, open an SRT, type, time the cues and save. Use bold,
italic or underline for basic emphasis. None of the following tools is
required for ordinary editing.

## Check the encoding

For an example of a plausible wrong reading, create a tiny Central European
file in a fresh directory with Python 3.

```python
with open("E02.srt", "xb") as file:
    file.write("1\r\n00:00:01,001 --> 00:00:03,008\r\nPříští vlak\r\n".encode("cp1250"))
```

Open it and select the encoding in the editor. Compare **Windows-1250**
(“Příští vlak”) with **Windows-1252** (“Pøíští vlak”). VSF checks the byte
order mark and UTF-8 before ranking legacy candidates. ASCII alone cannot
identify a code page. A likely reading can still be wrong.

- Choose **Confirm encoding** if the current reading is correct. Save writes
  edits in that encoding. A guessed legacy reading needs confirmation before
  edited text can replace the source. Save, Save As and Create Project open
  this choice if needed. Confirm and retry, or cancel to keep your edits.
  Unchanged saves retain the original bytes.
- For a different reading, select the code page and **Reopen**. This reads the
  original bytes again and clears Undo. If you have edits, **Save copy and
  reopen** protects the current reading in a new UTF-8 file. Cancel to stay
  with the current document. A conflicting byte order mark blocks an override.
- **Save as UTF-8** keeps the displayed text and continues in a new file.
  A project can remember a confirmed choice for matching saved bytes.
  [Recovery and project details](projects.md#encoding-and-release-settings).

“ANSI” depends on the player. Choose Windows-1250 for this Czech example.
Other choices include Windows-1251, Windows-1252 and CP932. WebVTT requires
UTF-8. Interface language and subtitle encoding are independent.

For read-only checks with the development or 0.4.0 beta CLI, run these from the example
directory with `vsf` on your path.

```sh
vsf check --subtitles E02.srt --profile vsf-default --encoding windows-1250
vsf stats --subtitles E02.srt --profile vsf-default --encoding windows-1250 --json
```

Without the override, legacy guesses go to standard error. Try
`--encoding utf-8` on the same bytes to see a decoding error. A successful
decode in a different code page can still produce incorrect letters.

## Protect the sign while checking dialogue

Open the ASS working copy. At 2.95 s both speakers and the sign are active.
In [Timing → Timing groups](subtitle-quality.md#timing-groups), assign the
Title style to Sign, group 2, with **Lock timing**. Assign Default to Speech,
group 1. Set cue 4 to Mask in group 2 and cue 6 to Lyric in group 3. Choose
**Apply groups**. Save the project to keep those choices.

Review the first speech pair. The first line ends at 3.00 s and the second
starts at 2.90 s. If the required gap is 80 ms, ending the first at 2.82 s
leaves that gap. The sign still runs from 0 to 6 s. To exclude drawing
instructions from reading metrics, choose **Visible text** under **Text
counting** in **Settings → Advanced** (customize a copy for a built-in profile). The drawing at 7–9 s has no readable words.

## Style one word

Select **West** in the first cue and choose **Format selection**. Check
the selected text against the source, then change the color or choose a
local font. Apply and verify **Gate** still uses its previous appearance.
**Use style value** restores that property for the selection. Edit the
[shared style](style-authoring.md) to change all its uses.

![West in the selection preview with a local font](../website/public/media/ui-rich-selection-light-630.webp)

Run [Check font coverage](preview-fonts.md#check-font-coverage) and inspect
the characters in 東京. Check the actual font license before attaching files.

## Place a sign

Use **Tools → Place** in the cue editor. Choose top center and enter **320**
and **40** on the 640 × 360 canvas. The point is measured from the top left.
Drag it slightly or focus the picture and use arrows. Hold Shift to step by
the grid size. Press 8 for top center or 3 for bottom right with the picture
focused. **Anchor shortcuts** lets you change all nine keys.
**Reset placement** removes direct placement. Escape cancels.
When several cues overlap, cycle through the active cues to verify the target.
Apply the change and try Undo. Return to the original point for the export.

Each cell shows ASS `\an` followed by legacy SSA `\a`. Both `{\an3}` and
`{\a3}` mean bottom right.

| Row | Left | Center | Right |
| --- | --- | --- | --- |
| Top | 7 / 5 | 8 / 6 | 9 / 7 |
| Middle | 4 / 9 | 5 / 10 | 6 / 11 |
| Bottom | 1 / 1 | 2 / 2 | 3 / 3 |

Try the same tool on [station.srt](../tests/fixtures/subtitles/station.srt).
Enable **Use extended SRT for this cue**. On the 384 × 288 reference canvas,
93.75% across and down gives `{\an3}{\pos(360,270)}West Gate` with bottom
right selected. SRT has no declared resolution. The reference applies to
VSF's preview. Check the [decoder caveats](subtitle-tags.md#extended-srt).

## Review motion and lyrics

Back in the ASS file, select cue 5. **Tools → Sign motion and clipping**
shows one path with bounds relative to the cue. Review the start, middle,
last visible frame and cuts. Try a rectangular clip. The path overlay
estimates geometry. Verify the applied edit during playback.
[Importing sequences and tracks](ass-ssa-documents.md#reuse-a-sequence)
explains the script coordinates and layer choices.

Select cue 6 and choose **Tools → Time lyrics**. The first 50 centiseconds
highlight “Next ” and the next 150 sweep across “train”. Loop the phrase
and press **T** outside the text fields to mark each end. Drag the boundary
or nudge with arrows. Keep rests as empty segments. Review any gap or
overrun before applying. [Lyric editing limits](cue-editor.md#time-lyrics).

## Write three releases

Choose **File → Export Variants…** or **Tools → Export variants** in the
cue editor. Browse to your empty folder, enter
**E03** and include **All cues**. Leave UTF-8 and exact timing selected.
The default names share the `E03.export.` prefix in your chosen folder.
Choose **Review files**. Compare the same sample cue across all three.

| File | Expected result with the original sample |
| --- | --- |
| E03.export.ass | Six cues. Static position (320,40), motion, drawing and lyric timing. Standard event column order. Review omitted custom fields. |
| E03.export.srt | Five cues. Extended position (192,32) above the dialogue. Both axes scale to 384 × 288. The drawing is omitted. |
| E03.export.no-tags.srt | Five cues. No extra tags keeps bold, italic and underline. Plain text removes those as well. Both retain timestamps. |

![The export dialog compares the sign in ASS, extended SRT and SRT with bold text only](../website/public/media/ui-rich-variants-light-1020.webp)

Inspect the findings, especially overlaps, names, unsupported effects and
character loss. Try the optional `E03.export.ansi.srt` in Windows-1252. The
characters 東京 block writing. Cue 5 already includes the word **Tokyo**.
Enter `Station:` for 東京 in that file and choose **Review substitution**.
Check that the result reads **Station: Tokyo**. You can undo that change,
choose CP932 if the player supports it or uncheck the fourth file. Review again and choose
**Write files**. Check any remaining losses before you continue.

For repeated song markers, enter a replacement for ♪ and choose **Replace
all “♪” in this file**. Check the count. You can change the sample cue and
review again without losing your choices. Your script and other files keep ♪.

For a second export, check the exact paths and choose **Replace this file on
export** for each previous output you want to update. You still need to choose
**Write files**. After a partial write, review only the failed outputs.
[Release policy](format-conversion.md#export-variants).

Try the 1 ms example from [the encoding exercise](#check-the-encoding).
Exact timing blocks the ASS copy. Choose **Nearest 10 ms** on the finding
and inspect the rounded times. SRT keeps the original milliseconds.

Reopen the outputs. Check both spoken lines, the position at 2.95 s and
“Next train” exactly once at 13 s. Check the sign in the actual player.
In an independent check, pysubs2 1.8.0 read the extended tags but its
default SRT writer dropped placement and bold when saving a new copy.
Save your editable script separately to retain private fields and project
assignments. The screenshots show development controls with sample data.
