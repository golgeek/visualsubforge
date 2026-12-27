# Website screenshot scenes

## Film and desktop screenshots

Use the release build and a fresh temporary profile. Use only the named open-film samples, clear container title
metadata, and dismiss the update prompt with **Don't check**. Capture just the app window and trim its shadow.
The existing full-size app shots use an 1800×1130 logical window at 2×. G1 and L1 use the default window, about
1100×720. Use light and dark where listed. Film frames keep their original dimensions.

Tears of Steel scenes use the renamed source `tears-of-steel.mkv` and its English or French track as described.
The screenshot filenames were assigned during the first capture. M1 uses the `c1-cue-menu-` prefix and M2
uses `s1-shift-`.

| ID | Page | Kind | What must be on screen | Theme | Alt text |
| --- | --- | --- | --- | --- | --- |
| H0 | Home hero | Film frame 1920×800 | Tears of Steel at 00:01:11,000: the Amsterdam skyline with the church tower, the airship and the machine, no subtitles. Below 760 px the 4:3 cover crop sits at `object-position: 28% 50%` to keep the tower and airship. Captured 2026-12-08 as `h0-frame-<width>.webp` | n/a | (decorative, `alt=""`; the frame is labelled by the pitch) |
| H1 | Home | Screenshot | *Tears of Steel* French track, extracted. Default layout at 30.792 s: waveform with cue 4 selected between its neighbours, video with the burned-in cue, cue list with issue marks, cue editor showing "Too fast" and **Fix 1** | Light + dark | "The VisualSubForge workspace on Tears of Steel: the waveform with cue blocks, the video with the French subtitle, the cue list with issue marks, and the cue editor showing that cue 4 reads too fast." |
| T1 | Home: timing | Screenshot (waveform strip) | Cue 4's end edge mid-drag; the ruler shows live duration, RS, CPS and the offset | Dark | "The waveform while the end of cue 4 is dragged. The ruler reads its new duration, reading speed and CPS." |
| M1 | Home: many cues | Screenshot (crop) | Five cues selected in the list with the context menu open: Copy, Paste, Paste at Cursor, Shift / Align Cues… (5 cues), Merge, Merge as dialog (disabled, with its reason), Delete 5 cues | Dark | "Five selected cues with their context menu open." |
| M2 | Home: many cues | Screenshot (crop) | Shift / Align Cues on the same five cues, 400 ms, each cue's old and new times, Apply 5 changes | Dark | "The Shift / Align Cues dialog previewing a 400 ms shift of five cues." |
| Q1 | Earlier Home quality example, superseded by issues | Screenshot (crop of the Review dock) | Issues tab on the French track: 60 findings on 38 cues, **Review timing fixes…** visible, the cue 4 finding selected with **Review cue timing…** and **Fix cue** | Light + dark | "The Issues tab: findings with rule, measured value and limit; the selected finding offers to review or fix that cue." |
| Q2 | Feature: Timing repairs | Screenshot | The timing review inside Issues on the same track: **Back to Issues**, scope, the three rules ticked with before → after counts, proposed changes with CPS and RS before and after, dashed chips in the cue list, dashed outlines on the waveform, **Apply 32 changes** | Light + dark | "The timing review lists proposed repairs with checkboxes; the waveform and cue list show the new timings before they're applied." |
| L1 | Feature: Translation | Screenshot (a still; **no loop**, owner 2026-12-08). The ID keeps its L prefix so scene references stay stable | French track of Tears of Steel in the Translation layout, English track attached as the reference: cue 4 selected, the matching English cue in the reference panel, the French line half typed in the cue editor with RS, CPS and line lengths showing. Default window size (about 1100×720), the reference panel scrolled so its file path is out of view. `l1-translate-dark-<width>.webp` | Dark | "Cue 4 of the French track is typed under the matching English reference; reading speed and line lengths update as you type." |
| C1 | Home: compare | Live HTML | Mini change list (no image needed) | both | n/a |
| X1 | Feature: Extract | Screenshot (crop) | Open Subtitles from Video on *Tears of Steel*: all 20 SubRip tracks, Track 8: French selected | Dark | "Open Subtitles from Video lists the film's 20 subtitle tracks by language; French is selected." |
| R1 | Feature: Review | Screenshot | Review of the English track of Tears of Steel (Review layout, full window): three changes (two text fixes and cue 4 split at its line break), the Changes tab filtered to open threads, the split entry with its open thread from a placeholder reviewer ("Sam (QC)"), the video on the split cue. The top pane is dragged shorter so the thread fits. `r1-changes-<theme>-<width>.webp` | Light + dark | "A review of the English track: the Changes tab shows cue 4 split in two and an open comment asking whether the cut feels right." |
| R2 | Feature: Review | Browser screenshot, 1800×1130 at 2× | Actual VSF comparison report from the guide review samples, scrolled to the split cue at 00:00:30.800–00:00:34.000 with an open comment from Sam (QC). `r2-light-<width>.webp`. | Light | A comparison report listing changes and the split's comment from Sam (QC). |
| R3 | Feature: Resync | App screenshot, default window (about 1100×720) at 2×, 2194×1444 | Default layout with `sintel-original.en.srt` and `sintel-other-cut.mp4` loaded. Analyze using `sintel-original.mp4`. Show the result summary, 11 of 11 cues mapped, with source paths scrolled out. `r3-<theme>-<width>.webp`. | Light + dark | The resync summary showing matched scene changes and the number of cues moved to the other cut. |
| X2 | Feature: Extract | Screenshot | The extracted French track open with the video, Issues already filling in (H1 can stand in) | Light + dark | "The extracted French subtitles open beside the video, with the Issues panel already listing problems." |
| G1 | Getting started §2 | Screenshot | Start screen with a fresh profile: empty Recent work, drop area, Open / New subtitles / Import VisualSubSync project. Default window size; the first-launch update prompt dismissed with "Don't check". `g1-start-<theme>-<width>.webp` | Light + dark | "The start screen with a drop area for a video, subtitles or a project." |
| S1 | Social card | 1200×630 | Mark, wordmark, H0 crop with the pitch | Dark | n/a |

