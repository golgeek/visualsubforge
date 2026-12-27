# VisualSubForge

**Time every line against the waveform, then check it before you ship.**

VisualSubForge is a free, open-source desktop subtitle editor for SRT, ASS/SSA and WebVTT with waveform timing, quality checks and review on macOS, Windows and Linux.

[![Latest release](https://img.shields.io/github/v/release/golgeek/visualsubforge)](https://github.com/golgeek/visualsubforge/releases) [![License: GPL-3.0-or-later](https://img.shields.io/badge/license-GPL--3.0--or--later-blue)](LICENSE) [![CI checks](https://github.com/golgeek/visualsubforge/actions/workflows/checks.yml/badge.svg)](https://github.com/golgeek/visualsubforge/actions/workflows/checks.yml)

[Website](https://visualsubforge.app/) · [Download](https://visualsubforge.app/download/) ([GitHub releases](https://github.com/golgeek/visualsubforge/releases)) · [Guides](https://visualsubforge.app/guides/getting-started/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/public/media/h1-dark-1600.webp">
  <source media="(prefers-color-scheme: light)" srcset="website/public/media/h1-light-1600.webp">
  <img src="website/public/media/h1-light-1600.webp" alt="French subtitles for Tears of Steel in VisualSubForge. Cue 4 is selected on the waveform, its text appears over the video, and the cue editor flags its reading speed.">
</picture>

*Tears of Steel* frame and subtitles. (CC) Blender Foundation | [mango.blender.org](https://mango.blender.org/sharing/) · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).

## What it does

- In development and 0.4.0 beta builds, [choose English or French for the desktop interface](docs/settings-shortcuts.md#interface-language) or select **Automatic** to follow your system language. Both languages work offline. [Contribute a translation](TRANSLATING.md) on GitHub.
- Drag cue edges on the waveform, loop a line to hear it again, and snap its end to a shot change.
- [Edit cues together](docs/cue-editor.md). Copy, paste or merge a selection, or shift its timing as a group.
- Check reading speed, line length and gaps against your team’s profile. In 0.4.0 beta.3, [Issues & Fixes](docs/subtitle-quality.md#desktop-checking) brings timing, text and trusted checker suggestions together. Apply the checked fixes in one Undo step.
- Compare two subtitle versions line by line. Exchange comments and revisions in an [offline review package](docs/review-packages.md).
- Translate with a [read-only reference](docs/manual-translation.md#workflow) beside the line you’re writing.
- [Extract an embedded subtitle track](docs/subtitle-extraction.md) and edit it with the video open.
- [Create and edit ASS/SSA styles](docs/style-authoring.md) and apply them to dialogue cues.

## Rich subtitle editing

**Requires a development or 0.4.0 beta build.** [Try the station example](docs/episode-release.md) to
format one word, drag a sign into position and check two speakers without
moving the sign. ASS and SSA carry named styles. ASS also supports the new
motion and lyric tools. Ordinary SRT still works without any setup.

See the [rich subtitle editing guide](https://visualsubforge.app/guides/signs/).

## Export variants

**Requires a development or 0.4.0 beta build.** [Export variants](https://visualsubforge.app/guides/export-variants/) prepares an ASS
master, an extended SRT with player-dependent positioning and an SRT without
extra tags. The default names group these files and the optional ANSI copy
under the same prefix in your chosen folder, for example `E03.export.ass`
and `E03.export.ansi.srt`. Keep basic emphasis or choose plain text without
emphasis. [Check the encoding](docs/episode-release.md#check-the-encoding)
when an older file or player needs a specific Windows code page. Open
**File → Export Variants…** to review text substitutions in one output,
choose rounding for ASS or replace a previous export. Standalone Save
continues to work after export.

## Coming from VisualSubSync?

VisualSubForge is inspired by VisualSubSync’s waveform-first way of timing subtitles.
[Import a `.vssprj` project](docs/legacy-project-import.md) and review what carried over. VisualSubForge reports anything it couldn’t import.

To bring your checkers too, open **Tools → Subtitle Plugins** and
[import a trusted `jsplugin` folder](docs/plugin-desktop.md#import-a-vss-folder).
Review the scripts before enabling them. You can run VSS and native VSF
checkers together and preview each fix before applying it.
Plugin authors can [translate actions, findings, statuses and column titles](docs/plugin-api.md#translate-plugin-text) with local JSON files.
See [which VSS features have been tested](docs/plugin-api.md#vss-general-plugins).

## Command line

Check a subtitle file against the default quality profile with the `vsf` CLI.

```sh
vsf check --subtitles bluray.en.srt --profile vsf-default
```

**Preview in development and 0.4.0 beta builds.** For older SRT, ASS or SSA files, `vsf check` and `vsf stats` report encoding
guesses on standard error. Use `--encoding windows-1250`, `windows-1251`,
`windows-1252`, `iso-8859-15` or `cp932` for a known code page. WebVTT requires UTF-8.

See the [command line guide](https://visualsubforge.app/cli/) for more commands and examples.

## Try it and send feedback

The [download page](https://visualsubforge.app/download/) keeps stable packages first. When a newer beta is available, expand **Test the next release** for separate downloads and checksums. Beta installers can replace the stable app. [Back up settings](docs/settings-shortcuts.md#testing-a-beta), back up projects and work on copies. The 0.4.0 beta keeps preferences separate from 0.3.1. When you upgrade to stable 0.4.0 or later, or skip straight to a newer beta series, VSF combines compatible changes and flags conflicts in [Settings review](docs/settings-shortcuts.md#settings-review).

[Download VisualSubForge](https://visualsubforge.app/download/) and follow the [15-minute guide](docs/testing-v0.1.md) with the **VisualSubForge-…-test-media.zip** asset for your version on [GitHub Releases](https://github.com/golgeek/visualsubforge/releases).
Found a problem? [Send a test report](https://github.com/golgeek/visualsubforge/issues/new?template=test-report.yml).

## Build and contribute

- [Build the desktop app](docs/build.md) with `make build`.
- [Set up a development environment](CONTRIBUTING.md#install-and-launch).
- [Translate the desktop interface](TRANSLATING.md) or suggest a wording correction on GitHub.
- [Explore the architecture](ARCHITECTURE.md).
- [Check feature and platform coverage](docs/status.md#feature-and-platform-matrix).
- [Run the desktop tests](tests/desktop/README.md).

## License

VisualSubForge is licensed under [GPL-3.0-or-later](LICENSE).
The project is independent of VisualSubSync. It includes no code or assets from VisualSubSync.
