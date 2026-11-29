# VisualSubForge (VSF)

VisualSubForge is a subtitle editor inspired by VisualSubSync's waveform-centered
workflow, built with Rust, TypeScript, Svelte and Tauri. It is a learning project
with experimental native media integration, not a release-ready editor.

The editor provides:

- UTF-8 SRT, ASS/SSA and WebVTT editing, cue operations, Undo/Redo, atomic saves
  and accepted-state recovery.
- [SRT cue copy and paste](docs/cue-editor.md#copy-and-paste-whole-cues) and [chronological SRT combine](docs/cue-editor.md#combine-srt-files-in-the-cli) in the CLI.
- [Automatic cue editing](docs/cue-editor.md), fixed-height issues and conservative single-cue fixes.
- Waveform navigation, timing gestures, scene detection and native subtitle preview.
- [Reviewed timing repairs in the dock or with `vsf fix timing`](docs/timing-repair-all.md), batch shifts/alignment, tag-aware text tools, quality
  checks, statistics and optional English/French language tools.
- ASS/SSA style and font authoring, reviewed separate-file SRT/ASS/SSA conversion,
  and experimental visual resynchronization through the desktop or CLI.
- [Embedded subtitle extraction](docs/subtitle-extraction.md) with a desktop track chooser, recovery, CLI and reviewed font embedding.

- [Version comparison](docs/version-comparison.md) and [offline review packages](docs/review-packages.md) for exchanging subtitle versions and comments in the desktop or CLI.
- [Projects and subtitle references](docs/projects.md), portable settings/profiles, reviewed VisualSubSync project import,
  manual translation references and a bounded JavaScript checker/fix plugin subset.

See the [current feature/platform matrix](docs/status.md) for supported scope,
linked feature contracts, test instructions and remaining gates.

## Try it

The [0.1.0 test release and downloads](https://github.com/golgeek/visualsubforge/releases/tag/v0.1.0)
target Apple Silicon and Intel Macs on macOS 15+, Windows x64 and
Linux amd64 and arm64. Check the release notes for tested distributions and Windows
installation prompts. Follow the [15-minute tester guide](docs/testing-v0.1.md)
with the synthetic media pack, then [send a test report](https://github.com/golgeek/visualsubforge/issues/new?template=test-report.yml).

## Start here

- [Build the native app](docs/build.md): `make build`, `make debug`, and `make install`.
- [Set up development and tests](CONTRIBUTING.md#install-and-launch).
- [Understand the architecture](ARCHITECTURE.md) and trace
  [frontend ownership](src/lib/README.md).
- [Run actual desktop workflows](tests/desktop/README.md), generate
  [synthetic fixtures](tests/fixtures/README.md), or inspect
  [native diagnostic tools](tests/native/README.md).
- [Prepare preview packages](docs/releases.md) and review
  [native adoption requirements](docs/native-runtime.md#remaining-adoption-gates).

The Make builds include native media on each configured platform. The low-dependency Cargo/Tauri
default is retained for editor tests without playback; it cannot open projects
containing media. Neither build requires a legacy checkout. Browser previews use modeled IPC in explicit test fixtures. Rust owns
accepted documents and history; unapplied frontend drafts remain separate.
Recovery restores accepted content, not drafts or Undo history, and requires Save As.

Native Mac ANGLE/Metal, Windows D3D11 and Linux GTK playback remain opt-in
experiments. Builds, VM trials and bounded native checks do not establish physical
GPU/audio, input, composition, latency or distribution acceptance. Format-specific
preservation and preview limits remain visible in the [status matrix](docs/status.md).

## Independence and licensing

The application builds without VisualSubSync. Its checkout is an optional,
unchanged behavior reference, not a build or runtime dependency. No legacy code
or assets have been imported.

VisualSubForge's original code is licensed under the GNU General Public License,
version 3 or (at your option) any later version. See [LICENSE](LICENSE). It comes
without any warranty. Third-party code and dependency patches retain their own
licenses, notices and provenance; a complete inventory of dependencies actually
included in each release remains required.
