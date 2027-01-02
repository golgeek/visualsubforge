# Initial plugin API and VSS compatibility

This is the implemented **application-library subset**, with a tested
[local CLI workflow](plugin-cli.md). The desktop owner/typed transport and
[review controls](plugin-desktop.md) pass their documented Mac and ARM64 VM workflows, including the bounded
historical-host comparison below. This is not a claim
of complete VisualSubSync compatibility. The [host guide](plugin-host.md) records
runtime limits and remaining physical-platform and broader compatibility gates.

Start with the [Spanish checker tutorial](spanish-checker.md) for a read-only rule with a configurable exemption.

## VSS general plugins

Choose a trusted package explicitly. General plugins run on demand with the
current selection. Try [Selection tools](../examples/plugins/vss-general/manifest.json)
to inspect one cue and trim the selected lines in a single undoable edit.

In the desktop app use [Import VSS folder](plugin-desktop.md#import-a-vss-folder).
For the CLI or manual packaging of the [public VSS pack](https://github.com/hiddenspirit/vss-plugins/tree/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/jsplugin),
put this manifest in a dedicated local `jsplugin` directory alongside `common/`
and `general/`. Preserve those paths and the JavaScript files unchanged.

```json
{
  "version": 1,
  "id": "local.general",
  "name": "VSS selection tools",
  "api": "vss-1",
  "entry": "general/general_plugin.js",
  "requires": ["vss-general", "approximate-text-width"]
}
```

For a rule such as `duration.js`, make a separate JSON manifest in that directory
with its own ID, name and entry. Omit `vss-general`. Opt in to
`approximate-text-width` only for scripts that need it. It adds
`VSSCore.MeasureStringWidth` using a portable character-width estimate at
96 dpi. For 18 pt bold it uses [fixed advances measured with Windows GDI](../tests/fixtures/plugins/vss-reference/README.md#widths-and-line-breaks)
with Arial and linked fonts. The pinned pack uses the measurement directly
when its calibration phrase reaches 465 pixels. Other sizes, weights and
unlisted characters use a general estimate. All measurements ignore the
requested font family, contextual shaping and kerning. Check
pixel-dependent results against the video before accepting. A completed scene
scan and an explicit RS target index are required for some operations.

| General API | Manual review behavior |
| --- | --- |
| `OnSelectedSubtitle(current, previous, next)`, `SetStatusBarText` | Check shows the first selected cue in file order. Without a selection it still lists actions. |
| `VSSCore.RegisterJavascriptAction(id, caption, shortcut)` | Up to 64 actions including hooks. The named global object's `onExecute()` runs once on explicit preview. The editor displays shortcut suggestions. [Bind an action explicitly](settings-shortcuts.md#vss-action-shortcuts). |
| `GetExtraColumnsCount`, `GetColumnTitle`, `GetColumnText` | Up to 32 extra values for that cue. Core index, start, stop, style, text and VO columns use indices 0 through 5. After opt-in, visible extra columns refresh in batches. VSF uses `HasColumnCustomText`, clamps `GetColumnSize` as an initial hint and calls `GetColumnBGColor` after text for columns where `IsColumnBGColorized` is true. Colors use unsigned 24-bit RGB. Core columns keep native formatting. |
| `OnSubtitleModification`, `OnRangeStartDblClick`, `OnRangeStopDblClick` | Manual actions on the first selected cue and its neighbors. [Direct edge gestures](plugin-desktop.md#choose-a-timing-gesture) can apply timing edits on these three cues with explicit permission. Other actions require review. |
| `LoadScript("action_*.js")`, `LoadScript("column_*.js")` | General mode only. Loads captured siblings of the calling script in case-sensitive filename order. No matches succeed without loading anything. [VSS enumerates in filesystem order](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/JavaScriptPluginUnit.pas#L695-L731). No other glob or extra filesystem access. |
| `GetTextSelectionStart()`, `GetTextSelectionLength()` | Optional VSSCore methods for one selected cue. They return a zero-based offset and length in UTF-16 code units of raw `Text`, counting both characters of CRLF, tags and literal ASS escapes. A caret has length zero. |
| `OnSplitSubtitle` | [Preview a timed split](#timed-cue-splits) with a provisional cue pair. |
| General action writes | `Start`, `Stop`, `Text` also accept lowercase spelling. Fractional frame adjustments within the signed range round to the nearest millisecond, halves up. Rule and fix callbacks retain strict integer semantics. |

The range belongs to the original text at invocation. It stays fixed even
if the script edits the text. Without a cue editor or [explicit CLI range](plugin-cli.md#scope-settings-and-explicit-context)
the two optional methods are undefined. For a multi-cue selection, clear
any highlighted text before previewing whole-cue actions. VSF rejects an
ambiguous or stale highlight. Scripts can still propose changes elsewhere,
so review the entire proposal.

[Live feedback](plugin-desktop.md#live-feedback) is opt-in. The desktop
supplies only the focused cue as selected, with its file-order neighbors and
no playhead. It calls `OnSelectedSubtitle` for a new selection, or
`OnSubtitleModification` for an accepted revision while the same cue remains
focused (including Undo and Redo). Without that hook it falls back to
`OnSelectedSubtitle`. Both callbacks are read-only here. Each refresh uses
a fresh helper, so global state does not persist. VSF coalesces navigation and
can skip intermediate revisions. This differs from a persistent VSS session.
Callback order on the original Windows host remains unverified.

The desktop requests status first. For live columns it sends batches of up
to 64 missing visible cue IDs to separate read-only helpers with an empty
selection. Column callbacks receive the row and its neighbors. They cannot
rely on a prior status callback or on the focused cue, so a script that uses
that state can differ from manual inspection.
Cells are limited to 256 UTF-16 code units. To compare the focused cue’s
status and eight values with manual inspection using the real helper, review
the pinned public pack and run the external test with its `jsplugin` directory.
The test requires the external checkout and never downloads a script.

```sh
VSF_PUBLIC_JSPLUGIN=/path/to/jsplugin cargo test --locked -p vsf-plugin-host --test subtitles public_live_grid -- --ignored --nocapture
```

Set `VSF_STRESS_10K=1` for 10,000 cues instead of 1,500. Both runs keep the
ordinary helper deadline. This comparison checks consistency within VSF. The reserved invocation setting `Action` selects a preview by ID.
Checks stay read-only. Cancel or close the dialog to stop a run. Errors, invalid
edits, changed context and timeouts cannot publish a partial proposal.

### Observed VSF behavior with the public pack

The [six-cue dialogue and controls](../tests/fixtures/plugins/vss-reference/README.md)
produced [106 matching observations](https://github.com/golgeek/visualsubforge/actions/runs/49658095089)
with pack `4a1a08de` in the Windows, macOS and Linux VSF helpers. Every one of the 15 checkers reported a finding on the dialogue.
All 12 fixers proposed edits. With the clean cue, all 27 checks and fix previews
were intentional no-ops. For a 30 ms overlap, mode 3 of `overlapping.js`
reported cue 1 and moved the start of cue 2 from 1,790 to 1,940 ms.

The general entry loaded seven action files and registered 18 actions plus
four supported hooks. A caret exposed one more action. Highlighting **attends**
in “Léa, attends ici.” changed just that word to **ATTENDS** or
`{\*attends}`. The caret before the word produced a line break. A caret
at the end left the cue unchanged. The timed split at the 3,200 ms cut
produced two italicized lines at 2,700–3,070 and 3,330–3,930 ms.
The positioned ASS variant exposed a tag-placement difference described
in the fixture guide.

Quick stats produced 32 log lines. Running the second resync pass alone
on the unmarked dialogue logged an uncertain zero delay with four unresolved
fast cues and proposed no changes. These are observations in fresh VSF
helpers.

In a [separate Windows 11 comparison](https://github.com/golgeek/visualsubforge/issues/397#issuecomment-7753690652),
VisualSubSync 1.0.2016.1204 and VSF agreed on both saved passes of
[Spirit’s Resync](../tests/fixtures/plugins/vss-reference/README.md#spirits-two-pass-resync)
after normalizing the VSS BOM and line endings. A two-column probe loaded
Rating before Speed in both editors and continued with zero extra columns
when no files matched. Only VSF guarantees sorted filenames. Other pack
behavior, including persistent script state, still needs Windows comparison.

### Repeatable comparisons

Use the [VSS reference fixtures](../tests/fixtures/plugins/vss-reference/README.md)
to compare checker output, proposed edits, status and pixel decisions across hosts.
The public pack's default Arial table and its fallback path can give different
warnings near a line limit. Review the proposed line breaks in the video,
especially with another font or glyphs outside the pack's table.

## Captured packages

`vsf-application::plugins::Package` contains a manifest and a sorted map of relative
JavaScript filenames to captured UTF-8 source strings. The library does no IO.
The separate `plugin_files` application module performs bounded local package IO
and protected publication for the CLI. The examples under `examples/plugins/` use
`manifest.json` plus `main.js`. No installed-plugin directory or package installer
exists. The CLI uses an explicitly selected manifest. The desktop can instead
construct VSS manifests in memory from a reviewed folder. All JavaScript
files in that folder participate in each entry’s fingerprint, including
dependencies, action files and unchecked entries.

Only desktop VSS folder import offers Windows-1252 for non-UTF-8 files.
It rejects undefined Windows-1252 bytes, malformed BOM-marked UTF-8,
UTF-16/32 BOMs and NUL-containing files as unsupported. Every skipped
filename remains reserved, so explicit and wildcard loads fail on that
dependency. The package includes a sorted `legacy` map for non-UTF-8 and
skipped scripts. It binds the original SHA-256 digest and availability of
each path alongside the captured UTF-8 source. Even an encoding-only change
requires fresh approval. Packages without these scripts keep their prior
fingerprints. The 1 MiB cap applies separately to raw and decoded totals.
Manifest-based imports still require UTF-8.

Manifest version 1 requires `id`, `name`, `api` (`vsf-1` or `vss-1`) and `entry`.
`requires` and scalar `settings` are optional. IDs use lowercase ASCII letters,
digits, dots and hyphens, at most 64 bytes; display names are nonblank, at most 256
UTF-8 bytes. Packages contain 1–64 `.js` files and at most 1 MiB of source in total.
Paths are at most 255 bytes, relative and canonical, with no empty/dot/parent
components, backslash, colon, NUL or wildcard. Case-folded filename collisions
are rejected. Source content, filenames, API, requirements and settings all enter
the deterministic SHA256 package fingerprint.

A local manifest can declare optional `editorialLanguages`, for example
`["fr", "fr-CA", "es-419"]`. Use up to 32 distinct
[language identifiers](manual-translation.md#set-the-subtitle-languages).
Case is normalized before checking duplicates and computing the fingerprint.
Omit unknown coverage. An empty list also means undeclared. The host rejects
`und` with or without subtags. The declaration describes the author's intended
editorial conventions. It neither filters cues nor selects a translation language,
locale or permission.

Omitted and empty coverage preserve earlier fingerprints. Adding coverage
changes the fingerprint and requires fresh approval for automatic checks.
Older readers reject unfamiliar fields, so omit this field when maintaining
a package for those versions.

Requirements are exact, unique names: `rules`, `fixes`, `core-read`, `scene-data`,
`package-scripts`, `stripped-text-write`, and VSS-only `vss-general` and
`approximate-text-width`. Unknown requirements fail before running.
`scene-data` also requires available completed, mapped scene metadata. These are
host capabilities, not inferred compatibility with a dated historical VSS pack.

Settings are at most 64 named booleans, finite numbers within JavaScript's safe
numeric range, or strings of at most 4096 UTF-8 bytes. Names are at most 128 ASCII
letters/digits/underscores; prototype-reserved names are rejected. Modern manifest
settings declare defaults. VSS defaults come from `VSSPlugin.Param*.Value`, then
manifest and invocation settings override them in that order. Overrides must name
an existing setting and retain its scalar type. No automatic type coercion occurs.
The report includes the initial effective settings. Plugin-local state can change
during a run but is discarded afterward.

`LoadScript(path)` evaluates an explicitly captured script in shared globals.
During loading, paths resolve relative to the current file, including `..` within
the package; callback-time loads resolve relative to the entry directory.
Backslashes in load requests normalize to `/`. Missing files, root escape,
absolute paths, cycles and nesting beyond 16 fail the whole invocation.
Only general plugins may use the two wildcard masks `action_*.js` and
`column_*.js`. Other wildcards fail the invocation.
Repeated noncyclic loads evaluate again. There is no fallback search, downloaded
dependency, filesystem or native module access.

## Invocation and modern API

A capture contains the accepted document/source, package, generation/revision/
context key, cue scope, selection, optional cursor, effective preferences and
optional completed scene data. Up to 100,000 cues are supported, subject also to
the 16 MiB subtitle and 32 MiB wire-message bounds. Cue IDs and revision keys travel as
decimal strings so JavaScript number rounding cannot alias identities.

Register `globalThis.VSFPlugin = { check(cue, host), fix(cue, host) }`.
`check` is required and returns one string finding, empty string or null. `fix` is
optional. Check mode never calls it; fix mode calls it only after a nonempty
finding. Calls follow document order within the requested scope. Initialization
and checks cannot edit. Findings are limited to one per scoped cue; fixes may
update other captured cues, and the review marks those outside the original scope.

| Modern `host` / global `VSF` member | Contract |
| --- | --- |
| `version`, `sourceFormat` | `1`; `srt`, `ass`, `ssa` or `vtt` |
| `preferences` | Immutable minimumBlankMs, minimumDurationMs, maximumDurationMs, cpsTarget and nullable rsTargetIndex |
| `cursorMs`, `settings` | Nullable integer cursor; fresh immutable effective-setting snapshot |
| `getCue(id)` | Immutable `{id,index,startMs,endMs,text}` snapshot; index is 1-based; unknown ID fails |
| `getNext(id)`, `getPrevious(id)` | Snapshot in file order, or null at an end |
| `getAllCues()`, `getSelection()` | Immutable arrays of snapshots in file order. Each call reads current fields, including earlier fixes |
| `getSceneCuts()` | Immutable completed mapped millisecond cuts; unavailable data fails |
| `update(id, patch)` | Fix-only partial replacement of `text`, `startMs`, `endMs`; other fields fail |
| `log(message)` | Same bounded diagnostic sink as `ScriptLog` |

Cue text uses LF. Snapshot objects do not update themselves after a write; call
`getCue` again to read current transaction state. Times must be nonnegative exact
integer milliseconds, no greater than 35,999,999,999. Temporary intermediate
endpoint combinations are allowed inside a fix; Rust validates the final pair.
Promises, queued asynchronous jobs and promise-returning fixes are unsupported.

## Rust translation evidence

The application library can prepare reference evidence for inspection in Rust.
There is no script grant, new JavaScript member, CLI option or desktop permission
for this data yet. Preparing it leaves the normal execution input unchanged.

`Capture::translation_evidence` borrows the captured target, optional reference
and its signed offset, and the subtitle language tags. The caller must capture
these together and reject stale work. It accepts no paths, glossary, memory,
profile language or interface language. The result excludes header metadata,
file hashes and original file bytes. A staged VSS split cannot supply accepted
target evidence.

- The source array retains file order, raw text with LF, reading projection,
  warnings, timing and layout flags. Original and offset-adjusted times use
  integer milliseconds. Mapped times can be negative. VSS preparation rejects
  offsets and original or mapped endpoints outside the signed 32-bit range.
- Zero-based source positions identify the original rows. A separate list of
  positions orders them by start time with file position breaking ties.
  All targets, including neighbors outside the callback scope, receive the
  same chronological positive overlaps as Translation Reference. Touching
  endpoints do not match. Each link carries its overlap duration in milliseconds.
- Missing references give null matches. An attached reference with no overlap
  gives an empty list. Language tags are optional. Only an attached reference
  may have a source tag. No language is inferred. Speaker fields distinguish
  unavailable, unreliable, checked and absent, and ordered explicit names,
  actors or voices. A malformed voice tag affects only its cue.

The builder refuses incomplete evidence. Both tracks together can contain
100,000 cues. Reference reading and WebVTT target speaker inspection allow
64 KiB per cue. Limit matches to
200 per target and 100,000 overall. A long cue can force an interval search
to inspect many unrelated rows, so the batch also limits inspected candidates
to 64 million. This accommodates one long cue spanning 10,000 short cues on
a normally ordered episode. The extra evidence alone must fit 16 MiB of
compact JSON. The host still enforces its 32 MiB limit for a complete request.

Run `cargo test --locked -p vsf-application --test plugin_translation` for
synthetic boundary cases. To compare 10,000 targets against 10,000 source
cues use `cargo test --release --locked -p vsf-application --test plugin_translation prepare_two_episode_tracks -- --ignored --nocapture`.
This measures Rust preparation only.

## Translate plugin text

VSF resolves plugin labels offline in the active desktop interface language.
The subtitle language and dictionaries have no effect. Scripts always supply
their original strings, and the CLI always reports those strings. Translations
are optional and belong to the plugin publisher.

### Add a translation

For a package with a manifest, put a flat UTF-8 JSON object in
`locales/fr.json` beside `manifest.json`. To translate an existing
[registered action](../examples/plugins/vss-general/action_trim.js), the
whole file can be as small as

```json
{
  "action.TrimLines": "Supprimer les espaces en fin de ligne"
}
```

This works without changing the script. Keep the registered action ID exactly
as written. Search in the palette by either caption. The four built-in VSF
hook labels stay under VSF's control.

For an imported VSS folder, mirror the entry path under `locales`, dropping
the final `.js`. For example, put the general script's file in
`jsplugin/locales/general/general_plugin/fr.json`. A checker named `speed.js`
in the same folder uses `jsplugin/locales/speed/fr.json`. Action files loaded
by the general script share that script's catalog. Folder approval still
applies. Only VSF reads these translations. The original VisualSubSync
application has not been tested with the optional helper example.

To contribute another language, copy the [French example](../examples/plugins/localized-general/locales/fr.json)
to a file named for the target interface language, such as `it.json`. Change
the values and preserve all named placeholders. No registration or test per
language is needed. A plugin catalog cannot enable a new desktop language.

Use a language tag such as `fr-CA.json`. Case and separators are flexible.
For example, `fr-ca.json` and `fr_CA.json` both match Canadian French, and
`pt_BR.json` matches Brazilian Portuguese. Ship only one spelling per locale.
If two files resolve to the same tag, VSF skips that locale and tries its
fallbacks. Keep the `.json` extension lowercase.

Automatic uses the first preferred language that VSF supports and keeps
its full tag for plugins. For example, when Canadian French matches the
French interface, the [regional catalog](../examples/plugins/localized-general/locales/fr-CA.json)
supplies “Durée en millisecondes” and the base French catalog supplies
the action and status. An explicit language choice takes precedence.
Selecting French (`fr`) uses “Durée (ms)” even on a Canadian system.
VSF tries the matched tag, language with script when available, base
language, then the script's original text. Run the plugin again to pick
up file edits. Existing reviews keep their captured text.

### Check a plugin translation

From the VSF repository after `npm ci`, pass the directory containing one
plugin's language files. The optional final argument names a reference
language for comparing keys and placeholders.

```sh
npm run plugin:locales:check -- examples/plugins/localized-general/locales fr
```

The check reports malformed JSON, duplicate keys, conflicting filenames,
invalid templates and size limits. Use a complete reference to catch unknown
keys and changed placeholders. Partial translations are welcome. The checker
runs offline without executing the script, so try the plugin in VSF to verify
the actual IDs and arguments it emits.

### Give dynamic text a stable key

- In a [modern checker](../examples/plugins/localized-checker/main.js), call
  `host.findingMessage?.('trailing', { number: cue.index })` in the check
  callback before returning a nonempty finding. Use `finding.trailing`
  with `{{number}}` in the [catalog](../examples/plugins/localized-checker/locales/fr.json).
  A message by itself never creates a finding or triggers a fix.
- In a [VSS general plugin](../examples/plugins/localized-general/general_plugin.js),
  set the original status first. Then call `VSF.statusMessage('selected', { count: count })`.
  Each new `SetStatusBarText` replaces the previous hint. For a column, call
  `VSF.columnId('duration')` inside `GetColumnTitle` and return the original title.
  Use `column.duration` for the label. Give each column a unique ID.
- Check for each extension before calling it in a legacy script, for example
  `typeof VSF !== 'undefined' && typeof VSF.columnId === 'function'`.
  Keep the original result available even when no extension exists.

IDs use up to 128 ASCII letters, digits, underscores or dollar signs and
cannot start with a digit. Use up to 16 named arguments with string or
finite numeric values. Names start with an ASCII letter and contain up to
64 letters, digits or underscores. VSF substitutes each `{{name}}` once
as plain text. A nonnegative integer `count` selects the locale's plural
category. Include `status.selected.other` and any other applicable forms
such as `status.selected.one`. Include `{{count}}` in every form.

Use regular files with unique keys. Keep each entry's catalog directory to
128 items and all of its JSON files together within 64 KiB. An oversized
set falls back to original labels for that package. Malformed files,
unknown keys, mismatched placeholders, control characters and oversized
labels fall back to another available translation or the original text.
Rendered action labels allow 256 UTF-8 bytes, column titles 128 and findings
and statuses 1024 each. Dynamic hints also have a 64 KiB limit per result.
Package and script safety checks still apply.

Manifest names, column values, log output, subtitle text and edits remain as
supplied. VSF never guesses a translation from a sentence or a column number.
Action IDs, shortcuts and stored column preferences keep their original identity.

## VSS subset matrix

Register the traditional global `VSSPlugin` object with `Name`, `HasError` and
optional `FixError`. Both callbacks receive `(CurrentSub, PreviousSub, NextSub)`
and `this === VSSPlugin`. Missing neighbors are null. Wrappers retain identity
within an invocation and always read the latest transaction values, including
earlier callbacks' writes. Nothing survives the next helper invocation.
`Name` supplies the report name. Legacy `Description`, `Color`, `Message` and
parameter `Unit`/`Description` metadata do not currently affect execution or
presentation. Use [general mode](#vss-general-plugins) for selection callbacks and actions.

| VSS surface | Implemented behavior |
| --- | --- |
| `Start`, `Stop` | Writable during fixes; exact signed 32-bit nonnegative integer milliseconds |
| `Text` | Raw text, exposing LF as CRLF; writes normalize CRLF to LF |
| `Index` | Read-only, 1-based file-order index |
| `StrippedText` | Legacy tag-removal getter; setter is the raw `Text` replacement alias |
| `VSSCore.GetSubCount`, `GetSubAt` | Count and 0-based access; out-of-range access returns null |
| `GetFirst`, `GetNext`, `GetPrevious` | Stable captured wrappers, null at boundaries |
| `GetSelectedCount`, `GetFirstSelected`, `GetNextSelected` | Captured selection traversed in file order |
| `GetAudioCursorPosition` | Captured cursor; unavailable cursor fails |
| `MinimumBlank`, `MinimumDuration`, `MaximumDuration`, `CpsTarget`, `RsTargetIndex` | Explicit captured preferences; unavailable RS target fails |
| `SceneChange.GetCount`, `GetAt` | Completed cut count, 0-based access; invalid range returns -1 |
| `GetNext`, `GetPrevious`, `Contains` | Inclusive next/previous and inclusive range containment; no cut returns -1 |
| `StartOffset`, `StopOffset`, `FilterOffset` | Captured mapped scene offsets, including zero |
| `RegExp.$1` to `RegExp.$9` | [Numbered capture groups](#legacy-capture-groups) from the last successful match in this invocation |
| `ScriptLog`, `LoadScript`, `Param*.Value` | Bounded diagnostics, captured dependency loading, scalar settings |
| `VSSCore.IsUnicode`, `SceneChange.Visible` | Unicode text, availability of captured scene data |
| UI/selection mutation, GDI text measurement, filesystem/native access | Unsupported; unknown `VSSCore`/`SceneChange` members fail explicitly |

Unavailable scene data differs from an available empty cut list. Only the latter
returns a zero count and no-cut sentinels. VSS captures also reject cursor,
preference and scene times outside signed 32-bit range. Use the modern API for longer times. Only general actions round fractional frame offsets.

The stripped getter independently recreates the pinned Pascal scanner's observed
source contract: remove closed `<...>` and recognized `{\...}` blocks, retain
entities/ASS escapes/CRLF, and stop stripping at the first unclosed opener.
The Pascal minimum-length rule for a short ASS block is retained. This is not
VSF's readable-text projection. Assigning stripped text can remove formatting;
the proposal exposes the raw before/after text and a markup-loss warning.

Checks retain ordinary JavaScript UTF-16 string counting and global RegExp state
across callbacks. Unsupported API use or an invalid setter poisons the invocation
even when a script catches its exception. Diagnostic messages/findings cap at 1024
UTF-16 units; logs cap at 100 entries and a conservative 16 KiB estimate. Rust also
validates returned byte limits and all result fields independently.

Legacy file-decoding failures are not part of this compatibility contract. VSF
retains valid UTF-8 text, including supplementary Unicode characters. The
[historical probe](../tests/fixtures/plugins/vss-contract/README.md) uses an
equivalent UTF-16 input where needed to bypass a legacy VSS loading failure;
that workaround does not change VSF's subtitle or plugin string behavior.

### Legacy capture groups

A VSS checker can read `RegExp.$1` after `/<([a-z]+)>/.test(cue.Text)` to
identify the opening tag. The read-only captures start empty and reflect
the most recent successful match, including one in a previous cue, a
loaded script or a
`HasError` callback before `FixError`. A failed match leaves them alone.
Missing and unmatched groups read as empty strings. A successful match
without groups clears them. Reading subtitle text, measuring widths and
loading a script path do not overwrite them.

This subset covers ordinary literal and constructed expressions with `exec`,
`test`, `match`, `search` and single-match `replace`. QuickJS still controls
replacement callbacks. With global replacement, the callbacks can see the
final match, and a nested match can change the captures. Use the callback’s
capture arguments in that case. Custom `exec` implementations and other
legacy properties such as `RegExp.lastMatch` are outside the subset. Each
helper starts fresh. Native `vsf-1` scripts retain QuickJS behavior.

To exercise a [public Un-closed tags checker](https://github.com/Red5goahead/VisualSubSync-Enhanced/blob/d8ef50651462b6752cd74b3ce4028781435d7348/vss-innosetup/jsplugin/un-closed_tags.js),
save the linked raw file unchanged and run the following command. The test
checks the file digest before running its check and fix callbacks, checks a
correctly closed cue and undoes both edits.

```sh
VSF_UNCLOSED_TAGS_SCRIPT=/path/to/un-closed_tags.js cargo test --locked -p vsf-plugin-host --test subtitles unchanged_unclosed_tags_checker_and_fix -- --ignored
```

## Acceptance boundary and ownership

The application produces `Execution { script, input }`. The caller runs that in
the [bounded helper](plugin-host.md), then consumes the capture to validate its
reply. Only stable cue IDs, raw text and endpoints may change; styles, attachments,
event metadata and order stay in the original source. Rust rejects malformed or
duplicate edits, invalid durations/text, source precision loss, oversized output
and reversal of an originally chronological document. ASS/SSA endpoints must be
exact multiples of 10 ms; SRT/WebVTT use 1 ms. CRLF normalizes to LF and ASS/SSA logical
newlines become `\N` at the existing format boundary.

Timed/ambiguous markup is checked before and after a proposed change. Unsafe
duration changes fail; WebVTT timed payloads also reject shifts. Removing tags in
the same proposal cannot bypass the original-text guard. Raw markup changes are
visible review warnings; no hidden safe-text interpretation is substituted.

For SRT previews of the VSS general action `JSAction_Resync2`, the duration
check recognizes the static scene metadata written by
[Spirit’s first pass](https://github.com/hiddenspirit/vss-plugins/blob/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/jsplugin/general/action_resync.js#L82-L175).
Cue 1 may start with a preset header such as `{\RS130,130}`. After that
header, a cue can have one marker at each edge. `{\SC}` marks an aligned
cut and `{\SC12}` also records the distance to an adjacent cut.
`{\BSC0}`, `{\FSC183}` and the leading-only `{\ESC190}` record distances
from the cue edge to a cut. Values are unsigned decimal milliseconds
through 2,147,483,647 without padding. Each marker occupies its own block.
The action name confers no trust. Other overrides, including karaoke and
transforms, still undergo the same checks on both versions of every cue.
See the [two-pass workflow](plugin-desktop.md#resync-an-srt-with-spirits-plugin).

`Proposal` owns its immutable capture and validated rows. Inspection returns
borrowed views, with no mutable route to replace accepted edits. `edit()` requires
the current document, source and complete request/context to match. The owner
must still hold its document lock and pass the captured expected revision to
`Editor`; an edit followed by Undo does not make an old proposal current again.
`Edit::UpdateBatch` validates the complete ordered text/timing batch and preserves
metadata/properties in one history entry. Failed domain/format/size validation
preserves document, history, saved identity and redo.

Captures and history share immutable cue metadata fields through `Arc`; a style
replacement copies its fields before changing them. This reduces repeated event
field allocations without introducing a mutable metadata owner. VSS wrapper
lookup uses the captured array index, while accessor functions are shared across
stable wrappers; their own enumerable properties and write guards are retained.

No engine/native dependency enters the domain or application crate. The CLI now
composes the shared application with the worker through an injected executor;
plugin-host tests/examples also compose those boundaries. The desktop now owns
one plugin worker/no queue and private validated proposals, with tested admission,
paging, revision/context guards, single Undo and existing save/recovery integration.
Package verification reserves acceptance off-lock; media→scene→document checks
protect final commit. Frontend review/draft reconciliation, browser races and
actual Mac format/history/save/recovery/chooser workflows now pass their recorded
checks; ten complete desktop10k workloads now add full review/history/persistence
and race coverage. The [desktop guide](plugin-desktop.md) records the subsequent
Windows/Linux ARM64 workflows; the historical comparison below closes the bounded
stage7 acceptance. Physical-platform and broader compatibility gates remain separate.

## Provenance and validation scope

The two trailing-whitespace examples are independently authored and covered by
the repository GPL-3.0-or-later license. They do not contain legacy implementation.
The optional `unchanged_archived_overlap_rule_and_fix_run_locally` test reads an
external file selected by `VSF_LEGACY_OVERLAP_SCRIPT`, requires exact SHA256
`56a698e5569fdce0d9103d25708a992aa299a68f5879fc8c5186be655b85b278`, and does not
copy or redistribute it. That archived rule's checker and three integer-safe fix
modes pass locally, including neighbor review and one Undo; an odd overlap that
produces fractional endpoints is explicitly refused. This does not establish
parity with a running historical VSS engine by itself. The independently pinned
host comparison below and Windows/Linux ARM64 desktop workflows now complete
stage7 acceptance within the documented checker/fix subset. See the
[platform scope](plugin-desktop.md).

The independently authored [cross-host contract probe](../tests/fixtures/plugins/vss-contract/README.md)
uses ES3 syntax, three synthetic Unicode/tagged cues and explicit context. Its VSF
CLI control passes read-only checking and combined text/timing/neighbor-fix review,
including raw/stripped UTF-16 reports and callback/RegExp state. The historical
comparison below records the observed cases separately. No historical
executable, DLL or unresolved-license plugin is included with the probe.

## Historical VSS comparison — 2026-10-18

The first actual historical checker comparison on 2026-10-18 uses the separately
pinned executable identified in the probe README. Its exported report has SHA256
`9bb45c27c1bdc7cc485b8ccadc65d27c2044f060976a87a18054bf5722d419e1`.
After matching its observed preferences (120/1000/6000 ms, CPS18, RS index0),
empty selection, cursor0 and empty scene list with offsets130/130/250 ms, 63 of
66 field values match across three cues. These include raw/stripped UTF-16 text,
endpoints, indexing/neighbors/bounds, selection traversal, cursor/preferences,
scene sentinels/offsets, callback/RegExp progression, parameter and receiver.
The sole differing field is `GetSelectedCount()` with no selected cues: the
historical executable reports `null`; VSF deliberately retains numeric `0`.
The legacy HTML exporter also writes the emoji as CESU-8 surrogate sequences,
despite declaring UTF-8. Comparison extracts the probe's ASCII hex fields from
the original bytes, without silently replacing invalid text. Neither encoding
failure becomes a VSF compatibility requirement. Receipts and exact check/preview
commands are in `test-results/plugin-legacy-host-20261018/` under
`historical-check-comparison.json`.

The user then applied **Fix all errors of same type (color)**. Save As produced
no visible dialog; its cause remains unverified. After verified backups, ordinary
Save produced the historical file (SHA256
`57bcdb7243ada1b03fc7f45cb0e7cb73a7d53631276986d66d433a1cdc0060d1`).
All three cues exactly match VSF's reviewed and actually published result:
1010–1910, 3010–3910 and 5010–5910 ms; `!` on the first cue and ` neighbour!`
on the other two, preserving the original tags, Unicode and line break. This
also observes writes to the next cue in later callbacks. The original UTF-8
fixture remains byte-identical.

The historical SRT repeats the CESU-8 exporter defect. Comparison explicitly
decodes paired surrogate sequences and normalizes CRLF to LF; it performs no
character replacement or timing tolerance. VSF's published file is valid UTF-8,
SHA256 `d5cd5cd83e21f02965210fddc27ed5a2404e5019ac45d56381d3ca875de31795`,
and its entire decoded serialization matches after that newline normalization.
Receipts are `historical-save-receipt.json`, `historical-fix-comparison.json` and
`historical-apply-comparison.json`; `compare-fixed.py` records the exact semantic
comparison. CLI check returns1 for three findings, preview/apply return0, and the
comparison exits0. The CLI SHA256 is
`4381e697c92c6dd6c168fbc24ce6798f9c27e6e9e1f3170b23c2520318f66260`.

Together with the recorded worker/API/history, native/VM and complete10k checks,
this completes the initial checker/fix milestone and accepts ADR0008 for that
scope. It does not establish every historical plugin pack, nonempty scene/selection
case in this three-cue probe, or equivalence between the supplied binary and the
pinned source checkout. Those limits and the unsupported API matrix stay explicit.

## Historical status receipt: Plugin stage7 complete within its checker/fix subset (2026-10-18)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Plugin stage7 complete within its checker/fix subset (2026-10-18):** the
[actual VSS comparison](plugin-api.md#historical-vss-comparison--2026-10-18) now
passes: 63/66 read-only field values match, with the sole difference repeated
per cue (legacy empty-selection count null versus VSF numeric0). All three saved
cue texts and exact millisecond endpoints match VSF's actual CLI publication.
The legacy UTF-8 loading/CESU-8 export defects are documented limitations, not
behavior to reproduce; VSF's output remains valid UTF-8. Together with the
recorded worker/rollback/history, Mac native/chooser/desktop10k and Windows/Linux
ARM64 workflows, this closes Task024 and accepts ADR0008 for the bounded subset.
Broader actions/columns/hooks/pack compatibility and physical acceptance remain
separate. No product behavior or execution limits changed in this final audit.
The following dated increments retain their original evidence and test counts.

### Timed cue splits

For a general plugin with `OnSplitSubtitle`, select one cue and pause inside
it. Preview **Split cue at paused cursor**. The helper sees the first part,
its previous neighbor and a new second part. Both parts initially carry the
original text and formatting. The second starts at the cursor rounded down
to file precision. The first ends one preferred minimum gap earlier, falling
back to one file tick if the gap would consume the first part.

For ASS and SSA timed splits, the helper presents hard breaks (`\N`) as
CRLF to the callback, following the [VSS file reader](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/main.pas#L2317).
Both forms occupy two UTF-16 units. The helper restores hard breaks on
write. Other operations retain raw ASS escapes, including soft breaks
(`\n`). In SRT a literal `\N` stays literal.

Review both resulting texts and times. The public pack can move an italic
tag when it follows a position tag in [styled dialogue](../tests/fixtures/plugins/vss-reference/README.md).
Split previews flag changes to marked-up dialogue even if the same tags
remain in the same order. Check which words they cover. Cancel the preview
and split manually if formatting changes.
The editor assigns the new ID only
when accepting. A failed or cancelled preview leaves the document intact.
Overlaps and writes outside the pair are rejected. Use the native split if
the script cannot handle the cue. A text caret action inserts a line break
within a single cue and does not create another timed cue.
