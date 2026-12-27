export const features = {
  title: 'Features',
  description:
    "What VisualSubForge does, in detail. Each page explains one feature, what it can do, where it needs your judgment, and how to run it from the command line where that's possible.",
  desktop: 'Desktop',
  cli: 'CLI',
  availability: 'where you can use it',
  band: {
    eyebrow: 'Command line',
    title: 'Every heavy job also runs headless',
    description:
      'vsf resync, extract, combine, compare, review, check, fix timing, stats and plugin. Same engine as the app.',
    link: 'CLI documentation →',
  },
};

type FeatureCard = {
  title: string;
  description: string;
  slug?: string;
  guide?: string;
  cli?: boolean;
  shiftShortcut?: boolean;
  emphasis?: string;
};

export const featureGroups: {
  id: string;
  title: string;
  cards: FeatureCard[];
}[] = [
  {
    id: 'edit-and-time',
    title: 'Edit and time',
    cards: [
      {
        title: 'Waveform timing',
        description:
          "Click to place the edit cursor, drag to mark a range, drag cue edges with live duration and reading speed. Double-click a cue's end to fit it to reading speed.",
        slug: 'waveform',
      },
      {
        title: 'Scene changes and snapping',
        description:
          "Shot changes detected in the background, plus any you add or remove from the waveform's menu. Cue ends snap to them, with scene buffers from your profile.",
        slug: 'waveform',
      },
      {
        title: 'Cue editing',
        description:
          'Right-click a selection to merge, split, join two lines as dialogue, copy, paste at the cursor or delete. Check for hidden selected cues before editing. Each edit is one Undo.',
      },
      {
        title: 'Shift and align',
        description:
          'Shift or align selected, following or all cues, previewed live on the waveform, with one Undo.',
        shiftShortcut: true,
      },
      {
        title: 'Resync to another cut',
        description:
          'Move subtitles from one version of a programme to another by matching scene changes. Unclear cues are left for you.',
        slug: 'resync',
        cli: true,
      },
      {
        title: 'Interface language',
        description:
          'From VSF 0.4.0, use the desktop editor in English or French, even offline. Choose your language in Settings → Appearance and restart. Your subtitle text stays the same.',
        guide: 'getting-started/#choose-the-interface-language',
      },
    ],
  },
  {
    id: 'check',
    title: 'Check',
    cards: [
      {
        title: 'Quality checks and profiles',
        description:
          "Check reading speed, duration, gaps and line length against your team's profile. Review timing, text and trusted checker suggestions in Issues & Fixes.",
        slug: 'quality',
        cli: true,
      },
      {
        title: 'Timing repairs',
        description:
          'Review fixes for gaps, overlaps, reading speed and shot changes together. Tick what you want, see each trade-off, apply with one Undo.',
        slug: 'timing-repairs',
        cli: true,
      },
      {
        title: 'Spelling and typography',
        description:
          'English and French dictionaries and typography rules, aware of tags and markup.',
      },
      {
        title: 'Statistics',
        description:
          'CPS, reading speed and duration across a file or a range, with explicit counts.',
        cli: true,
      },
      {
        title: 'Plugins',
        description:
          'Run JavaScript checkers and fixes, including compatible scripts written for VisualSubSync.',
        cli: true,
      },
    ],
  },
  {
    id: 'review-with-your-team',
    title: 'Review with your team',
    cards: [
      {
        title: 'Review and comparison',
        description:
          "See changes between two versions, including split and merged cues and shifted blocks. Comment on changes, send a review package, and go round by round until it's done.",
        slug: 'review',
        cli: true,
        emphasis: 'Built in, no server',
      },
      {
        title: 'Translation with a reference',
        description:
          'Keep the original beside the line you write, with timing carried over in a target copy.',
        slug: 'translation',
      },
    ],
  },
  {
    id: 'video-formats-and-projects',
    title: 'Video, formats and projects',
    cards: [
      {
        title: 'Extract subtitles from video',
        description:
          'Pull text tracks out of MKV, WebM and MP4, and the fonts that come with ASS.',
        slug: 'extract',
        cli: true,
      },
      {
        title: 'Formats',
        description:
          'Edit SRT, ASS/SSA and WebVTT. Review a loss report before converting between SRT and ASS/SSA.',
      },
      {
        title: 'Rich subtitle editing',
        guide: 'signs/',
        description:
          'From VSF 0.4.0, style individual words, position a sign on a paused frame and review its motion.',
      },
      {
        title: 'Export variants',
        guide: 'export-variants/',
        description:
          'From VSF 0.4.0, create ASS and SRT copies in one pass. Review formatting loss and choose an encoding for each player.',
      },
      {
        title: 'Styles and fonts',
        guide: 'styles-fonts/',
        description:
          'Edit shared ASS styles, check for missing characters and attach fonts to the subtitle file.',
      },
      {
        title: 'Lyric timing',
        guide: 'lyrics/',
        description:
          'Time words or syllables against the audio, add rests and preview the highlight in ASS.',
      },
      {
        title: 'VisualSubSync projects',
        description:
          'Import .vssprj projects and review what can be brought over.',
      },
    ],
  },
];

export const reviewFlow = [
  {
    who: 'Author',
    title: 'Sends the subtitles',
    detail: 'As a file, the usual way.',
  },
  {
    who: 'Reviewer',
    title: 'Starts a review',
    detail: 'Edits the working copy while VSF keeps the original.',
  },
  {
    who: 'Reviewer',
    title: 'Comments and exports',
    detail: 'Adds comments to changes or cues and sends the review file.',
  },
  {
    who: 'Author',
    title: 'Answers each change',
    detail:
      'Keeps or reverts, replies and resolves, then sends the next round.',
  },
];

export const featureCommands = {
  review: `# Compare two versions and prepare files for the author
vsf compare original.srt revised.srt \\
    --package round-1.vsfreview --html round-1.html --embed-package

# Read package statistics and discussion
vsf review show round-1.vsfreview

# Merge two reviewers' packages into a new one
vsf review merge -o round-1.all.vsfreview sam.vsfreview teo.vsfreview`,
  extract: `# See what's inside
vsf extract --list "episode-01.mkv"

# Extract track 4 to a new file
vsf extract "episode-01.mkv" --track 4 -o "episode-01.fr.sdh.srt"`,
  resync: `vsf resync --source-video sintel-original.mp4 \\
    --source-subtitles sintel-original.en.srt \\
    --target-video sintel-other-cut.mp4 \\
    --output sintel-other-cut.en.srt --report sintel-resync.json`,
  quality: `vsf check --subtitles tos-quality.fr.srt --profile vsf-default
vsf stats --subtitles tos-quality.fr.srt --profile vsf-default`,
  timing: `# Preview and copy the review ID
vsf fix timing --subtitles tos-quality.fr.srt --profile vsf-default \\
    --fix gaps,speed --without-scenes

# Reproduce and apply the reviewed plan
vsf fix timing --subtitles tos-quality.fr.srt --profile vsf-default \\
    --fix gaps,speed --without-scenes --accept "$REVIEW_ID" \\
    --output tos-quality.fixed.fr.srt`,
};