## Playheads and ranges in earlier captures

| Scene | Film and subtitle files in earlier capture | Verified source playhead or range |
| --- | --- | --- |
| H0 | Tears of Steel, no subtitles | 00:01:11.000, source frame |
| H1 | `tears-of-steel.mkv`, extracted French file `tears-of-steel.fr.srt` | 00:00:30.792, shown in transport |
| T1 | `tears-of-steel.mkv`, extracted French cue 4 | Edit cursor at cue start 00:00:30.792 (aligned to the selected start; crop has no transport). Original cue ends 00:00:34.000. 3.632 s live duration implies proposed end 00:00:34.424. |
| M1 | `tears-of-steel.mkv`, extracted French cues 5–9 | Selected range 00:00:34.500–00:00:45.000. Playhead outside the crop. |
| M2 | `tears-of-steel.mkv`, extracted French cues 5–9 | Original range 00:00:34.500–00:00:45.000; proposal 00:00:34.900–00:00:45.400. Playhead outside the crop. |
| Q1 | `tears-of-steel.mkv`, extracted French cue 4 | Selected cue 00:00:30.792–00:00:34.000, from the same French file shown in H1 and Q2. Playhead outside the crop. |
| Q2 | `tears-of-steel.mkv`, extracted French cue 4 | 00:00:30.792, shown in transport |
| L1 | `tears-of-steel.mkv`, extracted French file with English reference | 00:00:30.792, shown in transport |
| R1 | `tears-of-steel.mkv`, `tears-of-steel.en.srt` and `tears-of-steel.en.reviewed.srt` | 00:00:30.792, shown in transport; split at 00:00:32.396 in that capture |
| X1 | `tears-of-steel.mkv`, embedded track 8 (French) selected | No playhead required; track picker |
| X2 | Same as H1 | 00:00:30.792 in the H1 stand-in |
| G1 | No input | No playhead; empty recent-work screen |

## Guide sample scenes

These scenes use `VisualSubForge-guide-samples.zip` and the packaged macOS
VisualSubForge 0.1.0 build. The WebP variants retain the source-window aspect
ratio. Native menus are drawn outside the recordable app window, so Getting started gives the Save menu path in text. The new project dialog
example below uses a separate development build.

