export const home = {
  pitch: [
    'Time every line against the waveform,',
    'then check it before you ship.',
  ],
  also: 'Also for',
  allDownloads: 'all downloads and checksums',
  facts: [
    ['Price', 'Free, open source (GPL-3.0)'],
    ['Systems', 'macOS · Windows · Linux'],
    ['Formats', 'SRT · ASS/SSA · WebVTT'],
    ['Video', 'MP4, MKV, MOV, with no codec pack to install'],
    ['VisualSubSync', 'Opens your .vssprj projects'],
  ],
  workspace:
    'The French track of Tears of Steel, extracted from the film. Cue 4 reads too fast; the editor offers to fix it.',
  download: {
    mac: ['Download for macOS', 'Apple silicon and Intel', 'Windows, Linux'],
    windows: ['Download for Windows', '64-bit installer', 'macOS, Linux'],
    linux: ['Download for Linux', '.deb and tarball', 'macOS, Windows'],
    other: ['Download', 'macOS, Windows, Linux', 'macOS, Windows, Linux'],
  },
  cps: 'CPS',
  workflows: [
    {
      eyebrow: 'Timing',
      id: 'timing',
      title: 'Time against the waveform',
      body: 'See where each line starts and stops in the sound. Drag a cue’s edges and watch its duration and reading speed update as you go. Loop a range until it’s right, and snap ends to shot changes so text doesn’t flicker across a cut.',
      bullets: [
        'Scene-change detection runs in the background',
        'Scene changes you add or remove by hand stay with the project',
      ],
      keys: ['setStart', 'setEnd', 'replay'],
      links: [
        ['features/waveform/', 'Waveform timing →'],
        ['guides/timing/', 'Guide: Timing against the waveform'],
      ],
      caption:
        'Dragging the end of cue 4: the ruler shows its new duration, reading speed and CPS before you let go.',
    },
    {
      eyebrow: 'Editing',
      id: 'cues',
      title: 'Work on many cues at once',
      body: 'Select a run of cues and right-click: copy them, paste them at the cursor, merge them or delete them.',
      preview:
        'for the same selection and previews every new time before you apply it.',
      opens: 'opens',
      bullets: [
        'Shift by an offset, or align the earliest start to a time, for the selection, the current cue onward, the filtered list, the whole file or everything after the playhead',
        'Paste cues from another file. ASS cues paste into SRT as plain text. Every change is one Undo.',
      ],
      links: [
        ['features/#edit-and-time', 'Cue editing →'],
        ['features/#edit-and-time', 'Shift and align →'],
      ],
      caption:
        'Right-click five cues, then shift them 400 ms later. Nothing changes until you apply.',
    },
    {
      eyebrow: 'Review',
      id: 'review',
      title: 'Review with your team, built in',
      body: 'See what a checker changed, line by line, including split and merged cues and shifted blocks. Comment on each change and send one review file; the author answers, reverts or keeps each change, round after round. No server, no account.',
      bullets: [
        'Review packages and HTML reports anyone can open',
        'Revert one change, a shifted block, or every change in a filter, each in one Undo',
      ],
      command: 'Same comparison from the command line',
      links: [
        ['features/review/', 'How review works →'],
        ['guides/review/', 'Guide: Compare and review'],
      ],
    },
    {
      eyebrow: 'Quality',
      id: 'quality',
      title: 'Check quality',
      body: 'Reading speed, duration, line length and gaps are checked as you work, against your team’s profile.',
      action: 'Review timing fixes…',
      detail:
        'plans every gap, reading-speed and shot-change repair in one review: tick what you want, see each trade-off, then Apply, with one Undo.',
      bullets: [
        'CPS and reading speed per cue, with the limit it broke. Select a finding to fix that cue alone, or review its timing first.',
        'Repairs that need another cue’s change say which one. English and French spelling and typography rules are included.',
      ],
      keys: ['problems', 'nextProblem'],
      links: [
        ['features/quality/', 'Quality checks →'],
        ['features/timing-repairs/', 'Timing repairs →'],
        ['guides/quality/', 'Guide: Quality checks'],
      ],
      caption:
        'The extracted French track has 60 findings. Cue 4 can be fixed on its own.',
    },
    {
      eyebrow: 'Translation',
      id: 'translate',
      title: 'Translate',
      body: 'Keep the original next to the line you’re writing. The reference stays read-only, its timing carries over, and tags are protected so styling survives translation.',
      keys: ['translationReference'],
      links: [
        ['features/translation/', 'Translation →'],
        ['guides/translation/', 'Guide: Translation'],
      ],
      caption:
        'The English reference stays read-only beside the list while you type the French line; reading speed and line lengths update as you go.',
    },
    {
      eyebrow: 'Extraction',
      id: 'extract',
      title: 'Extract subtitles from video',
      body: 'Open a video that already carries subtitles, pick a text track, and fix it with the video loaded. Fonts attached to ASS tracks come along if you want them.',
      links: [['features/extract/', 'Extracting subtitles →']],
      caption:
        'Tears of Steel carries 20 text tracks. The French one is the messy one used on this page.',
      terminal: 'vsf extract --list "Episode 01.mkv"',
    },
  ],
  review: {
    label: 'Example change list',
    filename: 'tos-sample.en.srt → revised',
    summary: '9 changes · 2 open threads',
    text: 'TEXT',
    split: 'SPLIT',
    timing: 'TIMING',
    removed: 'removed',
    added: 'added',
    lineBreak: 'line break',
    open: '1 open',
    original: 'comming?',
    revised: 'coming?',
    question: 'Are you',
    first: 'Wait.',
    second: 'Did you hear that?',
    shift: 'Block shifted after the cut',
  },
  cli: {
    eyebrow: 'vsf · command line',
    title: 'Every heavy job also runs headless',
    body: 'Resync a whole season to the Blu-ray cut by matching scene changes, extract tracks from a folder of episodes, compare versions, repair timing from a reviewed plan or fail a build on quality issues. Same engine as the app, JSON output, never overwrites your files.',
    overview: 'Command line documentation →',
    resync: 'vsf resync',
    terminal: [
      '# Move TV-cut subtitles onto the Blu-ray cut',
      'vsf resync --source-video tv.mkv --source-subtitles tv.en.srt \\',
      '    --target-video bluray.mkv --output bluray.en.srt \\',
      '    --report bluray.resync.json',
      '',
      '# Check against your team’s profile',
      'vsf check --subtitles bluray.en.srt --profile vsf-default',
    ].join('\n'),
    label: 'Terminal examples',
  },
  heritage: {
    title: 'Coming from VisualSubSync?',
    body: 'The same waveform-first way of working, on macOS, Windows and Linux. Import your .vssprj projects; VSF tells you what it couldn’t bring over.',
  },
};
