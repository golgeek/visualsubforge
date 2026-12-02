#!/usr/bin/env bash
# Package into a new directory; never overwrite the last working package on a
# failed assembler command. Renames also work without Windows symlink privilege.
set -euo pipefail
output=$1
shift
parent=$(dirname "$output")
mkdir -p "$parent"
lock_parent=$(cd "$parent" && pwd -P)
pending="$output.pending-$$"
# mkdir is atomic across checkouts and is available on macOS and MSYS2.
lock="$lock_parent/.$(basename "$output").publish-lock"
# MSYS2 may create an NTFS directory then fail mkdir -m's separate chmod.
# Apply the private creation mask only inside this operation.
create_private_directory() (
    umask 077
    mkdir -- "$1"
)
if ! create_private_directory "$lock" 2>/dev/null; then
    printf 'Publication busy at %s. If the publisher was killed, verify it stopped before removing %s.\n' "$output" "$lock" >&2
    exit 1
fi
trap 'rm -f -- "$lock/pid"; rmdir -- "$lock"' EXIT
printf '%s\n' "$$" > "$lock/pid"

# rename takes a literal destination even if a directory appears there.
rename_directory() {
    "${VSF_NATIVE_PYTHON:-python3}" -c 'import os, sys; os.rename(sys.argv[1], sys.argv[2])' "$1" "$2"
}
backups="$parent/.$(basename "$output").backups"
marker="$backups/.visualsubforge-publisher"
backup=""

# Only a real directory with its own regular marker authorizes backup rotation.
require_owned_backups() {
    if [[ -L "$backups" || ! -d "$backups" || -L "$marker" || ! -f "$marker" ]]; then
        printf 'Refusing to use unowned backup directory: %s\n' "$backups" >&2
        exit 1
    fi
}

if [[ -e "$backups" || -L "$backups" ]]; then require_owned_backups; fi
# Treat replacement paths literally on Bash 5.2+. Earlier Bash does this by default.
shopt -u patsub_replacement 2>/dev/null || true
command=()
for argument in "$@"; do command+=("${argument//\{output\}/$pending}"); done
"${command[@]}"
test -d "$pending"

if [[ -e "$output" ]]; then
    # Only the mkdir winner writes the marker, always outside the package.
    if [[ ! -e "$backups" && ! -L "$backups" ]] && create_private_directory "$backups"; then
        touch "$marker"
    fi
    require_owned_backups
    backup="$backups/previous-$$"
    # A long-lived backup can outlast its publisher's PID.
    while [[ -e "$backup" || -L "$backup" ]]; do backup+=-1; done
    rename_directory "$output" "$backup"
fi
if ! rename_directory "$pending" "$output"; then
    if [[ -n "$backup" ]]; then rename_directory "$backup" "$output"; fi
    exit 1
fi

if [[ -e "$backups" || -L "$backups" ]]; then
    require_owned_backups
    shopt -s nullglob
    # If the active package was manually removed, retain the newest backup.
    if [[ -z "$backup" ]]; then
        for candidate in "$backups"/previous-*; do
            if [[ -z "$backup" || "$candidate" -nt "$backup" ]]; then backup=$candidate; fi
        done
    fi
    for candidate in "$backups"/previous-*; do
        if [[ "$candidate" != "$backup" ]]; then
            rm -rf -- "$candidate" || printf 'Could not remove old package: %s\n' "$candidate" >&2
        fi
    done
fi
printf 'Built native package: %s\n' "$output"