| Scene | Where | Input and timecode | Window and layout | Theme | What to show and alt text |
| --- | --- | --- | --- | --- | --- |
| G2 | Getting started | `tos-guide.mp4`, `tos-guide.en.srt`, cue 4 at 00:00:31.667 | Full window, 1379×868 logical at 2× (2758×1736), default layout | Light and dark | The sample video and subtitles open with Follow Playhead on and the current line highlighted in the cue list. |
| G3 | Getting started | `tos-guide.mp4`, `tos-guide.en.srt`, cue 12 at 00:01:57.000 | Full window, 1379×868 logical at 2× (2758×1736), default layout | Light and dark | Cue 12 being edited in the text box under the cue list, with the deliberate typo `dwon`. |
| G5 | Timing against the waveform and scene changes | `tos-guide.mp4`, `tos-timing.en.srt`, cue 8 at 00:00:41.000 | Full window, 1379×868 logical at 2× (2758×1736), default layout | Light and dark | Cue 8 and the nearby scene marker enlarged on the waveform so the end and the cut can be compared. |
| G6 | Quality checks, profiles and repairs | `tos-guide.mp4`, `tos-quality.fr.srt`, cue 4 at 00:00:31.458 | Full window, 1379×868 logical at 2× (2758×1736), default layout with Review dock | Light and dark | The timing review shows before and after counts while the cue list and waveform preview the proposed changes. |
| G7 | Translating with a reference | `tos-guide.mp4`, `tos-translation.fr.srt`, `tos-reference.en.srt`, cue 4 at 00:00:32.250 | Default window at 2× (2194×1444), Translation layout, reference file path out of view | Light and dark | The selected French cue and its matching English reference before the translator adds the second line. |
| G8 | Comparing versions and reviewing changes, reviewer | `tos-guide.mp4`, `tos-review-original.en.srt`, `tos-review-revised.en.srt`, second part of the split (cue 5, starts 00:00:32.434) selected at 00:00:32.292 | Full window, 1379×868 logical at 2× (2758×1736), Review layout | Light and dark | The reopened first-round package shows the split cue with an open thread from Sam (QC). |
| G9 | Comparing versions and reviewing changes, author | Same inputs as G8, round 1 review package; second part of the split (cue 5) selected at 00:00:32.292 | Full window, 1379×868 logical at 2× (2758×1736), Review layout | Light and dark | The author has opened the reviewer’s package and resolved the discussion on the split cue. |

## Native VSS cue list

