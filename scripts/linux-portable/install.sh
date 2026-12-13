#!/bin/sh
# Requires coreutils, GNU findutils and awk.
set -eu
src=$(dirname "$(readlink -f "$0")")
mode=install
if [ "${1:-}" = --uninstall ]; then mode=uninstall; shift; fi
case "$#:${1:-}" in
    0:) prefix="$HOME/.local"; app="$prefix/opt/visualsubforge" ;;
    1:--system)
        if [ "$(id -u)" != 0 ]; then
            if [ "$mode" = uninstall ]; then exec sudo -- "$src/uninstall.sh" --system; fi
            exec sudo -- "$src/install.sh" --system
        fi
        prefix=/usr/local; app=/opt/visualsubforge ;;
    *) echo "Usage: $mode.sh [--system]" >&2; exit 2 ;;
esac
die() { printf '%s\n' "$*" >&2; exit 1; }
# Relative names keep the ownership record valid when HOME contains spaces.
parents='bin share share/mime share/mime/packages share/applications share/icons share/icons/hicolor share/icons/hicolor/512x512 share/icons/hicolor/512x512/apps'
files='bin/visualsubforge bin/vsf share/mime/packages/visualsubforge.xml share/applications/visualsubforge.desktop share/icons/hicolor/512x512/apps/visualsubforge.png'
desktop=share/applications/visualsubforge.desktop
# Refresh shared desktop caches without writing user defaults. Minimal
# installations may have neither tool. Never delete caches owned by the OS.
refresh_desktop() {
    if command -v update-mime-database >/dev/null 2>&1; then
        update-mime-database "$prefix/share/mime" || echo "Could not refresh MIME types" >&2
    fi
    if command -v update-desktop-database >/dev/null 2>&1; then
        update-desktop-database "$prefix/share/applications" || echo "Could not refresh file handlers" >&2
    fi
}
link_target() {
    if [ "$1" = "$desktop" ] && [ "$prefix" != /usr/local ]; then
        printf '%s\n' "$app/.install-desktop"
    else
        printf '%s\n' "$app/$1"
    fi
}
# The Exec argument is quoted first, then escaped as a desktop-entry string.
# ENVIRON preserves literal backslashes in the installation path.
user_desktop() {
    VSF_EXECUTABLE="$app/bin/visualsubforge" awk '
        /^Exec=/ {
            path = ENVIRON["VSF_EXECUTABLE"]
            if (substr(path, 1, 1) != "/" || index(path, "=")) exit 1
            printf "Exec=\""
            for (i = 1; i <= length(path); i++) {
                c = substr(path, i, 1)
                if (c == "\\") printf "\\\\\\\\"
                else if (c == "\"" || c == "$" || c == "`") printf "\\\\%s", c
                else if (c == "%") printf "%%%%"
                else if (c == "\n") printf "\\n"
                else if (c == "\r") printf "\\r"
                else if (c == "\t") printf "\\t"
                else printf "%s", c
            }
            print "\" -- %F"
            next
        }
        { print }
    ' "$1/$desktop"
}
for file in $files; do
    link="$prefix/$file"
    if [ -e "$link" ] || [ -L "$link" ]; then
        if [ ! -L "$link" ] || [ "$(readlink "$link")" != "$(link_target "$file")" ]; then
            die "Unrelated entry at $link"
        fi
    fi
done

