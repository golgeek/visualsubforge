// Linux versions named by the website's release markers. The release
// generator checks these against the successful package test matrix.
export const linuxVersions = {
  ubuntu: ['22.04', '24.04', '26.04'],
  debian: ['12', '13'],
  fedora: ['45'],
};

export const download = {
  title: 'Download VisualSubForge',
  description:
    'Choose a VisualSubForge package for macOS, Windows or Linux and follow the install steps.',
  released: 'Released',
  primary: 'For your computer',
  other: 'Other systems',
  mobile: {
    title: 'VisualSubForge is a desktop app',
    body: 'It runs on macOS, Windows and Linux. Pick your computer’s system below.',
  },
  beta: {
    title: 'Test the next release',
    warning:
      'A beta can replace your installed app. It keeps preferences separate. When you upgrade to stable or skip ahead to a newer beta series, you can review conflicting changes. Back up your settings and projects, then work on copies.',
    rollback: 'Back up settings and return to stable',
    feedback: 'Send beta feedback',
    sums: 'Beta checksums',
  },
  assetLabel: {
    macArm: 'Download for Apple silicon',
    macIntel: 'Download for Intel',
    windowsSetup: 'Download installer',
    linuxDeb: 'Download .deb',
    linuxTar: 'Tarball',
  },
  testedOn: 'Tested on',
  platformVersions: {
    ubuntu: `Ubuntu ${linuxVersions.ubuntu.join(', ')}`,
    debian: `Debian ${linuxVersions.debian.join(' and ')}`,
    fedora: `Fedora ${linuxVersions.fedora.join(', ')}`,
    arch: 'Arch Linux (x86-64)',
  },
  requirements: {
    mac: 'macOS 15 or later, on Apple silicon or Intel.',
    windows: 'Windows 10 or 11, 64-bit (x64). Uses Microsoft Edge WebView2.',
    linux: '64-bit Linux, x86-64 or ARM.',
  },
  hints: {
    mac: 'Not sure? Apple menu → About This Mac → Chip. “Apple M…” means Apple silicon.',
    windows:
      'The installer is for your user only and needs no admin rights. For the portable ZIP, extract the whole folder.',
    linux:
      'Debian and Ubuntu: take the .deb. The tarball installs for your user without root.',
  },
  install: 'Install',
  installLabel: 'Install steps by system',
  steps: {
    mac: [
      [
        'Open the disk image',
        'Pick Apple silicon or Intel to match your Mac (Apple menu → About This Mac → Chip).',
      ],
      ['Drag VisualSubForge onto Applications', 'Then eject the disk image.'],
      [
        'Open VisualSubForge from Applications',
        'The disk image and the app are Developer ID signed, notarized and stapled.',
      ],
    ],
    windows: [
      [
        'Run the installer',
        'For a portable copy, extract the whole Windows ZIP and open visualsubforge.exe. Both use Microsoft Edge WebView2.',
      ],
      [
        'If SmartScreen warns you',
        'Verify the download against SHA256SUMS. Then choose More info → Run anyway.',
      ],
      ['Start VisualSubForge from the Start menu', ''],
    ],
    linux: [
      [
        'Debian or Ubuntu: install the .deb',
        'In the folder where you saved it:',
      ],
      [
        'Other distributions: use the tarball',
        'It installs for your user only, without root. Add --system to install for everyone under /opt/visualsubforge.',
      ],
      [
        'Open VisualSubForge from your applications',
        'FFmpeg and the video player are included. If the app doesn’t start, run ~/.local/bin/visualsubforge in a terminal. It names any missing packages and prints the install command.',
      ],
    ],
  },
  removeDeb: 'Remove it later with',
  removeTar: 'The app goes to ~/.local/opt/visualsubforge. Remove it with',
  supported: 'Supported systems',
  tableHeaders: ['System', 'Versions', 'Package', 'Status'],
  more: 'More',
  github: 'GitHub',
  sums: 'Checksums',
  sumDescription:
    'Compare the SHA-256 of your download with this list, taken from the release’s SHA256SUMS file.',
  checksums: 'SHA256SUMS',
  sourceArchives: 'Source code (tar.gz, zip)',
  sourceTar: 'Source code (tar.gz)',
  sourceZip: 'Source code (zip)',
  allReleases: 'All releases',
  noFile: '—',
  rows: {
    macApple: ['macOS, Apple silicon', '15 or later', '.dmg'],
    macIntel: ['macOS, Intel', '15 or later', '.dmg'],
    windows: ['Windows x64', '10 or 11', 'setup .exe · .zip'],
    ubuntu: [
      'Ubuntu, x86-64 and ARM',
      linuxVersions.ubuntu.join(', '),
      '.deb · tarball',
    ],
    debian: [
      'Debian, x86-64 and ARM',
      linuxVersions.debian.join(', '),
      '.deb · tarball',
    ],
    fedora: [
      'Fedora, x86-64 and ARM',
      linuxVersions.fedora.join(', '),
      'tarball',
    ],
    arch: ['Arch Linux, x86-64', 'Rolling', 'tarball'],
    other: [
      'Other distributions with WebKitGTK 4.1 and glibc 2.35 or later',
      '—',
      'tarball',
    ],
    unavailable: ['Windows on ARM, Flatpak', '—', '—'],
  },
};
