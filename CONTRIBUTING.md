# Development workflow

[Current status](docs/status.md) records implementation and remaining gates. [Architecture](ARCHITECTURE.md) describes the implemented design. Public
contributor documentation does not depend on local research or task histories.

For UI wording changes and new languages, see [Translate the desktop interface](TRANSLATING.md). You can submit a translation directly on GitHub.

See the [website contributor guide](website/README.md) for public site changes.

## Working on a task

1. Define the focused outcome and acceptance criteria in the change description.
2. Read the relevant code, expected behavior and available context.
3. Explain consequential design choices before implementing them; update `ARCHITECTURE.md` with verified ownership/dependency changes and explain unimplemented proposals in the change description.
4. Implement one small, end-to-end behavior or one bounded feasibility experiment.
5. Validate it, record evidence, and update the relevant documentation.
6. Mark the change complete only when its acceptance criteria are met. Record remaining work explicitly.

Use short-lived branches and focused commits. A review description should explain the resulting behavior, significant tradeoffs, and exact validation commands/results. Keep decision records, task histories and legacy research local; do not add them to the public repository. Put validation results and evidence in PR descriptions only; keep public guides focused on current behavior, runnable checks and their limits.

## Release notes

Add a new `changes/<slug>.md` file for each user-facing change. Use a unique
issue number or a short lowercase name with hyphens. Write one line naming
the task and what someone can do, for example
`Editing: Press **Escape** to keep an edit and return to the waveform.`
Choose `Timing`, `Editing`, `Checking`, `Files`, `Review` or `Languages`. For an internal
change, write a reason such as `Internal: Update the Linux build cache.`
Internal entries stay out of the public notes. Leave merged entries in place.

