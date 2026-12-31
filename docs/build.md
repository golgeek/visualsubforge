# Build the native app

From the repository root, after the one-time setup below:

```sh
make build          # Optimized app with native media
make install        # Build and install it (optional)
make debug          # Native app with debug symbols and webview devtools
make debug install  # Install the debug app instead
```

All three platforms include native playback, FFmpeg/ffprobe and the plugin CLI.
`make` alone means `make build`. These are local builds for your own machine;
[release packaging](releases.md) additionally inventories sources/licenses and
handles release signing. Native media retains its [experimental limits](native-runtime.md).

| Platform | Finished build (`release` or `debug`) | `make install` destination |
| --- | --- | --- |
| macOS, Apple Silicon or Intel | `target/native/macos/release/package/VisualSubForge.app` | `~/Applications/VisualSubForge.app` |
| Windows x64 | `target/native/windows/release/package/VisualSubForge/visualsubforge.exe` | `%LOCALAPPDATA%\Programs\VisualSubForge`, with a Start menu shortcut |
| Linux amd64 and arm64 | `target/native/linux/release/package/` | Portable tarball with user installer and a thin Debian package |

Open the `.app` or `.exe` directly, or launch VSF from the desktop after installing.
Quit an existing VSF instance before replacing its installation. On macOS and
Windows, `INSTALL_DIR=/path/to/apps make install` changes the parent install directory.
No administrator access is needed there. Windows requires WebView2 already installed.
Linux installation prompts for sudo; never run the build itself as root.

## Identify a build

Check **About VisualSubForge**, **Help → Playback Diagnostics**, or
`vsf --version`. A clean checkout at a single `vX.Y.Z` release tag shows that
version. Other Git builds show **Development**, the short commit and its
commit date, or **modified** for edits to tracked files. A shallow clone
without tags still shows the commit. A plain source snapshot shows
**Development · source archive**. These checks use local metadata only.

Keep the development manifests at `0.0.0`. The release workflow stamps an
isolated checkout with the chosen tag. Its application source archive includes
the generated manifests and `build/.vsf-release` so building from those sources
preserves the release identity without Git.

## Common tools

- GNU Make 3.81 or newer and Bash. On Windows use MSYS2's `make`, not `nmake`.
- Rustup (the repository selects Rust 1.101.0).
- Node 26.15.1 with npm 11.21.3. With POSIX nvm, run `nvm install && nvm use`.
- Native Python 3.11 or newer; validation uses 3.14.7. Use `PYTHON=python` if that
  is its command name. Python remains required by the existing SDK/package helpers;
  Make owns dependency ordering, app profiles, packaging and installation.
- Git and network access for source/dependency downloads. Use a checkout path
  without whitespace, as required by the native Make target paths.

The build installs pinned Meson/Ninja into a private virtual environment and
runs `npm ci` when the local install stamp is missing or a Node/npm input changes. CI installs dependencies on every build. OS development packages are installed once, explicitly below.

## macOS setup

