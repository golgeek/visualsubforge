export const mediaSources = {
  tears: {
    name: 'Tears of Steel',
    attribution: '(CC) Blender Foundation | mango.blender.org',
    sharing: 'https://mango.blender.org/sharing/',
    downloads: 'https://mango.blender.org/download/',
    english:
      'https://download.blender.org/demo/movies/ToS/subtitles/TOS-en.srt',
    french:
      'https://download.blender.org/demo/movies/ToS/subtitles/TOS-fr-Goofy.srt',
  },
  sintel: {
    name: 'Sintel',
    attribution: '© copyright Blender Foundation | durian.blender.org',
    sharing: 'https://durian.blender.org/sharing/',
    downloads: 'https://durian.blender.org/download/',
    english:
      'https://durian.blender.org/wp-content/content/subtitles/sintel_en.srt',
  },
  license: 'Creative Commons Attribution 3.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/3.0/',
  creditsUrl:
    'https://archive.blender.org/www/features-gallery/blender-open-projects/index.html',
};

export const about = {
  title: 'About VisualSubForge',
  intro:
    'VisualSubForge (VSF) is a desktop subtitle editor for macOS, Windows and Linux. It’s built around the audio waveform: you see each line in the sound, time it there, and check it before you deliver.',
  heritage: 'VisualSubSync heritage',
  heritageBody:
    'VisualSubForge is inspired by VisualSubSync, the waveform-centred editor many fansub teams used on Windows. It brings that way of timing subtitles to all three desktop systems and imports .vssprj projects. Its code was written from scratch.',
  software: 'Free software',
  softwareBody:
    'VSF is licensed under the GNU General Public License, version 3 or later.',
  softwareLink: 'The source code is on GitHub.',
  thirdParty:
    'Third-party components keep their own licences, listed with each release.',
  report: 'Report a problem or send a test report',
  reportVerb: 'Use the',
  reportLink: 'issue forms on GitHub',
  reportBody:
    'Include your VSF version and your system. Please share video or subtitles only if you have the right to publish them.',
  contribute: 'Contribute',
  contributeBody:
    'Code, documentation and test reports are welcome. Start with',
  translate: 'Add a language or correct a translation',
  privacy: 'Privacy',
  privacyBody:
    'This site sets no cookies, has no analytics and loads nothing from other sites. Your theme preference is saved in this browser.',
  media: 'Media credits',
  subtitles: 'Subtitles in screenshots',
  subtitlesBody:
    'The open-movie projects publish the English and French subtitles shown here. See which tracks and excerpts we used.',
  fonts: 'Fonts',
  fontsBody:
    'Inter and JetBrains Mono, SIL Open Font License, served from this site.',
};

export const provenance = {
  title: 'Media provenance',
  intro:
    'The film frames and subtitles on this site come from Blender’s open-movie projects.',
  films: 'Films',
  credits: 'Film credits',
  subtitles: 'Subtitle tracks',
  variations:
    'The screenshots show embedded renditions of the English and French Tears of Steel tracks. Timing, punctuation and line breaks can differ from the separately published SubRip files. The French track is credited by the project to Goofy.',
  stills: 'Images on this site',
  screenshots:
    'The Home film frame and social card crop the Amsterdam skyline from Tears of Steel. The screenshot gallery includes extracted and edited Tears of Steel subtitles, a comparison report showing English excerpts, and a resync preview that matches two edits of Sintel using its English subtitles. The on-page captions describe each scene.',
  synthetic:
    'The review example on Home is illustrative text written for this site.',
  sources: 'Official project downloads',
  en: 'English',
  fr: 'French',
};

export const samples = {
  title: 'Guide sample pack',
  intro:
    'These files are excerpts and adaptations of the open films and subtitle tracks listed above. Each uses the attribution and licence of its source.',
  file: 'File',
  changes: 'Source and edits',
  rows: [
    [
      'tos-guide.mp4',
      'The first two minutes of Tears of Steel, with stereo audio.',
    ],
    [
      'tos-guide.en.srt',
      'English captions for the clip, with a deliberate typo in cue 12.',
    ],
    [
      'tos-timing.en.srt',
      'The English captions with an intentionally late end for cue 8.',
    ],
    [
      'tos-quality.fr.srt',
      'Goofy’s French captions for the clip, with a deliberately short cue 4.',
    ],
    [
      'tos-reference.en.srt',
      'Unedited English cue text, used as the reference for translation.',
    ],
    [
      'tos-translation.fr.srt',
      'French captions with the last line of cue 4 removed for the exercise.',
    ],
    [
      'tos-review-original.en.srt',
      'Unedited English cue text, used as the common review base.',
    ],
    [
      'tos-review-revised.en.srt',
      'Two text edits and one split in the English captions.',
    ],
    [
      'sintel-original.mp4',
      'Sintel from 1:20 through 2:38, with stereo audio.',
    ],
    [
      'sintel-other-cut.mp4',
      'The same excerpt with its first five seconds removed.',
    ],
    [
      'sintel-original.en.srt',
      'English captions with times relative to the excerpt. One cue spanning two separately matched sections is left out.',
    ],
  ],
};
