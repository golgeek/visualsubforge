import { featureCommands } from './en-features';

export const cli = {
  option: 'Option',
  argument: 'Argument',
  command: 'Command',
  code: 'Code',
  meaning: 'Meaning',
  missingDescription: '—',
  exitCodesUnavailable: 'This command’s help does not list exit codes.',
  desktop: 'In the app',
  aliases: {
    mac: 'alias vsf="/Applications/VisualSubForge.app/Contents/MacOS/vsf"',
    windows: 'Set-Alias vsf "$env:LOCALAPPDATA\\VisualSubForge\\vsf.exe"',
  },
  diagram: {
    source: 'Source cut',
    target: 'Target cut',
    missing: 'Removed scene',
    unresolved: 'Unresolved',
    caption:
      'VSF finds scene changes in both videos and matches them in order. Each cue follows its part of the programme. The removed scene has no destination, so its cues stay unresolved.',
  },
  commands: [
    {
      name: 'resync',
      slug: 'resync',
      description:
        'Move subtitle timings to another cut of the programme by matching visual content.',
      video: 'Yes',
    },
    {
      name: 'extract',
      slug: 'extract',
      description: 'List or extract embedded text subtitle tracks.',
      video: 'Reads the container',
    },
    {
      name: 'combine',
      slug: 'combine',
      description: 'Merge SRT files or SRT from stdin in chronological order.',
      video: 'No',
    },
    {
      name: 'export',
      slug: 'export',
      description: 'Convert subtitles to a new file and review any losses.',
      video: 'No',
    },
    {
      name: 'compare',
      slug: 'compare',
      description:
        'Compare two versions and optionally write a review package or HTML report.',
      video: 'No',
    },
    {
      name: 'review',
      slug: 'review',
      description: 'Show or merge review files.',
      video: 'No',
    },
    {
      name: 'check',
      slug: 'check',
      description:
        'Check text subtitles against a profile or inspect binary EBU STL.',
      video: 'No',
    },
    {
      name: 'fix timing',
      slug: 'fix-timing',
      description:
        'Preview gap, reading-speed and shot-change repairs, then write the reviewed plan to a new file.',
      video: 'No. Cut times use JSON.',
    },
    {
      name: 'stats',
      slug: 'stats',
      description: 'Summarize CPS, reading speed, duration and other metrics.',
      video: 'No',
    },
    {
      name: 'plugin',
      slug: 'plugin',
      description:
        'Run local JavaScript checks, preview fixes and apply a reviewed fix.',
      video: 'No',
    },
  ],
  recipes: {
    resync: featureCommands.resync,
    extract: `for f in ./*.mkv; do [ -f "$f" ] || continue; vsf extract "$f" --track 4 -o "\${f%.mkv}.fr.srt" || exit "$?"; done`,
    gate: `vsf check --subtitles tos-quality.fr.srt --profile vsf-default \\
    --json > check.json`,
    timing: featureCommands.timing,
    review: `vsf compare tos-review-original.en.srt tos-review-revised.en.srt \\
    --package round-1.vsfreview --html round-1.html --embed-package`,
  },
  examples: {
    extract: 'vsf extract --list extract-example.mkv --json',
    combine: `vsf combine first.srt second.srt --output combined.srt
printf '%s\\n' '1' '00:00:01,000 --> 00:00:03,500' 'Example cue.' '' | \\
    vsf combine --output combined-from-stdin.srt`,
    compare: `vsf compare tos-review-original.en.srt tos-review-revised.en.srt \\
    --package round-1.vsfreview --json`,
    review: 'vsf review show round-1.vsfreview --json',
    check:
      'vsf check --subtitles tos-quality.fr.srt --profile vsf-default --json',
    checkStl: 'vsf check --subtitles captions.stl --json',
    stats:
      'vsf stats --subtitles tos-quality.fr.srt --profile vsf-default --json',
    timing: `${featureCommands.timing.split('\n\n')[0]} --json`,
    plugin: `vsf plugin preview --subtitles captions.srt \\
    --package examples/plugins/trim-trailing/manifest.json --json`,
    resync: `${featureCommands.resync} --json`,
  },
};