Select full Xcode (not just Command Line Tools), complete its first-launch setup,
and install [Homebrew](https://brew.sh/). Then:

```sh
brew install libass little-cms2 shaderc xxhash xz nasm pkg-config python
nvm install && nvm use
make build
```

Make builds FFmpeg 8.1.2 and dav1d from verified upstream archives, then builds
libplacebo and mpv against that SDK. Library discovery is limited to the selected
SDKs, macOS system libraries and the prerequisite Homebrew formulae. You can
keep an existing Homebrew FFmpeg installation. The packaged app carries its
own media tools and libraries.

ANGLE keeps its own recorded deployment target and is rebuilt only when ANGLE
itself is updated. Reuse the matching SDK selected by `make paths` across
worktrees. A first-time source build of ANGLE requires Xcode’s Metal toolchain.
The release workflows restore the pinned SDK for each architecture. FFmpeg, dav1d, libplacebo and mpv are compiled for macOS 15.0.
Hosted packages reject a Mach-O that needs a newer system. A local build records
the actual floors of its installed dependencies. The assembly receipt lists
every FFmpeg library edge and its resolved source and destination.

## Native Linux setup

Build in the Ubuntu 22.04 container for the host architecture. The two
digest pins and the apt package list are in
[`linux-package.yml`](../.github/workflows/linux-package.yml). Enable Jammy
source indexes for bzip2 and other matching system inputs. Add the Noble
**source-only** index for the pinned shader and text sources. Select the
project's Node, Rust and Python toolchains and run `make build`, then install
the tarball or Debian package from `target/native/linux/release/package/`.

Make builds checksum-pinned FFmpeg 8.1.2 and dav1d 1.5.5 before libplacebo
and mpv. It builds libdovi 3.4.0 with its locked Rust dependencies and cargo-c.
The SDK compiles a private bzip2 archive from the matching Ubuntu source
package for FFmpeg. A separate distribution FFmpeg generates the synthetic
test media. Both shipped tools come from the private SDK. The native source
archive includes the shader and text sources, the FFmpeg and dav1d releases,
and the source for headers embedded in libplacebo. The host supplies GTK,
WebKitGTK and the display and audio drivers.
The assembler selects the direct system SONAMEs from each architecture’s ELF receipt
and writes their distribution providers to `share/doc/visualsubforge/runtime-packages.tsv`.
The launcher, clean-image installs and Debian Depends use these providers. The VA loaders are startup
dependencies even when libmpv falls back to software decoding. Run the
installed app from a graphical desktop with a working desktop portal.

## Windows x64 setup

Install native Windows Python, Git, Rustup using the MSVC host, the pinned Node/npm,
WebView2, Visual Studio Build Tools with **Desktop development with C++** and a
Windows SDK, and [MSYS2](https://www.msys2.org/).
In its CLANG64 shell, update MSYS2 using its documented update procedure and install:

```sh
pacman -S --needed git make diffutils patch curl tar lzip \
  mingw-w64-clang-x86_64-clang mingw-w64-clang-x86_64-pkgconf \
  mingw-w64-clang-x86_64-nasm mingw-w64-clang-x86_64-libplacebo \
  mingw-w64-clang-x86_64-libass mingw-w64-clang-x86_64-luajit \
  mingw-w64-clang-x86_64-libjpeg-turbo mingw-w64-clang-x86_64-lcms2 \
  mingw-w64-clang-x86_64-dav1d \
  mingw-w64-clang-x86_64-zlib mingw-w64-clang-x86_64-bzip2 mingw-w64-clang-x86_64-xz
```

Open the **x64 Native Tools Command Prompt for VS**, then start CLANG64 while
inheriting its MSVC environment (adjust the MSYS2 location if needed):

```bat
set MSYS2_PATH_TYPE=inherit
C:\msys64\msys2_shell.cmd -defterm -here -no-start -clang64
```

In that shell, enter the repository and run `make build PYTHON=python` or
`make install PYTHON=python`. Native Windows Python, Node/npm, Rust, `cl.exe` and
`lib.exe` must be on PATH. The recipe pins the MSVC linker explicitly so the
MSYS `link` utility cannot be selected accidentally. FFmpeg/mpv use CLANG64;
Rust uses MSVC and an import library generated from the exact mpv DLL being bundled.

The Linux portable installer checks executable permissions as well as content
hashes on installation and reinstallation. If an extracted or installed command
lost execute permission, the installer reports its path. Restore its permissions
from the original archive and rerun the installer.

## Rebuilds and diagnostics

Run the same Make command after editing. Rust rebuilds incrementally. Successful
native SDK stages are reused under `target/native/<platform>/<library>/<key>`.
Each library hashes its own recipe and build inputs. ANGLE uses its pinned manifest,
build helpers, architecture, Xcode and macOS SDK versions. mpv/libplacebo use their
recipes, patches, compiler flags and selected pkg-config dependency versions and
prefixes (including optional dependency availability). Windows FFmpeg uses its
recipe and the specific MSYS2 build/runtime packages it consumes. mpv includes the
private libplacebo/FFmpeg key; the Windows import SDK includes the mpv key.
Unrelated installed packages, packaging scripts and other platforms' recipes do
not invalidate Mac libraries. `cache-inputs.json` records the inputs and keys for
diagnostics. Keep the dependency probes in `scripts/native-cache.py` aligned with
recipe changes. A completion
marker is written only after the stage succeeds. Do not edit cached SDK files;
remove the affected cache directory to rebuild a damaged cache.

One build per platform is admitted at a time, including separate Make processes.
Failed stages keep their logs and are moved aside on retry. Failed packaging
leaves the last completed app intact. After a successful replacement, the build retains the previous
package in `target/native/<platform>/<profile>/.package.backups/previous-<pid>`.
macOS and Windows installs use the same layout in the chosen install directory,
under `.VisualSubForge.app.backups/` and `.VisualSubForge.backups/` respectively.
Publishers from different checkouts share a lock beside the canonical destination.
A busy installation reports the lock path. If a publisher was killed, verify
that the recorded process has stopped before removing the lock directory.
The publisher marks the backup directory with a regular file named
`.visualsubforge-publisher`. It refuses to use an unmarked directory or a symlink.
Backup names gain a `-1` suffix on collision and never end in `.app`.

The next successful publish retries cleanup of any older, locked backups it reported.
Older publishers left sibling directories such as `package.previous-*` or
`VisualSubForge.app.previous-*`. Their ownership is unknown. The publisher leaves
them in place in both build and install directories. You can remove them by hand
after checking their contents. After a forced kill, check that all build
processes stopped before removing `target/native/<platform>/build.lock`.

`make build JOBS=3` limits native compilation parallelism (1–16 jobs). `make -j` does not run
multiple app profiles concurrently. Debug and release app outputs are separate;
both use the same tested native SDKs. Debug enables Rust symbols and Tauri devtools,
not the desktop-test instrumentation or hot reload.

For SDK diagnostics and individual recipes, see the [native maintenance contract](native-runtime.md)
and [manual macOS recipes](build-macos-manual.md). Direct Cargo/Tauri commands
without native features remain available for media-free editor tests; they cannot
open media projects.

## Shared release compilation

The preview-package workflows call `make app JOBS=3`: the same SDK and GUI/CLI
prerequisites used by `make build`, stopping before local bundle assembly.
They then collect matching sources/notices, assemble audited release packages,
and run their existing installation/signing checks. Normal tests and the
render/baseline/candidate native experiments retain their focused commands.

`make paths` selects the toolchain and records
`target/native/<platform>/build-paths.json` without compiling. The macOS workflow
uses ANGLE’s own key and selected path for its ANGLE cache. Make also records them before each
app build, so packaging and failure-evidence steps use the selected SDKs and
Cargo target directory. `scripts/native-build-paths.py github <manifest>` exports
only the validated per-library paths/keys and Cargo path to GitHub Actions; it does
not build or select dependencies.
