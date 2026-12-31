# Preview dependency review

The current Windows and Ubuntu feature candidates are the October18 builds
documented below. The initial table preserves the October12 baseline audits;
the [manual acceptance guide](preview-acceptance.md) links the current downloads.

Runtime correction, 2026-10-12: the original Mac candidates from 38205417832
are withdrawn after reproducing a hardened-runtime termination in mpv's unused
LuaJIT `stats` script. The audited replacements below disable those scripts;
both pass hardened initialization and Apple notarization. The exact ARM download
also passes native smoke and older-project restoration on macOS 27. See
[manual acceptance](preview-acceptance.md) for the remaining device/install gates.

This review concerns the actual candidate artifacts below. A completed collector
means that its declared inputs were captured; it is not, by itself, a review of
all code embedded in a binary. Release publication and manual runtime acceptance
remain separate gates in [releases.md](releases.md).

## Development subtitle tools

The application pins `encoding_rs` 0.8.44 ((Apache-2.0 OR MIT) AND
BSD-3-Clause) for strict conversion and `chardetng` 1.0.0 (Apache-2.0 OR
MIT) for offline suggestions. Detection never chooses the interface language.
The desktop pins `fontdb` 0.24.0 (MIT, fontconfig without default features)
for the shared installed-family index and `ttf-parser` 0.25.1 (MIT OR
Apache-2.0, std) for glyph checks. The index is lazy. Font scans read
bounded files on the worker. They do not embed or install fonts.
The release audit must include these dependencies and notices.

## Plugin and desktop security updates