# Verify ownership before touching the destination. An altered tree or one
# containing extra files is left for its owner to inspect.
verify_tree() (
    cd "$1"
    # An installed user tree also holds its generated launcher. Verify its
    # exact contents before excluding it from the package manifest count.
    if [ -e .install-desktop ]; then
        [ -f .install-dirs ] && [ "$prefix" != /usr/local ] &&
            [ -f .install-desktop ] || exit 1
        # The marker preserves trailing newlines through command substitution.
        generated=$(user_desktop . && printf '.') || exit 1
        expected=$(printf '%s' "${generated%.}" | sha256sum) || exit 1
        installed=$(sha256sum < .install-desktop) || exit 1
        [ "$expected" = "$installed" ] || exit 1
    fi
    # Reject an external, repeated or ambiguous path before consuming the list.
    awk 'length($0) < 67 || substr($0, 65, 2) != "  " { exit 1 }
         { p = substr($0, 67) }
         p ~ /^\// || p ~ /(^|\/)\.\.?($|\/)/ || p ~ /\/\// || seen[p]++ { exit 1 }' FILES.sha256 &&
    [ -f FILES.sha256 ] && [ ! -L FILES.sha256 ] &&
        [ -f share/doc/visualsubforge/native-runtime.json ] &&
        [ -z "$(find . ! -type f ! -type d -print -quit)" ] &&
        sha256sum --strict --quiet -c FILES.sha256 &&
        [ "$(find . -type f ! -path ./FILES.sha256 ! -path ./.install-dirs ! -path ./.install-desktop -exec printf 'x%.0s' {} + | wc -c)" -eq "$(wc -l < FILES.sha256)" ]
)
# Checksums cover bytes. Verify that the caller can also execute each shipped
# command. A system-wide install must retain execute permission for all users.
check_commands() (
    cd "$1"
    for command in bin/* install.sh uninstall.sh; do
        if [ ! -x "$command" ] || { [ "$prefix" = /usr/local ] && [ -z "$(find "$command" -perm -111 -print)" ]; }; then
            die "Missing execute permission on $1/$command; restore permissions from the archive and retry"
        fi
    done
)
verify_install() {
    verify_tree "$app" || return 1
    if [ "$prefix" = /usr/local ]; then
        [ ! -e "$app/.install-desktop" ]
    else
        [ -f "$app/.install-desktop" ]
    fi
}
same_manifest() {
    source_hash=$(sha256sum < "$src/FILES.sha256") || return 1
    installed_hash=$(sha256sum < "$app/FILES.sha256") || return 1
    [ "$source_hash" = "$installed_hash" ]
}
if [ "$mode" = uninstall ]; then
    if [ -e "$app" ] || [ -L "$app" ]; then
        if [ -L "$app" ] || [ ! -f "$app/.install-dirs" ] || ! verify_install; then die "Unrecognized or modified installation at $app"; fi
        same_manifest || die "Use the uninstall.sh installed in $app"
    fi
    for file in $files; do
        if [ -L "$prefix/$file" ]; then rm -- "$prefix/$file"; fi
    done
    if [ -d "$app" ]; then
        refresh_desktop
        # Remove only manifest members. Preserve directories containing user files.
        (cd "$app" && cut -c67- FILES.sha256 | while IFS= read -r file; do rm -- "$file"; done)
        created=$(cat "$app/.install-dirs")
        if [ "$prefix" != /usr/local ]; then rm -- "$app/.install-desktop"; fi
        rm -- "$app/FILES.sha256" "$app/.install-dirs"
        find "$app" -depth -type d -empty -delete
        for name in $created; do
            case "$name" in
                prefix) dir=$prefix ;;
                app-parent) dir=$(dirname "$app") ;;
                *) case " $parents " in *" $name "*) dir="$prefix/$name" ;; *) die "Unexpected directory record" ;; esac ;;
            esac
            if [ -d "$dir" ]; then rmdir --ignore-fail-on-non-empty -- "$dir"; fi
        done
    fi
    exit 0
fi

verify_tree "$src" || die "Package checksum or file list differs"
check_commands "$src"
if [ -e "$app" ] || [ -L "$app" ]; then
    if [ -L "$app" ] || [ ! -f "$app/.install-dirs" ] || ! verify_install || ! same_manifest; then
        die "Refusing to overwrite $app; uninstall the existing version first"
    fi
    check_commands "$app"
else
    parent=$(dirname "$app")
    created=''
    create_dir() {
        if [ ! -d "$1" ]; then mkdir -- "$1"; created="$2 $created"; fi
    }
    create_dir "$prefix" prefix
    create_dir "$parent" app-parent
    for name in $parents; do create_dir "$prefix/$name" "$name"; done
    stage=$(mktemp -d "$parent/.visualsubforge.XXXXXXXX")
    trap 'rm -rf -- "$stage"' EXIT
    cp -R --preserve=mode,timestamps -- "$src/." "$stage/"
    verify_tree "$stage" || die "Staged package checksum or file list differs"
    check_commands "$stage"
    if [ "$prefix" != /usr/local ]; then
        user_desktop "$stage" > "$stage/.install-desktop" || die "Cannot encode launcher path: $app"
    fi
    printf '%s\n' "$created" > "$stage/.install-dirs"
    chmod 755 "$stage"
    mv -Tn -- "$stage" "$app"
    [ ! -d "$stage" ] || die "Another installation appeared at $app"
    trap - EXIT
fi
for file in $files; do
    mkdir -p "$(dirname "$prefix/$file")"
    if [ ! -L "$prefix/$file" ]; then ln -sT -- "$(link_target "$file")" "$prefix/$file"; fi
done
refresh_desktop
