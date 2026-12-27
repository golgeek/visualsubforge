export const sources = {
  preview: 'Editor example · Sample data',
  packaged: 'VSF 0.1.0 · macOS',
  earlier: 'Earlier layout',
};

export const alt = {
  richStyle:
    'Three cues use Title. The sample shows West Gate in bold red at size 42 with top center alignment.',
  richCoverage:
    'The embedded font lacks 東 and 京. A warning says the preview will use installed fonts because of the track size.',
  richLyrics:
    'Next lasts 600 ms and train lasts 1,400 ms. Sweep is checked and the two segments fill the 2,000 ms cue.',
  richWord:
    'The sample shows West in Noto Sans. The source keeps the italic override before West Gate.',
  richPosition:
    'West Gate sits near the lower right of the frame. The bottom-right anchor is selected above Anchor shortcuts, with X 360 and Y 270 on a 384 by 288 canvas.',
  richMotion:
    'A dotted line traces the path of West Gate. The cyan rectangle clips the path at X 420. A second layer is linked for review.',
  richRelease:
    'E03.export.ass keeps the sign positioning, E03.export.srt adds bold text to the two position tags, and E03.export.no-tags.srt keeps only the bold text.',
  firstCue:
    'The waveform highlights 2.4 to 6.4 seconds. Create cue from range shows the same times above the empty list.',
  tracks:
    'Open Subtitles from Video offers a French SRT track. The English picture track needs OCR.',
  palette:
    'The command palette highlights Issues & Fixes above two cues containing the word “issues”.',
  playback:
    'Paused playback with Resume, Play cue, Stop, Loop range, First 500 ms, Last 500 ms and Replay 2 s.',
  find: 'Find highlights the second occurrence of “été” in cue 1. The counter reads 2 of 3.',
  fix: 'Too fast shows 22.96 characters per second against a limit of 20. Fix 2 issues proposes reflow and a 500 ms extension.',
  comment:
    'A draft comment on cue 2 shows the name recipients will see, the message and the Discard and Post buttons.',
  saveMenu:
    'The toolbar shows unsaved subtitles and no project. An arrow beside Save opens more options.',
  project:
    'Create Project offers to save Interview.vsfproject and Interview.fr.srt together or save subtitles only.',
  reference:
    'The read-only English reference panel shows two matching cues, zero offset and an unsaved reference.',
  vssColumns:
    'The cue list shows 10,000 cues. VSS Blank gives 550 ms after cue 1 and 490 ms after cue 2. The two CPS values are 12.9 and 8.1.',
  vssGestures:
    'All three gestures use General actions. Apply directly without preview is checked for Double-click start, unchecked for Double-click end and unavailable for Split at playhead.',
  vssImport:
    'Review VSS folder shows four selected entries out of 32 slots. Read as Windows-1252 is checked for common/common.js and line.js.',
  selection:
    'The filter shows cue 2. The selection includes hidden cue 3 and offers Keep visible only.',
  h0: '',
  h1: 'The VisualSubForge workspace on Tears of Steel: the waveform with cue blocks, the video with the French subtitle, the cue list with issue marks, and the cue editor showing that cue 4 reads too fast.',
  t1: 'The waveform while the end of cue 4 is dragged. The ruler reads its new duration, reading speed and CPS.',
  m1: 'Five selected cues with their context menu open.',
  m2: 'The Shift / Align Cues dialog previewing a 400 ms shift of five cues.',
  issues:
    'Issues & Fixes lists six findings on seven affected cues. Four fixes are checked. The two quote changes are linked and Zoë needs manual review.',
  inlineFix:
    'Cue 3 has 47 characters on one line. The proposed break after “subtitle” splits it into two lines. Apply & next, Edit manually and Skip are available.',
  checkedFixes:
    'With cue 2 unchecked, Show changes lists the new line break, two quote replacements and the earlier end of cue 7. Three fixes would leave two findings.',
  timingFix:
    'The Start near shot change filter shows one checked fix. Cue 2 would start at 24.870 seconds instead of 25.000 seconds.',
  q2: 'The timing review lists proposed repairs with checkboxes; the waveform and cue list show the new timings before they’re applied.',
  l1: 'Cue 4 of the French track is typed under the matching English reference; reading speed and line lengths update as you type.',
  x1: 'Open Subtitles from Video lists the film’s 20 subtitle tracks by language; French is selected.',
  r1: 'A review of the English track: the Changes tab shows cue 4 split in two and an open comment asking whether the cut feels right.',
  r2: 'A comparison report listing changes and the split’s comment from Sam (QC).',
  r3: 'The resync summary showing matched scene changes and the number of cues moved to the other cut.',
  g1: 'The start screen with a drop area for a video, subtitles or a project.',
  g2: 'The sample video and subtitles open with Follow Playhead on and the current line highlighted in the cue list.',
  g3: 'Cue 12 in the text editor with the deliberate typo dwon.',
  g5: 'Cue 8 on the waveform with its end extending across the nearby shot change.',
  g6: 'The timing review shows before and after counts while the cue list and waveform preview the proposed changes.',
  g7: 'The selected French cue and its matching English reference before the second French line is added.',
  g8: 'The saved first-round review package shows the original cue split and the open comment from Sam (QC).',
  g9: 'The author has reopened the review package and resolved the discussion on the split cue.',
};

export const sintelCredit =
  'Sintel, © copyright Blender Foundation | durian.blender.org, CC BY 3.0.';
