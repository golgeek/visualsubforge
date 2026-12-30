# Release preparation

Native SDK and production GUI/CLI compilation is shared with local builds through
`make app JOBS=3` in all three preview-package workflows. The workflows retain
source inventories, audited release assembly, installer/runtime checks and
macOS signing/notarization. See [the Make build guide](build.md#shared-release-compilation).


## Cutting a release

Before the first beta, review preview notices in the README, user guide and
website. Keep them through promotion. Every push to main runs Checks, including
documentation changes. Any new commit requires another beta and test pass.
After stable publication and verification, replace preview notices with the
first supported version in the README, settings and episode guides, website
guides, navigation and feature cards.

Once [automatic publication is enabled](#owner-setup), pushing a new protected
version tag authorizes a public release. Reserve main until publication. Choose
a version newer than every published release. Wait for Checks, Native build
contracts and every other triggered main push workflow to pass at this commit.

```sh
TAG=v0.2.0
git fetch origin main --tags
git tag -a "$TAG" origin/main -m "VisualSubForge ${TAG#v}"
git push origin "refs/tags/$TAG"
```

Follow **Dispatch protected release** and **Release** in Actions. The listener
requests a run on main. That run confirms the original tag object and commit,
stamps disposable builds, signs both Mac packages, runs the platform gates
and generates notes from the reviewed changes. It verifies the downloaded
images and installed copies before uploading the same files to a draft.
Publication requires matching notes, sizes, checksums and GitHub asset digests
and a final main and tag check. The last job dispatches **Website** on main
and checks the public release and [download page](https://visualsubforge.app/download/).

### Publish a beta and promote the tested commit

The tag push above makes a public download when the protected listener is
armed. To rehearse first, run the signed dry run under [Owner setup](#owner-setup)
with the prospective tag. A dry run neither publishes nor deploys. Review the
Mac signing results, Windows installer checks, Linux matrix and generated notes.

1. For the first candidate choose a new version such as `v0.4.0-beta.1`.
   Use the same protected tag procedure on green main. The counter is a
   positive decimal integer up to 99999 with no leading zero. Never reuse a
   tag. Keep main at the candidate commit during testing if you want to promote it.
2. Confirm GitHub marks it **Pre-release** and keeps **Latest** on stable.
   Verify the stable downloads and the separate [beta section](https://visualsubforge.app/download/#beta).
   Share that link and the exact tag with testers. Collect their platform,
   VSF version, steps, expected and actual results through the feedback form.
   Use the beta to collect [platform checks](https://github.com/golgeek/visualsubforge/issues/439)
   and [native playback evidence](https://github.com/golgeek/visualsubforge/issues/453).
   Before promotion, review any outstanding results, including the
   [Linux lyric loop timing check](https://github.com/golgeek/visualsubforge/issues/470).
3. If there are fixes or main advances, publish a higher candidate such as
   `v0.4.0-beta.2` and test that revision before promotion.
4. When testing passes, set `BETA` to the latest published candidate. Check
   the commit **before** pushing the immutable stable tag. Reserve main until
   the stable workflow finishes.

```sh
set -eu
BETA=v0.4.0-beta.1
TAG=${BETA%-beta.*}
git fetch origin main --tags
test "$(git rev-parse "$BETA^{commit}")" = "$(git rev-parse origin/main)"
git tag -a "$TAG" "$BETA^{commit}" -m "VisualSubForge ${TAG#v}"
git push origin "refs/tags/$TAG"
```

Promotion runs the normal gated build and signing process on the same source.
The final version, checksums and binaries change. Recheck the stable installers.
Both releases include changes since the prior stable release. The beta remains
in GitHub history and disappears from the download page. Direct stable releases
without a beta are still supported.

Beta and stable share an application identifier. Follow the
[backup and rollback instructions](settings-shortcuts.md#testing-a-beta).
As an installer check, save a preference in 0.3.1, install the beta and
confirm it inherits that preference. Change the interface language and
reset shortcuts in the beta. Verify that the beta file and baseline were
created and the stable file is unchanged. Reinstall 0.3.1 and change the
theme. On stable promotion verify that both edits carry over. Exercise a
layout conflict, choose the beta layout and move a panel before restarting.
Confirm the backup, the chosen layout and that the import runs only once.
When testing a new beta series, also skip the previous stable release.
Check that a shortcut assigned in the earlier beta survives a round trip
through 0.3.1 and the new beta without a conflict over unassigned keys.
Verify that neither earlier settings file changes during the new import.
Work on project copies. Installers may replace the installed app. Mac
images are signed and notarized, Windows builds currently ship unsigned.
The Mac numeric bundle fields use the base version. The app, CLI, runtime
receipt and asset names carry the full version. Debian metadata uses
`0.4.0~beta.1` so the final package compares newer. Users running a stable
version skip beta update notices. A beta can see newer betas and the final
version. Downloads and installation remain manual.

### Withdraw a beta

Confirm the exact prerelease on GitHub and notify testers. Delete only that
GitHub **release**, keeping the protected tag. Never reuse its number. The
newest remaining published beta above stable becomes eligible again. Check
that it is safe to offer and withdraw any other affected prereleases too.

Set `TAG` to the current **stable** Latest tag and run the website-only recovery
below. Check the completed Website deployment, stable downloads and
`/download/#beta` directly. Confirm the withdrawn files are gone, even if an
older candidate is visible. Publish fixes under a higher beta number. A
malformed beta is omitted with a build warning, but verification of a requested
beta still fails if its files are missing. Correct the metadata and retry
website-only recovery for that beta.

### Recovery

- **Before publication**, confirm the original tag and main commit are unchanged.
  Resolve the failure or wait for a competing run to finish. Use
  `gh run rerun "$RUN_ID" --failed` on the failed run. Retrying the draft
  reuses its verified artifacts for 14 days and uploads only missing files.
  Stop for a conflicting draft, incomplete server upload or expired artifacts.
  Inspect the failed upload and the draft with the owner before removing any
  incomplete asset. Never overwrite verified files or move a release tag.
- **If publication timed out**, check `gh release view "$TAG" --json isDraft,url`
  before retrying. For an already public release, use the website path below.
- **For the latest public release**, retry deployment and public verification with
  `gh workflow run release.yml --ref main -f tag="$TAG" -f website_only=true`.
  This skips packaging, signing and publication. Check the Website run and
  report any persistent mismatch to the owner.

### Owner setup

Automatic publication stays off until a reviewed main change adds
`.github/release-ready`. Before enabling it, a repository administrator must
restrict tag creation to administrators (repository role 5) and forbid
updates and deletions even by administrators. Inspect existing rules first.
Create only the missing rulesets.

```sh
repo=golgeek/visualsubforge
gh api "repos/$repo/rulesets"
gh api --method POST "repos/$repo/rulesets" --input - <<'JSON'
{
  "name": "Release tag creation", "target": "tag", "enforcement": "active",
  "conditions": {"ref_name": {"include": ["refs/tags/v*"], "exclude": []}},
  "bypass_actors": [{"actor_type": "RepositoryRole", "actor_id": 5, "bypass_mode": "always"}],
  "rules": [{"type": "creation"}]
}
JSON
gh api --method POST "repos/$repo/rulesets" --input - <<'JSON'
{
  "name": "Immutable release tags", "target": "tag", "enforcement": "active",
  "conditions": {"ref_name": {"include": ["refs/tags/v*"], "exclude": []}},
  "bypass_actors": [],
  "rules": [{"type": "update"}, {"type": "deletion"}]
}
JSON
gh api "repos/$repo/actions/permissions"
gh api "repos/$repo/actions/permissions/workflow"
gh api "repos/$repo/pages" --jq .build_type
gh variable get VSF_WEBSITE_DEPLOY -R "$repo"
```

Review both active rulesets as an administrator. GitHub can hide bypasses
from read-only tokens. Require the reviewed main workflow, Actions enabled,
Pages source `workflow`, `VSF_WEBSITE_DEPLOY=enabled` and a successful production
Website dispatch on main. Check that repository and organization policies
permit the listener and website job to request Actions write, the draft job
to request Contents write, and the admission and draft jobs to read Pages.
The Website deploy job needs Pages write and OIDC. Keep default token
permissions narrow. Resolve any denied permission before enabling publication.

Run an unpublished rehearsal on green main for the prospective version.
It needs no tag. Inspect the negative controls, signed platform results,
`collect` summary and `verify-mac` job. Confirm `draft` and `website` were skipped.

```sh
gh workflow run release.yml --ref main -f tag="$TAG" -f dry_run=true
gh run view "$RUN_ID"
```

After these checks pass, submit a separate PR recording the successful
numeric Release run ID alone in `.github/release-ready`, with the usual
change entry. Retain the run as rollout evidence. If it becomes unavailable,
repeat the rehearsal and update the ID. Removing the marker disables automatic
publication for subsequent runs.

### Manual draft during rollout

While the marker is absent, rehearse as above, tag the verified main commit,
and run `gh workflow run release.yml --ref main -f tag="$TAG" -f dry_run=false`.
Leave both listener inputs empty. This pins the existing tag object and stops
at a verified draft even before the tag rules are configured.

Before publishing manually, confirm `draft` passed, main and the tag object
are unchanged, and the draft matches the run summary and `VisualSubForge-$TAG`
artifact. Compare the downloaded manifest byte for byte and check each file
against its GitHub SHA-256 digest. If anything differs, leave it unpublished.
For a stable release, confirm the commit matches the latest candidate of
that version if one exists, then use
`gh release edit "$TAG" --draft=false --prerelease=false --latest`.
For a beta use `gh release edit "$TAG" --draft=false --prerelease --latest=false`.
Use the website recovery command to verify the public release.

### Reproducing the stamped inputs

The committed manifests use `0.0.0` for development. In a clean, disposable
checkout at the approved full commit SHA, the package workflows run
`python3 scripts/release_version.py --stamp "$TAG" --commit "$SHA"`.
This writes the approved version fields in Cargo.toml, Cargo.lock, package.json,
package-lock.json and src-tauri/tauri.conf.json plus `build/.vsf-release`
with the version, commit and input hashes. The application source archive
preserves those inputs. Signing and collection reconstruct them from Git to
detect any other edits. Never commit the stamped files. Use
`python3 scripts/release_version.py --tag "$TAG"` for read-only validation.

### File manager checks

Install the Windows setup package, the Mac application or the Linux Debian
package. For a Linux archive, use `install.sh` on a desktop with
`shared-mime-info` and `desktop-file-utils`. On Linux, uninstall an older
archive installation with its own `uninstall.sh` before upgrading.

1. With the app closed, double-click a saved `.vsfproject` whose path contains
   spaces and accents. Confirm the OS choice if asked. Check the restored video,
   subtitle file and position against **File → Open Project**.
2. Start a cue edit and open a different project from the file manager.
   Check the second window and return to the first to verify the draft and Undo.
3. Choose VSF under **Open with** for an MKV and an SRT. Confirm that the
   usual video player still opens an MKV by default.
4. Check the associations again after upgrade. Uninstall and verify that
   the VSF entries disappear and existing handler choices are preserved.

### Automated Mac image checks

Use both `VisualSubForge_${VERSION}_aarch64_macos.dmg` and
`VisualSubForge_${VERSION}_x86_64_macos.dmg` at the rehearsal and draft gates.

- Run `hdiutil verify`, `xcrun stapler validate` and `codesign --verify --strict` on each downloaded image. Check its Developer ID Application identity and Team ID against the signing configuration, then run `spctl --assess --type open --context context:primary-signature`.
- Attach read-only. Check the app, the Applications symlink to `/Applications`, background, volume icon and Finder settings. Compare the background TIFF generated from the committed PNGs and the volume icon by SHA-256.
- Copy the app out with `ditto`, eject the image and run `codesign --verify --deep --strict`, `xcrun stapler validate` and `spctl --assess --type execute` on the copy. Check the Info.plist version against `VERSION`. The packaging receipts record the mounted app tree, signed native file hashes, FFmpeg version and load paths for comparison with matching sources.

The owner completed the Finder drag-install and first-launch check for v0.1.0.
Repeating that check is optional at the owner's discretion.

The Debian packages install the same payload as the per-architecture tarballs.
The native Linux matrix checks package manifests, Debian control fields,
installation and removal, portable installation and live GUI library bindings.
To replay it against the combined rehearsal artifact, run
`gh workflow run linux-runtime.yml --ref main -f package_run=RUN_ID -f release_tag="$TAG" -f from_release=true -f shared_fixture_run=RUN_ID`.
The shared fixture artifact supplies the encoded parity inputs.

The v0.1.0 Mac packages require macOS 15 on Apple Silicon and Intel. The
[Apple Silicon rehearsal](https://github.com/golgeek/visualsubforge/actions/runs/44842483191/artifacts/14683081140)
bundles FFmpeg tools and libraries built for macOS 15.0. The package records
that minimum in its Info.plist.

The [v0.1.0 rehearsal evidence](https://github.com/golgeek/visualsubforge/pull/38)
records the candidate commit, workflow runs and independently verified download checksums.

After publication, the [v0.1.0 source revision](https://github.com/golgeek/visualsubforge/commit/v0.1.0)
and [asset checksums](https://github.com/golgeek/visualsubforge/releases/download/v0.1.0/SHA256SUMS)
identify the files available from the release page.

On 2026-12-09 the owner published v0.1.0 as a pre-release from commit
[`2c0d898e`](https://github.com/golgeek/visualsubforge/commit/2c0d898e).
[Release run 48228907572, attempt 2](https://github.com/golgeek/visualsubforge/actions/runs/48228907572/attempts/2)
verified the combined `VisualSubForge-v0.1.0` artifact. The re-run skipped
the draft job, so the owner created the draft from that artifact with the
workflow's release command. GitHub's per-asset SHA-256 digests matched the
run's `SHA256SUMS` before publication.

For a split source archive, verify all parts with the release checksum manifest and concatenate them in order, for example `cat VisualSubForge_0.1.0_windows-x64_native-sources.tar.gz.part??? > native-sources.tar.gz`.

## Historical package evidence

The macOS matrix has separate Apple Silicon and Intel validation artifacts.
Their audited minimums are macOS 14.0 and 15.0 respectively. The Intel Homebrew
OpenSSL 3.6.3 (libssl/libcrypto), xz 5.8.3 and pcre2 10.47_1 libraries require
macOS 15. The current OpenGL-only package no longer includes Vulkan loader. Lowering that floor requires rebuilding or
replacing those dependencies and repeating validation; setting the application's
deployment target alone is insufficient.
An advertised minimum and an OS version actually tested are separate evidence.
Linux has an audited Ubuntu 24.04 x64 package. Windows installation and offline
CLI checks pass; its hosted GUI check passes with a virtual WASAPI endpoint. Manual acceptance remains open on every target. None is accepted
merely because an application or compiler lane passes.

The replacement Mac candidates use application commit `339e51e` from
[package run 38331848710](https://github.com/golgeek/visualsubforge/actions/runs/38331848710).
They were signed separately in [ARM run 38334674579](https://github.com/golgeek/visualsubforge/actions/runs/38334674579)
and [Intel run 38335057462](https://github.com/golgeek/visualsubforge/actions/runs/38335057462).
Both have matching source inventories, accepted notarization, passing hardened
native initialization and independently verified signed downloads. The previous
38205417832 candidates are withdrawn after a reproduced startup crash. See the [dependency review](dependency-review.md)
for final archive hashes, download links and audit scope. Windows
[run 38227273736](https://github.com/golgeek/visualsubforge/actions/runs/38227273736)
produces an installer and matching source archives. Installation verifies all
962 assembled files, offline resync passes, and the original DLL unload hazard
is absent across three reload cycles. Its GUI check fails because the runner
has no WASAPI playback device. Independent package/source/notice download audits
pass. [Replacement 38233864612](https://github.com/golgeek/visualsubforge/actions/runs/38233864612)
validates the same installer with a pinned virtual WASAPI device: installation,
offline resync, native command/loop checks and ordered shutdown all pass.
The earlier NSIS long-path failure is fixed by compact notice staging, retaining
every original owner/path/checksum. Both the original-path negative control and
actual compact installer pass on Windows.
Linux run 38208853449
passed its package lane; repeated diagnostics isolated a virtual-sink startup
delay and passed with measured sink readiness, as detailed below. Native device
acceptance remains open. Earlier run notes retain their original evidence scope.

## Shared package layout

### November 2026 packaging refresh

The [2026-11-08 Mac run](https://github.com/golgeek/visualsubforge/actions/runs/42562626699)
at `28b4d7b` compiled both architectures' GUI, CLI, ANGLE, libplacebo and mpv,
but failed during source collection: ARM64 rejected the new Homebrew source
identifier for `openssl@4`; Intel encountered a connection reset downloading
sources. Neither produced a completed package. Windows and Linux package runs
[42562629641](https://github.com/golgeek/visualsubforge/actions/runs/42562629641) and
[42562632471](https://github.com/golgeek/visualsubforge/actions/runs/42562632471)
passed at that revision.

The Mac collector accepts both literal identifiers from older bottles and
Homebrew's [hex-escaped SPDX identifiers](https://github.com/Homebrew/brew/blob/60e322a2a9974657118aef33941f97afe7867946/Library/Homebrew/sbom.rb#L160).
Exactly one matching source, the installed recipe URL and its SHA-256 remain
required. Source downloads retry transient connection/read failures and selected
HTTP failures at most three times, discarding partial bytes before retrying.
Permanent HTTP errors and checksum mismatches still fail immediately.
Local Python 3.14.7 validation: `python3 -m unittest discover -s tests/release -p
'test_*.py'` ran 58 tests: 56 passed and two platform checks were skipped; `git diff --check` passed.
The first [PR package run](https://github.com/golgeek/visualsubforge/actions/runs/42738639980)
passed the Intel source audit and the ARM64 OpenSSL check. ARM64 then found a
raw test font in HarfBuzz 15.0.0_1's resources. The collector now retains that
reviewed, commit-pinned URL and exact SHA-256 as a non-archive test fixture;
changed bytes and other unknown resource formats remain errors. Real download
and checksum verification pass locally. A replacement hosted package/signing
run is still required.

### Assembly and source capture

Build desktop and CLI with `bundled-tools`. Both find `ffmpeg` and `ffprobe`
beside their executable, without PATH, Homebrew or `VSF_FFMPEG`/`VSF_FFPROBE`
fallback. Missing tools produce an installation error from the existing analysis
worker. Development builds retain their explicit overrides and system discovery.
The subtitle domain and IPC boundary do not own this discovery.

On macOS the four executables live in `Contents/MacOS`; their private dynamic
libraries live in `Contents/Frameworks`. `scripts/package-macos.py` copies inputs
into a new app, rejects missing/ambiguous libraries, rewrites links to bundle
paths, audits architecture/deployment targets, and applies an ad-hoc signature
for validation. It never overwrites an SDK or an earlier artifact. Developer ID
signing and notarization follow assembly. Publishing also requires the completed
license/source inventory and install/runtime checks below.
Apple bundle version fields use the numeric version core; the application/CLI, artifact
names and `VSFReleaseVersion` retain the full release version.

Original VSF code is GPL-3.0-or-later. Existing third-party patches retain their
licenses. Distributable artifacts need notices and the corresponding source and
build instructions for the actual bundled dependencies; a package-manager
license name alone is not that inventory.
The [artifact dependency review](dependency-review.md) records the independently
audited candidates, source coverage and explicit vendor-source limitations.

Release workflows now capture `application-sources.tar.gz` alongside the native
artifacts. `scripts/application-sources.py` resolves the non-development Cargo
graph for each target and the production GUI/CLI features, preserves checksum-
verified published crates, and compares their extracted source against the
compiler inputs. Build dependencies and procedural macros are included and are
not mislabelled as necessarily linked runtime code. When a crate omits its
monorepo's license files, its checksum-verified `.cargo_vcs_info.json` selects the
exact additional upstream source/notices archive.
`libappindicator-sys` 0.10.0 also omits repository metadata. A version/revision-
specific mapping points to its upstream repository after comparing every source
file and the original manifest with that commit. Upgrades require another review.

The Vite build emits `frontend-inventory.json` and `THIRD-PARTY-NOTICES.txt` from
modules contributing to the production chunks. Vite/Rolldown are also retained
as generators of embedded runtime helpers. The collector checks bundled module
hashes against npm's integrity-verified source archives and records final web
asset hashes. Application source archives include tracked files only; local
planning documents are excluded. Installed packages carry the inventory and
notices; assembly receipts bind that inventory by SHA-256. Native inventories,
platform runtime coverage and the final artifact audit remain separate
work, so successful collection is not yet complete redistribution acceptance.

The application collector also preserves rustup's target-specific `rust-std`
binary component, its matching `rust-src` (including vendored libraries and
native unwind sources), notices, package identities and distribution manifest.
Every installed standard-library link input must match the manifest-checksummed
component; `Cargo.lock` alone does not identify this code. The archive includes
unused/build/test inputs conservatively and does not claim a per-symbol link map.
Independent downloaded-archive audits verified 59 standard-library files per Mac
architecture and 62 for Linux. Windows application capture has run, but its final
package/source comparison passes in run 38227273736 (45 standard-library files).

Windows also captures Microsoft.Web.WebView2 SDK 1.0.3800.47: all nine prebuilt
loader files in `webview2-com-sys` 0.39.1 match that exact SDK byte-for-byte.
The x64 MSVC build selects `WebView2LoaderStatic.lib`. Its Microsoft SDK
`LICENSE.txt` (BSD-3-Clause) and `NOTICE.txt` accompany the Rust binding's MIT
notices. The collector pins the SDK hash and rejects changed crate versions or
loader bytes. This preserves binary provenance; the SDK does not include the
loader implementation source. The separately installed Evergreen WebView2
Runtime is outside that loader archive. MSVC/Windows SDK attribution is captured
separately as described below.
The Windows package build now requests MSVC's
[`/LINKREPROFULLPATHRSP`](https://learn.microsoft.com/en-us/cpp/build/reference/link-repro-full-path-rsp?view=msvc-170)
diagnostic for both final executables. The collector hashes the selected compiler
and SDK inputs, records versions and installed license texts, and binds the
inventory to the packaged executable hashes. Compiler/SDK library payloads are
not copied into the source archive. Run 38204616450 captured and hashed 198 GUI
and 70 CLI inputs, including `libcmt.lib` in both executables and `libvcruntime.lib`
in the GUI. All 14 installed attribution texts and both linker response files
passed an independent download hash audit. The collector also retains pinned
Microsoft publisher terms: Visual Studio 2022's developer distribution terms
remain reference evidence, while the C runtime end-user terms enter installed
notices. These are distinct from VSF's GPL license. Run 38206642301 captured both
publisher terms; independent verification checked their source documents,
derived text and all 15 attribution records. Their inclusion in the completed
Windows installer is verified in run 38227273736 and its independent notice audit.

The macOS package job restores ANGLE by its Make toolchain and recipe key.
On a miss, Make builds the pinned SDK. After the package audit verifies the
libraries and their corresponding sources, a main-branch run saves the SDK,
build receipt and completion marker for later runs. The job allows 150 minutes
for a cold build and the remaining package checks on either architecture.

Fresh macOS SDK builds preserve ANGLE's resolved Git source checkouts and file
hashes, including nested gclient dependencies. The cache key excludes older SDKs
without source archives. The Mac assembler now checks custom library/source
hashes against successful ANGLE/mpv build receipts and captures Homebrew sources
from each actual input keg's installed formula, receipt and SBOM. It preserves
resources and patches; missing local patches require a historical formula that
matches exactly apart from Homebrew's omitted bottle metadata. Moving upstream
recipes cannot substitute for installed ones.
Older bottles without an SBOM require an installed stable core-bottle receipt
and an exact historical recipe match. Their inventory explicitly records that
different provenance; it does not invent an SBOM or a bottle-signature check.
The missing SBOM in the runner's uchardet 0.0.8 bottle exposed this case; a local
copy without an SBOM passed collection and source-checksum verification.

The workflow publishes these inputs together in `native-sources.tar.gz`.
Native notices and an inventory enter the app before signing; the assembly
receipt binds the inventory hash and the signing job verifies the whole bundle.
The current hosted Mac archives cover 35 Homebrew packages per architecture,
including exact Git resources, embedded/local patches and SPDX `LICENSES/`
texts, plus the custom native builds. Independent source/notice hash audits and
review of their actual recipes have passed; see the dependency review for scope.

macOS now uses the same pinned libplacebo source-build recipe as Linux. Homebrew's
libplacebo bottle metadata omitted the exact `fast_float` build input; an archive
of today's headers could not establish its source provenance. The shared recipe
instead captures libplacebo's pinned submodules, including `fast_float`, Vulkan
headers and code generators, with Meson options/dependencies and the installed
library hash. The Mac assembler requires the supplied custom library to appear
in the actual bundle and checks it against the successful build receipt.
Both hosted architectures now build and pass their packaged CLI controls.
Native playback and manual device acceptance remain separate gates.
The build receipt also identifies the actual inline `xxhash.h` input, which
does not appear in the dynamic-library graph. Both assemblers verify that header
has not changed and capture its owning package's sources/notices.
The shared recipe supplies the selected xxhash and dav1d include directories to
upstream test targets too: their Meson dependency lists omitted them, causing
hosted Mac builds to fail on those headers. The corrected recipe passes locally
with all tests enabled. The next hosted run exposed a separate Vulkan test abort:
MoltenVK calls an unsupported Metal selector on the runner's paravirtual GPU.
The Mac library now explicitly selects the adapter's OpenGL backend and disables
the unused Vulkan backend for the shipped build, rather than autodetecting it
from Homebrew. Linux retains its existing backend selection. The resulting local
Mac build passes 14 tests with one explicit OpenGL device skip. This does not
validate ANGLE playback or claim virtual-GPU support. Replacement run 38205417832
passes both hosted build lanes and signing/notarization.
The pinned mpv Cocoa player also referenced its Vulkan-only `MetalLayer` without
the corresponding compile guard. Both hosted architectures exposed that error
once Vulkan was disabled. The checked render patch now supplies `HAVE_VULKAN`
around that reference; a local OpenGL-only candidate build passes all 39 upstream
tests, including the required lifetime and audio controls.

## Remaining release work

Use the [manual acceptance checklist](preview-acceptance.md) with the separately
downloadable synthetic fixture artifact. It specifies expected playback, editing,
resync and persistence results and the environment evidence testers should record.
The current fixtures are available in [run 38208853449](https://github.com/golgeek/visualsubforge/actions/runs/38208853449)
as `preview-acceptance-fixtures`; all 17 file hashes were independently checked.

### Linux candidate workflow

The latest [candidate 38208853449](https://github.com/golgeek/visualsubforge/actions/runs/38208853449)
is downloadable as [linux-preview-amd64](https://github.com/golgeek/visualsubforge/actions/runs/38208853449/artifacts/11728388564),
including its native/application source archives. Its `.deb` SHA-256 is
`4ed408d688ff09fa0a2f14db6927b58aea36a8addc85bef8d3c785f539865849`.
Independent download verification checked three artifact hashes, 124 native
files, 120 observed private GUI libraries, 1,063 application-source files and
1,850 native build-input evidence files. All 3,271 installed build-input notice
records match their inventory. Clean-container installation and offline CLI
checks pass.

The package lane's GUI smoke passed, but [ten-trial diagnostics 38210869329](https://github.com/golgeek/visualsubforge/actions/runs/38210869329)
reproduced the loop failure twice against the exact same candidate and fixture.
The two failures remained at position 1.04 until about 1.1 seconds after unpause;
subsequent wraps were about 0.5 seconds apart. This is measured startup behavior,
not proof of its cause. Further diagnostics retain PulseAudio server logs and
compare its cold default null sink with the explicit `norewinds=true` control.
[PulseAudio 16.1's implementation](https://github.com/pulseaudio/pulseaudio/blob/v16.1/src/modules/module-null-sink.c)
uses different maximum buffer lengths for these configurations. The default
sink's rewind behavior and the two-wrap/two-second assertion remain unchanged. A pass with a
different virtual sink cannot by itself establish a fix or real-device support.
The logged [default comparison 38211883635](https://github.com/golgeek/visualsubforge/actions/runs/38211883635)
and [no-rewinds comparison 38211885685](https://github.com/golgeek/visualsubforge/actions/runs/38211885685)
both pass ten trials. First progress beyond 1.04 seconds occurs 0.560–0.937
seconds after unpause with the default sink and 0.064–0.097 seconds with the
control. Every trial's executable, fixture and 120 private-library hashes match
the candidate. These passes do not erase the earlier reproduced failure.
The [ready-default comparison 38212585168](https://github.com/golgeek/visualsubforge/actions/runs/38212585168)
also passes ten trials with the same package and fixture hashes and all 120
private-library hashes verified. Before VSF starts, its separate silent `pacat`
client observes 1,808–1,815 ms of actual sink latency despite a 60 ms configured
latency. That clock settles after 1.934–1.983 seconds; VSF then first progresses
after 63–94 ms and wraps at least three times per sampling window. This supplies
independent evidence of the virtual sink's startup delay without changing mpv.

The package workflow now explicitly selects this measured-readiness setup,
retaining rewind behavior. It requires five consecutive RUNNING observations
with both actual and configured sink latency at most 100 ms, within a five-second
deadline, before launching VSF. It preserves readiness/server logs and owns the
silent client's cleanup. Application assertions and their measurement window are
unchanged. Cold default and no-rewinds modes remain selectable in the diagnostic
workflow, and the earlier two failures remain part of the evidence. This verifies
playback against a ready virtual device; cold start, audible content and latency
on physical devices still require manual acceptance.

Earlier candidate evidence:

[Run 38204884997](https://github.com/golgeek/visualsubforge/actions/runs/38204884997)
passes actual `.deb` installation, offline CLI relocation/resync/preservation
checks and the installed GUI's native smoke/ordered shutdown. The GUI environment
was an Ubuntu 24.04 container using Xvfb, Mesa llvmpipe software rendering and a
PulseAudio null sink. Download verification matched all three artifact hashes,
124 native package files and 120 observed private libraries to their receipts;
the embedded application inventory also matches its source archive. Package SHA256:
`3935adebba2da88a4aaedc27f615bac5a01b18b1dcd14b947e96c8bb55d385b8`.
This candidate includes native Rust and reviewed shader/header build-input
sources. It does not establish
real GPU/audio, interactive desktop or oldest-supported-OS acceptance.

The native build-input collector binds the
pre-relocation rav1e library to Ubuntu's original `.deb`, verifies that binary
and its buildinfo against the original build's checksums, and resolves exact
`librust-*`, compiler and standard-library source versions from that buildinfo.
It retains Ubuntu/Debian source descriptors, upstream archives, patches and
notices, including a conservative superset of test/build dependencies. Local
capture and a separate hash audit pass for 307 binary inputs, 276 source packages,
1,692 evidence files and 2,141 notice records. The downloaded hosted source archive
and installed notices pass the same hash audit; the embedded inventory matches
the assembly receipt and source archive.
This is publisher HTTPS provenance with checksum verification, not a claim to
have verified the Debian developers' source signatures or reproduced their build.
Librsvg's vendored crate payload is already present in Debian's source archive;
the collector also follows its exact compiler/std build. This differs from
rav1e's compiler revision in the audited package. The next package also follows
reviewed C++ static/header inputs for FFmpeg, shaderc and the older distro
libplacebo, recursively reading glslang and SPIRV Tools' own build records. Exact
versions differ between those builds, so the capture retains both SPIRV versions.
Local capture and an independent audit pass for five original builds, nine source
packages, 79 evidence files and 28 notices. A separate FFmpeg capture binds its two
executables to the original Ubuntu binary and confirms its exact glslang/SPIRV/
Vulkan-header inputs. Legacy Debian `.diff.gz` payloads are retained with their
packaging copyright text. The renamed `ubuntu-build-inputs.json` inventory is
bound to the assembly receipt. Run 38204884997 passed hosted integration;
independent download verification checked 16 original builds, 318 exact binary
inputs, 286 source packages, 1,828 evidence files and 3,262 installed notice records.
Review of the archived Debian recipes also identified JPEG XL's Highway inline
code and SDL2's Vulkan headers. Their original build records select Highway
1.0.7-8.1build1 and Vulkan loader/headers 1.3.275.0-1build1. Local capture and a
separate audit verify 22 evidence files and nine notices for these two inputs;
their capture passed in run 38206295864, as did clean installation and offline
CLI checks. Its GUI selection-loop assertion failed. Diagnostic run 38208265216
then passed the unchanged checks in ten fresh containers using the previous
candidate; this does not explain the failure. The next build records timed
playback samples and retains exact candidate/source artifacts before runtime
checks so a failing binary can be reproduced without rebuilding it. The existing
two-wrap/two-second requirement is unchanged.
An independent comparison of the failing run's fixture with the ten-trial
control verified identical contents and timestamps for all 132 encoded packets
and all decoded video/audio frames. The container-file hashes differ, but this
does not represent different stimulus or timing. Local Mac mpv controls with
video retained and null video/audio outputs observed three wraps in two seconds
for both the candidate and render-only control; that environment does not
reproduce the Linux PulseAudio case or clear its failure.

The historical Ubuntu 24.04 amd64 preview workflow recorded the following checks.
It builds pinned libplacebo and the patched mpv candidate, then production GUI
and CLI binaries. The `.deb` installs private media binaries/libraries in
`/usr/lib/visualsubforge`; `/usr/bin/visualsubforge` and `/usr/bin/vsf` launch
them. Apt resolves GTK/WebKit, display/audio libraries and ordinary OS runtimes.
Users install the downloaded package with `sudo apt install ./<package>.deb`.

Assembly audits the ELF dependency closure, records hashes, and downloads exact
Ubuntu source packages (including distribution patches) for bundled libraries.
The workflow installs the package in a fresh Ubuntu container and runs relocated
CLI/resync checks with networking disabled. [Run 38191188205](https://github.com/golgeek/visualsubforge/actions/runs/38191188205)
passed production assembly, installation and those controls. Independent download
verification matched both artifact checksums, all 124 packaged native-file hashes,
the two custom source archives and all 201 source payloads referenced by 91 distro
source manifests. This first artifact predates the application source collector.
Its replacement stopped at missing `libappindicator-sys` provenance, subsequently
corrected and verified by a full Linux-target capture (360 Rust packages, four
frontend inputs). The current candidate above passes hosted artifact binding and
bounded GUI smoke checks; physical GPU/audio acceptance remains open.
A container CLI pass is not desktop installation acceptance.

The subsequent workflow revision added the installed production GUI's existing
native smoke diagnostic in a second, unprivileged container with Xvfb, Mesa
software rendering and a PulseAudio null sink. It checks seeking, frame steps,
track selection, loop/replacement behavior and ordered shutdown, and records
observed library hashes. It requires both a successful exit and the diagnostic
PASS marker. It passed on the candidates above; the repeated virtual-sink
diagnostics and readiness requirement qualify that evidence. It cannot establish
visible pixels, audible output or physical GPU behavior.

The first hosted Linux run, [38190349153](https://github.com/golgeek/visualsubforge/actions/runs/38190349153),
passed the ELF relocation control and built libplacebo (13 tests passed, two GPU
tests skipped). mpv compiled and passed 39/40 tests, including the lifetime and
audio-policy controls. Its encode test failed because `libavdevice-dev` was
missing, so the `av://lavfi` input was unavailable. The workflow now installs
that dependency; replacement run 38190727555 passes the native build/tests and
compiled the production application. Assembly then exposed an `ldd` parser
omission: the dynamic loader has no SONAME arrow in that output. The parser now
retains it in the observed OS closure, with a regression control. No test was skipped
or relaxed to accommodate the failure.

### Windows candidate workflow

`Windows preview package` builds an x64 production GUI/CLI and a current-user
NSIS installer on Windows Server 2022. FFmpeg 8.1.2 is built from a checksum-pinned
source archive with an explicit external-dependency list. Built-in decoders,
demuxers and filters remain enabled; the unused Whisper/GGML runtime is excluded
to avoid its known unload hazard. The private DLL graph rejects GGML/Whisper,
MSYS emulation DLLs, missing dependencies and ambiguous basenames, including
delay imports. Run 38204616450 passed this assembly policy against the actual
production binaries; the installed package passes these controls in 38227273736.

The installer places the analysis tools and native DLLs beside the application
and installs WebView2 if needed (initial installation may require networking).
MSVC code uses its static C runtime; other compiler runtimes must appear in the
private dependency graph. Package checks install into a new path, compare all
native hashes, run relocation/resync/input-preservation controls with a scrubbed
PATH and unload libmpv three times while checking the C++ terminate handler.
The installation check also compares every assembled resource, including
inventories and license notices, with its installed copy. The unload probe
records loaded module paths/hashes and rejects modules
outside the private package and Windows runtime. A subsequent check attempts the
installed production GUI's native smoke sequence and ordered exit, preserving
logs for the hosted runner's actual display/audio capabilities. Runs retain the
exact installer, portable archive and sources before these runtime checks.
Run 38227273736 verifies 44 native files, all 962 assembled resources and 84
observed modules. The GUI initializes the software D3D11 adapter, but WASAPI
reports no playback devices and deselects the requested audio track. The unchanged
smoke assertion then times out. This is a recorded failure, not playback acceptance.

The CI-only `tests/release/windows-audio.ps1` supplies a checksum-pinned Scream
3.6 virtual WASAPI endpoint, following the [runner maintainers' setup](https://github.com/actions/runner-images/issues/2528).
It verifies the driver signature, trusts its publisher only in the disposable
hosted VM, retains normal kernel-signature enforcement, restricts synthetic audio
to loopback, and checks the installed driver bytes and device health. Its receipt
records source/version/license, hashes and device state. The MS-PL driver is a
test-environment dependency and is not included in VSF packages.
[Replacement run 38233864612](https://github.com/golgeek/visualsubforge/actions/runs/38233864612)
passes against the exact original installer. Independent receipt verification
binds its five candidate hashes and all 17 canonical fixture hashes, verifies
40 loaded private DLLs, and confirms the GUI's executable/fixture identities.
The log reports software D3D11, Scream through WASAPI, three selection-loop wraps,
normal exit zero and native teardown before the child surface is removed.
No application setting or smoke assertion changed; virtual sound cannot
establish physical-device or acoustic acceptance.

The updated Windows CLI check uses temporary, executable-specific outbound
firewall blocks for the relocated `vsf`, `ffmpeg` and `ffprobe`. A Python TCP
control must connect before the block, fail under an equivalent program block,
and reconnect after cleanup. The check reads the effective rules/profiles and
restores the prior profile settings and all its own rules even after failure.
This runs only on disposable GitHub Windows runners; it does not disconnect the
runner agent or establish whole-machine network isolation. The real control passed
in [Checks 38214651457](https://github.com/golgeek/visualsubforge/actions/runs/38214651457):
the blocked connection returned Windows error 10013 (permission denied), the
connection recovered after cleanup, and no cleanup errors were recorded. Actual
installed-package resync under these blocks also passes in run 38227273736.
See Microsoft's [program-rule interface](https://learn.microsoft.com/en-us/powershell/module/netsecurity/new-netfirewallrule)
and [firewall profile interface](https://learn.microsoft.com/en-us/powershell/module/netsecurity/set-netfirewallprofile).

`Windows installed candidate validation` can consume an existing candidate and
fixture run, verify their download hashes, and repeat actual installation,
resource comparison, offline CLI and native controls without rebuilding VSF.
Its unload probe links libc++, matching the runtime involved in the original
GGML hazard. It retains the candidate/fixture identities, probe compiler and
runtime evidence. A fresh hosted runner is still not a clean consumer OS.
The hosted runner contains development software; those checks do not establish
clean consumer-Windows, GPU, audio or oldest-OS acceptance. Windows signing
and that manual acceptance remain open. Package/source inventory checks pass
for the candidate above. First run 38190957247
stopped at a source-archive control whose expected LF bytes disagreed with
Windows text-mode CRLF output. The fixture now writes explicit CRLF bytes and
requires the archive to preserve them exactly on every platform.
Run 38191189515 then found that CLANG64 has no `lua52` package. The workflow now
uses the available LuaJIT package, which the pinned mpv build supports; this is
a build dependency correction, not a player-policy change.

The Windows workflow handles one known [MSYS2 Brotli packaging mismatch](https://github.com/golgeek/visualsubforge/issues/382)
before compiling. The CLANG64 1.2.1-2 binary records a different PKGBUILD
from the published 1.2.1-2 source archive. Only when that revision is
installed, the workflow selects the 1.2.1-1 build of the same Brotli release.
It checks both signatures and pinned archive hashes, package identity and
recipe hash before installation. The regular collector still verifies the
installed DLLs and sources independently. Newer revisions follow the normal
path. Remove the workaround once the supported runners consistently select
a matched successor.

The Windows source collector uses the assembled DLL paths to identify their
MSYS2 package owners. It verifies the downloaded binary/source archive signatures
with GnuPG and the runner's MSYS2 keyring, requiring both a valid signature and
full/ultimate signer trust, compares shipped DLL bytes with the signed
package, and checks the source PKGBUILD against the binary's `.BUILDINFO` hash.
It preserves source payloads, patches, recipes and notices, including notices
inside nested tarballs and pinned bare Git sources. Custom FFmpeg and patched
mpv sources/build inputs accompany them in `native-sources.tar.gz`; inventories
and notices enter the installer before bundling. Local controls and real LuaJIT/
libplacebo source examples passed; complete hosted collection and downloaded
archive/notice verification subsequently passed in run 38227273736.
The dependency review additionally covers selected static/header-only inputs
and language/platform runtimes; package-owner coverage alone is insufficient.
Run 38206199337 isolated an upstream pacman 6.1.0-25 wrapper inconsistency:
its verifier requires `lock-never`, but its initializer no longer writes that
setting. The collector now calls GnuPG directly against the same keyring and
retains locking. A real signed/tampered package control runs before compilation;
run 38206642301 passed that control and verified the first eight source packages.
It then found an unsupported nested format in GNU gettext 1.0: `.tar.lz`.
The collector now uses MSYS2 lzip to verify/decode that payload before scanning
notices, with an early real compressed/truncated archive control. Local capture
finds 17 gettext notices; four runtime license files independently match system
libarchive extraction. Full replacement collection and source/notice comparison
subsequently pass in run 38227273736.

Run 38209801548 reached Rust 1.97 source capture and found two Insta binary
snapshots whose `.tar.gz` filenames deliberately contain the four bytes `test`.
The collector now recognizes only the reviewed version/path and exact content,
records their hashes as non-archive fixtures, and retains the complete source
archive. Changed fixtures and other unreadable nested archives still fail.
The exact Rust source archive yields 3,800 notices locally, with every recorded
notice hash checked and both fixture exceptions recorded. The then-current 48 release controls
passed with one Linux-only skip on macOS. Hosted full collection and installer
validation subsequently pass in run 38227273736.

The [source inventory](dependency-review.md#artifact-evidence) also covers
Insta 1.48.0 in MSYS2 Rust 1.101. If a later source update stops here, check
the upstream test and the snapshot bytes before adding the exact version to
`INSTA_EXTENSION_FIXTURES`. Keep the malformed archive controls in place.

The collector now follows a reviewed set of embedded inputs from each signed
binary's `.BUILDINFO`: MinGW/compiler runtime inputs, libplacebo's generated/header
inputs, shaderc's glslang/SPIR-V inputs and the Vulkan loader's exact headers. It retains their historical versions,
including MSYS2 package epochs. Libdovi's nested `dolby_vision/Cargo.lock` supplies
its own registry sources/notices; the application's Cargo graph does not cover
those native Rust dependencies. The older libdovi 3.3.2 lockfile had 84 entries;
the currently selected 3.4.0 has 90. Its local capture passes after recovering
notices for two legacy winapi import-library crates: every published payload
(including prebuilt archives) matches the reviewed upstream release commit.
The fallback requires the exact crate checksum and retains the matching source,
definitions, Cargo build scripts and license texts. Regeneration of those
prebuilt import libraries was not tested. Hosted integration remains
required; unrelated crates without provenance still fail.

Run 38198445762 built the production GUI/CLI and captured application sources,
then assembly identified `avicap32.dll` as absent from the explicit OS allowlist.
It is the Windows [AVICap system library](https://learn.microsoft.com/en-us/windows/win32/api/vfw/nf-vfw-capcreatecapturewindowa).
The allowlist now includes it; unknown libraries and compiler runtimes still
require a private packaged dependency. The later 38227273736 installer passes
this assembly and installation policy.
Run 38200157752 next identified `bcryptprimitives.dll`, the documented Windows
[ProcessPrng system library](https://learn.microsoft.com/en-us/windows/win32/seccng/processprng).
The explicit list now includes it too. An unsuccessful graph audit reports all
unresolved imports together and still refuses assembly.

### Publication gates

These are implementation and validation tasks, not unanswered credential or
license-selection questions. The original-code license and Apple credentials
are already settled.

| Work | Required evidence before publication |
| --- | --- |
| Dependency inventory | Identify the actual bundled native, Rust and frontend dependencies; retain their versions, licenses, notices, matching sources, patches and build recipes alongside artifact hashes. Audit the package contents, not only the development dependency list. |
| Windows and Linux packages | Build the native runtime and analysis tools on GitHub Actions, package their required dependencies, and declare the supported OS/architecture and installation flow. Current shell/CLI CI is not package support. |
| Installation and runtime | Install the actual artifacts on clean supported environments, then check offline startup, media playback/seeking/audio, subtitle preview, waveform/scene analysis, GUI/CLI resync, save/reopen and shutdown. Record which tests use VMs and which use real GPU/audio devices. |
| Publication | Require green checks for the release revision and archive the package/source/checksum evidence for all three platforms before publishing the prerelease. |

## Application and native contract validation

All ten [application checks](https://github.com/golgeek/visualsubforge/actions/runs/38227192860)
and six [native build contracts](https://github.com/golgeek/visualsubforge/actions/runs/38227192776)
pass at `3410bd4` on 2026-10-12. This includes the corrected uppercase `SYSTEMROOT`
lookups after Windows environment variables are copied into ordinary Python
dictionaries in the package-validation scripts. The separate Windows installer, offline
CLI and unload checks pass in 38227273736; its GUI audio-device failure and
successful replacement validation are described above.

Earlier evidence (2026-10-11):

- All ten [application checks](https://github.com/golgeek/visualsubforge/actions/runs/38177639367)
  and all six [native build contracts](https://github.com/golgeek/visualsubforge/actions/runs/38177639286)
  pass at `616a1921`, including all 32 Chromium/WebKit browser cases. These runs
  initially could not start because of account billing limits; their retries
  completed after the repository became public. No additional code fix or
  weakened check was needed for these retries.
- Hosted native contracts at [`a222eda`](https://github.com/golgeek/visualsubforge/actions/runs/38171415744): all six jobs passed, including all three
  pinned mpv source variants and compilation of each native adapter. This is not
  GPU/audio or packaged-app acceptance.
- All ten [application CI jobs at `a222eda`](https://github.com/golgeek/visualsubforge/actions/runs/38171415641)
  pass, including the default-app and headless lanes on macOS, Windows and
  Ubuntu, and all 30 modeled browser checks. Earlier browser-coordinate and
  Windows fixture-path failures are corrected; the earlier Mac artifact-upload
  DNS failure did not recur in this run.
- At [`37b661b`](https://github.com/golgeek/visualsubforge/actions/runs/38173751167),
  nine jobs pass but WebKit's project fixture times out (29/30 browser cases
  pass). A completed automatic scene scan replaces the transient project-restored
  notice before the test observes it. A controlled delayed-observation case
  reproduces the failure; the fixture now waits for project attachment and an
  idle workspace, and holds fresh scan completion while checking legacy marker
  suppression. All six project cases and the full 32-case browser suite pass
  locally in Chromium/WebKit, including the new control; type checking, lint
  and formatting also pass. Hosted validation of the fix now passes in the
  32-case browser job linked above.
- The first hosted ARM64 package build stopped before compilation: the default
  Xcode 15.4 SDK was below pinned ANGLE's SDK requirement. Packaging now explicitly
  selects the runner's Xcode 16.2 (macOS 15.2 SDK), retaining the macOS 14 deployment
  target. The [subsequent ARM64 build](https://github.com/golgeek/visualsubforge/actions/runs/38171420846)
  passes assembly, packaged CLI checks, Developer ID signing, Apple notarization,
  stapling and Gatekeeper assessment. Its audited effective minimum is macOS
  14.0. This does not establish clean-install or native playback acceptance.
- The [first Intel build](https://github.com/golgeek/visualsubforge/actions/runs/38168830921)
  compiled ANGLE, mpv, the GUI and CLI but failed assembly: signing the main
  executable first implicitly tried to seal a bundle with unsigned helpers.
  Assembly now signs the nested binaries first and the completed app last.
  A real macOS regression forces unsigned inputs, reproduces the old failure
  on Apple Silicon too, and passes after the fix; all eight release tests pass
  locally. The [corrected Intel run](https://github.com/golgeek/visualsubforge/actions/runs/38173750414)
  now passes assembly, packaged CLI checks, signing, Apple notarization,
  stapling and Gatekeeper assessment. Its signing job was initially blocked by
  billing and succeeded when retried using the completed package.
- The downloaded Intel ZIP checksum and all 50 signed native-file hashes match
  the signing receipt. Local signature, stapling and Gatekeeper checks pass,
  as does the packaged CLI test on Apple Silicon through Rosetta. This does not
  establish physical Intel, clean-install, GPU or audio acceptance. Its audited
  macOS minimum is 15.0, as described above.
- Local `cargo test --locked --workspace` and default/packaged strict Clippy pass.
  `cargo test --locked -p media-analysis --features bundled-tools --lib tools::tests`
  exercises relocated tool paths and incomplete-installation failure.
- A local ARM64 package experiment contains 50 native files, including analysis
  tools. Its actual dependencies require macOS 27; it is not the intended older
  macOS release artifact.
- `python3 tests/release/packaged-cli.py --bundle <app> --bin Contents/MacOS
  --output <new-directory>` passes against that experiment: offset/speed/ad-cut
  retiming, Unicode/text preservation, unchanged inputs, retry protection and
  missing-tool failure. The test copies the package into a path containing
  spaces, clears developer library paths and poisons development tool overrides.
  It does not simulate a clean OS installation or test native playback.

Source SDKs for the local experiment were the recorded thirteen-patch mpv
candidate and pinned ANGLE/Metal runtime. This does not promote those experiments
to general device acceptance; the [native gates](native-runtime.md#remaining-adoption-gates)
remain applicable.

## Signing setup

macOS direct distribution uses a **Developer ID Application** certificate and
Apple notarization, rather than App Store review. Follow the
[macOS signing setup](macos-signing.md) for certificate creation, local Keychain
storage, an encrypted export and the exact GitHub Actions secrets. A local
`notarytool` profile cannot be used directly by hosted runners. The six secret
names are verified on GitHub, and the user configured local profile
`visualsubforge-notary`. No private credential values were read for that check.

The manual workflow accepts `architecture` (`both`, `aarch64`, `x86_64`) and
`sign` (default true). Optional `unsigned_run_id` retries signing existing
packages without rebuilding. Select a successful architecture job from a manual
dispatch of the macOS package workflow in this repository on main at the signing
commit. If main has advanced, leave the run ID empty to build the new commit.
Release signing consumes its own run. The signing job verifies GitHub's artifact
digest and the package checksums before expanding the app. It rebuilds the
startup probe from the signing checkout and pinned mpv header.
Its separate signing job runs on `main` after packaging,
with secrets scoped only to the signing step. It validates the assembly hashes,
uses a temporary Keychain, signs all native code with hardened runtime and a
timestamp, submits to Apple, requires acceptance, staples and verifies the app,
then builds, verifies, signs, notarizes and staples the DMG. Each submission ID is saved before waiting so a timeout
can be investigated without blindly resubmitting. The original unsigned app
is preserved. Assembly and signing receipts live outside the app and describe
the final hashes for their respective stages. The assembly receipt also covers
web assets/resources. The internal native inventory records source hashes;
embedding the final executable hash in its own signed resources would create a
hash cycle, since outer app signing changes that executable.

The original signed Mac candidates have a confirmed startup regression on
macOS 27 ARM64: mpv's unused built-in scripts execute LuaJIT-generated code,
which the hardened runtime rejects. It reproduces with a synthetic video and
without loading a project. VSF now disables automatic and built-in scripts
before initializing mpv through the shared native client policy. No JIT exception
or signature weakening is added. Both replacement signed candidates pass.
The initial replacement signing failed because a loose Actions artifact lost
execute permission; `dfbaef6` restores it on a private probe copy. The first Intel
signing retry passed initialization and Apple acceptance, then lost its network
connection during stapling (error 68). The subsequent Intel-only retry succeeded;
these failed attempts remain part of the evidence.

The signing workflow now runs a separate, hardened-signed native initialization
probe against the packaged library on a matching-architecture Mac before
notarization. Its input/signed hashes, library hash and result enter the signing
receipt. The probe shares VSF's script policy, exercises initialization and
teardown without a media file, and is not shipped inside the app. It provides no
GPU/audio or project-workflow acceptance; those still need the actual signed GUI.

The exact ARM download passed `python3 tests/release/packaged-gui.py` on a physical
Mac15,10 with macOS 27.0, using the shared `vfr-offset.mkv` fixture with SHA-256
`8430fd0a81417d79b60ceaa90861b51020958dd91b6e85d80dc6d9dd7be9b5aa`.
The final executable SHA-256 is
`357aa9d2a807afe30b01947e447c979d3cdc66951bfbbf462f36924b439fec10`.
The unchanged smoke assertions cover seeks, frame stepping, tracks, loops, media
replacement, expected failures, occlusion and ordered shutdown. Separately,
opening a private copy of the reported old project restored 750 seconds and
five cues; actual video and waveform were visible, and normal quit succeeded.
Original project, SRT and video hashes stayed unchanged. A temporary read-only
control also passed the actual Rust project reader and was then removed. These
checks require no project schema migration. Audio listening, clean consumer
installation, physical Intel playback and oldest-OS acceptance remain open.

Hosted ARM64 and Intel signing/notarization previously passed; their signing receipts and
Apple's acceptance logs are attached to the package runs above. Signed validation
artifacts remain separate from a published release. Matching dependency
source/license inventories are audited; the remaining manual install/runtime
checks are listed in [preview acceptance](preview-acceptance.md).
Credentials and exported private keys must never enter source, logs or artifacts.

Windows Authenticode signing is recommended but is not required on ordinary
Windows configurations; SmartScreen reputation warnings can remain for a new
signed release. Linux direct downloads have no centralized notarization gate;
checksums and any package/repository signatures must accompany the chosen
distribution flow. See the official [macOS](https://v2.tauri.app/distribute/sign/macos/),
[Windows](https://v2.tauri.app/distribute/sign/windows/) and
[Linux](https://v2.tauri.app/distribute/sign/linux/) signing guides.

## Historical status receipt: Mac preview regression fixed (2026-10-12)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Mac preview regression fixed (2026-10-12):** the original signed candidates
from 38205417832 are withdrawn. A synthetic video reproduced `CODESIGNING /
Invalid Page` in mpv's unused LuaJIT `stats` script without a project. Shared
native initialization now disables these scripts without JIT entitlements.
Both replacement architectures pass hardened initialization, notarization and
independent signature/source audits. The exact signed ARM download passes the
native smoke and restores the reported version-1 project/version-3 scene cache
on macOS 27, showing video, waveform and five cues at the saved position. Normal
quit succeeds; original project/media/subtitle hashes remain unchanged. No
migration is needed. [Replacement downloads and remaining manual gates](preview-acceptance.md).

## Historical automation status checkpoint

The former status matrix recorded the following at `339e51e`; later dated
release/native-reliability results supersede it where stated. This is not a
fresh validation of the current checkout.

All ten [application CI jobs](https://github.com/golgeek/visualsubforge/actions/runs/38331827755) and six [native build-contract jobs](https://github.com/golgeek/visualsubforge/actions/runs/38331827700) pass at `339e51e`, including the corrected 32-case browser suite. ARM64 and Intel macOS candidates pass bundled CLI checks, Developer ID signing and Apple notarization; their audited minimums are macOS 14.0 and 15.0 respectively. Their downloaded native/application sources and signed packages are hash-verified. The Ubuntu 24.04 x64 candidate passes clean-container installation, offline CLI and native smoke with measured virtual-audio readiness; its matching source/inventory audit is complete. GPL-3.0-or-later is selected for original code.

`v0.0.1-alpha` is not published and must include macOS, Windows and Linux packages. Windows installer, offline CLI, DLL unload and downloaded source/notice audits pass; the original hosted GUI run failed without an audio device. [Replacement validation](https://github.com/golgeek/visualsubforge/actions/runs/38233864612) passes the same package with a virtual WASAPI endpoint and software D3D11. A reproduced Linux cold-null-sink startup delay and its readiness control are documented in the release evidence. CI success does not establish GPU/audio or clean-install acceptance. See [release evidence](releases.md).