Run the [live VSS desktop benchmark](../../tests/desktop/README.md#optional-live-vss-benchmark)
with the pinned public pack and `VSF_LIVE_PLAYBACK=1` on Linux.
Use the resulting `live-dark.png` and
`live-light.png` after confirming the first cue is selected, the 10,000-cue
count is visible and all eight plugin columns have values. Confirm the
estimate markers on Pixels and Balance. For the 1100×693 captures, crop
to `1084x150+8+235` to include the list toolbar, headers and four complete
rows. Encode the crops at widths 725 and 1084 as WebP at quality 84, method 6.

## Development previews

Use the frontend at the [recorded revision](PROVENANCE.md#development-previews).
Start Vite and open each route under `/tests/frontend/` in a fresh Playwright
context with device scale factor 2. Hide the harness output (`#result` and
`#checks`), set the root element's `data-theme` to `light` or `dark` and wait for
fonts and layout. Move the pointer off the controls. Capture the region at
both CSS and device scale, then encode WebP at quality 84, method 6. File names
use `ui-<name>-<theme>-<width>.webp`. The table gives logical viewport sizes.
The two dialogue overrides supply text through the fixture data before render.

| Name | Route and viewport | Interaction and framing |
| --- | --- | --- |
| rich-style | `style-authoring/?language=en`, 1160×1040 | Set the modeled document cues to the six Dialogue rows in `tests/fixtures/subtitles/station.ass` in order, preserving style, times and text. Discard cue draft, choose Edit style on Title and set Size to 42. Capture Visual controls with 8 px around it. |
| rich-coverage | `font-authoring/?language=en`, 1160×1040 | Discard cue draft, then choose Check font coverage. Capture Font coverage with 8 px around it. |
| rich-lyrics | `lyrics/?language=en`, 1160×1040 | Supply the last cue text in `station.ass` and return “Next ” for 50 cs followed by “train” for 150 cs with sweep in the modeled lyric review. Move End in phrase for Next to 600 ms, select train and set Highlight preview to 1,300 ms. Capture the dialog. |
| rich-selection | `selection/?language=en`, 1160×1040 | Keep West selected, choose Font family, enter Noto Sans and wait for Available locally. Capture the dialog. |
| rich-placement | `placement/?language=en`, 1160×1040 | Enable extended SRT, choose Bottom right, keep Anchor shortcuts collapsed and set X to 360 and Y to 270. Capture the dialog. |
| rich-motion | `motion/?language=en`, 1160×1040 | Check Rectangular clip, set X2 to 420, Rotation Z to 7.5 and Tilt X to 15. Check the shadow and review boxes. Capture the dialog. |
| rich-variants | `variants/?language=en`, 1160×1040 | Choose Browse and Review files. Wait for Write files to enable. Capture the dialog. |
| vss-import | `plugins/?vssFolder`, 1024×740 | Before choosing Import VSS folder, set `windows1252` in the modeled `plugin_inspect` reply to `["common/common.js", "line.js"]` and provide `utf8Only` fingerprints for the other three entries. Check Read as Windows-1252 and expand the shared scripts list. Capture the review section with 12 px around it. |
| vss-gestures | `plugins/?vssFolder`, 816×800 | Return only General actions from the modeled folder scan. For Run checker, return its fingerprint and the three actions `OnSplitSubtitle`, `OnRangeStartDblClick` and `OnRangeStopDblClick` in the general report. Expand Timing gestures, select General actions for all three and check Apply directly without preview only for Double-click start. Capture `details.handlers` with 12 px on each side and 8 px above and below. |
| first-cue | `extraction/?firstCue=tracks`, 1560×720 | Open the video, wait for the waveform and drag from 2.4 to 6.4 seconds. Include the ruler, marked range, playback controls through Timing and empty list actions. |
| tracks | Same as first-cue | Choose track and capture the dialog with French SRT selected and English PGS disabled. |
| playback | `cue-editor/?groupMenu&assAudition`, 1280×755 | Double-click cue 1, play the cue and pause. Capture Resume through the Paused and Cursor times. |
| palette | `cue-editor/?groupMenu`, 1150×755 | Open the command palette and enter `issues`. Capture the dialog with Issues & Fixes selected. |
| issues | `issue-batch/?theme=light` or `dark`, 1540×1580 | Use the sample checker and overlap text in the provenance notes. Capture the first 637×567 px of the dock after Apply All (4) enables. |
| inline | Same as issues | Expand the line-length finding for cue 3. Capture the first 637×433 px through its details. |
| checked | Same as inline | Uncheck cue 2 and choose Show changes. Capture the first 637×505 px through the cue 7 change. |
| timing | Same as checked | Hide changes, check cue 2 again, filter to Start near shot change and expand cue 2. Capture the first 637×373 px. |
| find | `text-editing/?find=basic`, 840×720 | Supply “Été après été, la gare se vide.” and “L’été dernier.” as the two cue texts. Find `été` and press Enter twice. Include the search bar and both rows. |
| fix | `cue-editor/?explanations&coupled&readDelay=0`, 800×760 | Select cue 3 (ID 35), then Too fast. Capture the issue buttons, explanation and proposed fixes. |
| comment | `version-comparison/?draftSafety&reviewDrafts&threads`, 1440×940 | Open Changes, choose Comment on cue 2 and fill the form with Sam (QC) and “Could we keep the pause before the second line?” Capture only the unposted form. |
| save-menu | `start-screen/?preview&createProject=srt`, 800×800 | Choose New subtitles. Capture the toolbar from the issue count through the arrow beside Save. |
| project | Same as save-menu | Choose Save. Capture the Create Project dialog with Interview.fr.srt and the option to save subtitles only. |
| reference | `projects/?referenceTrial=translation`, 1280×840 | Attach Interview.en.srt at zero offset. Supply “Can you hear it?” (0.5–1.5 s) and “That’s the last train.” (1.5–2.5 s) in the modeled reference response. Capture the reference header, controls and matching lines. |
| selection | `quality-checking/?editor=70`, 1240×722 | Select cues 2 and 3 together and filter to `#2`. Include the warning that cue 3 is hidden. |
