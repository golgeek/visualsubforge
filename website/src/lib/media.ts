type Theme = 'light' | 'dark' | 'frame';
type Scene = {
  stem: string;
  themes: Theme[];
  widths: number[];
  height: number;
  sizes?: string;
  source?: 'preview' | 'packaged';
};

const full = [800, 1200, 1600, 2400];
const defaultWindow = [800, 1200, 1600, 2194];
const both: Theme[] = ['light', 'dark'];
const dark: Theme[] = ['dark'];

function packaged(stem: string, widths = full, height = 1511): Scene {
  return { stem, source: 'packaged', themes: both, widths, height };
}

function preview(stem: string, width: number, height: number): Scene {
  return {
    stem: 'ui-' + stem,
    source: 'preview',
    themes: both,
    widths: [width, width * 2],
    height: height * 2,
  };
}

export const scenes: Record<string, Scene> = {
  richStyle: preview('rich-style', 583, 486),
  richCoverage: preview('rich-coverage', 723, 309),
  richLyrics: preview('rich-lyrics', 780, 644),
  richWord: preview('rich-selection', 630, 480),
  richPosition: preview('rich-placement', 920, 630),
  richMotion: preview('rich-motion', 1024, 704),
  richRelease: preview('rich-variants', 1020, 700),
  vssColumns: {
    stem: 'ui-vss-columns',
    source: 'preview',
    themes: both,
    widths: [725, 1084],
    height: 150,
  },
  vssImport: preview('vss-import', 871, 412),
  vssGestures: preview('vss-gestures', 722, 248),
  firstCue: preview('first-cue', 941, 363),
  tracks: preview('tracks', 556, 222),
  palette: preview('palette', 580, 314),
  playback: preview('playback', 646, 38),
  find: preview('find', 824, 106),
  fix: preview('fix', 768, 64),
  comment: preview('comment', 591, 128),
  saveMenu: preview('save-menu', 377, 40),
  project: preview('project', 496, 398),
  reference: preview('reference', 582, 167),
  selection: preview('selection', 710, 160),
  h0: {
    stem: 'h0',
    themes: ['frame'],
    widths: [800, 1200, 1600, 1920],
    height: 800,
    sizes:
      '(max-width: 760px) calc((100vw - 32px) * 1.8), (min-width: 1200px) 1152px, calc(100vw - 48px)',
  },
  h1: { stem: 'h1', themes: both, widths: full, height: 1511 },
  t1: { stem: 't1-edge', themes: dark, widths: [800, 1568], height: 522 },
  m1: {
    stem: 'c1-cue-menu',
    themes: dark,
    widths: [800, 1512],
    height: 805,
    sizes: '(min-width: 1200px) 376px, (min-width: 861px) 31vw, 56vw',
  },
  m2: {
    stem: 's1-shift',
    themes: dark,
    widths: [520, 1029],
    height: 1176,
    sizes: '(min-width: 1200px) 258px, (min-width: 861px) 21vw, 38vw',
  },
  issues: preview('issues', 637, 567),
  inlineFix: preview('inline', 637, 433),
  checkedFixes: preview('checked', 637, 505),
  timingFix: preview('timing', 637, 373),
  q2: { stem: 'q2-timing', themes: both, widths: full, height: 1511 },
  l1: {
    stem: 'l1-translate',
    themes: dark,
    widths: defaultWindow,
    height: 1444,
  },
  x1: { stem: 'x1-tracks', themes: dark, widths: [520], height: 1300 },
  r1: { stem: 'r1-changes', themes: both, widths: full, height: 1511 },
  r2: { stem: 'r2', themes: ['light'], widths: full, height: 1507 },
  r3: { stem: 'r3', themes: both, widths: defaultWindow, height: 1444 },
  g1: { stem: 'g1-start', themes: both, widths: defaultWindow, height: 1438 },
  g2: packaged('g2'),
  g3: packaged('g3'),
  g5: packaged('g5'),
  g6: packaged('g6'),
  g7: packaged('g7', defaultWindow, 1444),
  g8: packaged('g8'),
  g9: packaged('g9'),
};

export const imageSizes = {
  hero: '(min-width: 1200px) 1152px, calc(100vw - 48px)',
  workflow:
    '(min-width: 1200px) 644px, (min-width: 861px) 54vw, calc(100vw - 48px)',
  docs: '(min-width: 1151px) 725px, (min-width: 801px) 680px, min(725px, calc(100vw - 50px))',
};