The worker now uses the MIT-licensed rquickjs 0.15.0 family and its bundled
QuickJS-NG snapshot for [RUSTSEC-2026-0709](https://rustsec.org/advisories/RUSTSEC-2026-0709.html).
The worker checks the byte limit before validating the result as UTF-8.
An invalid exception string falls back to a bounded diagnostic. The process
boundary and resource limits still apply. Collect the engine license and the
upstream notice for rquickjs-core from its packaged Git revision.

For Linux, zbus 5.19.2 and zvariant 5.15.2 address the D-Bus disconnection
and memory advisories. Tao 0.37.2 checks for failed X11 display opens.
GLib 0.18.5 still carries a VariantStrIter soundness warning in the GTK 0.18
dependency graph. Recheck it when upgrading GTK and WebKit together.

## Desktop text clipboard

The desktop shell pins **arboard 3.7.0** (MIT OR Apache-2.0) with default
features disabled. Only Linux enables `wayland-data-control`. The desktop
uses the Rust text API. The locked platform dependencies are:

| Target | Backends and platform transitives |
| --- | --- |
| macOS | `objc2` 0.6.4 and the AppKit and Foundation bindings 0.3.2 access the system pasteboard. |
| Windows | `clipboard-win` 5.4.3 (BSL-1.0) depends on `error-code` 3.4.0. arboard also uses `windows-sys` 0.61.2 and its `windows-link` dependency. |
| Linux | `x11rb` and `x11rb-protocol` 0.13.2 (MIT OR Apache-2.0) support X11, with `gethostname` and `rustix`. `wl-clipboard-rs` 0.9.5 (MIT OR Apache-2.0) adds Wayland client, backend and protocol crates, including `wayland-protocols-wlr`, plus `os_pipe` and `tree_magic_mini`. A Wayland session without a supported data-control protocol needs an accessible XWayland clipboard. |

The application source collector follows Cargo's target-specific dependency
graph and records each resolved registry archive, lockfile checksum and notice.
The published `clipboard-win` crate omits its license file, so the collector
retrieves the notices from the upstream revision recorded in the crate. See the pinned
[arboard platform implementation](https://github.com/1Password/arboard/tree/5f5c8637911ba219edee619105a19b4f74e66a9f/src/platform).

The Linux desktop directly depends on `webkit2gtk = "=2.0.2"` (MIT) for
`WebViewExt::execute_editing_command`. Tauri/wry already resolve this version.
The direct dependency adds no crate versions or optional features. The Edit
menu uses the webview on its main thread. Whole-cue clipboard IO continues to
use the Rust clipboard owner.

## Windows release inventory and signing preparation

The Windows release uses **tauri-winres 0.3.6** (MIT), already locked through
`tauri-build`, as a direct build dependency of the CLI for its PE version resource.
The CLI also serves as the application’s plugin helper. NSIS, the GUI and the CLI
record the same product, publisher, version and copyright. The metadata check
binds FFmpeg and ffprobe to their original build and records their own fields.

The [Windows package inventory](https://github.com/golgeek/visualsubforge/actions/runs/44834011693)
contains 27 MSYS2 packages supplying shipped DLLs. The table records their
package declarations and retained upstream notices. The release build captures the actual versions,
licenses, signatures and hashes again. For application crates and npm packages
see `application-inventory.json` and its notices. For the native, installer and
compiler inputs see `native-inventory.json`, the installer inventory and the
platform evidence described below.

| Shipped package | Audited version | License or notice |
| --- | --- | --- |
| brotli | 1.2.1-1 | MIT |
| bzip2 | 1.0.8-4 | bzip2-1.0.6 |
| dav1d | 1.5.5-1 | BSD-2-Clause |
| expat | 2.10.0-1 | MIT |
| fontconfig | 2.18.4-1 | Fontconfig permissive notices |
| freetype | 2.15.0-1 | GPL-2.0-or-later OR FTL |
| fribidi | 1.0.18-1 | LGPL-2.1-or-later |
| gettext-runtime | 1.0-1 | GPL-3.0-or-later AND LGPL-2.1-or-later |
| glib2 | 2.90.1-1 | LGPL-2.1-or-later |
| graphite2 | 1.3.15-1 | LGPL-2.1-or-later |
| harfbuzz | 15.2.0-1 | MIT |
| lcms2 | 2.20-1 | MIT AND GPL-3.0-or-later |
| libass | 0.17.5-1 | ISC |
| libc++ | 23.1.5-1 | Apache-2.0 WITH LLVM-exception |
| libdovi | 3.4.0-1 | MIT |
| libiconv | 1.19.1-1 | LGPL-2.1-or-later, documentation:GPL-3.0-or-later |
| libjpeg-turbo | 3.2.1-1 | IJG, BSD-style and zlib notices |
| libplacebo | 7.387.0-1 | LGPL2.1 |
| libpng | 1.6.59-2 | libpng notices |
| libunibreak | 7.0-1 | Zlib |
| luajit | 2.1.1793275035-1 | MIT |
| pcre2 | 10.49-2 | BSD-3-Clause |
| shaderc | 2026.4-1 | Apache-2.0 |
| spirv-cross | 1~1.4.363.0-1 | Apache-2.0 |
| vulkan-loader | 1~1.4.363.0-1 | Apache-2.0 |
| xz | 5.8.4-1 | 0BSD AND LGPL-2.1-or-later AND GPL-2.0-or-later |
| zlib | 1.4-2 | Zlib |

| Other shipped code or installer input | License evidence |
| --- | --- |
| Custom FFmpeg 8.1.2 libraries and tools | This build reports LGPL-3.0-or-later, with version 3 enabled and GPL/nonfree disabled. |
| Custom mpv at `c1529642089b` with the repository patches | The build receipt enables mpv’s GPL-2.0-or-later configuration. |
| Tauri 2.12.0 bundler template and nsis_tauri_utils 0.5.3 helper | The pinned sources carry the MIT and Apache-2.0 alternatives. The helper’s locked Rust inputs have their own notices. |
| NSIS 3.11 stub and plugins | NSIS’s COPYING specifies the zlib/libpng license by default, the bzip2 license for bzip2 and CPL-1.0 for its LZMA module. The installer archive preserves the distribution and per-plugin notices. |
| WebView2Loader static library from Microsoft.Web.WebView2 1.0.3800.47 | The SDK has BSD-3-Clause terms and additional NOTICE.txt. The nine loader objects are compared to the locked webview2-com-sys crate. Evergreen WebView2 is installed separately. |
| Rust, npm and Microsoft toolchain link inputs | The application, installer and platform inventories enumerate each dependency and its licenses/notices. The audit identifies proprietary platform inputs and their available provenance. |

The Windows package retains 41 native executables and DLLs. The removal of
x264, libvpx and libopus also removes their transitive libwinpthread DLL.
FFmpeg builds with GPL mode disabled. FFmpeg and mpv source releases,
configuration, notices and patches accompany the package. The fixture build
uses the existing Chocolatey FFmpeg 9.0.2 encoder toolchain. The Windows package audit rejects any of the three
removed external codec DLLs, including through transitive or delayed imports.

The [installed runtime comparison](https://github.com/golgeek/visualsubforge/actions/runs/44839538621)
used identical synthetic VP8/Opus and VP9/Opus media with the original and
replacement packages. Decoded video, both audio streams, waveform bins, scene
cuts and both sets of resynchronized subtitles matched. mpv and FFmpeg logged
their native decoders. The GUI, CLI and plugin helper do not use these encoders.

Removing x264 resolves the known commercial dual-license concern in the Windows
media closure. The WebView2 loader and Microsoft runtime inputs still require
owner review against the signing program’s platform-library exception. The
per-component license records and notices accompany each package. SignPath
eligibility remains the provider’s decision.

The earlier Windows candidate artifact measured 5,828,956,530 bytes. For that
signed inventory, the exact registry objects comprised 5,232,816,268 bytes of
source archives and 266,335,097 bytes of binary packages. Applying the release
selection to those same objects retains 1,072,344,537 bytes of sources (0.999
GiB, 54 of 96 archives). All 40 MinGW wrapper recipes matched their signed
package hashes. The recipes identified 13 upstream commit/checksum pairs.
Each CRT or toolchain-only winpthreads input matched a retained headers version.
That selection retains the then-shipped libwinpthread and xxhash sources. In
the codec-reduced package, the latest winpthreads input is toolchain-only and
uses the same snapshot comparison as earlier versions. Most of the original
inventory’s size comes from signed MSYS2 compiler/runtime packages at multiple versions.
The MinGW headers declare **ZPL-2.1 AND LGPL-2.1-or-later**. Their full matching
sources must accompany the distribution, including source archives shared by
other package identities. The collector verifies each signed binary and source archive and retains the
URLs, SHA-256 hashes, detached signatures, verification logs, recipes and notices.
It keeps one source archive per headers version. A permissively licensed CRT or
winpthreads input can reference that archive only when its signed recipe records
the same upstream commit and source SHA-256. Unmatched snapshots and all shipped
DLL owners stay in full. The same conservative rule keeps other copyleft sources,
including xxhash. Only reviewed permissive LLVM/Rust toolchain-only archives and
the redundant binary copies are omitted. The inventory records verified and
published byte counts. Custom FFmpeg’s original tarball, complete patch set and
build script reproduce the prepared tree.
For the same pre-codec dependency graph, the compressed Windows native source
archive fell from 5,453,074,371 to 1,121,934,500 bytes. The collector verified
5,074,755,903 MSYS2 source bytes and 255,770,192 binary bytes and published
1,019,856,994 source bytes. [Baseline](https://github.com/golgeek/visualsubforge/actions/runs/44833324666)
and [reduced archive](https://github.com/golgeek/visualsubforge/actions/runs/44839371808/artifacts/14683150757).

For the codec-reduced Windows inventory from run 44834011693, the same rule
selects 936,060,726 bytes (49 of 90 archives) from 5,050,856,851 verified
source bytes and omits 253,173,405 bytes of binary-package copies. The release
collector splits oversized source archives into numbered parts.
The macOS collector uses per-formula sources and the Linux collector uses Debian
source packages and audited build inputs. Neither uses this MSYS2 toolchain graph.
The [v0.1.0 rehearsal evidence](https://github.com/golgeek/visualsubforge/pull/38)
records the candidate commit, workflow runs and independently verified download checksums.

The [v0.1.0 source revision](https://github.com/golgeek/visualsubforge/commit/v0.1.0)
and [published SHA256SUMS](https://github.com/golgeek/visualsubforge/releases/download/v0.1.0/SHA256SUMS)
identify the matching release inventories after publication.

## Linux media runtime

Linux, Windows and macOS build FFmpeg 8.1.2 with the same core configure options in
`scripts/configure-ffmpeg.sh`. The shared FFmpeg libraries use LGPL-3.0-or-later.
Linux enables VA-API for the player's `hwdec=auto-copy` path. FFmpeg opens a
DRM render node or an X11 display. The required loaders are libva.so.2,
libva-drm.so.2 and libva-x11.so.2. GTK still owns presentation under both
Wayland and X11. Windows uses D3D11VA,
DXVA2 and Schannel. Linux media comes from local files. The Rust HTTPS update
check is independent of FFmpeg. DVB teletext tracks are unsupported. The Linux
and Windows FFmpeg builds exclude libzvbi and external GPL encoders.

| Bundled component | Licence | Inputs |
| --- | --- | --- |
| mpv | GPL-2.0-or-later | Pinned source and repository patches |
| FFmpeg libraries, ffmpeg and ffprobe | LGPL-3.0-or-later | Upstream 8.1.2 release |
| dav1d | BSD-2-Clause | Upstream 1.5.5, hidden PIC archive inside libavcodec |
| bzip2 | bzip2 licence | Hidden PIC archive from matching Ubuntu source. Fedora and Ubuntu use different SONAMEs. |
| libplacebo | LGPL-2.1-or-later | Pinned source including submodules |
| libdovi | MIT | 3.4.0 source and locked Rust crates |
| libass | ISC | Compiled from the retained Ubuntu source |
| libunibreak | zlib | Compiled from the retained Ubuntu source |
| shaderc | Apache-2.0 | Compiled with retained glslang, SPIRV-Tools and SPIRV-Headers sources |
| SPIRV-Cross | Apache-2.0 | Shared C library compiled from retained Ubuntu source |

Ubuntu FFmpeg 6.1.1 includes the 7 ms Matroska Opus pre-skip in the container
origin. FFmpeg 8.1.2 reports zero, moving the test cut from 2.007 to 2.000 s
and removing 56 leading silent samples at 8 kHz. Compare 8.1.2 builds on the
same retained, checksummed files. Video frames and timestamps, stream and
container timing, cuts, sample counts and edited and resynced SRTs must match
exactly. Float Opus decoding varies with compiler, maths library and CPU, so
audio may differ by at most 2 signed 16-bit units and waveform peaks by at most
1e-4 of full scale. One sample per track differed by 1 unit, with the difference
already present in native-rate float output.

Arch WebKitGTK links libavif, which loads the system dav1d. Linux links its
own dav1d statically into libavcodec with hidden symbols. The SDK build checks
the decoder configuration, dynamic dependencies and dynamic symbols before
packaging. FFmpeg itself stays shared for relinking. The Linux versions of
libplacebo and shaderc keep their C++ implementation symbols local. Their C
APIs remain exported. This prevents Mesa's LLVM and Z3 from binding to private
copies of C++ standard-library templates.

The Linux packager accepts the following direct system dependencies. Each
architecture's assembly receipt records which SONAMEs its binaries use.

| System interface | Allowed SONAMEs |
| --- | --- |
| Runtime and architecture loader | `ld-linux-x86-64.so.2`, `ld-linux-aarch64.so.1`, `libc.so.6`, `libm.so.6`, `libdl.so.2`, `libpthread.so.0`, `librt.so.1`, `libstdc++.so.6`, `libgcc_s.so.1`, `libatomic.so.1` |
| WebKitGTK, GTK and GLib | `libwebkit2gtk-4.1.so.0`, `libjavascriptcoregtk-4.1.so.0`, `libsoup-3.0.so.0`, `libgtk-3.so.0`, `libgdk-3.so.0`, `libglib-2.0.so.0`, `libgobject-2.0.so.0`, `libgio-2.0.so.0`, `libgdk_pixbuf-2.0.so.0`, `libcairo.so.2`, `libcairo-gobject.so.2`, `libdbus-1.so.3`, `libpango-1.0.so.0`, `libpangocairo-1.0.so.0` |
| GPU and hardware video | `libepoxy.so.0`, `libGL.so.1`, `libEGL.so.1`, `libvulkan.so.1`, `libgbm.so.1`, `libdrm.so.2`, `libva.so.2`, `libva-drm.so.2`, `libva-x11.so.2`, `libva-wayland.so.2` |
| Window system and sound | `libX11.so.6`, `libXext.so.6`, `libxcb.so.1`, `libwayland-client.so.0`, `libpulse.so.0`, `libasound.so.2` |
| Fonts, compression and color | `libfreetype.so.6`, `libfribidi.so.0`, `libharfbuzz.so.0`, `libfontconfig.so.1`, `libz.so.1`, `liblzma.so.5`, `liblcms2.so.2` |

The assembler selects the direct system SONAMEs actually used by each architecture
from this boundary. The launcher probes each one and names its distribution
package if missing. Debian Depends and clean-image installs use the same provider
table, including the Debian and Ubuntu t64 alternatives.

The distribution owns the transitive dependencies of these libraries, including
WebKitGTK's XML and JPEG providers. mpv disables its JPEG writer and scripts.

## macOS disk image build tools

The release workflow installs dmgbuild 2.0.0, ds_store 1.3.4 and mac_alias
2.2.4 in a dedicated virtual environment using the wheel hashes in
[`requirements.txt`](../src-tauri/dmg/requirements.txt). All three are MIT
licensed. dmgbuild assembles the disk image, ds_store writes Finder settings
and mac_alias encodes the background reference. They are build-only tools.

## macOS media runtime

The Apple Silicon and Intel packages use the same FFmpeg 8.1.2 and dav1d
source archives as Linux. FFmpeg links dav1d statically. The macOS SDK supplies zlib and bzip2, and
Homebrew xz supplies liblzma. VideoToolbox supplies hardware
decode for mpv’s auto-copy mode. AudioToolbox supplies native codec integration.
The media runtime opens local files and uses no TLS provider. Rust owns the
network update check. mpv uses CoreAudio, the app’s OpenGL render context and
libass. Its scripting engines and JPEG image writer are disabled.

For the retained 12-second MP4 fixtures, FFmpeg 9 trims AAC end padding and
8.1.2 retains the final 512 samples at 48 kHz. Require the common 576,000
signed-16 samples to match exactly on each Mac and all four 8.1.2 packages
to emit 576,512 samples. Duration, video timestamps, cuts and SRTs stay exact.

Each native-source archive includes the verified FFmpeg and dav1d sources,
their notices, the configure options and a binary build receipt. The Homebrew
inventory covers the formulae that supply remaining libraries and embedded
headers. Packaging checks every FFmpeg link against the private SDK.

## Desktop update check dependencies

The desktop enables rustls on the already locked reqwest client, using ring
and platform trust. Linux discovers the existing root store and adds no system
library. The Windows ring crate contains pregenerated assembly and matching
object files. Its checksum-matched source package and license notices accompany
the Windows application sources. The inventory below includes target-specific
lockfile inputs, including Android-only entries that desktop packages omit.

| Crate | Version | Declared license | Purpose |
| --- | --- | --- | --- |
| getrandom | 0.2.17 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| hyper-rustls | 0.27.10 | Apache-2.0 OR ISC OR MIT | Platform trust, cryptography or HTTP/TLS transport dependency |
| is-docker | 0.2.0 | MIT | Browser launcher environment selection |
| is-wsl | 0.4.0 | MIT | Browser launcher environment selection |
| jni | 0.22.4 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| jni-macros | 0.22.4 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| log | 0.4.35 | MIT OR Apache-2.0 | Debug-level failure diagnostics |
| open | 5.4.5 | MIT | User-initiated OS browser launch |
| openssl-probe | 0.2.2 | MIT OR Apache-2.0 | Locates existing CA files on Linux; contains no OpenSSL linkage |
| reqwest | 0.13.6 | MIT OR Apache-2.0 | Fixed-origin, timeout-bounded HTTP request |
| ring | 0.17.14 | Apache-2.0 AND ISC | Rustls cryptographic provider |
| rustls | 0.23.49 | Apache-2.0 OR ISC OR MIT | TLS implementation and ring provider selection |
| rustls-native-certs | 0.8.5 | Apache-2.0 OR ISC OR MIT | Platform trust, cryptography or HTTP/TLS transport dependency |
| rustls-pki-types | 1.16.0 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| rustls-platform-verifier | 0.7.1 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| rustls-platform-verifier-android | 0.2.0 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| rustls-webpki | 0.103.17 | ISC | Platform trust, cryptography or HTTP/TLS transport dependency |
| schannel | 0.1.30 | MIT | Platform trust, cryptography or HTTP/TLS transport dependency |
| security-framework | 3.7.0 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| security-framework-sys | 2.17.0 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| semver | 1.0.28 | MIT OR Apache-2.0 | Version precedence |
| simd_cesu8 | 1.2.0 | Apache-2.0 OR MIT | Platform trust, cryptography or HTTP/TLS transport dependency |
| simdutf8 | 0.1.5 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| subtle | 2.6.1 | BSD-3-Clause | Platform trust, cryptography or HTTP/TLS transport dependency |
| tokio | 1.55.1 | MIT | Cancelable asynchronous request |
| tokio-rustls | 0.26.6 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| tokio-util | 0.7.20 | MIT | Cancellation tokens |
| untrusted | 0.9.0 | ISC | Platform trust, cryptography or HTTP/TLS transport dependency |
| webpki-root-certs | 1.0.12 | CDLA-Permissive-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| windows-sys | 0.52.0 | MIT OR Apache-2.0 | Platform trust, cryptography or HTTP/TLS transport dependency |
| zeroize | 1.9.2 | Apache-2.0 OR MIT | Platform trust, cryptography or HTTP/TLS transport dependency |

## Artifact evidence

| Target | Candidate evidence | Independent verification | Remaining work |
| --- | --- | --- | --- |
| Ubuntu 24.04 x64 | [38208853449](https://github.com/golgeek/visualsubforge/actions/runs/38208853449), commit `3c13449` | Three download hashes; 124 native files; 120 observed private GUI libraries; 1,063 application-source files; 1,850 native build-input evidence files and 3,271 installed notices | Installation/offline CLI passed. Cold null-sink diagnostics failed in 2/10 trials; [38212585168](https://github.com/golgeek/visualsubforge/actions/runs/38212585168) independently measured sink startup delay and passed 10/10 with sink readiness checked before VSF. Physical-device acceptance remains open. |
| macOS ARM64 | [38331848710](https://github.com/golgeek/visualsubforge/actions/runs/38331848710), commit `339e51e`, `macos-unsigned-aarch64` | Four download hashes; 49 native files; all 1,609 inventoried app files; 1,325 native source-evidence files and 959 installed native notices | Signed/notarized artifact verified separately; manual device/oldest-OS acceptance remains open. |
| macOS Intel | Same package matrix run; commit `339e51e` | Four download hashes; 49 native files; all 1,609 inventoried app files; 1,324 native source-evidence files and 959 installed notices; signed/notarized archive independently verified | Manual device/oldest-OS acceptance remains open. |
| Windows x64 | [38227273736](https://github.com/golgeek/visualsubforge/actions/runs/38227273736), commit `3410bd4` | Five artifact hashes; 44 native files; all 962 packaged files; 6,434 native source-evidence files and 912 application-source files; 6,044 logical notice records map to 911 byte-identical texts | Installation, offline resync/input preservation and DLL unload pass. [Replacement 38233864612](https://github.com/golgeek/visualsubforge/actions/runs/38233864612) passes the unchanged GUI smoke with virtual WASAPI and software D3D11. Physical/consumer-OS acceptance remains open. |

The Ubuntu `.deb` SHA-256 is
`4ed408d688ff09fa0a2f14db6927b58aea36a8addc85bef8d3c785f539865849`.
Its embedded Ubuntu build-input inventory SHA-256 is
`7bbd4cbd940effc8e355ca4c547101d008c03c638d6e3c8be88a74752bd7b166`.
The ARM Mac native inventory SHA-256 is
`2751a023c6319bf6eadda7ec4f3c96849f7d6977b24cf73d4b327d518bad7fe0`.
Signing changes Mac native file hashes; use the later signing receipt to verify
the distributed signed app, not the unsigned file hashes above.

The replacement signed Mac downloads reuse those exact unsigned packages:

| Architecture | Signed app artifact | Final ZIP SHA-256 |
| --- | --- | --- |
| Apple Silicon, macOS 14+ build floor | [macos-notarized-aarch64](https://github.com/golgeek/visualsubforge/actions/runs/38334674579/artifacts/11784371040) | `42a236cb4b00f533e694a4ff0b4a7ccc07eb9273e066db7aef4f551058f610a7` |
| Intel, macOS 15+ build floor | [macos-notarized-x86_64](https://github.com/golgeek/visualsubforge/actions/runs/38335057462/artifacts/11784079472) | `0b4a28600e42b785e2d81ec4a9e1db41fac70d716e28c5865525fbf14d3c2f01` |

The corresponding `macos-unsigned-*` artifacts contain the matching native and
application source archives ([ARM](https://github.com/golgeek/visualsubforge/actions/runs/38331848710/artifacts/11782814984), [Intel](https://github.com/golgeek/visualsubforge/actions/runs/38331848710/artifacts/11783364443)).
All 37 captured recipe texts and both native build-option sets match the
previously reviewed baseline. Six source archives changed compressed hashes;
independent comparison found identical file/link payloads. Homebrew receipt and
SBOM differences are capture timestamps. Application archives bind the source
commit above and all 889 source/notice files per architecture.
Independent download checks verified each final
ZIP, all 49 signed native hashes, and 1,558 unchanged inventoried resources per
architecture against its unsigned assembly. Apple accepted both submissions;
local `codesign --verify --deep --strict`, `xcrun stapler validate` and
`spctl --assess --type execute` passed for both extracted apps. These are
signature/distribution checks on the development Mac, not playback or oldest-OS
tests. Each signing receipt also binds the successful hardened initialization
probe to its unsigned input and the signed packaged libmpv hash. ARM native
smoke and project restoration are recorded separately in [releases.md](releases.md).
The Intel native inventory SHA-256 is
`2692aa49a41081966cf5177c17dc49e639e6701a272b12de2073a681f3d6a69d`.

The Windows [candidate artifact](https://github.com/golgeek/visualsubforge/actions/runs/38227273736/artifacts/11738654119)
contains the unsigned NSIS installer, portable ZIP, both source archives and
checksums. Its installer SHA-256 is
`657720d72e896c70d3b0308be3f4437f03a949eb31625f276a5778a7f1f3d4fb`;
the portable ZIP is `5e653e7d301af5aed23c6f02a61057006c9fc455e6621fbf11976ae4e696db11`.
Native/application source archive hashes are respectively
`09790e19ab3a939426fdac50e9708cf9c19efed41bdff680a0697424f578e61a` and
`55edc0f016bdf25119721b3e3e4be56202a72b8742df67581d9f034e68d693a9`.
Independent audits bind every archived notice to its installed compact-index
entry, all source manifest files to their hashes and all 40 reviewed recipes to
the actual archive. Windows application capture includes 289 Cargo packages,
282 checksum-verified registry archives, four frontend packages and 45 Rust
standard-library files. The installed 962 files match assembly byte-for-byte;
The unchanged GUI smoke subsequently passes in 38233864612 with virtual WASAPI
and software D3D11; physical-device acceptance remains separate.

## Source and notice coverage

Application inventories describe the target-specific production Cargo graph,
including build dependencies and procedural macros. They preserve registry
checksums, missing upstream license files, tracked VSF source, Cargo lockfiles,
the Rust distribution manifest, matching `rust-src` and target `rust-std` inputs.
The audited Linux archive contains 360 Cargo packages and 62 standard-library
files; each Mac archive contains 282 packages and 59 standard-library files.
Independent checks verified all 1,063 application-source/notice files on Linux
and 889 per Mac archive, including published crate hashes against the archived
Cargo.lock, compiler component hashes, frontend sources and original notices.
These counts include build inputs and are not claims that every crate is linked.

Both audited frontend inventories identify `@tauri-apps/api` 2.12.0
(Apache-2.0 OR MIT), Svelte 5.57.1 (MIT), Rolldown 1.2.11 (MIT) and Vite 8.3.1
(MIT). Rolldown/Vite contribute generated helpers. The inventories bind their
source archives and contributing modules to the built assets. The Rust graphs
also include MPL-2.0 packages (`cssparser`, `cssparser-macros`, `dtoa-short`,
`option-ext`, `selectors`); their source and notices accompany the archive.
VSF's original crates remain GPL-3.0-or-later.

Ubuntu private-library owners have matching distribution source packages,
including Debian patches and installed copyright files. The supplementary
build-input inventory binds original package bytes to their build checksums and
resolves exact historical versions, including rav1e/librsvg Rust inputs and
FFmpeg/shaderc/libplacebo/glslang/SPIR-V embedded inputs. Different builds used
different SPIR-V and Rust revisions; retaining today's development package alone
would not identify them. Reviewed Debian recipes additionally select Highway
headers for JPEG XL and Vulkan headers for SDL2. The replacement inventory audit
verifies 18 original builds, 320 exact binary inputs and 288 source packages. Its
reproduced runtime failure remains a separate acceptance issue. The supplementary
collector verifies publisher HTTPS
provenance and hashes; it does not verify Debian developer PGP signatures or
reproduce the distributor's original build.

Each Mac graph contains 35 Homebrew packages plus custom mpv, ANGLE and
libplacebo builds. Installed recipes/SBOMs or verified legacy receipts identify
the source archives, resources and patches. Shaderc's own pinned glslang/SPIR-V
resources are included. Custom libplacebo preserves its pinned generated/header
inputs, and the inventory separately identifies the exact external `xxhash.h`.
The selected OpenGL build has no Vulkan-loader runtime dependency. Review of
these installed recipes found no further external static/header input beyond
those captured. The Intel recipes were compared separately: its older libvpx,
x265, MuJS, Little CMS and HarfBuzz releases have their own matching archives;
the recipe differences introduced no additional external code inputs. This
conclusion applies to these graphs, not future upgrades.

One legacy metadata exception needs an explicit reading: uchardet 0.0.8's
installed formula has `license: null`. Its source archive SHA-256 is
`e97a60cfc00a1c147a674b097bb1422abd9fa78a2d9ce3f3fdcc2e78a34ac5f0`.
The headers of `src/uchardet.cpp`, `src/uchardet.h` and
`src/nsUniversalDetector.cpp` offer MPL-1.1, GPL-2.0-or-later or
LGPL-2.1-or-later. The README confirms these alternatives, and the complete
`COPYING` file contains all three license texts. Retain those original notices and source declarations;
the GPL alternative is the relevant selection for this GPL distribution.

Windows native collection follows actual MSYS2 DLL owners and reviewed
static/header/compiler inputs from signed package `.BUILDINFO` records. It must
also retain libdovi's own locked Rust dependencies. The current libdovi 3.4.0
lockfile contains 90 packages. Two old winapi import-library crates omitted
licenses and Cargo revision metadata; their checksum-bound fallback verifies
all 1,390/i686 and 1,419/x64 payload files against release commit
`9497609ef44cc9bcd16cd2411c0ee6ccaf5483aa`, including their prebuilt import
archives. That source tree also retains definitions, Cargo build scripts and
original MIT/Apache-2.0 notices; it does not document a tested regeneration
recipe for the prebuilt imports. Full local capture passes; run 38209801548
passed this capture before failing later on Rust compiler-source fixtures. Custom FFmpeg excludes
Whisper/GGML and preserves its source, patch and explicit configure recipe.
The Vulkan loader also uses generated/header inputs from Vulkan-Headers
1:1.4.363.0-1, newer than libplacebo’s 1:1.4.350.1-1. A local source/recipe
comparison verified that additional archive and three notices; hosted capture
of this new edge passed in run 38221142186. Its complete collection covers 118
package identities, 109 source packages and 5,110 native notice records, before
the separately captured libdovi Rust notices. Forty independently reviewed
source/recipe hashes, including both historical SPIR-V versions, now match the
downloaded 38227273736 archive. Compact notice staging resolves the NSIS path
limit; the actual installer preserves every original notice byte and owner.

The Rust 1.97.0-1 MSYS2 source archive
(`1af86af91b610412b6d7c4bf958617dc85e15aa6d87c4a76411c581d5ebc41e1`)
contains two Insta multipart-extension snapshots named `.tar.gz` but holding
literal `test` bytes. Their upstream tests confirm that intended content. The
collector records the two exact version/path/content exceptions rather than
attempting decompression; unknown malformed archives still fail and no source
bytes are removed. Local capture and independent hash checks cover all 3,800
notices and both fixture records. Run 38213750998 passed that source capture
before encountering the later Vulkan-header epoch mismatch; the final Windows
source/notice package audit passes in 38227273736.

The MSYS2 Rust 1.101.0-1 source inventory also includes this fixture in
Insta 1.48.0. The crates.io package SHA-256 is
`86f0f8fee8c926415c58d6ae43a08523a26faccb2323f5e6b644fe7dd4ef6b82`.
Its `tests/test_binary.rs` deliberately writes the four bytes `test` for
the multipart extension. The collector checks those exact bytes and
records the full path and digest alongside the notices.

## Platform components and source availability

Ubuntu GTK/WebKit, libc, compiler runtimes and display/audio drivers are supplied
through declared apt dependencies. Mac system frameworks/runtimes come from
macOS. They are not copied into VSF's private media-library directory. Compiler
and OS components must not be confused with bundled third-party media code.

Windows final-link evidence identifies MSVC 14.44.35207 and Windows SDK
10.0.26100.0. `libcmt.lib` contributes to both executables; `libvcruntime.lib`
also contributes to the GUI. The inventory hashes these selected inputs and
retains attribution/terms, without redistributing proprietary SDK library files.
Pinned Microsoft developer distribution terms remain reference evidence;
The hosted platform evidence from run 38206642301 independently verifies both
publisher documents, their derived text, 15 attribution records and both
linker-response hashes. C runtime end-user terms accompany the installed
notices; their source and compact-index hashes match in 38227273736.

The WebView2 loader is another explicit boundary: all nine prebuilt files in
`webview2-com-sys` 0.39.1 were matched to Microsoft.Web.WebView2 SDK 1.0.3800.47.
The MSVC GUI uses the x64 `WebView2LoaderStatic.lib`. The archived SDK supplies
BSD-3-Clause license text and notices, **not loader implementation source**.
Its archive is binary provenance, not recovered corresponding source. The
Evergreen WebView2 Runtime is separately installed by the bootstrapper. Keep
this source-availability limit visible during final redistribution review;
do not describe the Windows archive as an entirely source-built native stack.

The Windows installer adds a separate inventory requirement: the pinned Tauri
CLI 2.12.0 selects NSIS 3.11 and `nsis_tauri_utils` 0.5.3. These are embedded
installer code, outside the GUI/CLI dependency graph. The NSIS binary/source
archives and helper release source are recovered, but the helper's release tree
has no Cargo.lock and its publication
command uses an unlocked Cargo build. Its binary hash therefore does not establish
the versions of its embedded Rust dependencies. A newly generated lockfile must
not be presented as evidence of those historical versions.

The workflow now builds that helper from its pinned release source with VSF's
pinned Rust toolchain and an explicit lockfile. It captures its sources, notices,
standard-library inputs and SDK link identities. A generated template changes
one plugin-directory directive; the final EXE must embed the exact built helper
and unchanged plugins from the pinned NSIS distribution. The native source archive
includes NSIS sources, notices, matching Tauri templates and the build recipe.
Local source capture verified four archives and all seven registry dependencies;
unit controls reject missing/changed embedded plugins and a changed NSIS cache.
The i686 helper now has two retained VSF patches: honoring Rust allocation
alignment and retaining the token-user buffer while comparing process ownership.
[Run 38220455020](https://github.com/golgeek/visualsubforge/actions/runs/38220455020)
reproduced the original allocator's alignment failure, passed all seven helper
tests after patching (including 36 allocation layouts), and compiled the release
DLL. It stopped later in platform metadata collection. The Windows environment
key lookup and DLL export-definition parser are corrected. Replacement 38221142186
passes the complete helper inventory, with 45 standard-library files and ten
linker inputs. Its final installer failed on a separate long notice path. Windows
now stages byte-identical notices under short names, with an index preserving
each original path and checksum. The pinned-NSIS path regression and completed
installer verification pass in 38227273736. The independently audited receipt
compares 441 NSIS cache files and all five embedded plugins, including the exact
source-built helper, with their pinned or built inputs.
See [the recipe and evidence scope](../tests/native/nsis-installer/README.md).
Sources: [pinned Tauri bundler](https://github.com/tauri-apps/tauri/blob/447fa9f3f993fe77724189e355078b38ce20baea/crates/tauri-bundler/src/bundle/windows/nsis/mod.rs),
[helper release source](https://github.com/tauri-apps/nsis-tauri-utils/tree/13d9edd27b69310e108d6fbd49f90992f8a05390)
and [publication recipe](https://github.com/tauri-apps/nsis-tauri-utils/blob/13d9edd27b69310e108d6fbd49f90992f8a05390/.changes/config.json).

## Acceptance still required

The candidate inventories and source/notice comparisons above are complete for
their documented scope. Windows installation, private DLL load/unload, offline
CLI and GUI smoke pass; the GUI uses software D3D11 and a virtual WASAPI endpoint.
Linux passes isolated CLI and prepared virtual-device playback; the Mac
signing/source audits pass for both architectures. These candidates use the same
application implementation; the Mac revision predates only additional smoke-test
observation logging. Their native libraries and package recipes remain separately
identified by each archive. None is a claim of a reproducible rebuild of every
vendor binary or recovery of the proprietary platform sources described above.

The Ubuntu installed GUI evidence uses Xvfb, Mesa llvmpipe and a PulseAudio null
sink. It establishes neither visible pixel correctness nor audible output.
All platforms still need the [manual acceptance checklist](preview-acceptance.md),
including clean consumer systems, real display/audio devices and claimed oldest
OS versions. No release has been published.

## October18 Linux feature validation candidate

[Linux package39142923333](https://github.com/golgeek/visualsubforge/actions/runs/39142923333)
builds f0dbf68c643d4f9a483389fe07b4103453c26c29. The
[candidate and both source archives](https://github.com/golgeek/visualsubforge/actions/runs/39142923333/artifacts/12143295022)
and [installation/native evidence](https://github.com/golgeek/visualsubforge/actions/runs/39142923333/artifacts/12142293247)
are retained. Downloaded hashes verify:

| File | SHA256 |
| --- | --- |
| `VisualSubForge_0.0.1-alpha_amd64_ubuntu24.04.deb` (80,124,236bytes) | `f251f421c04d25bb47e2a2936e46257157d45b81458b8a358aea92f26a5f9379` |
| `native-sources.tar.gz` | `647c718bb5614755239acafa8cc02c652a66262e03251cb21cd27454d139630b` |
| `application-sources.tar.gz` | `a538fac817231b1493b23ffc5cc408ec000b32391ae45ef15cbd9c15d842d91e` |

The independent artifact identity check verifies1092 application source/notice
files and713 installed notices. The inventory contains369 resolved Cargo packages;
registry crate hashes match the archived lockfile. Four frontend packages remain inventoried. The new rquickjs
0.14.0 family carries MIT notices, with the missing rquickjs-core notice supplied
from its recorded upstream revision; rquickjs-sys retains its QuickJS notice.
Spellbook0.4.2 carries MPL-2.0 notices/source. All nine VSF dictionary data/source/
notice files are present verbatim in the application source archive. This is
source and notice identity evidence, not a new blanket redistribution approval.

All124 assembled runtime files and120 observed private images match package
bytes, including GUI b35e3d49... and libmpv6e5c0f0d.... The custom mpv/libplacebo
sources and Ubuntu build-input inventory match the receipt. Exact audit script
and results live under `test-results/native-reliability-20261018/linux-package-f0db-*`.
Isolated installation, offline CLI and software-renderer/null-sink smoke pass;
physical GPU/audio, interactive dialogs and oldest-OS acceptance remain separate.

## October18 Windows feature validation candidate

[Windows package39142924874](https://github.com/golgeek/visualsubforge/actions/runs/39142924874)
builds f0dbf68c643d4f9a483389fe07b4103453c26c29. The
[installer, portable ZIP and matching sources](https://github.com/golgeek/visualsubforge/actions/runs/39142924874/artifacts/12143876134)
and [installation/native evidence](https://github.com/golgeek/visualsubforge/actions/runs/39142924874/artifacts/12143337968)
are retained. The artifact is6,036,615,852bytes including source archives.
Downloaded hashes verify:

| File | SHA256 |
| --- | --- |
| `VisualSubForge_0.0.1-alpha_x64-setup.exe` (30,540,157bytes) | `a468852284375b67c152be0e9f4a2eb214aca835c4a694b88fc8a886d48f0a1b` |
| `VisualSubForge_0.0.1-alpha_x64_windows.zip` | `34b138e5d6996a8f7e607b675fc03048643793c5e0d17fc7f370f9c0ace5fcf2` |
| `application-sources.tar.gz` | `ff82e47687ed62f92a4fb55caafcff20a6a12fd5dcfb1e09c4a432cdf21ed296` |
| `native-sources.tar.gz` | `ae5c533ad78885ed42a24bfd4c0fa6bcb881c6905678945507895d389dc372fc` |
| `installer-receipt.json` | `bc74fb278f11105d3670a6051707e940e5951a110afce8c121ac41fafb3cd086` |

The independent audit verifies937 application-source/notice files,6290 native
source-evidence files, all967 packaged files and40 observed private images.
All5950 logical notice records map to916 byte-identical installed texts and
their original archive locations. The297-package Cargo inventory is checked
against the archived lockfile; four frontend packages remain inventoried.
All nine dictionary source/data/notice files match the tracked revision.
The native inventory binds112 MSYS2 binary packages,104 matching source packages,
custom FFmpeg/mpv inputs, MSVC14.44.35207, Windows SDK10.0.26100.0 and the installer
helper inventory. This is source/notice identity evidence; the existing platform
source and redistribution limitations remain, and no release is published.

Hosted installation verifies44 native files and all967 installed files. Offline
CLI resync, input preservation, existing-output refusal, missing bundled-tool
diagnosis and three DLL unload cycles pass. Outbound isolation applies to four
executables, with connectivity and cleanup controls; it is not whole-runner
disconnection. The production GUI smoke exits0 using Microsoft Basic Render
Driver software D3D11 and the Scream virtual WASAPI device. These checks do not
establish physical pixels/speaker output, dialog interaction or clean consumer-OS
acceptance.

The exact packaged CLI, SHA256
`ba900f168c02053b90b38e9b1b47d80a5f5a2e2e773f548eb38e863bd7b23105`,
also passes both modern and VSS plugin check/preview/apply on Windows11ARM64
under x64 emulation. Each proposal changes only the first tagged-SRT cue's two
trailing spaces; output bytes, reviewed publication, existing-output refusal
and unchanged source/package hashes verify. This uses the portable CLI without
installation and adds no GUI or physical-device claim.

Exact downloaded inputs, audit script/results and eight-command plugin receipt
are retained under `test-results/native-reliability-20261018/` as
`windows-package-f0db-*`, `audit-windows-package.py`,
`windows-package-plugin-check.py` and `windows-package-plugin-validation.json`.
