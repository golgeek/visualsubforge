# Windows installer inputs

The installer embeds code beyond VSF's GUI/CLI. Tauri CLI 2.13.1 selects NSIS
3.13 and `nsis_tauri_utils` 0.6.1. The helper's published source has no Cargo.lock
or retained compiler pin, so its published DLL cannot supply an exact Rust
dependency inventory. VSF builds that release source with its own pinned Rust
toolchain and the lockfile here. This lock identifies our build, not the
historical upstream binary.

`sources.json` pins the NSIS binary/source archives, helper source and matching
Tauri source. NSIS retains its original licenses, including the LZMA linking
exception in COPYING; the helper and Tauri retain MIT/Apache-2.0 notices. The
collector includes all locked Rust source archives and the checksum-verified
i686 standard-library component and its sources. SDK link inputs are hashed,
not redistributed.

On a Windows runner with Python 3.14.7, the pinned pefile requirement and an x86
MSVC developer environment:

```powershell
python scripts/windows-installer.py build --build "$env:RUNNER_TEMP/installer"
```

The script runs the upstream workspace tests and builds the i686 helper outside
the checkout. `installer-build.json` records source hashes, Rust/SDK versions,
actual linker inputs and the helper's system imports. Its commands log separates
test execution from compilation; zero-test harnesses are not feature coverage.

The upstream `nsis-plugin` allocator now supports over-aligned allocations,
and the process helper retains the token buffer during SID comparisons.
Both previous patches have been retired. The GPL-3.0-or-later test modules
are appended outside the combined DLL source markers. They exercise the
actual allocator directly across 36 layouts, including zeroing, growth,
shrinkage and preservation. Two live SID queries must point inside their
own buffers and agree, with positive and invalid process controls.
Run the tests serially because the process tests share token privileges.
The normally ignored native installer test runs too, using the extracted
compiler via `NSISDIR`. All three controls must report success.

The package workflow restores the x64 environment for VSF. It sets
`NSIS_PATH` to the verified compiler directory and `VSF_NSIS_PLUGIN_DIR`
to the private helper directory. The generated template replaces the signed
and additional directory branches before any includes and removes the later
legacy registration. Only the inventoried helper directory is added. The
workflow verifies every file from the pinned distribution in that compiler
directory. 7-Zip extracts each plugin from the actual installer for comparison
with the selected helper or the pinned distribution. `installer-receipt.json`
binds the resulting digests to the installer. Hosted tests cover silent
reinstall, default uninstall, preservation of app data in both profile
directories, associations and installed resources. Physical display and
audio acceptance remain manual.

The first full native-source capture exposed a separate NSIS limitation: an
expanded Rust license path exceeded its file API's path limit. Windows assembly
now copies notice bytes into short `third-party/files/<sha256>.txt` names.
`third-party/index.json` retains every original notice path and checksum;
identical texts can share a file without losing their owners. Source archives
retain their original paths, and `native-sources/installed-notices.json` plus
the assembly receipt bind the installed index. This changes only notice layout.

The pinned compiler processes a source path beyond MAX_PATH before native
compilation. The control accepts only a diagnostic about that path or a
successful install with identical bytes. The compact layout must always
compile and install with every byte preserved. The portable unit control
also covers identical basenames, shared notices and non-UTF-8/CRLF bytes.