Include a public `Languages:` entry in the same PR that adds a new interface
language, even for a partial translation. See the [two-file example](TRANSLATING.md#start-a-language).
PRs limited to adding or editing JSON files in existing non-English translation
folders can omit the note.

Dependabot updates to existing Cargo and npm dependency versions, their
lockfiles and pinned GitHub Actions can omit the note. Both PR review and
release publication check the committed changes. If you add a fix to a bot
branch, include a note for the combined change.

**Release notes** checks a PR as one squash. Run that workflow manually to
audit every first-parent commit since the most recent published tag, including
direct pushes. To cover a missed change, add an entry with a separate first
line containing `Covers: ` and its full commit SHA. A GitHub squash ending in
`(#123)` or a merge titled `Merge pull request #123 …` also accepts
`Covers: #123`.

Preview committed changes locally using the last published tag as the base.
For example, after v0.1.1 run `node scripts/release-notes.mjs --base v0.1.1`.
Run `node --test tests/release/notes.test.mjs` to check the generator.

## Definition of done

- Acceptance criteria met or explicitly revised with a reason.
- Relevant automated checks pass; unavailable platform checks are identified rather than implied.
- Errors, cancellation, and resource cleanup are handled where the change introduces them.
- Documentation and public status match the implementation.
- The change is understandable to someone learning Rust and Svelte.

For foundational features, add a short walkthrough tracing the UI action through application and domain code and back. Explain why ownership and state are arranged that way. Add walkthroughs when actual code exists.

## Validation strategy

- Domain tests cover timing invariants, editing operations, undo/redo, and parser/serializer behavior.
- Integration tests cover command boundaries, persistence failures, and media adapter lifecycle.
- UI tests cover important interactions, keyboard focus, and stale asynchronous responses.
- Actual desktop runs cover native playback, display scaling, rendering, and audio/video alignment on macOS, Windows, and Linux.

Compilation alone does not validate native playback. The media prototype must produce a platform evidence matrix.

## Commands and toolchains

For an end-to-end native build and launch on the current Apple Silicon Mac, use
[Build and run VSF](docs/build-macos.md). It builds FFmpeg, dav1d, libplacebo and mpv for the app and selects the pinned
ANGLE SDK. Audio candidates remain
experimental until the [native adoption gates](docs/native-runtime.md#remaining-adoption-gates) pass.

Run all commands from the repository root. Rust 1.101.0 (including rustfmt and Clippy) is selected by `rust-toolchain.toml`. Node 26.15.1 and its bundled npm 11.21.3 are pinned by `.nvmrc` and `package.json`. Commit both `Cargo.lock` and `package-lock.json`; use locked commands below rather than updating dependencies during routine setup.

### Prerequisites

- Install [rustup](https://rust-lang.org/tools/install/).
- macOS: install Xcode Command Line Tools (`xcode-select --install`) or select a full Xcode installation.
- Windows: install Visual Studio Build Tools with **Desktop development with C++**, the Windows SDK, and WebView2. Use the MSVC Rust toolchain.
- Ubuntu 24.04: `sudo apt-get update` followed by `sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`.
- Consult [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for other distributions. These are development environments, not a supported release-platform promise.

### Install and launch

For the app with media on macOS, Windows x64 or Linux amd64/arm64, follow
[the native build guide](docs/build.md): `make build`, optionally `make install`.
`make debug` produces a debugging app with the same native media support.

For the **media-free test/development shell**, with
[nvm](https://github.com/nvm-sh/nvm) loaded in your macOS/Linux shell:

```sh
nvm install
nvm use
node --version
npm --version
rustup show
npm ci
npm run tauri -- dev -- --locked
```

`nvm use` selects the version for the current shell; run it again in a new terminal. On Windows, install Node 26.15.1 with npm 11.21.3 using the official installer or a Windows-compatible version manager; POSIX nvm is not a Windows shell tool. CI reads `.nvmrc` directly through setup-node.

For native Windows ARM64 development, use the ARM64 Node distribution and Rust's `aarch64-pc-windows-msvc` host. Include **MSVC Build Tools for ARM64/ARM64EC** and a Windows SDK in the C++ build-tools installation; the default x64 compiler selection alone does not establish an ARM64 development environment. Verify `rustc -vV`, `node --version`, and `npm --version` before running the same locked checks below. The [status table](docs/status.md) distinguishes supplied-VM evidence from platform support.

Tauri starts Vite at `http://localhost:1420` and opens the desktop window. Port conflicts fail explicitly. Stop with Ctrl-C. `npm run dev` runs only the browser UI and is not evidence of desktop compatibility. This test-only shell needs no legacy checkout, FFmpeg or libmpv, but cannot open
projects containing media. Use the Make targets above for ordinary app testing.

### Checks

```sh
# Pure Rust only: no Node, system webview packages, or native media needed.
cargo check --locked -p subtitle-core
cargo test --locked -p subtitle-core
cargo clippy --locked -p subtitle-core --all-targets -- -D warnings

# Frontend and formatting.
npm run format:check
npm run lint
npm test
npm run build
npm run ipc:check
cargo fmt --all -- --check

# Whole workspace; build frontend assets before compiling the desktop shell.
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
cargo build --locked -p vsf-cli
npm run tauri -- build --debug --no-bundle -- --locked
```

`npm run build` includes strict Svelte/TypeScript checking; `npm run check` runs that step alone. `npm run format` and `cargo fmt --all` apply formatting. Prettier covers frontend and configuration files; Markdown is excluded; validate documentation links and run `git diff --check` separately.

The desktop plugin owner runs the `vsf` CLI beside its own executable as a bounded
helper. Normal `tauri dev` builds that CLI before starting Vite, and the desktop
test script and maintained package workflows already build/include it. For a
custom Cargo target, target directory or profile, build `vsf-cli` with matching
flags so the two binaries are siblings. The desktop never searches PATH for a
plugin runner. See the [desktop plugin workflow](docs/plugin-desktop.md) for
current controls and remaining acceptance gates.

[Write a local Spanish checker](docs/spanish-checker.md) with a JavaScript package, synthetic subtitles and a translated finding.

## Focused validation

Choose checks for the changed behavior; a zero-test harness or successful build
is not feature validation. Build frontend assets before any desktop compilation,
including IPC generation and native-feature tests.

| Change or investigation | Canonical commands and scope |
| --- | --- |
| IPC definitions | Run `npm run ipc:generate`, `npm run check` and relevant browser workflows; `npm run ipc:check` detects drift without rewriting files. Both IPC commands compile the desktop harness. See [generated IPC](src/lib/README.md#generated-ipc). |
| Browser interactions | [Browser workflow checks](tests/desktop/README.md#browser-workflow-checks): pinned Playwright, prerequisites, ports, receipts and failure controls. These use modeled IPC. |
| Desktop persistence and feature workflows | [Real desktop tests](tests/desktop/README.md): `npm run build:desktop-test` then `npm run test:desktop`, Linux wrappers and optional format/scene/duration/statistics/plugin/10k lanes. Supplied file selections exclude real choosers. |
| FFmpeg analysis and headless CLI | [Analysis commands](tests/fixtures/README.md#analysis-regression-commands) and [resync corpus](tests/fixtures/resync/README.md): fixtures, ignored integrations and Windows console cancellation. |
| Native policy and diagnostic tools | [Native controls](tests/native/README.md#native-oracle-controls) and [trace interpretation](tests/native/README.md#workflow-performance-observation). Synthetic controls do not establish device behavior or presentation latency. |
| Native builds and playback | [Mac build guide](docs/build-macos.md), [Windows](docs/native-runtime.md#windows-native-playback-experiment), [Linux](docs/native-runtime.md#linux-native-playback-experiment), and [runtime selection](docs/native-runtime.md#development-runtime-selection-notes). Keep exact SDK/runtime identities and adoption limits. |
| Documentation | Check relative paths and section anchors against tracked files plus intended additions, not local notes; run `git diff --check`. Preserve prerequisites, arguments and limitations when moving commands. |

Give each native command its own CI step on Windows, or set `$PSNativeCommandUseErrorActionPreference = $true` when commands must share a PowerShell step.

The desktop CI job builds frontend assets through the ordinary Tauri build hook before IPC and workspace checks. Later Tauri builds in that job reuse the checked assets with the CI configuration overlay.

On pull requests and pushes to `main`, [Checks](.github/workflows/checks.yml) and
[Optional desktop workflows](.github/workflows/desktop-lanes.yml) skip changes
confined to Markdown, `docs/`, `website/`, `.github/ISSUE_TEMPLATE/`,
`.github/workflows/website.yml`, or the root `LICENSE`. Checks still runs for
`LICENSE` and Markdown in the native cache input trees listed in its path filter.
The [desktop CI table](tests/desktop/README.md#desktop-ci-coverage) lists per-change
and weekly workflows, local commands and failure artifacts. Tag pushes always run the full Checks workflow. [Website](.github/workflows/website.yml)
runs root formatting and website linting on website changes. If required status
checks are added, use an always-running gate job for path-filtered workflows so
excluded pull requests receive a result.

See also [native build contracts](.github/workflows/native.yml). Configured jobs alone
are not evidence of hosted execution. Consult [release preparation](docs/releases.md)
for dated hosted/package results and [signing setup](docs/macos-signing.md) for
macOS credentials. Package creation does not establish release support.

For code navigation, start with the [architecture walkthrough](ARCHITECTURE.md#two-end-to-end-paths)
and [frontend owners](src/lib/README.md). Native devices, composition, focus,
real dialogs and physical input require separately identified desktop evidence.

## Dependency audits

The **Dependency audits** workflow checks the workspace and NSIS helper Cargo locks
against RustSec and runs npm audit on the app, website and screen reader harness,
including development packages. It reads committed files without installing project
dependencies. On dependency PRs, it compares the proposed merge with the base commit
and blocks new Rust vulnerabilities and new high or critical npm advisories per package
and lockfile. Existing findings stay visible in the summary. RustSec maintenance and
unsoundness warnings appear in the job log. The offline check uses the freshly
downloaded advisory database. It excludes registry yanks, which require a separate
crates.io index. A failed scan fails the job.

Run the workflow manually to check all outstanding findings at those thresholds.
It also runs weekly so new advisories surface without a dependency change. Keep
Dependabot alerts and updates enabled for notifications and proposed fixes.

The full scan reports two high-severity denial-of-service advisories in
`domutils` 3.2.2, [GHSA-42h4-gpjh-8xhf](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)
and [GHSA-67qx-9g9r-35qr](https://github.com/advisories/GHSA-67qx-9g9r-35qr).
Until 2027-02-01 UTC, only the single reviewed copy in each of the desktop
test tools and website build tools may pass with these findings. Keep input
to those tools trusted. New PR findings still block. The full scan blocks
again on expiry, critical severity, another copy or a different version.

Cheerio's selector stack needs the removed `domutils.isTag` API. Remove the
exception as soon as compatible fixes land. Check Cheerio selectors, website
fixture builds and static checks, desktop tests and a full audit before removal.
