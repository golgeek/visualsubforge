#!/usr/bin/env bash
# Package into a new directory; never overwrite the last working package on a
# failed assembler command. Renames also work without Windows symlink privilege.
set -euo pipefail
output=$1
shift
pending="$output.pending-$$"
parent=$(dirname "$output")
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
mkdir -p "$parent"
# Treat replacement paths literally on Bash 5.2+. Earlier Bash does this by default.
shopt -u patsub_replacement 2>/dev/null || true
command=()
for argument in "$@"; do command+=("${argument//\{output\}/$pending}"); done
"${command[@]}"
test -d "$pending"

if [[ -e "$output" ]]; then
    # Only the mkdir winner writes the marker, always outside the package.
    if [[ ! -e "$backups" && ! -L "$backups" ]] && mkdir -m 700 "$backups"; then
        touch "$marker"
    fi
    require_owned_backups
    backup="$backups/previous-$$"
    # A long-lived backup can outlast its publisher's PID.
    while [[ -e "$backup" || -L "$backup" ]]; do backup+=-1; done
    mv "$output" "$backup"
fi
if ! mv "$pending" "$output"; then
    if [[ -n "$backup" ]]; then mv "$backup" "$output"; fi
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
