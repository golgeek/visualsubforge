export const repository = 'https://github.com/golgeek/visualsubforge';
export const issueForms = `${repository}/issues/new/choose`;

export const site = {
  name: 'VisualSubForge',
  missingTitle: 'Page not found',
  missingBody: 'The page may have moved.',
  returnHome: 'Return home',
  description:
    'A free desktop subtitle editor inspired by VisualSubSync, for fansub teams and subtitlers.',
  skip: 'Skip to content',
  download: 'Download',
  source: 'Source code',
  github: 'Source code on GitHub',
  releaseNotes: 'Release notes',
  report: 'Report a problem',
  menu: 'Menu',
  main: 'Main',
  mobileNav: 'Main (mobile)',
  nav: [
    { title: 'Features', path: 'features/' },
    { title: 'Guides', path: 'guides/getting-started/', section: 'guides' },
    { title: 'CLI', path: 'cli/' },
    { title: 'About', path: 'about/' },
  ],
  commandLine: 'Command line',
  gettingStarted: 'Getting started',
  allGuides: 'All guides',
  privacy: 'No cookies, no analytics, nothing loaded from other sites.',
  product: 'Product',
  learn: 'Learn',
  project: 'Project',
  credit:
    'Film frames from Tears of Steel · (CC) Blender Foundation | mango.blender.org · CC BY 3.0.',
  freeSoftware: 'VisualSubForge is free software under GPL-3.0-or-later.',
  mediaProvenance: 'Media provenance',
  copy: 'Copy',
  copied: 'Copied',
  checksumAlgorithm: 'SHA-256',
  theme: 'Theme',
  themes: { auto: 'System', light: 'Light', dark: 'Dark' },
  alertFixture: 'Preview data · Downloads are disabled.',
  sampleUnavailable:
    'The guide sample pack is currently unavailable. The test media ZIP contains different files.',
  checkedWith: 'Sample walkthrough checked with',
  previewNote:
    'Editor examples show newer controls that may differ from the original walkthrough.',
};

export const releaseLabels = {
  mac: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
  pre: 'Pre-release',
  signedMac: 'Signed and notarized',
  signedWindows: 'Signed (SignPath)',
  unsigned: 'Unsigned',
  tested: 'Tested',
  untested: 'May work, untested',
  unavailable: 'Not available yet',
  unknown: 'Signing status unavailable',
  apple: 'Apple silicon',
  intel: 'Intel',
  windowsSetup: 'Windows installer',
  windowsZip: 'Portable ZIP',
  deb: 'Debian / Ubuntu (.deb)',
  tar: 'Other distributions (.tar.gz)',
  arm: 'ARM (arm64)',
};
