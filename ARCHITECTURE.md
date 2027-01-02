# Architecture

VisualSubForge is a desktop subtitle editor built with Rust, Svelte, TypeScript
and Tauri. This is the authoritative overview of the implemented architecture.
[Current status](docs/status.md) records implemented scope and release limits.
PR descriptions record validation results; the [test guide](tests/desktop/README.md)
describes reproducible commands and their scope.

The design keeps accepted subtitle state in Rust, transient interaction state in
Svelte, and native playback behind a narrow boundary. Desktop and CLI callers
share application operations without requiring a running GUI. Native playback
remains experimental. The [station workflow](tests/desktop/README.md#native-station-playback)
uses the desktop harness, a pinned Linux runtime and a virtual display and
audio sink. It records playback evidence separately from reference decoding
and physical device acceptance.

The Tauri 2.13 shell uses the GTK 3 and WebKitGTK 4.1 system libraries on
Linux through gtk 0.19 and webkit2gtk 3.1. The WebDriver plugin is restricted
to the `desktop-e2e` feature. Windows packaging selects an inventoried NSIS
compiler and a helper built from [locked source](tests/native/nsis-installer/README.md).

On Linux, the file picker uses ashpd to request a dialog from the desktop
portal. It uses zbus as a session bus client to detect a portal disconnect
or restart while a request is pending.

The three platform package workflows own assembly, source capture and native
checks. The tag listener requests a dispatch on main without checking out tag code.
The release workflow pins the tag object and its commit, verifies the package
receipts and downloaded images, then checks the draft against that same
collection. Only a protected tag dispatch can publish automatically after
[rollout](docs/releases.md). A separate job refreshes and verifies the website
and can be retried independently. The validated tag determines the channel.
Only stable builds request GitHub Latest. For promotion, the gate resolves
the highest published beta tag of that version to the same green main commit
before signing and publication. Notes always start from the preceding stable
release. The Mac package workflow owns signing on main.
Windows version resources identify the GUI, CLI/plugin runner and
installer as VSF. FFmpeg and ffprobe retain their upstream identity. Linux natively builds its private media SDKs on Ubuntu 22.04 for each architecture.
One payload supplies both the portable archive and the Debian package. The assembler
maps every direct system SONAME in the architecture’s ELF receipt to its distribution
package. This mapping generates the launcher’s checks, its install command and the
Debian dependencies. The portable installer verifies the generated per-user launcher
with the same coreutils SHA-256 checker it uses for the payload manifest.
The assembler copies private media libraries with per-file origin-relative
runpaths. GTK, WebKitGTK and
driver libraries retain their distribution-managed dependencies. The loader
audit observes bindings and mapped files in the running GUI process.

The media-control worker owns the player's wake callback in an `Arc`. Native
registration borrows a pointer valid through callback unregistration and core
destruction on all three adapters. See the [native runtime](docs/native-runtime.md).

The GTK surface coalesces work into one idle source on the GTK main context.
Layout and unmap requests schedule a high-priority idle. Frame notifications
schedule a normal idle, so consecutive slow paints leave a turn for other
ordinary idles, including calls from the control worker. Coalesced work
runs at the priority of the first request. The scheduled flag is cleared
before processing the dirty flags, so concurrent work can schedule another
turn. Shutdown disconnects widget handlers and removes pending sources after
render-context teardown. Only tracing installs a 500 ms reporting timer.
The surface tracks a pending frame until GTK paints it or the surface becomes
unmapped, at which point it acknowledges a skipped frame. GTK can discard a queued draw during
close/reopen or occlusion. The mpv control worker remains independent of painting.

## Release notes

The notes generator reads immutable Git blobs from the previous published
tag through the candidate. PR review checks one prospective squash. The full
audit also covers first-parent commits made outside PRs. Both checks compare
catalog paths against the committed parent. A new interface language requires
a public `Languages:` entry. Changes limited to adding or editing catalog JSON in
existing non-English languages need no entry. The generator checks
the staged files and platform job results, renders the GitHub body, and runs
the website's release parser on the candidate and the uploaded draft.
The site can reuse an earlier guide ZIP verified by its own GitHub digest.

## Public website

`website/` is a static Astro and Starlight project with its own npm manifest
and lockfile. It reads the desktop action labels and shortcuts from
`src/lib/workspace/action-descriptions.json` at build time. The CLI reference
uses committed data generated from a locked `vsf-cli` build. The website
workflow regenerates that data to detect drift. The site has no other
dependency on the application code. GitHub release data
is fetched only during a production build. Stable and beta downloads
use independent checksums. Only a higher beta with a matching prerelease
flag appears in the optional download section. The browser serves local
styles, scripts, fonts and media. See the [website guide](website/README.md).

The website build and checks use Cheerio directly. The desktop test harness
uses it through WebdriverIO. Both npm manifests override requests for
`parse5` 7 with 8.1.1 to address GHSA-wp8c-jm64-5g84. Remove each override
when its dependency tree resolves to a patched parser on its own.

## Build identity

The desktop and CLI Cargo build scripts share `build/identity.rs`. It reads
local Git refs, worktree state and the commit date at build time. About,
playback diagnostics, the CLI and update comparisons use that single display
identity. A development build has no release comparison baseline and skips
live update checks. The website CLI reference stores command help separately
from the version printed during generation.

For a release, `scripts/release_version.py` derives the workspace and package
versions from the approved tag without resolving dependencies. It records
the commit and manifest blob IDs in `build/.vsf-release`. The application
source inventory includes SHA-256 digests of these inputs and the source
archive. The signer reconstructs the edits from its trusted Git commit and
checks the shipped source tree before accepting an artifact.

## Desktop update checks

The first application network request is an optional Rust-owned query to the
public GitHub releases API. Startup reads preferences locally. A non-modal
footer asks for consent, and the display owner schedules a delayed check only
after automatic checks have been enabled. Help can request a check explicitly.
The webview uses the typed client and its existing CSP. The notice occupies a
layout row outside the native video surface. Failed consent writes leave the
saved value in force. Release page and dismissal errors belong to the result
that issued the command. The UI translates the action failure and preserves
external details in the tooltip. An obsolete reply cannot replace a newer result.

The desktop service reads and atomically writes consent through the preferences
writer. Settings and the startup notice use the same consent command. General
preference saves preserve stored consent and layout under the settings lease. A separate bounded `update-check-v1.json` records attempts and the last
dismissed version. An OS file lock shared across app processes reserves the 24-hour interval before the
request, including failed attempts. Disk operations use blocking workers. A
manual request cancels a previous request. The exit gate cancels in-flight work,
and the display owner discards obsolete replies. No lock spans network IO.
Rust fetches at most 1 MiB over HTTPS, rejects redirects, compares semver
precedence, and constructs the browser destination from its fixed repository
and a parsed version. The app never installs a release.

## Code map and dependencies

```mermaid
flowchart LR
    UI["Svelte + typed client"] -->|IPC|Desktop["src-tauri"]
    Desktop --> App["vsf-application"]
    CLI["vsf-cli"] --> App
    Sharing["vsf-review-service"] --> App
    App --> Formats["subtitle-formats"]
    App --> Core["subtitle-core"]
    Formats --> Core
    App --> Analysis["media-analysis"]
    CLI --> Analysis
    Desktop -.-> Player["media-player"]
    Desktop --> Plugins["vsf-plugin-host"]
    CLI --> Plugins
```

Arrows show the main call/dependency paths. The dashed arrow is optional native
playback, enabled by `media-prototype` (also enabled by `macos-angle`). The desktop
also calls the domain, formats and analysis crates directly; build/test dependencies
and external libraries are omitted. The table explains each boundary.

| Location | Responsibility and dependency boundary |
| --- | --- |
| `crates/subtitle-core` | Cue identities, millisecond times, document invariants, edits and undo/redo. No external crate, filesystem, UI or media dependency. |
| `crates/subtitle-formats` | SRT, ASS/SSA and WebVTT parsing, source preservation and serialization. Depends only on the domain; performs no filesystem IO. |
| `crates/vsf-application` | Shared checking, repair proposals, authoring, conversion, translation, resynchronization and file policies. Uses domain/formats and `media-analysis`; has no Tauri or native playback dependency. |
| `crates/vsf-cli` | Arguments, signals, reports and exit codes for headless operations. Composes application operations with the plugin host when needed. |
| `crates/review-service` | Standalone upload validation and readable report generation for sharing. Uses the application library without Tauri or local project access. |
| `src-tauri` | Desktop startup, typed command adapters, accepted document/project owners, background services and native window integration. |
| `src/lib` and `src/App.svelte` | Components, transient session owners, typed client and pure timeline/selection calculations. |
| `crates/media-analysis` | Bounded FFmpeg/ffprobe subprocesses for probing, waveforms, scenes and alignment. Independent of subtitle state and Tauri. |
| `crates/media-player` | Native player/graphics adapters and audited Rust FFI. Independent of subtitle domain types. |
| `crates/plugin-host` | Package name `vsf-plugin-host`: JavaScript engine and bounded helper-process transport. Production dependencies exclude the application and domain. |

The desktop and CLI call `vsf-application` directly. The application plugin API
accepts an injected executor; it does not depend on the JavaScript engine crate.
Optional schema derives support desktop bindings without pulling Tauri into
shared operations. Actual build dependencies are declared in each `Cargo.toml`.

For [binary EBU STL checks](docs/stl-check.md), `vsf check` selects the binary
path by the final `.stl` extension (case-insensitive). The CLI passes a bounded
snapshot to `vsf-application::stl_check`. It inspects the original bytes
independently of subtitle import, conversion and writing. When requested,
`stl_check::profile` observes the same parsed cues and displayed characters
and maintains a separate delivery report. The CLI owns bounded profile IO,
formats the diagnostics and maps coverage and findings to exit codes.

The pure `vsf-application::cue_transfer` module owns bounded SRT text transfer,
stable chronological ordering, group shifts, paste planning and combine for
desktop and CLI callers. It delegates SRT syntax and writing to `subtitle-formats`
and performs no clipboard or file IO. The editor allocates identities and owns
history when a caller applies the replacement plan.

The pure `ass_transfer` module converts selected ASS/SSA events in accepted document order using the conversion text encoder. It validates canonical bytes through the SRT transfer reader and returns typed losses before the desktop writes its clipboard. The desktop captures selected cues and the shared source under the version lock, then converts and writes on the blocking worker.

`vsf-application::conversion` owns text and binary proposals. The desktop and
CLI share the encoder but not the review session. [EBU STL exchange](#ebu-stl-exchange)
uses an editable text document, not a second binary editor.

The pure `ass_transfer_input` reader selects one grammar at the leading record and checks external ASS/SSA transfer budgets before cloning event text. Full scripts use the format parser. Fragments resolve a declared schema or validate canonical positional Dialogue records. All inputs reach the same SRT paste plan and version-checked editor operation.

The desktop clipboard owner lazily starts one thread. That thread alone opens,
uses and drops the arboard handle, serializing text requests from blocking
document commands. Copy captures a revision's selected cues under the document
lock, then serializes and writes after releasing it. Paste reads and prepares
cues off-lock, rechecks generation, revision and source format, then validates
and commits one editor edit. Its reply identifies the inserted cues in final
order. IPC carries document operations and their results. On Linux, arboard uses
Wayland data-control or an accessible X11 selection (including XWayland). If neither is available, cue clipboard operations fail
before editing the document. After exit, clipboard contents survive only if
another owner, such as a clipboard manager, takes over. Exit closes the request channel
and joins the worker outside both the clipboard and document locks.

The frontend routes list and waveform shortcuts, native Edit role events, context menus and registry actions to CueClipboard. It captures the selected IDs, then flushes the editor through DocumentSession.apply. Only a successful settlement can authorize clipboard IPC. It captures the document revision, generation, media session and cursor, then rechecks them before dispatch. A pointer-opened waveform menu retains its click-time anchor even during an unsettled seek. A keyboard-opened menu captures the independent edit cursor at invocation. DocumentSession adopts the accepted paste snapshot and inserted IDs together through its existing pending-operation guard. An unknown outcome triggers a status read. The frontend never replays the paste.

Linux Edit menu Cut, Copy, Paste and Select All invoke WebKitGTK’s native editing commands through Tauri’s main-thread webview handle. This delivers ordinary editing events on Wayland. These items have no accelerators, so physical shortcuts reach the focused webview directly. macOS and Windows use predefined Edit roles. The focused field owns text editing on all three platforms. A cue-list or waveform copy/paste event triggers the Rust operation.

These boundaries are partly logical. Desktop document-session coordination still
lives in `src-tauri/src/document.rs` and its submodules, alongside IPC projections.
`App.svelte` is the workspace composition root: it constructs sessions, wires
callbacks and delegates its short action switch to subtitle/project-file, media,
cue-editing and view/panel action functions. `Workspace` owns task activity and messages and
derives shared gates from modal, decision and gesture activity.
Cue-table, cue-editor, waveform and shell markup live in components receiving the
relevant owners. WorkspaceToolbar, RecoveryCard, WorkspaceFooter,
PlaybackDiagnostics and FontDiagnostics retain scoped styles; WorkspaceDialogs
renders feature content from the modal identity. TransportBar, CueOperationsBar, SubtitleToolbar and VideoPreview own their region
markup and scoped styles. WorkspaceDecisions and WorkspaceLegacyImport render
decision-owned payloads; ActionBrowser presents command discovery and searchable keyboard help. App creates owners and
lays out regions. With no accepted document or loaded media, StartScreen replaces
workspace presentation while the region owners remain mounted and inert. The
zero-size video placeholder retains the window backdrop. New subtitles uses the
existing accepted Create operation (an untitled SRT with its first empty cue).
RecoveryCard reuses Recovery; loaded work reaches it through a HideVideo modal.

WorkspaceOpen owns picker, drop and launch admission and a disposable native drop listener.
Classification rejects ambiguous groups before mutation. A video/subtitle pair
opens subtitles first so cancellation of unsaved-work protection stops the pair;
these are sequential operations, not a cross-file transaction. Subtitle/media
paths reuse the picker continuations, projects use guarded ProjectWorkflow.openPath,
and legacy paths preselect the existing explicit import review. Late picker and
listener replies cannot reopen work after disposal. client.ts owns the native
subscription boundary.

After a standalone media open, MatchingSubtitles requests sibling files by
media session. A blocking worker copies the selected path under the selection
lock, releases it before directory I/O, and stops on a session change. It
returns no partial list on overflow. Presentation and acceptance check the
session and empty document generation. Choosing an offer reuses the ordinary
protected subtitle open. Neither playback readiness nor workspace admission
waits for the scan.

Each desktop process owns one workspace. Before Tauri setup, LaunchFiles
holds one group of absolute argument paths or a startup error. A cold Finder
event can fill an empty group. The frontend takes the group once through typed
IPC before mount. Rust sends a stable reason and any OS detail. WorkspaceStartup
renders the error after the interface language is resolved. On macOS, later Finder opens ask Launch Services for a fresh
instance of the same bundle, with paths passed as arguments. This keeps edits,
undo history and the native player independent in each window. If that request
fails, a worker reads the dialog labels published with the native menu snapshot.
Before publication it uses the bundled English Start catalog.

When files are pending, WorkspaceStartup waits for the initial media poll as
well as document status and preferences. It applies the interface language
as soon as preferences arrive so a slow media poll shows translated progress.
App then hands the group to
WorkspaceOpen once the workspace can act. Start stays hidden until the request
settles, including the first loaded status after a media open acknowledgement.

The Appearance section of version-6 preferences stores an optional interface
language tag. Rust validates the stored value and the existing section merge
handles saves, conflicts and undo. At startup, the webview resolves the saved
override or the first supported preferred language, sets the document language
and direction, and publishes one i18next instance before workspace readiness.
Rust reads the ordered native language list from NSLocale on macOS and
GlobalizationPreferences on Windows. The latter uses the user's language
preferences even when a Windows display language pack is absent. Startup
and Settings use the webview list on Linux or when the native list is unavailable.
Changes take effect on restart. Svelte interpolates translated messages as text.
The offline catalogs in `src/lib/i18n/locales` use English keys for type checking
and English fallback for partial translations. Vite bundles each language folder
automatically. Node discovers the same JSON files for tests via the `#locale-files`
package import. Language names come from `Intl.DisplayNames`. CI runs
`npm run locales:check` on every language, including target plural forms and
named parameters.
The interface preference is independent of subtitle text and dictionaries.
Subtitle fields without a known content language use HTML `lang=""` to
stop inheriting the interface language. A spelling dictionary does not
identify the spoken language of a cue.

App dates request the interface language with the OS formatting region.
Intl supplies the whole date and time pattern, falling back to the parent
language. English retains its day–month–year, 24-hour fallback when there
is no matching English regional format.

Command search and Settings expose translated feedback through polite live
regions and descriptions on Close. WebKitGTK can omit the text insertion
event that Orca needs. On Linux, `politeStatus` waits for 600 ms of quiet
before forwarding an empty result or confirmed settings notice. It checks
focus and the displayed message again and cancels pending work on unmount.
Only the translated notice crosses the typed `announce_status` boundary.
The GTK handler uses the webview on its UI thread and checks for ATK 2.50's
polite notification signal at runtime. Older versions retain the web
accessibility paths. The operating system and screen reader control speech.

RecentWork keeps a bounded historical projection, not another document/checker
owner. Rust captures version-checked paths and completed checker metadata from
existing media/scene/document/project owners, releases those locks, then hashes
saved bytes and atomically updates a separate recent-work-v1.json file. A sibling OS file lease covers the read, update and atomic replacement across app instances. Writers wait up to two seconds. The list is capped at 12 entries and
128 KiB. New dirty, recovered, resynced or unmatched checks supply no counts. A missing
summary retains historical counts only when the saved subtitle bytes still match
their recorded hash. Capture identity tracks open/save/completed clean checks,
not each dirty edit. Close-only transitions suppress capture, including late checker
completion; opening or saving permits it again. Reopening media alone revisits
its most recent recorded subtitle pairing instead of adding a media-only entry.
Recorded source/profile hashes, completion coverage and check time describe the
saved content at capture, not a fresh check of today's disk bytes. Reading the
list never opens old documents or starts checking. Frontend capture is debounced
and serialized, suppresses obsolete replies and does not retry failed mutations.
Rust returns structured list validation failures. RecentWork retains the cause
and operation until presentation so an early read uses the final UI language.
Removal waits for pending capture and changes only metadata. Recent opens enter
the same protected workspace operations as picker/drop actions.
English action labels, aliases and shortcut descriptions live in
`workspace/action-descriptions.json`, imported by the frontend and embedded by
Rust's native menu builder. The English actions and aliases catalogs are derived
from that registry. Translations use the same command IDs. Search indexes both
languages, while menu grouping and dispatch use stable identifiers.

After startup resolves the language, WorkspaceMenus sends the localized native
labels once with the current enabled and checked states. It coalesces updates
while a request is in flight. Subsequent updates carry only state and the
current split explanation. The Rust shortcut runtime retains the labels and
explanation under its publication lock so changing or rolling back a binding
rebuilds the title in the same language. Only a blocking worker waits for that
lock, since native menu changes dispatch back to the UI thread.

GTK renders submenu headings when it builds the menu bar. Linux attaches the
bar after the labels arrive. Headings can shrink with the window and have
full-text tooltips. The four WebKit editing commands use catalog labels.
Rust keeps handles to predefined Edit, About and macOS application items.
It updates their titles from the same catalogs without replacing the native
roles or changing keyboard accelerators.

Each file chooser request carries a translated title and filter caption from
the active interface catalog. Rust validates the captions before opening a
dialog. The request kind still controls open, save or folder mode, extensions
and default filenames. OS controls follow the desktop language.

Version-6 preferences hold validated bindings by
focus mode; bundled presets share one JSON source across Rust and TypeScript.
The pure workspace router resolves those bindings while retaining composition,
repeat, text-history and Windows fallback rules. `WorkspaceCommands` derives discovery eligibility and delegates commands
to existing owners after modal close; it owns no accepted state or background
work. Cue jumps recheck the captured document before entering ordinary protected
selection. App shares one reactive command context across native menus, discovery, transport
controls and tooltips. The registry supplies eligibility and disabled reasons.
Native menus also use registry groups, order and the same check marks as discovery. Nested Layout, Theme and Density items participate in
recursive accelerator publication. Theme/density commands borrow a temporary
SettingsSession and dispose it after one confirmed save; failures are reported
without replaying writes.

The command palette, Commands menu and shortcut sheet use `WorkspaceModal` and
`HideVideo` for hide-before-presentation, close ordering and return focus.
Menu and modal admission retires hover presentation first. An open menu, a modal or an active workspace operation blocks new tooltips. Tooltips and cue menus render before measuring overlap with the last submitted native video rectangle. The tooltip includes its anchor in that measurement. Each overlay reports whether it needs video hidden. Workspace admission remains separate so an open cue menu can still dispatch its action. A pending edit retains the menu's measured need. Modal and decision presentation request hiding before opening. A captured splitter holds one layout session until release, capture loss or cancellation. Each close reconciles visibility against the remaining owners.

Appearance comes from `src/lib/ui/`: `tokens.css` defines the dark and light
palettes, type and shape, and `base.css` styles native elements. Components use
tokens in their scoped styles instead of color literals. The waveform canvas reads
tokens through `canvas-palette.ts` and redraws when the theme or loaded fonts
change. `Appearance` projects confirmed theme/density preferences onto root attributes,
with one system color-scheme listener per mounted workspace and disposal cleanup.
Settings retains draft/save/Undo ownership; failed saves do not change effective
appearance. Global control padding tokens do not change per-preset cue-row density.
Modal close acknowledges native bounds after any density-driven geometry changes.

WindowChrome owns native window presentation only. macOS uses an overlay title
bar with reserved traffic-light space; Windows keeps native captions and OS snap
behavior. Windows/Linux expose registry-backed top-bar menu groups through the
existing HideVideo modal. Linux reads its confirmed custom-caption opt-in once
per mount, so changing it requires restart. Decoration/maximize operations hide
video, acknowledge rendered bounds, then restore remaining occlusion. Unknown
decoration outcomes reconcile through a read without replaying the write and
retain caption controls if that read fails. Close enters the protected workspace
Quit operation. All native window calls pass through client.ts with main-window
capabilities; disposal suppresses later presentation. Drag and physical snap
behavior remain platform acceptance work, not browser-test conclusions.
The page body stays transparent so the native video surface can show
through; the visible window color is painted by the video placeholder.
CueNavigation coordinates selection, following, reveal and focus through narrow
DOM callbacks. WorkspaceStartup loads initial state, WorkspaceMenus owns the native
menu subscription, and NativeVideoLayout owns native layout tracking;
WorkspaceView owns only panel toggles and their open/close rules. WorkspacePreferences
owns saved defaults, effective timing and quality invalidation; WorkspaceScenes owns
scene controls and projections. Open Media checks the local file before reserving a replacement session. The blocking command waits for decoder readiness while the control worker services events. A failed replacement closes only its own generation and clears the Rust selection. The frontend retains the previous timeline on preflight failure, clears it on confirmed teardown, and ignores superseded replies.
MediaSession owns the chosen path/hardware policy,
and TimelineView owns playback following and waveform interaction state.

## Start reading the code

Follow the cue-edit walkthrough below, then read these entry points in order:

1. [main.rs](src-tauri/src/main.rs): constructs desktop owners and wires startup/exit.
2. [document.rs](src-tauri/src/document.rs): follow `document_action` into
   `Documents::apply` and `Store::apply` to see version checks and accepted state.
3. [editor.rs](crates/subtitle-core/src/editor.rs): follow `apply_edit` and history
   publication; [source.rs](crates/subtitle-formats/src/source.rs) supplies format policy.
4. [DocumentSession](src/lib/document/document-session.svelte.ts): follow draft submission
   and accepted-reply reconciliation through the [typed client](src/lib/client.ts).

## Accepted state and transactions

`Documents` owns a mutex-protected `Store`. Its loaded document contains one
`Editor<Source>`, the source path and saved-byte baseline, save-protection flags,
and translation context. The store also coordinates quality policy and feature
jobs. Quality keeps the user defaults, the effective policy, and an optional
saved project baseline under this lock. A baseline identifies project ownership
even when the two policies match. Project creation, restoration and successful
publication establish that baseline. Detachment and media reset resume the latest
defaults. A project rule change compares against the baseline for the existing
project save prompt. Subtitle history stays independent. The Settings epoch rejects stale in-process submissions. The check epoch changes when effective rules or words change,
so saving appearance or inactive defaults retains a valid report.
The frontend and analysis workers do not own the live accepted editor.

A cue may carry a project role, timing group and automated repair lock.
Assignment steps change the editor history position while retaining the
subtitle content identity and render revision. An annotation-only Undo leaves
the native subtitle track alone. Splits inherit assignments and merges require
matching assignments. The project binds assignments in document order to
the saved subtitle digest. Recovery uses its own accepted bytes. The desktop
keeps stale mappings out of timing checks and requires explicit replacement
before saving over them. The quality engine scans each group chronologically
with a separate reading floor and overlap frontier. Original indices still
identify findings, repair dependencies and edits. The frontend holds a draft
only while the dialog is mounted. It scans shared intervals independently
of group membership for visual review.

`Editor<Source>` owns cues, immutable format properties, revision and undo/redo
history. Cue IDs remain stable independently of table position. Each operation
records one step with its changed document properties and cue spans. Retiming,
batch text and timing updates, document transactions, and replacements with
matching IDs in the same positions retain one span per maximal run of changed
cues. Other edits retain a single replacement with equal edges trimmed. Spans
use ascending, absolute indices in the pre-edit document. A multi-span edit
preserves each span's length, so apply, rollback, Undo and Redo can all visit
the spans in that order. Properties-only steps retain zero cues.

The default budget for Undo and Redo together is 256 MiB. The editor charges
each entry and span header, each retained cue's inline size (including its
metadata pointer) and owned text capacity, and the inline size of each changed
property value on both sides. ASS source data is Arc-shared. SRT source labels
are owned, and their nested allocations fall outside this estimate, as do
metadata payloads, spare stack slots and allocator overhead. A new edit clears
Redo and deducts its bytes. Pushing an entry or growing a coalesced text entry
evicts the oldest Undo steps until the estimate fits. The newest step survives
even when it exceeds the budget alone. Undo and Redo move an entry at constant
total charge.

Saved-state identity is independent of revision. If eviction makes the saved
state unreachable, every remaining Undo/Redo state stays dirty until the next
successful save. New edits receive fresh identities even when the bytes match
an earlier document. A coalesced text group that returns to its starting content
drops its empty step, restores the prior identity and ends the group. Revisions
continue advancing on every accepted edit and successful Undo/Redo.

The document store orders manual scene edits with every subtitle tool by recording
each marker delta at its subtitle content identity. A marker transaction ends
the active text group and advances the command revision, including in a
media-only workspace. Subtitle dirtiness still compares subtitle content to its
own saved baseline. The native preview watches subtitle revisions so a marker
operation leaves the current preview track attached. Undo and Redo hold the media selection, scene and document
locks in that order. Replaying a marker moves only its manual contribution, so a
cut the detector later confirms survives Undo. A new edit in either owner
retires Redo in both. Replacing subtitles retains applied marker steps before
the new subtitle history. Replacing media retires its marker steps and preserves
subtitle history. The store retains up to 100,000 marker steps and stops Undo at
the oldest retained boundary.

A document generation identifies replacement/open/recovery; a revision identifies
accepted edits within that generation. Document-edit requests carry both. Rust checks
them before committing and validates candidate output against format and size
policy. Rejected edits preserve accepted content, history and saved state.
Read-only checks can report quality problems without preventing legitimate edits.

The document mutex is the transaction boundary for accepted state and related
context. Moving code between modules must preserve that boundary. Splitting
locks or introducing another mutable owner requires a separate concurrency design.

## Error boundaries

`subtitle-core::Error` names domain failures and retains revision, cue identity
and time-range context. Editor validators return application-owned messages;
the editor wraps rejection in `ValidationRejected` without interpreting format,
size or IO policy. Validation still precedes history/identity publication, and
rejection preserves the existing editor, redo, revision and saved-state identity.

`subtitle-formats::Error` covers format dispatch, extension validation and SRT
parsing/serialization, including nested line and domain context. ASS/SSA and
WebVTT internal APIs still return their detailed messages; dispatch distinguishes
parse from validation failures and attaches the format. Application policies
retain their existing report errors. Text adapters use the errors' `Display`
implementation at those boundaries, preserving CLI reports and other command
messages. The document IPC command returns a generated tagged error: stale revision,
replaced document, rejected operation or unknown outcome (`outcomeUnknown`). Version checks occur
under the existing document mutex before mutation; the client preserves the tag
and message in `DocumentFailure`. Unknown transport/worker outcomes are distinct
from confirmed rejection. Error types add no worker, lock or document owner.

## Frontend ownership and reconciliation

| Owner | State it owns |
| --- | --- |
| `Workspace` | Workspace task counter, readiness, error and notice; derives busy and confirming from owner activity and exposes the shared admission check. |
| `WorkspaceActivity` | Counts overlapping user-awaited tasks, changed-input timing admissions and the first quality read for changed report inputs. Cue selection registers through the workspace task. The permanent footer slot appears after 150 ms and stays visible for at least 300 ms. Its spinner is decorative. The primary footer status reads Working… while visible and resumes the current message afterward. Background polling runs independently. |
| `DocumentSession` | Replacement-only accepted projection, selection and text/time/style drafts; serialization and reconciliation of document commands. |
| `CueEditing` | Pause/blur/IME/Escape triggers, focus identity and cancellable auto-commit timer. It owns no accepted history. |
| `CueFixes` | Debounced selected-cue repair admission, bounded polling and stale/disposal guards; the existing Rust timing worker owns the plan. |
| `TimingGesture` | Held-Space timing, boundary preview/captured version, magnetic targets and range/loop restoration. It exposes activity; Workspace derives the gate and owns messages. |
| `CueTableView` | Filtered file-indexed rows, fixed-density virtualization, column projection and active cue IDs. App supplies accepted cues/playback reads; CueTable owns its DOM observer and cleanup. |
| `TimelineView` | Waveform viewport, selection range and live-loop preview updates, visible cues, duration, analysis start/polling and stale-reply rejection. App supplies playback and gesture state. |
| `MediaSession` | Playback projection, polling and response ordering, plus serialized range updates and idle previews. It owns the edit cursor, samples the settled native playhead and separately exposes a nullable video-frame PTS. |
| `ProjectWorkflow` | Project attachment projection and ordered open/save/quit continuations. Rust owns the persisted identity. |
| Feature sessions | Dialog inputs, bounded review projections, request identities and cancellation/disposal. Rust owns proposals and acceptance. |
| `WorkspaceDecision` | Unsaved-work, project-save-failure, project-reference and legacy-import hide/wait/answer lifetimes. Decisions own typed display payloads; LegacyImportDecision also owns return focus. App supplies media callbacks; Workspace derives confirming; save/exit policy stays in UnsavedChanges and ProjectWorkflow. |
| `HideVideo` | Shared hide-before-show, render-before-restore, remaining-occlusion, epoch and disposal lifecycle for modals, decisions and the cue menu. |
| `CueMenu` | Captured cue/range context, menu replacement, command activity and menu focus lifetime. |
| `Recovery` | Recovery listing, polling/response epochs, discard confirmation and recovery action activity. |
| `WorkspaceDialogsState` | Dialog eligibility, inputs and post-close continuations over WorkspaceModal identity; accepted content remains with DocumentSession. |
| `WorkspaceModal` | Modal identity/transitions, native-video hide/restore ordering and return focus for command discovery/keyboard help, styles/fonts/conversion/plugins, Shift / Align Cues, Settings, resync and text tools. |
| `CueNavigation` | Selection/focus/reveal orchestration, dock cue links and cue-following effects; uses workspace tasks without assigning the gate. |
| `TimingReviewSelection` | Review-scoped checkbox toggles, disclosures, proposal/manual page positions and the scroll anchor keyed by row identity. WorkspaceView holds the selection while tabs change. |
| `WorkspaceView` / `WorkspaceLayout` | Panel visibility/rules and measured pane sizes/splitter constraints, respectively. |
| `WorkspacePreferences` | Projects Rust’s saved defaults and effective timing separately. Settings acceptance updates the default policy and display preferences. Project Apply updates effective timing and refreshes checks. |
| `WorkspaceScenes` | Scene visibility, cuts, controls, status and restored-generation projection. |
| `UnsavedChanges` | Subtitle save and the unsaved-changes guard; each caller supplies its project-save continuation. |
| `TranslationReference` | Protected reference attach/copy/offset/detach actions and lifetime guards. |
| `WorkspaceStartup` / `WorkspaceMenus` | Initial state loading and native menu projection/subscription, respectively; each guards late replies after disposal. |
| `NativeVideoLayout` | Coalesced native layout requests, resize observer, window listeners and polling timer; disposal removes all subscriptions and suppresses late replies. |
| `App.svelte` | Owner construction, narrow DOM callbacks, short action dispatch and screen regions. |

Decision payloads are published only after native video hides and are cleared before
restoring remaining occlusion and settling the answer. LegacyImportDecision keeps
publication/open continuation and return focus together; no external open-flag shim
is needed. UnsavedChanges does not depend on ProjectWorkflow: callers explicitly
supply the appropriate save continuation, including the project operation's own
save context. TranslationSession cancels hidden reference queries and drops
their rows. It keeps the view, page offset, selected row index and scroll position
across panel remounts for the same document and reference. TranslationReference
handles user file operations and quality invalidation.

In Issues and Timing, the primary cue button extends over its row. Checkboxes,
disclosures, related cues and repair actions have independent hit targets and
keyboard focus. Timing disclosure updates the review’s expanded rows.
Following a cue keeps the originating dock tab. ReviewDock defers focus transfer
on a dirty cue link until the click has captured its target. Dock links and F4
use CueNavigation’s apply-before-selection workspace task. Inspecting a finding
or proposal frames its cue without changing playback. DocumentSession keeps a
disjoint list selection and its range anchor independent of the inspected cue,
including across revision adoption. A rejected commit leaves the selection, draft and inline
reason in the editor. After success the dock focuses the invoking button, or its
replacement when the refreshed report arrives. Further input or closing the
dock cancels focus restoration. Translation can temporarily hide the dock. Preference initialization,
Settings acceptance and project timing restoration each update the related fields
through one owner method; project timing never replaces saved defaults.

WorkspaceModal, WorkspaceDecision and CueMenu delegate native-video transitions
to HideVideo. Modal admission failures are reported and modal close restores focus;
decision admission failures propagate and decisions settle their answer after close.
A table context menu commits the pending draft, retargets an outside click, and
captures cue IDs, document generation, revision and media session. A waveform secondary press (including macOS Control-click) captures the clicked millisecond, cue and range. It places the edit cursor and requests a preview only while idle. A keyboard menu targets the edit cursor. Both capture their anchor before the menu waits for overlays or drafts. For a group, CueMenu requests availability
after committing the draft and checks that the captured revision still holds
before presenting the menu. Rust captures one history-free editor and tries all three edits outside the
store lock, using full document order and the same format and serialization
checks as a commit. It undoes each successful trial merge before testing the
next operation. A failed query leaves the
menu closed. The native dialogue command reads the same availability for a
two-cue selection and discards late replies. Both routes dispatch the same
revision-checked edit. The application checks each source cue once and counts the resulting text,
including separators and WebVTT voice closers, before joining the run. The core replaces the run with one cue spanning
its earliest start to latest end, or deletes the selected IDs while retaining
intervening cues. Each operation records a single undoable range replacement.

For a single cue, Rust rounds the midpoint on the source time grid and trials the
existing split through the same serializer. The private trial preserves the next
cue ID, including after deletions, because source labels can depend on identity.
CueEditing shares one midpoint read
between both menus and dispatch, keyed by generation, revision and cue ID.
After a draft commits, dispatch reads the new version. It submits the returned
time with the version Rust checked. A refusal supplies the disabled menu reason.

The menu permits replacement while visible and retains its immediate return-focus
policy. The shared lifecycle waits for native-video hiding before exposing content.
Closing removes content, waits for rendering, restores the remaining diagnostics
occlusion, then releases the workspace gate before restoring focus. A close during
opening waits for that hide reply; disposal invalidates continuations and leaves
native cleanup to media teardown. Workspace derives its overlapping authoring gates from
this owner and supplies DOM/media callbacks and feature eligibility. Dialogs/sessions
still protect pending acceptance and own their drafts; project-save and unsaved-work
continuations retain their separate owners. Overlapping feature visibility derives from the modal identity.
The docked Review panel keeps Issues, timing repairs and Statistics beside
the cue list; it does not use HideVideo. WorkspaceView owns its tab, repair families and
transient acceptance busy state. Acceptance gates competing workspace actions;
read-only previews do not. Statistics verifies its captured document/media/quality/scene
version before protected navigation; text navigation rechecks document identity and drafts
before selecting a cue and restoring its UTF-16 selection.

FindBar stays in the cue list for one document generation. It debounces the
query and reads bounded pages through TextSession, releasing the text worker
for modal authoring. A step waits for DocumentSession to settle the draft.
FindResults uses Rust’s match counts and source offsets. After an edit it
locates the caret in the new results before CueNavigation selects the target.
A read-only refresh at the same generation and revision preserves Find results.
Replacement and repair acceptance still require the captured snapshot.

Settings persistence epochs and picker guards remain in the dialog.
Legacy import and project decisions share WorkspaceDecision presentation.
Import publication stays separate from save and exit. Rust reports typed
compatibility warnings, source diagnostics and publication failures. A stale
review requires fresh inspection. A destination error preserves the current
review for retry. The dialog translates those reasons
while preserving INI fields, values, paths and external diagnostics as data.
Recent work, text previews and legacy import identify bundled quality profiles
by matching both their saved fingerprint and name to Rust-generated metadata.
The UI translates the matching revision only. For a full local copy it
checks the generated ID format, revision and publisher before translating
an exact generated name. Settings also checks the original limitations
against the built-ins. Renamed profiles and historical custom names remain
literal. Display text never changes profile fingerprints or exports.
CueMenu retains its captured context and focus lifetime over the shared HideVideo lifecycle.

CueNavigation applies drafts before explicit selection. A list click loads the row. Waveform activation also binds the interval and places the edit cursor. List activation frames that interval using the saved zoom preference. Selection for following can move the clean editor independently of a disjoint batch, with no transport command or DOM focus change. Edit Next/Previous Cue loads the adjacent row and focuses its text. Comparison
navigation extends the range only on success, and ReviewSession.select then
records the row for the same review key. Automatic following runs separately. DOM
access is limited to viewport reads, scrolling and focus callbacks. Its operations use Workspace.task; accepted state and undo remain in Rust. Effect-bearing
owners are constructed during component initialization.
Named cue-editing, workspace-quality and workspace-menus modules derive the current
projections; UnsavedChanges and project-view retain save/restore policy and sequencing.

Stateful and lifetime-bearing owners are classes; stateless actions and derivations
are functions. App constructs dependencies first, explicitly connects the remaining
callback graph before mount, and registers each disposal beside construction through
`disposeWithComponent`. Cleanup guards are invalidated synchronously; media stops
its live loop before gesture/timeline teardown, and decision promise continuations
run after every owner is disposed. CueTable owns its list observer. NativeVideoLayout
owns and removes its resize observer, window listeners and 100 ms timer, coalesces
in-flight requests and suppresses late replies. Workspace.task counts nested and
overlapping operations, so an inner completion cannot release the outer busy gate.

Session objects live for a component/workspace mount and are disposed explicitly.
Accepted snapshots use replacement-only `$state.raw`; components do not mutate
accepted cue objects. A status read preserves draft fields and their inline error
at the same generation and revision unless the caller requests explicit discard.
Use Their Version settles the cue edit first. If it advances the revision, the
review session reinspects the package. A changed digest or availability requires
a renewed choice, and a changed case ends the import. Undo of the replacement
restores the committed local edit. Drafts and gesture previews remain separate. A gesture
commits the document version captured when it began, not a newer version that
happened to arrive before release.

Async owners check request epochs and captured document/media/context identity
before publishing replies. Closing during a pending start also cancels the job
when its ID eventually arrives. Disposal suppresses late UI updates and follow-up
commands; it cannot undo a mutation already accepted by Rust. Acceptance flows
that reconcile a lost reply fetch authoritative state before continuing.

Shift uses WorkspaceModal to hide native video and restore focus. WorkspaceDialogsState
captures the primary row, ordered target IDs, document generation, media session
and paused playhead before opening. A context invocation starts with its captured
IDs. A command with one primary starts with that row and its file suffix.
Opening the modal suspends dock previews. The two views publish their own bounded
ghost projections, and the workspace displays the active review's projection.

Fix and Shift share `TimingRepairSession` for
start/read/page/cancel/accept ordering and disposal. Fix schedules changed live inputs immediately and silently retires
superseded reads. Shift starts the initial preview on open and debounces subsequent inputs for 250 ms. Both compare semantic keys
so unrelated playback updates cannot starve admission. Fix retains a display-only
page and viewport projection across revisions within a document generation, media
session and review context. The shared settle timer controls their updating style.
Only the current capture and Rust proposal can admit Apply. The retained timing review retries a start only when Rust reports a busy worker or changed timing policy
through the generated IPC error kind. Other refusals display their message immediately.
Read-only admission retries stop after three attempts; mutations
are never retried. The capture is reactive and accepted snapshots remain immutable.
The finding browser stays mounted during timing review. Back restores its filter,
finding anchor and entry cue. Leaving the timing review disposes its worker
and removes waveform and table previews. Browsing permits the independent
single-cue repair owner to prepare a fix. A repair started in Issues captures the
editor selection separately from the finding to follow. A selection change cancels
the pending follow even when navigation occurs outside the WebView. On return, the semantic key
(document generation/revision, media session, scope IDs, quality/scene context,
families and options) determines which review choices the new session receives.
Closing the dock clears those choices. Read-only Timing and Statistics captures
can remain live during a review navigation seek. Apply uses workspace admission
throughout the seek. Coverage eligibility stays in the session adapter. Fix permits no-media
acceptance, with an explicit note beside Apply; missing attached-media scene
coverage remains protected. Completed plans poll for Rust-owned invalidation.

Rust's `quality::timing_selection` prepares the selected subset on the existing
worker, checks repaired candidates against the whole document and captured
profile/scene context, and refuses unsafe coupled subsets. Explicit shifts retain
their documented overlap semantics. Acceptance revalidates the immutable capture
and applies one history operation. Full plans stay in Rust: review pages contain
100 rows; an independent projection requests at most 200 visible cue IDs for
frontend dashed ghosts and list deltas. Those projections cannot mutate accepted
state, and disappear on context changes, closure or disposal. Statistics retains
its separate request/epoch owner, translating list IDs to its existing selection
contract and recalculating read-only reports on changed inputs.
Other sessions retain distinct lifetimes, including file publication and reference
queries. Similar field names alone do not imply interchangeable cancellation.
See the [frontend walkthrough](src/lib/README.md) for feature-specific behavior.

`workspace-keys.ts` owns keyboard routing and editing shortcuts. Its pure routing
function preserves shortcut precedence and focused-control exceptions; handlers
receive workspace/session owners and focus/navigation callbacks. Action modules
read current owner state after awaits, keeping draft reconciliation before cue
planning. They introduce no registry or second accepted-state owner.

## Two end-to-end paths

### Commit a cue edit

1. The component edits a local draft. `DocumentSession` captures its generation,
   revision and cue identity and sends an action through `src/lib/client.ts`.
2. The Tauri handler dispatches blocking work; `Documents` serializes it under
   the document mutex and rejects stale versions.
3. Application/format policy prepares the edit. `Editor<Source>` validates and
   publishes one history transaction, then Rust returns an accepted projection.
4. `DocumentSession` replaces its projection and reconciles drafts/selection.
   Background recovery and subtitle preview observe the accepted revision.

Each accepted edit returns the full document projection, including every cue. If large-document measurements show that projection costs dominate, a response containing only the changed range is one option.

`CueEditing` commits after a 700 ms typing pause, ordinary blur, protected cue
navigation or a cue command. IME composition defers pause and blur. Escape uses
the same explicit flush as navigation, keeping the text session through the
last commit. Only a successful flush with unchanged focus returns to the
waveform. Discard draft restores the latest confirmed fields.
Modal/decision focus transfers keep their existing draft
protection: blur cannot mutate underneath a newly mounted review or Save/Discard
choice, and returning to an available workspace starts a fresh pause interval.
Pause and blur accept the submitted edit and leave newer fields for the next
timer. Save and cue navigation require a settled draft. Project, review and
translation workflows wait for a pending edit before starting dependent work.
Changing the editor target invalidates that wait. Review actions tied to a
comparison row also require its original revision.
There is no file autosave change. The interaction timing remains subject to owner
trial; see the [cue editor guide](docs/cue-editor.md).

Draft quality checks prepare textarea input through the same source-format adapter as commits. The document owner reports validation errors in the draft projection and gives the worker only prepared text.

An optional opaque focus-session argument accompanies text commits through the
same command boundary. Rust supplies its monotonic timestamp. The core merges
validated same-cue, text-only commits in one focus with at most five seconds idle,
keeping the first before state and latest after state. Every accepted commit still
advances revision and content identity. Timing/style/structural edits, ungrouped
commands, Undo/Redo and save checkpoints seal the group. Failed validation does
not alter history. No frontend clock or undo stack authorizes merging.

A stale/refused-version or unknown-outcome commit performs one authoritative
status read and retains the latest draft without replay. A failed refresh marks
accepted state unconfirmed; the next explicit retry is read-only, then requires
review before mutation. Deleted/replaced targets clear selection so retained text
cannot attach to another cue. Known rejection retains an inline error and stops
automatic retries until new input or an explicit retry. Newer input during an
automatic success remains a draft; an explicit navigation/command waits for that
request, then commits the latest fields once. Manual continuations still stop if
newer input arrives during their own commit. Disposal retires timers and follow-up
reads and suppresses late adoption; it cannot reverse an accepted Rust commit.

Formatting flushes existing fields, captures a version and source selection,
checks the reply against live inputs, then accepts the formatted text as a separate
ungrouped command. Rust remains the sole formatting/validation/history owner.

Selected-cue issue pages are independent of Problems filters and bounded to 200.
They include related-cue findings, group CPS/RS findings and sort violations first.
The fixed-height strip keeps the selected group by identity and displays its
measurement, rule and review action. Overflow opens all cue explanations,
which can also reveal the Issues dock without changing the preset. Meters and
source-line counts use Rust projections and default to visible. A saved visibility preference takes precedence. Wide
editors put the meters beside the issue strip to preserve cue-list capacity.

Rust checks the origin of a selected-cue preview under the document lock. A
reviewable user proposal keeps the timing slot until acceptance, cancellation or
invalidation. Rust returns the typed `reviewOpen` admission refusal. CueFixes
shows its message in the cue strip and awaits the slot-release signal. It retries
admission with automatic origin if its input is still current. A cancellation releases the slot at the same
revision. Explicit user previews may still replace a ready review.

Safe cue fixes reuse the existing single timing-proposal worker, cancellation,
10-second deadline and media → scenes → document acceptance lock order. The pure
application planner composes deterministic text and timing operations, keeps only
the selected cue, and validates whole-document non-worsening before publishing an
immutable plan. Coupled text/duration changes are checked together. Rust projects
retained text operations and signed endpoint changes from the reviewed plan for
both the cue editor and Issues. One validated cue edit is one Undo entry. Each
preparation considers at most 200 deterministic language corrections. Splitting,
spelling choices and missing-scene acknowledgment stay manual. Opening another modal retires the transient plan.
Failed acceptance refreshes authoritative state and is never blindly replayed.

Nominal frame cadence is read by the existing native control worker, without new
native resources. The active boundary button retains focus and pointer capture across viewport edges.
Frame nudges quantize once to format precision. Unavailable
cadence disables nudges, and variable-rate boundary accuracy is not claimed.

### Review and accept a batch operation

1. The frontend resolves drafts when required and requests a review for explicit
   inputs. Rust admits bounded work and captures immutable document/context data.
2. A worker computes a proposal outside the document lock. The frontend reads
   bounded pages; it does not reconstruct accepted edits from displayed rows.
3. Acceptance checks the proposal's current document, policy and any media/scene
   identities. Additional source/package checks run where the operation requires.
4. Rust commits the complete validated plan as one history operation.
   `DocumentSession` serializes adoption with ordinary edits.

Conversion and legacy-project publication instead write separate files. Their
success does not adopt a document or alter its undo history. A successful write
can outlive a cancellation request, so these flows retain an authoritative receipt.

### Apply a mixed selection in Issues & Fixes

1. [IssueReview](src/lib/quality/issue-review.svelte.ts) supplies the accepted
   revision, media and settings context, timing families and cue scope.
   [IssuePlan](src/lib/quality/issue-plan.svelte.ts) debounces requests and
   withdraws obsolete job IDs. Navigation, filter changes within a scope and
   typing in a draft do not change the accepted document.
2. The [document owner](src-tauri/src/document/issue_review.rs) reserves one
   cancellable review. A separate worker gate serializes planning and subset
   checks so a background scan cannot take over a manual timing review.
   The worker releases the document lock before checker IO and evaluation.
   The [shared planner](crates/vsf-application/src/quality/timing_fix/issue_plan.rs)
   indexes findings and edits on the original cues. It reuses the timing
   planner's claims, dependencies and geometry, the text engine's guarded
   source replacements and reflow, and validated checker groups. Identical
   changes share an identity. Incompatible writes stay out of the selection.
3. The client receives findings, proposals and manual details in chunks of
   500. It publishes a complete index only after the last chunk. Presentation
   filters and exclusions operate on this index before the UI paginates.
   A proposal spanning multiple findings requires every finding in scope.
   Negative choices follow cue IDs and changed fields within the document
   generation. Rejected timing fixes also record the cue and rule (or the
   cue pair for gaps and overlaps) in case the next plan moves the other
   endpoint. No subtitle text is retained for these choices.
   Explicit approval of a decision belongs only to the current plan. A native
   fix and an overlapping checker group can be offered as alternatives.
   Checking one deselects its rivals across scopes for that revision only.
   After an edit, only explicit rejections carry forward, so applying a
   checker can make reflows eligible on the corrected text.
   Rust rejects selecting both and still
   validates either choice against the complete proposed document.
   Checkboxes and the optional preview have no editor side effects.
4. **Apply All** submits only the review ID and exact checked proposal IDs.
   Rust reconstructs the candidate, checks all cues including unchanged
   neighbours and validates timing claims with the new text. The desktop
   runs approved checks on the exact candidate, including previously clean
   rules, without invoking their fixers again. This catches opposing rules
   and cross-checker dependencies after exclusions. A failed checker during
   preparation is reported separately and its corrections are withheld.
   The desktop verifies plugin approvals and package identity before acquiring media,
   scene and document guards. It checks the job, revision, quality epoch,
   timing policy, reported draft and original document again. The frontend
   blocks drafts even when draft metrics are disabled.
5. One `Edit::UpdateBatch` goes through normal format validation and history.
   DocumentSession adopts the accepted snapshot, or reads the document back
   after a lost reply without retrying the write. Undo and Redo each change
   the revision and cause a fresh read-only check.

## Work scheduling and resource lifetime

Blocking IO, analysis and helper execution run off the UI thread. Tauri handlers
translate inputs/outputs and delegate to owners through blocking tasks or the
media control worker. Shared application file operations are synchronous; their
desktop callers are responsible for dispatching them correctly.

Checks, statistics, timing repairs, text tools, translation, review, plugins and resync each manage their own worker slot, cancellation and phase. A shared single-slot worker type is a possible refactor once those patterns stabilize.

The desktop resync view maps analysis stages and unresolved cue reasons to
typed IPC values. The webview uses the interface language and the proposal
format to explain them, including the specific WebVTT timing warning. The CLI
keeps its own progress reporting and the shared matcher has no UI dependency.

Document jobs capture immutable inputs under the owner lock, then evaluate
outside it. Revision/context checks protect result publication and acceptance.
Explicit review services use bounded admission rather than unbounded queues;
Fix, batch and selected-cue repair share one timing worker, and text/style/font/conversion share
another. Waveform and scene analysis each allow one active request and one
replaceable pending request. Replacement cancels obsolete work before reuse.
The scene worker derives the candidate verifier count and full decoder thread count
from available parallelism at scan start. The media-analysis command constructor starts Windows FFmpeg and ffprobe
without console windows and combines that flag with below-normal priority for
scene scans. Unix scans use `/usr/bin/nice` when available. The supervisor owns each child
through exit, cancellation and reaping. If the selected output reader reports a
parse or size error, the supervisor returns that error and stops the child
before joining the diagnostic reader. A reader unwinding after a panic signals
the same cleanup so the supervisor can report the reader failure promptly.
A successful early read still requires a successful process exit and the usual
diagnostic checks.

A visual scan owns one header index and one verification cursor for the probed
stream. The index orders the bounded frame metadata by presentation time.
Workers take seven-picture windows from that cursor and return scores through
a bounded channel. The coordinator stages accepted times and emits a typed completion of Quick when the header and verification passes finish. The Full worker decodes the selected stream once. FFmpeg emits the whole-picture score and the differences between adjacent 8×6 color grids. The Rust reader retains five differences with their presentation timestamps. It can publish a peak after two later pictures arrive, using the center picture’s timestamp. Intermediate detector callbacks report progress. The desktop publishes the verified Quick set once, then accepts the union with the detail pass after the identity, session and generation checks succeed. [Visual scan completion](docs/scene-quality.md#visual-scan-completion)

[Local scene search](docs/scene-quality.md#local-scene-search) runs separately
on an analysis worker. `media_analysis::scenes::selection` probes the requested
track and supervises one bounded seek. It reuses Full's metadata reader and
spatial peak test, then ranks local candidates. It has no cache or marker
writer. A desktop caller must bind the request to the media identity,
session, selected stream and range, cancel superseded work and revalidate
before displaying results. No desktop command invokes this search yet.

The media owner samples the project file identity before native Open and confirms it after decoder readiness. It records the identity with the successful session under the selection lock. Both reads occur outside that lock. Before decoding any scenes and before accepting the result, the scene worker verifies the path against this open-time identity. Replacement requires reopening the video. The mpv worker supplies the absolute FFmpeg index of its selected video track. The scene worker uses this index for probing, verification and full decoding. Completed project caches record the index alongside file identity. A legacy cache verifies against the first non-artwork video stream. During a rescan the scene job retains the completed cuts for the same stream and session. Stop cancels the job, advances its generation, and checks file identity outside the job mutex on a blocking worker. Only the matching generation and session can restore coverage. An unreadable or changed media identity clears the timeline and makes scene coverage unavailable. Only project save can still read the completed cache, after verifying the media identity. Late worker updates still require the current generation and session.

When a project supplies a scene cache, its restore still takes precedence.
Otherwise an automatic scan first looks for a completed scan in the app cache
directory, under `scene-scans-v1`. Desktop tests use their own data root.
Before admission, a blocking worker hashes the canonical path, open-time
media identity (size, modification time and sampled bytes), selected video
stream and current detail-specific analysis version into the filename.
A record contains only a checksum bound to that key and up to 100,000
detector timestamps. The worker checks file identity before and after a hit.
A matching result is published under the scene lock before the first poll
can display scan progress. Missing or invalid records trigger normal
detection. A manual rescan always runs detection.

Only a successful scan accepted for the current session and generation can
replace a record. The worker copies raw cuts under the job lock, then releases
it before atomic publication and pruning to the 32 most recently written
records. Cache failures leave the editing session intact. Manual corrections
remain project data. Reusing the cache never creates or updates a project.

The scene job publishes editing evidence independently of its worker generation. Its snapshot carries the media session, identified file, selected video stream, analysis version, evidence revision and coverage. A first scan publishes its stable Quick cuts on transition to Full. A matching completed capture remains the editing baseline while its replacement runs. Quality and statistics workers retain the snapshot they evaluated. A ready checker report supplies historical evidence to Recent Work. Project detector-cache persistence and plugin input require completed scans.

Unsaved-work prompts carry the scope of the operation so a media-only replacement reports only the project state it drops. Marker dirty state follows the media session even after a player error clears playback readiness. The scene job keeps manual additions and detector suppressions separate from its replaceable detector cache. Project persistence binds those corrections to the file’s SHA-256 and selected video stream, or a confirmed audio-only timeline. The first edit obtains the digest on a blocking worker. Save reuses the session digest when size, mtime and sampled bytes match. A same-mtime change outside those samples is detected on reopen rather than at save. A changed identity triggers a full hash. Explicit consent to a partial save is bound to the replacement identity. Under its publication lock, the project store copies the attached baseline’s marker record with its original SHA-256. The scene owner keeps its saved checkpoint, so outstanding edits stay dirty and Undo can return to the published set. Reopen checks the saved digest before staging corrections for a video. Save snapshots the corrections and advances the saved baseline after atomic publication. Comparing against the published snapshot preserves dirtiness when another edit intervenes. Marker changes advance the same evidence revision as detector publications. A marker edit also advances command freshness. A timing review with the same accepted subtitle inputs carries forward its command version and retains its original scene snapshot. Apply revalidates its checked selection against the current effective cuts before committing. Waveform reads and quality capture share the effective cuts cached for that revision. Pointer targets use a bounded ffprobe read of decoded presentation timestamps, converted from container time to microseconds. The fallback retains an explicit unmeasured flag.

Scene capture and guarded document work have different lock lifetimes. During
timing, statistics and plugin start, `Media::with_context` holds media selection
while `capture_quality` copies scene data. That scene guard is released before
acquiring the document lock.

For protected reads and acceptance where supported, callers nest
`Media::with_context`, `Scenes::with_quality_current` and the document operation:
**media selection → scenes → document** remain locked together. This covers
[timing](src-tauri/src/timing_review.rs),
[statistics](src-tauri/src/statistics.rs), [plugin review](src-tauri/src/plugin_review.rs)
and [quality checks](src-tauri/src/quality_check.rs). Quality reads first capture
scene data, then reacquire and validate the scene guard before document access.
The timing owner compares the full scene snapshot at admission before replaying checkbox clicks against its defaults. A mismatch retires the click history in the frontend and requires a fresh selection. Timing proposal pages describe the original immutable capture. At Apply, Rust can replan a reviewed selection against a newer same-source capture on the blocking worker, outside the owner locks. It compares the resulting edit and selected evidence, then checks the current scene key and document version under the nested guards before committing. Rust returns a typed Apply refusal so the frontend can retry a publication race with the same selection, request a fresh selection after a changed outcome or source, or preserve the clicks for an ordinary preview retry. A superseded statistics report has its own error kind. Holding the outer guards prevents a rescan or media replacement between the final check and commit. See the [scene guards](src-tauri/src/scenes/context.rs).

Project attachment/publication orders document before project. Blocking worker
waits and shutdown joins happen outside these transaction locks. Subtitle Open
checks discard consent under the document mutex, then resolves the path, reads
and parses the file, and constructs the candidate editor on the blocking worker
outside that mutex. Adoption rechecks generation, revision, saved state, path,
translation/review context and unsaved project rules. Only a current candidate
replaces the working document and advances its generation. Subtitle Save can
hold the document mutex during filesystem IO on a blocking worker.
Playback preview tries the document lock without waiting, so a save cannot stall
transport just to obtain a fresh subtitle preview.

Cancellation is cooperative across application IO and analysis checkpoints;
ordinary filesystem calls cannot be forcibly interrupted. Subprocess supervisors
enforce output/deadline limits and terminate/reap owned children. Shutdown stops
admission, cancels work and joins workers off the UI thread. Recovery keeps a weak
store reference so the background loop alone cannot keep the store alive after
the workspace owner is dropped.
Conversion publication also uses a weak reference: after preparing output it must
obtain the still-live owner and revalidate context before committing. Other workers
own captured inputs/job state, not an independent accepted document.

The desktop keeps a window-local `PluginList`. Manifest choices stay in that
window unless the user enables automatic checks. Imported VSS entries, fingerprints, order and overrides live in a
separate private app configuration file. A cross-process lease and baseline
comparison prevent an older window from overwriting newer choices. Folder
inspection uses bounded package capture and static hints. No JavaScript runs
during inspection. For non-UTF-8 VSS folders, inspection derives separate
fingerprints for skipping legacy scripts or accepting Windows-1252, from the
same captured bytes. Each includes the raw digests and availability of all
affected paths. Before running, Rust recreates the approved
interpretation by fingerprint. Unavailable paths stay in the package so a
wildcard cannot silently miss a required script. The helper rejects any
load of a skipped script, including when a plugin catches the exception.
Rust checks saved enablement and trust before admission,
then the plugin worker recaptures every script and compares the fingerprint
before execution. For a completed live result from an imported pack, Rust
rechecks saved trust and settings after releasing the media, scene and
document locks. Pending polls skip that read. Acceptance verifies both the
files and saved trust again.
Projects never supply plugin choices.

The Rust plugin capture keeps the accepted target and source format together
as a parsed snapshot. Its optional [translation evidence builder](docs/plugin-api.md#rust-translation-evidence)
borrows that target and a Translation Reference, reuses the existing speaker
and interval queries and bounds the work across the batch. It cannot authorize
a package or change its worker input. No checker receives these data yet.

**Automatic checkers.** `PluginList` publishes a new planning key after saving
explicit grants in `automatic-plugins-v1.json`. The separate private file keeps
older readers of the strict VSS preferences schema compatible. Imported grants
also require matching saved VSS enablement, trust and settings. In the Issues
& Fixes worker, `document/plugins/automatic.rs` loads the exact fingerprint
before every invocation. The source filter follows a digest of the fixed-length
fingerprint and installation path across reorderings. Only the display label
uses the checker's position. The digest grants no permissions.
The worker uses the ordinary bounded helper, request builder
and proposal validator, without a cursor or selection. Manual, live and
automatic requests share a cancellable admission gate for one desktop helper.
Automatic checks have a ten-second aggregate budget and each helper retains
its one-second cap. General packages and actions are excluded. A read-only pass over proposed edits detects opposing
rules, including a checker with no findings on the original cues. The shared
planner receives each validated group intact. Apply rechecks the packages
and holds preference leases while the accepted document owner verifies the
review and commits the single transaction.

A user-started `PluginBatch` reads bounded pages of findings
before starting the next checker. The Rust owner admits a continuation only
when the previous check finished on the same document, profile, scene key,
scope, selection and cursor. Fix previews remain separate single jobs.
After a helper timeout the Rust job keeps the package fingerprint and original
input. An explicit retry must name that failed preview and match both captures.
The retry uses a fresh helper with a three-second cap and cannot be extended
again. Checker batches and default previews retain their one-second deadline.
The worker identifies package changes and timeouts in the review response.
The UI translates these reasons using the operation, plugin name and time
limit. Only a confirmed package change invalidates cached actions on failure.
Unrecognized failures retain the original diagnostic.

The same private choice file stores one optional binding per timing gesture.
Each belongs to a trusted folder, entry and fingerprint. A new window reads
only the bindings. On explicit use, the worker verifies the source and the
adapter verifies the registered hook. Rust checks the saved gesture and
preview/direct mode at admission and again before commit. A direct edge
operation pauses live feedback, pins the selected cue, draft, media intent,
settled cursor and scene context and uses the existing fix worker without
opening a modal. The worker rejects text edits or edits beyond the adjacent
cues. The ordinary document acceptance path owns the single Undo transaction.

A window caches the action descriptions returned by a successful individual
general check. The palette and shortcut settings query those descriptions.
Shortcuts are explicit per-package choices, checked against the current preset
on dispatch. A preview keeps the original modal focus and reuses the same
plugin review owner. The Rust worker checks the discovered package fingerprint
before starting the helper, in addition to the ordinary acceptance check.

The desktop worker reads optional plugin catalogs under the approved package
root, scoped to the entry for VSS imports. It compares the bounded catalogs
again after execution and drops stale translations. Catalog data stays outside
the executable fingerprint. The helper receives neither catalogs nor locale.
It can return optional message keys and arguments alongside raw output. The
worker separates them before proposal validation, then binds valid hints to
the captured review and pages them with their findings. The typed client
resolves labels using the full tag of the saved override or the system
preference matched at startup. The desktop can use a parent catalog while
a plugin supplies a regional override. The client normalizes catalog tags
and skips ambiguous aliases within that package. Original action IDs and raw
column titles still own shortcuts and preferences. Only the original proposal
can be accepted or undone. The CLI keeps the original output.

The plugin host creates a fresh helper process/runtime for each invocation.
JavaScript values stay on that helper's execution thread. The desktop requests structured
failures when a script reads a missing cursor, RS target or scene list. The
adapter records the first failed lookup even when a script catches it.
Rust checks that this input was absent from the capture. A failure cannot
carry a proposal. Script exceptions remain diagnostic text and the CLI
retains its normal exception path. The adapter indexes the
captured selection by file position once per invocation. The adapter copies a cue on its first write and compares final fields in file order. Modern accessors copy
current cue fields into frozen snapshots. The worker reuses the frozen selection
within one invocation and discards it on every cue write. Previously returned
snapshots stay unchanged. VSS accessors resolve the same positions
to stable wrappers that read current fields. General VSS checks produce a bounded
list of actions, selected-cue values and status text. Each action preview reruns
registration in a fresh helper with the action ID in captured settings. The frontend captures the raw editor range before focus moves to command
discovery or the plugin dialog. It checks the cue identity and draft text
before starting an action and restores selection on acceptance and immediate
Undo. Rust validates UTF-16 boundaries against the accepted cue and expands
LF to VSS CRLF for the helper. The range participates in request equality. An optional
`LiveFeedback` subscription belongs to a window, one document generation
and a checked package fingerprint. A 150 ms debounce keeps at most one
replacement request while the previous helper is reaped. Feedback cancellation
waits off-lock for the worker independently of the report phase. A stale
report can still own the slot after media or scene replacement. Selection, accepted
revision, session, profile, scene and settings changes invalidate previous
work. The desktop sends IDs and context through the existing read-only worker
slot. Rust rejects changed code before starting the helper. Neither playback
ticks nor uncommitted typing dispatch JavaScript. Rust validates the
result before exposing any changes through the same review and Undo transaction.
The visible cue list supplies a bounded window of stable IDs to the same
worker slot. Focused status runs first. Separate batches for missing cells
always see an empty selection so navigation and playback gaps can reuse
the same rows. The 256-row cache is cleared on failure, accepted edits
and context changes,
since general scripts can inspect distant neighbors. Only the last 16 sets of
column display choices are stored in the WebView, by package fingerprint and
column position/title. They carry no approval or executable paths.
The parent bounds
pipes, deadlines and cancellation and reaps the child. The desktop launches the
installed sibling CLI in helper mode; it does not discover an executable on PATH.
On a pipe IO error the parent allows up to 50 ms within the existing deadline to collect the exit status and bounded stderr.
A descendant that inherits the helper’s pipes can delay completion until it exits, and the helper starts no descendants.
Engine limits are not an OS sandbox. See the [plugin contract](docs/plugin-host.md).

## Persistence and recovery

Subtitle Save and Save As copy Finder tags from an existing macOS destination
to the replacement file. A tag-copy failure produces a warning after a successful
save. New outputs start without inherited tags. ACLs and other extended
attributes are outside this policy. Atomic replacement breaks hard-link sharing:
other names continue to refer to the previous inode.

Format adapters preserve supported source information; application policy owns
bounded reads and serialization limits. Subtitle, quality, project JSON, media
identity and timing-preset readers check the path is a regular file before
opening it, then verify the opened handle. Symlinks to regular files are accepted.
The [STL master reference](#ebu-stl-exchange) is stricter: it must name a
regular file beside the working subtitles, not a symlink.
`vsf-application::document_save` owns
loaded-editor Save/Save As eligibility and publication, borrowing the existing
editor, path, byte baseline and protection flags exclusively. The desktop supplies
reference/copied-source paths and keeps the document mutex locked on its blocking
worker; the shared operation introduces no second state owner or worker.
Saves serialize first, acquire a
destination lease, compare the saved-byte baseline when overwriting the current
source, and atomically replace the file through a temporary sibling. Only a
successful replacement updates the editor’s saved identity, path, byte baseline
and recovery/resync flags, while the lease is still held. Reference and copied-source
protection remains caller-owned and survives saves. The CLI retains its separate-output
publication policy. Failures preserve the
previous file and dirty document.

Short names use the original sibling lock. For names whose Unicode aliases could exceed the filesystem component limit with the lock suffix, writers also lock a fixed-length SHA-256 name derived from the canonically normalized, fully case-folded basename. The legacy lock is held when the filesystem accepts it so older instances continue to contend. File locks remain through atomic replacement and release on drop. The shared output policy uses the Unicode Rust project's `caseless` data to detect equivalent new destinations before publication.


Leases coordinate participating VSF writers. They do not prevent arbitrary
external editors from racing a save. Recovery and protected source-copy workflows
require explicit Save As; their protection is separate from undo history.

Toolbar, File, palette and Ctrl/⌘S dispatch the same Save action. ProjectWorkflow
also supplies that continuation to the quit guard, skipping the automatic view save
after a successful explicit save. The older Save Project shortcut ID remains
routable in the WebView for existing user bindings without a duplicate menu item.

For a workspace without a project, Save opens one creation dialog. A successful
standalone save or subtitle Save As records the document generation and path in
that window only. Project-only changes require project saving again. With no source
folder, the client asks Tauri for the system Documents path before showing
the form. This directory lookup grants no filesystem access. The frontend owns the names, folder and pending decision. It commits the
cue draft on submission. Rust validates both new filenames before writing and
uses atomic no-clobber publication for each. A blocking worker checks the media
session and document generation, revision and saved path, then holds the
document lock across the subtitle and project writes. The project attaches only
after publication. A clean saved subtitle is referenced in place. An ordinary
dirty subtitle uses its existing conflict-checked Save.

The typed result records what reached disk. `Created` carries the attachment.
`NothingWritten` keeps the dialog editable. `SubtitleSavedProjectFailed` carries
the actual saved subtitle path and the project error. Both failures retain typed
reasons for target validation, document state, subtitle saves and project writes.
The client renders those reasons in the interface language. The frontend refreshes
the editor's saved state and offers a project-only retry in the same dialog.
For attached projects, ProjectWorkflow reuses established destinations and confirms new paths and changed references. It selects the project path before
DocumentSession prepares any required subtitle save. The prepared write is
bound to its accepted projection, including same-revision path changes. The
workflow checks the operation, media session, attachment and projection after
pickers and confirmations. Rust checks the active token during reference
comparison, the document version at subtitle save and the token and saved path
at project publication. The two files remain separate atomic writes. Retry
resubmits only the project request. Layout saves skip subtitle publication.
Attached project writes return typed reasons for a changed baseline, lease
contention and invalid references. The client translates these at the IPC
boundary and keeps external details literal. A failed write cannot advance
the document or scene checkpoints.
The toolbar compares the displayed working path with the last attached or
published path. Rust remains authoritative for canonical reference changes.

The project store owns the canonical saved subtitle and media paths. On a blocking
worker it compares proposed replacements against the active attachment token.
The frontend project workflow owns one pending decision shared by file opening,
close, recovery, extraction and review. A retained project reuses its own video.
Saving an attached project compares the working subtitle path with the baseline
before publishing or clearing dirty reference metadata. A difference returns
`SubtitleReferenceChanged`. Explicit consent retries the same request and the
store checks the token again at publication. Discard on quit preserves the previous reference.
Relative project references use forward slashes.

A recovery worker captures accepted state, prepares temporary output off-lock,
and validates the complete record once before writing. Under the document lock it can publish an older accepted revision while edits continue if the document is still dirty and the generation, path, saved-state identity, resync flag and context epochs still match. It retries after 250 ms to capture the newer revision. Clearing a checkpoint requires an exact match. Recovery restores
accepted content and relevant context, not frontend drafts or undo history.
Snapshot listing, autosave, recovery and discard share typed failure reasons.
The UI translates those reasons and preserves parser and filesystem diagnostics
as plain text. An unreadable entry cannot be restored and still requires explicit
confirmation and a free session lease before deletion.
Projects separately persist references, effective settings, completed scene data and the edit cursor in the existing position field. Project preflight/restoration precedes attachment; failed
restoration cannot adopt the old project's save identity for the new workspace.
See the [recovery owner](src-tauri/src/document/autosave.rs) and
[project store](src-tauri/src/project/store.rs).

## Time and transport boundaries

The domain uses `CueId` and integer `Milliseconds`. SRT/WebVTT use millisecond
ticks; ASS/SSA output uses 10 ms ticks. Format-aware operations validate or round
at their documented conversion boundary. Native playback exposes seconds as
floating-point values; missing clock values remain unavailable rather than
becoming zero. The media worker reports whether both native loop endpoints are set.
The native control worker owns the run target, audition bounds and loop mode. Play starts a new run from an interval or the edit cursor. Pause retains the target and Stop releases it. The worker sets mpv’s playback end or A/B loop bounds before unpausing. Natural completion drains through mpv and releases the one-shot target. A range update applies to a selection run, including its 500 ms endpoint auditions. When its current position is outside new bounds it stops a one-shot or seeks a loop to the replacement start. A cleared edit range leaves the run alone. The frontend serializes interval updates during the run and drops queued updates when idle status arrives. Cue activation waits for retargeting before choosing whether to preview. Range replies invalidate older status polls independently of point requests.

MediaSession keeps the edit cursor separate from the native clock and coalesces idle previews to the latest pending point. A stopped preview targets the final edit position after snapping. A pointer gesture during a run, including while paused, changes the edit cursor without a transport seek. The worker also checks idle state. The pinned mpv can decode the video frame containing a point and expose its VO timestamp after restart. The native projection withholds unsettled or unavailable frame timestamps. Fallback players support exact seeking and may report no frame PTS. After a frame step the frontend waits for the observed VO timestamp when both the runtime capability and a video stream are present. Otherwise it uses a changed, settled playback clock. A step drains an in-flight point preview before sampling its starting clock. The first paused, non-seeking poll without an adoptable result starts a 400 ms quiet window. Seeking or unpaused playback resets that window. A separate five-second limit from dispatch bounds repeated publication of identical status if the decoder never settles. Expiry retains the edit cursor and resumes ordinary change-only status publication. A new point or command cancels the pending adoption.

A direct edge gesture also requires the waveform point from the first click to remain current. A subsequent transport command, cue navigation, failed preview or unrelated frame after the quiet window invalidates that point. A click during a paused run keeps the original native playhead. Reviewed plugin previews retain their ordinary cursor handling.

The video scrubber explicitly seeks transport. The minimap moves the viewport. Project save captures the edit cursor and reopening restores it through a paused seek.

TimelineView owns viewport, range and optional bound cue ID. Range ownership survives timestamp coincidences. Accepted edits reconcile the bound ID against the current document. An active gesture retains a local preview and its original range for cancellation. No frame pixels cross the command boundary.

Timeline helpers convert explicitly before committing edits.

All frontend/backend application communication goes through `src/lib/client.ts`.
`src-tauri/src/ipc.rs` supplies the command/event registry and generated TypeScript
contracts. The client exposes short aliases; generated names are not a domain API.
Checked integer codecs reject values outside JavaScript's exact range, and required
floating-point outputs must be finite. Optional native measurements may be null.
The desktop app and CLI enable serde_json’s `float_roundtrip` feature so serialized `f64` values parse back to the same bits.
`npm run ipc:check` detects generated-contract drift.

## Native media boundary

The font proposal, coverage audit and renderer use the same pure
`vsf_application::ass_preview` packet writer. It bounds the complete Matroska
track including cue clusters and hex expansion, retrying size failures once
when omitting embedded fonts reduces the header. Only the preview copy can
omit fonts. Tauri forms the URL and sets an omission flag only for an installed
track. Track replacement or media reset clears the flag. The UI localizes the
notice separately from literal player diagnostics.

One media control worker owns the native player and playback session. It blocks on a bounded command channel. Each core has a wake callback that signals the same queue without waiting for space. Any queued message drains events, including after unload. A full 64-event batch schedules a continuation. The boxed callback owns a sender and stays allocated through core destruction. Dropping the application endpoint signals a dormant worker. Shutdown wakes the receiver before joining. Native
surface creation and window changes respect the platform UI thread. macOS maps
the actual WKWebView bounds into the native surface parent on the main thread,
so standard and overlay title bars share the DOM coordinate origin. The lookup
borrows the existing view hierarchy and owns no additional native resource. Mac rendering
uses a dedicated render worker, Linux GLArea rendering belongs to GTK's main
context, and Windows delegates rendering to mpv's video output. Native rendering
on a platform UI thread does not permit blocking analysis or file IO there.

On Windows the worker selects mpv's libplacebo-backed `gpu-next` output on
D3D11 with classic `gpu` fallback. It checks [Profile 5 mapping](docs/native-runtime.md#windows-dolby-vision-playback)
once per configured playback session or decoder change. Only the warning
enters media status. The packaged smoke can request captures on the worker
through an internal action excluded from IPC.

On macOS the surface owns a condition variable shared by AppKit layout, mpv update notifications and the render worker. Layout, redraw and shutdown publish their flags before signalling. The renderer releases the wake mutex before acquiring the drawable and unregisters its callback before freeing the render context.

Teardown releases the render context/resources before destroying the player core,
then removes the native surface on its required thread. Decoded frames stay in
the native rendering path; ordinary commands/events carry status, geometry,
waveform peaks, scene markers and other bounded data. Accepted subtitle preview
is serialized for the native player without transferring video pixels through IPC.

The low-dependency Cargo/Tauri default supports editor tests without native
playback. The root Makefile selects native release/debug builds on macOS,
Windows x64 and native Ubuntu 22.04 amd64 and arm64 build environments. A shell bootstrap selects the platform's
compiler/search paths and takes one per-platform build lock; `build/native.mk`
owns SDK dependency ordering, app profiles, packaging and installation. Existing
Python SDK/audit helpers retain their responsibilities. Successful stages are
cached in separate per-library prefixes without moving their embedded paths.
`scripts/native-cache.py` records explicit recipe/toolchain and selected dependency
inputs; mpv includes its private libplacebo/FFmpeg key. ANGLE's CI cache uses its
own key rather than the path manifest or an inventory of all installed packages.
On macOS, FFmpeg and its static dav1d decoder form one private SDK. libplacebo
and mpv link against that SDK. The packager checks every FFmpeg load command
against the SDK before relocation and records the final loader-relative target.
Hosted builds also enforce the macOS 15.0 ceiling across the assembled bundle.
Failed stages retain evidence. Packaging uses a new directory and publishes only
after the platform assembler succeeds. Build publication and macOS/Windows installation
rename the previous output into a sibling `.<output-name>.backups/previous-<pid>`
on the same filesystem so rollback is a rename. The publisher rotates entries only
inside the directory identified by its top-level `.visualsubforge-publisher` marker.
Keeping the marker outside the bundle preserves its code signature. Legacy sibling
backups are left in place as described in the [build guide](docs/build.md#rebuilds-and-diagnostics).
The preview workflows call the same `make app` prerequisites and consume a
recorded SDK/Cargo-path manifest before release-specific assembly and audits.
On macOS the assembly ZIP supplies signing and decoder checks. Before extracting
signing inputs, the workflow binds the immutable Actions artifact ID and digest
to a successful architecture job from an eligible main dispatch in the same
repository at the signing commit. It builds the startup probe from that checkout
using the pinned mpv header before opening the signing keychain. The release job
builds a read-only disk image from the stapled app, verifies its mounted tree
against the input, then signs, notarizes and staples the image separately.
The Finder layout and pinned build-only dependencies live in `src-tauri/dmg/`.
Local installation copies the macOS/Windows private bundle or installs the Linux
Debian package through apt. The Linux tarball has its own offline installer. These are local builds, separate from release source
inventories, signing and notarization. `media-prototype` and `macos-angle` remain
explicit Cargo features for other development paths. Runtime patches,
build provenance, platform differences and remaining adoption gates are described
in the [native maintenance contract](docs/native-runtime.md).

## Maintaining this overview

Update this file when implemented ownership or dependencies change. Explain the
reason and validation in the change description, and identify proposed work there
until implemented and verified. Feature contracts and
[CONTRIBUTING.md](CONTRIBUTING.md) hold detailed behavior and checks.
This overview must remain usable from a fresh clone without local research or
historical decision/task records.

## Workspace layout preferences

`WorkspaceLayout` owns the active preset, independent sizes for five presets,
measured control heights and coalesced resize/persistence work. A persisted
`topResized` marker distinguishes deliberately resized preview heights from
presets that inherit the current height. Pure slot math
reserves preview, transport, cue rows and two text lines before applying ratios.
CSS slot placement keeps the waveform, native placeholder, table and editor
mounted. Preset changes and splitter updates use `HideVideo`: acknowledge hiding,
change placement, render, drain native layout and acknowledge current bounds,
then restore remaining occlusion. Custom placements measure mounted controls after
the first render and apply updated row minima before submitting native bounds.
Ordinary resize observations still update the grid on the next frame.
Layout activity joins the workspace admission gate;
disposal retires queued changes, the save timer and late continuations.

Pane saves debounce for 250 ms and serialize one write plus the newest pending
snapshot. Save acknowledgments update saved preferences without replacing newer
transient geometry or invalidating quality. Failures keep the current layout and
report an error. The narrow `layout_save` command performs blocking persistence
outside the UI thread and never acquires the document lock or accepts a quality
policy. Layout writes acquire only the shared sibling settings lease and replace the
layout field in the latest preferences. Atomic publication permits concurrent reads
of either complete version. Versions 1–5 migrate in memory to version 6; the historical
settings filename remains valid. Custom arrangements use a bounded version-1
row schema: seven distinct panel kinds, at most two per row, finite weights
from zero to 100 and integer split percentages. Arrange Panels accepts weights in tenths. Preset-to-custom conversion
derives weights from current pane heights above their minima, retaining preset
gutters and fractional precision so swapping panels does not resize rows. Pure frontend geometry refuses moves that exceed the current
viewport and preserves panel minima through scrolling when a saved layout is
restored in a smaller window.

Arrange Panels pauses playback, then uses WorkspaceModal/HideVideo for its whole
lifetime. Pointer capture and destination hit-testing drive tile moves; native
file drops retain their separate Tauri listener. Nested layout transitions retain modal occlusion and acknowledge native
bounds before closing. CSS slots move existing mounted components; hiding Video
retains its zero-size placeholder shadow to paint the window without an opaque
body. Review and Statistics share their existing dock owner. Tool visibility
reconciles custom slots; if a revealed tool cannot fit, it selects the corresponding
standard preset. No floating surface or additional worker is created.

WorkspaceLayout keeps user defaults separate from the optional project override.
A layout snapshot requires at least project version 3. `Project::version_for_save`
selects the oldest version that can represent **all** saved data, including on
quit. Removing the layout can restore version 1 or 2 only if no other feature
requires a later version, such as the [STL workspace](#ebu-stl-exchange).
Versions 1/2 remain readable and are not rewritten on open.
Restoring project options awaits guarded hide/render/bounds completion before
publishing the frontend attachment. Old projects restore user defaults. Explicit
Save project layout reuses the guarded view-save path without saving subtitle
bytes; removing the override requires saving its null snapshot. The Arrange
checkbox changes scope immediately, with pending durability stated in the UI.


## Cue columns and issue projections

The issue strip’s overflow and explanations buttons open the same selected-cue dialog through WorkspaceModal, which
owns native-video visibility and return focus. The dialog reads the matching
current selected-cue projection from QualitySession. Its file-wide action
closes the modal before opening the Issues dock.

Column order, visibility, whole-CSS-pixel widths and fixed row density belong to
WorkspaceLayout's per-preset presentation preferences and existing serialized
save queue. Rust validates the complete model, mandatory Issues/Text columns and
width bounds before atomic publication. The chooser uses WorkspaceModal/HideVideo;
resizing stays inside the list. Actor is a read-only projection of existing ASS/SSA
Name metadata. No column operation changes subtitle content or history.

Within a revision refresh, QualitySession keeps the last completed issue index and
metric windows for display until new coverage is available. Both waveform views
read the displayed index. The ready reply contains a complete severity index, so
the frontend can reconcile its reactive map by cue ID even across skipped revisions.
Only additions, removals and severity changes write to the map. For a pending
revision, the accepted cue snapshots identify edited cues by ID. After the 150 ms
settle interval, only their markers, their findings (including related cues) and
their selected-cue readouts dim. Current commands still await the current revision.
Quality read failures use the existing footer status slot. Document, media or
policy replacement clears them. CueEditor can reuse measurements from the same
cue and labels their source. A draft read keeps the prepared fix for the current
accepted revision. Applying it requires a clean draft and a fresh report at click
time. The strip waits for the settle interval before dimming. Its chips and
explanation launchers can use the displayed projection throughout the read.
CueTableView pins a selected row whose last issue resolves until selection
moves. Filtered timing scope excludes the pinned row and waits for a current
index. CueTable anchors a revision by cue ID and offset in the virtual rows,
using the nearest surviving neighbour when the anchor disappears.

CueTableView derives filtered rows once from accepted cues, query and issue index,
retaining original file indices for numbering and metric windows. Keyboard ranges
and Select All use visible order. CueNavigation distinguishes acknowledged
programmatic scrolling from manual scrolling: clicking retains following; manual
scrolling pauses it; Jump clears filters and resumes subject to draft protection.

QualitySession serializes report reads and independently tracks findings-page
freshness. A selection or metric window change refreshes its own projection.
A revision, report, rule, severity or page change invalidates report-specific actions
immediately. ProblemsPanel retains the last findings page within a document
generation, media session and context. Its updating style uses the shared settle
timer. ReviewDock keeps tabs and options outside the active panel's vertical scroll
region. ProblemsPanel keeps the filtered counts and partial-coverage control outside the
findings viewport, and restores the scroll anchor inside it.
Timing panels reserve their Apply footer. Statistics and Changes scroll within
the dock body. The panel restores a visible finding’s offset by cue, rule and related
cue or word range, falling back to a surviving neighbour in document order.
The accepted quality worker builds the highest-severity index for primary and
related cue IDs, file-ordered navigation lists for each rule/severity filter,
and finding offsets for each cue. It publishes these together with the immutable
report. The first ready read for an indexed report carries two lists of cue IDs,
one per severity. Later reads send the known report ID and fetch only the requested
Problems page, selected cue and metric window. Draft jobs retain the accepted
report ID. QualitySession caches up to 32 windows of 200 metrics.

The checker captures each supported comparison with the finding that triggered it.
Desktop Issues, selected-cue and Statistics pages serialize that evidence alongside
the original report text. The UI can translate limits without parsing English or
consulting a newer profile. The CLI report schema excludes this live evidence.

The document store hands its language cache to the next accepted quality worker by
value. A worker inserts a cue entry only after its full language analysis succeeds.
Refresh can recover these entries from cancelled or superseded runs when generation
and quality epoch still match. Reports and indexes require a completed current
revision and scene capture. An epoch or generation change drops the returned cache.
Draft workers compute the selected metric with language analysis disabled and
leave the accepted cache in the store. The cache has no shared lock and stays
outside document history.

A generation or quality-epoch change clears the store’s cache, including changes
to personal or ignored words. The evaluator also scopes entries to the profile
fingerprint, source format and effective lexicon. Within that scope, exact source
text and the entering sentence-start flag select language advisories, coverage
counts and the outgoing flag. Replay assigns the current cue ID and file index.
Each full scan marks entries it visits. At either limit (16,384 entries or 8 MiB of
accounted payload) a miss computes normally and bypasses insertion. A completed
scan removes entries it never visited, freeing space for later revisions.
Cancellation skips this sweep. A long sequential read can therefore reuse its
resident entries on the next pass.

The store can move one retired report and its index into the next accepted
worker. Only the worker can read that revision. It compares all cue IDs, times,
timing groups and text, plus format, profile, lexicon and scene data. For a
single text correction without overlaps, reading floors and neighbours are
unchanged. The worker recomputes the edited row and follows sentence state in
file order until it converges, replacing the affected findings and coverage
counts. This path leaves the language cache alone. The worker reuses the
navigation index only when each replacement preserves rule, severity, primary
and related cue IDs in order. Other edits or context changes trigger a full
scan. Cancellation discards partial work. Publication still requires the
current revision, worker and scene capture.

For edits to one cue, the typed client can request a compact reply against
its accepted generation and revision. Rust returns all document metadata
and the authoritative edited cue. The client replaces that cue in a copy of
the original array. Unexpected versions or identities trigger the existing
status reconciliation path. Status and history operations return all cues.

An active quality session can include its next read in the edit command.
After releasing the document lock, Rust admits the read for the accepted
version through the usual media and scene checks. It waits up to 25 ms for
the worker outside all locks. A slower check returns its worker ID for the
usual follow-up. A failed quality read leaves the edit successful.
The frontend binds this projection to the accepted cue array and consumes it
only if the request, context, epoch and sequence still match. Publication
uses the same ready-report checks and severity reconciliation as any read.

A committed revision without a matching reply schedules admission immediately.
Draft input keeps the
180 ms debounce. After admission the next background read can name the worker it
is waiting for. The command awaits that worker’s completion token outside the
document, scene and media locks, then reads the current capture on the blocking
pool. A worker that finished before the follow-up read satisfies the wait
immediately. The frontend checks its request sequence and document context before
publishing a reply. The mandatory issue column enables accepted checking for
loaded documents. Pause remains available.

A user timing review owns a separate slot-release token in the document store.
Acceptance, cancellation and invalidation signal it under the admission lock.
Replacing the job or shutting down drops its guard. When Rust refuses an automatic
cue preview it registers a ticket under that same lock. The async command copies
the ticket’s child token, releases the lock and awaits it. A ticket retired before
the command arrives completes immediately. Each registration is independent, so
changing selection, revision or media context, or disposing the cue editor, can
cancel its wait without closing the review. The frontend checks its request
sequence before retrying. If a replacement worker is still preparing, the retry
can wait on that worker’s completion using the same mechanism.

The live Fix and Shift docks register their own tickets by proposal ID and
purpose. Preparing or cancelling work uses the worker's completion token. A
ready page uses the proposal's release token. Registration for a replaced job
returns immediately. Withdrawing a ticket leaves the job and other waiters
intact. On release, the owning dock disables Apply before reading the page once.
A sequence check rejects wakes after replacement or disposal, including late
registration replies. The dock does no timing view reads while idle.

A changed document snapshot, media session, scene or policy context, or review
input gates Apply directly. The live dock discards the obsolete proposal and
reads the new one. Paging reads the requested page, and a viewport change reads
only the ghost projection. Fix restores the scroll anchor on a proposal or page
change. Rust rechecks slot ownership and document, media and scene currency at
Apply under the existing locks.


## Instant Settings and shortcut publication

`SettingsSession` owns the mounted dialog draft, last confirmed preference snapshot,
one settings Undo checkpoint and a 250ms debounce. It serializes writes, retaining
only the newest unsent draft. A save sends the confirmed baseline, draft and
process-local epoch. Rust merges appearance, shortcuts, quality and timing as
one policy, cue metrics visibility, waveform zoom, scene scan options and
review name independently. Unedited sections retain the latest disk value.
An edit already present succeeds. Any other divergence in an edited section
rejects the entire save and names the conflicts. Personal word additions and
removals apply per language to the latest list, including Remember and Forget.
Ignored words remain session-local. Layout, timing-repair options and update
consent have dedicated writers.

Packaged betas use `settings-v1-X.Y.Z-beta.json` based on build identity.
With no pending beta import, a missing beta file reads from
`settings-v1.json` until the first save without rewriting it. Stable and
development builds use that file directly.
The first successful beta write needs a private baseline snapshot of the
preferences used for that write. Beta iterations share the file pair for the
same base version. Recent work, update timestamps and plugin choices remain shared.

Packaged stable builds consider beta series up to the running version.
A new beta profile considers only earlier series. Startup picks the newest
series above the stable import marker. It locks stable, source beta and
any new destination in that order, rechecks input bytes and merges independent
changes against the source baseline. A new series writes the current stable
snapshot first and then its own merged profile. This keeps inherited edits
as changes for later promotion and leaves both input files intact. First
saves check for a pending import under the destination lease so deferring a
conflict cannot mask the earlier profile.

Quality and timing travel together. The shortcut table, layout and review
display are each atomic. Shortcut comparison ignores slots empty on both platforms.
Personal words use the dictionary delta. An update opt-out on either side
wins. Stable promotion commits its marker and merged data together after a
private backup. A conflict defers publication. Explicit choices require the
same input fingerprints under the leases and take effect on restart.
Settings review waits for any in-flight personal layout write. The layout
owner checks again after its debounce and suspends writes until restart
when the merge replaces the active personal layout. Project layouts use
their own save path.

Disk recovery is separate from strict draft and IPC validation. The reader
retains unknown JSON members and future shortcut bindings outside the typed
preferences. Every writer uses the same loaded profile to preserve them.
Invalid known fields fall back individually or as a coupled group. The first
repairing save backs up the original bytes. An unreadable or unsupported
profile never authorizes an ordinary write. The startup report travels
with the preferences through the existing IPC request. Settings review
retains it after the nonblocking warning closes. Explicit reset requires a
matching fingerprint and backup of the affected file.

Every writer resolves the destination and holds the persistent sibling
lock (e.g. `.settings-v1.json.vsf-lock`) across read, validation and atomic replacement.
Independently opened handles contend within and across processes. The OS
lease releases on drop. Writers poll contended acquisition at 10 ms intervals
for up to two seconds so short, overlapping writes can finish. Blocking workers
acquire the document mutex when needed, then the settings lease, then the
native shortcut runtime. No callback takes the document mutex under the lease.
Tauri marshals native menu changes to its UI thread.

Rust validates the merged preferences and publishes their native shortcuts,
personal lexicon and default policy. The effective policy follows defaults
only without a project owner. Accelerator changes roll back on persistence
failure. The reply contains the new epoch, the merged values and the actual
previous values when the write changed the file. Undo submits this inverse
through the same merge. An already-applied edit produces no Undo of its own.

Preset transfers return typed failures and, for VisualSubSync timing imports,
counts of mapped and ignored fields. Settings formats the counts and preserves
the file’s name, field identifiers and technical diagnostics. The exported
preset format and its default name stay independent of the UI language.

Settings adopts the reply and carries forward edits typed during the save.
Rust distinguishes a stale workspace epoch from conflicting sections on disk.
The UI translates the section identifiers and formats the list in the active
interface language. Startup errors use the fallback language after selection.
Invalid controls retain their draft. A failure blocks further writes until
**Check saved settings** reads disk and reconciles outstanding edits. Only
**Retry save** resubmits them. Rust keeps one in-process receipt identified by
the submission ID so a lost reply can recover the correct Undo checkpoint.
Disposal ignores late replies. Dismissing an uncertain save retires cached
quality results while Rust reads the effective policy. Subtitle history stays
independent.

All accelerators are cleared before new primary global bindings are installed.
Failed accelerator rollback reports that restart is required. Scoped and alternate
bindings dispatch in the webview; primary native bindings use menus, with the
existing unconsumed Windows fallback. Text formatting/history, Escape and OS keys
retain their owners. Ordinary cue-row focus belongs to the list shortcut mode;
other buttons retain Enter/Space activation and other fields retain Tab navigation. The shared platform text-navigation table tells both owners which key
bindings the webview must dispatch according to focus. Rust displays these keys
as native menu hints and leaves them unregistered as accelerators, including on
startup and after a rebind.

The Single-key editing preset (`vsfDefault` in saved settings) is opt-in.
A binding can override its portable key with `macKey`. All three bundled
presets use a macOS-only cue-text slot for Command+Option+Up/Down. Both
platform projections are validated on save. On read, Rust removes redundant
Shift modifiers from legacy comma and period bindings before adding missing
defaults and validating conflicts. This migration runs in memory. Menus, Settings
and the webview resolve the same confirmed bindings. Existing custom sets keep their slots. Migrated settings keep
current bindings except Replace moves to Cmd/Ctrl+Shift+F to resolve the macOS
Merge Previous collision. See [Settings and shortcuts](docs/settings-shortcuts.md).
Distinct cue counts per quality rule are computed once from the accepted report
on the existing cancellable worker, deduplicating primary and related cue IDs.
The bounded projection uses the same report identity/epoch and stale guards as
`QualitySession`; there is no frontend evaluator or extra analysis worker.

## Timeline visual projections

An unchanged media poll retains the current status object. TimelineView caches
its visible cue projection until the viewport, cue data, gap or preview changes.
Review projection reads viewport inputs only once the comparison is ready.
Timeline strips reuse their canvas backing store between size changes.

The waveform, full-file minimap and video scrubber remain frontend projections.
`timeline-marks.ts` computes display geometry and bounded cue-density bins;
accepted cue issue severities come from `QualitySession`. Gap colors and cut
warnings describe the effective profile, without adding a frontend quality
report or changing accepted timing. `snapBoundary` returns the reference for its
selected legal endpoint; captured original cue indices supply descriptive labels.
TimingGesture captures a nonreactive, format-grid index when an enabled edge drag
begins. Waveform captures a range index at pointerdown, deferring it for a potential
edge transfer. Each index folds the captured cue gaps and scene windows into two
sorted lists of legal landings. Both ends of a range share its index. Release,
cancellation or disposal drops the gesture capture; Alt bypasses lookup for that move.
Waveform coalesces invalidations into one animation frame. A component-local
canvas retains the cue fills, issue stripes, clipped labels, ruler and waveform.
The selected range is painted over it, then a transparent raster supplies cue
and scene buffers, cut markers, distance warnings and the gap strip. A strip
whose edges only partially cover backing pixels is painted directly on the
composition. Range moves reuse decorations. Playhead and guide moves reuse the
whole composition. The component copies rasters at device resolution. When more than 128 cue labels fit the viewport, it paints their fills, strokes and text in document order on a private canvas over successive animation frames. The first frame paints every cue’s geometry and issue stripe, the selected label and a bounded set of labels from the ends of runs of coincident intervals. The private raster replaces that preview after all labels finish. Ruler, peaks and interaction overlays remain available throughout. New cue pixels, selection, theme or viewport geometry supersede unfinished painting. Disposal cancels the scheduled frame and releases the raster.

During an edge preview the moving cue still changes its fill and label. When
only that cue changes, the cue canvas repaints the affected device-pixel columns
in original paint order. Neighbor bands exclude that cue and can be reused even
when its cut warning changes. New cue snapshots, timing policies, visible gaps,
cuts or gesture state reconcile the affected layers. Viewport, size, scale,
theme and font changes invalidate their pixels. Unmount cancels the queued frame
and releases the canvas backing stores.
The existing gesture owner alone commits cue timing, with its stale-version guards.

TimingGesture projects timing metrics for the current snapped endpoints. It
calculates elapsed duration locally and allows one typed metrics read at a time,
coalesced to animation frames. A replaced endpoint, selection, document, profile
or media session retires the reply. During the same gesture the latest displayed
reading remains dim until the current endpoint has a measurement. Release and
cancellation clear the readout.
The document owner retains one prepared reading context per current cue and
accepted revision/profile. A blocking task prepares the chronological index and
format-aware counts from an immutable capture outside the document lock. Each
preview looks up its new neighbors in that index and uses the checker's rates.
The latest preceding end supplies the preceding overlap. Nonnegative spacing
uses the chronological neighbors.
The read supplies no findings, changes no accepted state and schedules no quality
check.

The cue-end fit gesture captures the end hit on both pointer clicks and settles
any editor draft before dispatch. The single-cue Rust planner uses the accepted
format, profile, chronological neighbors and effective cuts. The desktop
adapter reads the media duration from the player worker, captures document and
scene evidence, and runs the plan on a blocking worker outside owner locks. It
rechecks media, scene and quality/document keys in the established lock order
before writing one domain edit that changes the cue end. A provisional result
carries its cue, proposed end, profile epoch and scene identity into the
frontend confirmation. The preview retires when the scene projection or
checker observes newer evidence, and when the workspace's quality context
changes. Progress updates retain the same evidence key. Apply recomputes the
plan under the captured document and rejects changed evidence. `DocumentSession`
adopts accepted replies through its serialized path and refreshes an unknown
outcome without replaying the edit.
The waveform outline is a transient projection.

`SceneOverview` reads completed visual cuts through existing `scenes_view` calls.
One read is in flight; truncated windows subdivide, bounded to 128 reads and
100,000 retained cuts. Generation, media identity, epoch and disposal retire late
results. Incomplete/error/bounded coverage stays explicit. It does not start or
cancel scans, introduce a Rust worker, or treat visible-window cuts as full-file
coverage. Minimap drawing bins density, issues and cut ticks independently of
playhead redraws. Pointer capture cancels on resize, media replacement, disabling,
blur or disposal. The scrubber holds only a transient position and seeks once on
release through the existing media owner. It is a DOM sibling below the native
surface; the existing bounds observer tracks that smaller surface rectangle.

Waveform following stores the explicit preference separately from transient pan
suspension. Play/restart and Jump resume paging if the project enables it. Leaving the viewport places the play position one eighth into the next page. A held waveform gesture freezes paging. Wheel zoom uses the pointer anchor and plain wheel or middle-drag pans.
A waveform drag can leave keyboard focus in the cue editor. During an active
pointer gesture, the waveform handles Escape in the capture phase so cancellation
precedes field-level draft handling. IME composition retains its Escape key.
WorkspaceView remembers the Review dock displaced by Translation and restores it
on close; accepted subtitle state remains entirely in Rust.

## Embedded subtitle extraction

`media-analysis::subtitle_tracks` lists streams and runs bounded FFmpeg extraction
through the shared subprocess supervisor and tool discovery. It knows codec names
and bytes, without depending on subtitle state. `vsf-application::subtitle_extraction`
validates UTF-8 and format policy, prepares source provenance and suggested names,
and publishes CLI output through the existing atomic no-clobber file boundary.
`vsf extract` calls these synchronous operations without a GUI or native player.
See the [extraction contract](docs/subtitle-extraction.md).

The desktop `Extraction` service owns one lazy analysis worker and one replaceable
pending request. It captures a document checkpoint before starting extraction;
workers own only paths, cancellation tokens and immutable prepared results.
Acceptance locks the job then the document, validates the complete checkpoint,
and replaces the accepted editor once. Cancellation discards prepared content and
terminates/reaps child work; shutdown joins off the UI thread. The frontend
`ExtractionSession` owns chooser selection, polling identity and elapsed time,
using WorkspaceModal/HideVideo and the existing unsaved-work decision before work.
The current-video command reads track availability keyed by media path and
session. The optional cue-list notice has a separate once-per-path lifetime.
The probe defers to the active chooser, which always refreshes its own listing.
A failed probe enables an explicit retry through the chooser. Only a successful
listing publishes the optional notice or confirms an empty track list.
Dispatching acceptance retires the cancellable job ID. DocumentSession reconciles
the reply even if the chooser is retired. Only the current extraction can publish
a result, close its chooser and open the source video. Workspace admission stays
closed through the project decision and acceptance, including when the chooser is
hidden. An unavailable native player still permits headless document extraction.
Recovery version 6 adds optional extraction provenance while reading versions 1–5;
records without provenance retain their earlier version. Saving to a real path
hides the extracted name. No document bytes cross the extraction IPC boundary.


Font attachment listing and bounded byte extraction reuse `subtitle_tracks`.
The existing document text/style/font worker runs these operations with its
shared cancellation flag and ten-second review deadline. Immutable extracted
bytes pass through the existing font validator and proposal before acceptance;
the document owner commits one font per Undo step under the captured document
key. Metadata filenames never become filesystem paths. Bounded stdout avoids
an intermediate temporary file and its cleanup/filename ownership concerns.

## Version comparison engine

The comparison engine shares script-aware character boundaries between similarity,
split/merge detection and word highlighting for unspaced scripts.

`vsf-application::comparison` takes immutable cue captures, formats, options and
cooperative checkpoints. CLI and desktop also pass the parsed sources. After
alignment, the engine compares each split or merge part with its counterpart. Its cue snapshots use the same ASS/SSA style identity as the document editor and retain significant trailing spaces. The engine compares rendering properties on the sources and matched
cues and attaches a scope notice to the result. The desktop worker captures the
working source and cues at the same revision. Discussion reanchoring retains
the notice with its comparison. The engine owns no filesystem, media, UI or accepted editor.
The CLI reads through the bounded subtitle reader and atomically publishes new
HTML reports. Content snapshots, a callable group scorer and content-derived keys
identify review anchors. The pure Rust overview buckets revised starts (original starts
for removals) and assigns each cue one category. The HTML writer escapes subtitle,
author and comment text. Local checkboxes and CSS control filters, threads and shift
blocks without executable script. The optional inert JSON block still permits import.
Callers supply their UTC offset. The report and desktop derive reading-speed bands through the same comparison snapshot method. It calls the quality metric on the raw cue duration. The report counts each original and revised cue separately, including unrated cues.
See [comparison policy and limits](docs/version-comparison.md).

Translation Reference uses the same interval index in either direction.
The panel asks Rust for matches against accepted target times. `Reference`
subtracts the signed offset from that query. For reverse lookup,
`translation::TargetIndex` borrows a target document and takes the already
mapped interval of a browsed or matched reference row. Both return bounded
pages in chronological order with document order breaking ties. Neither
stores a matrix of pairs or confirms an alignment. The desktop owner remains
responsible for checking generation, revision and translation epoch before
using a result. The application reads speaker evidence on demand by position
and takes the format from the same reference or target snapshot. It distinguishes
unavailable fields from empty evidence and keeps markup errors local to the cue.
Speaker metadata never decides timing matches.

The application library’s `translation_memory` codec owns the
[versioned snapshot](docs/translation-memory.md), grouped evidence and
disposable row index. It validates bounded streams and checks each reread
against the indexed bytes. The codec has no project, editor, plugin or path
access. On a worker, `translation_memory_file` binds that index to an open
file. Its version captures the location, file identity, stamp, publication and
digest separately so a replacement can stream verified rows from the index.
The adapter holds the shared save lease through private staging, validation
and atomic publication. Callers supply protected sources and cancellation.
They own approval and must keep document and attachment state current
through the commit.

On a worker, `translation_memory::review` copies explicitly selected cue
groups from the accepted target and immutable reference. It uses Translation
Reference speaker evidence and the snapshot’s group validation. Its disposable
index maps hashes of raw wording and stable provenance to the first matching
record in one publication. The worker compares each selection with that
index and a separate index of earlier proposals. Saved matches carry the
snapshot digest and row position so the file adapter can retrieve one
verified example without caching private dialogue. Earlier proposal positions
apply only to the selection in that order.
A proposal shares the pair fields but has no record ID. Comparison cannot
authorize an entry. The application returns a record only on a separate
approval call. No desktop approval command or automatic publication is wired.

The desktop translation context owns a logical memory link. Its selected
path and stable memory ID travel with project v11. Recovery v12 also retains
the resolved path for source protection. Neither retains a publication or
private rows. Opening a project restores the link even when offline. It
does not open a memory or grant permission to publish. Any later consumer
must load and validate the current snapshot and compare the expected ID.

Explicit attachment and relocation share the single translation worker,
its cancellation and its generation, revision and epoch checks. The worker
validates the whole snapshot. Adoption repeats the read outside the document
lock to reject a substituted memory or redirected link. This costs a second
scan on these infrequent operations and allows a newer publication of the
same memory. Changing the link advances the epoch and marks translation
context dirty without editing cues or history. Review contexts reject
memory links. Plugins receive neither the link nor its contents.

Creation uses the same worker to resolve an unused `.vsftm` name without
writing. Only acceptance stages an empty snapshot under a save lease, on
the blocking command thread outside the document lock. The desktop supplies
the protected names and acquires the document lock again before publication.
It checks cancellation, the job, the translation key and the full persistence
checkpoint because Save As can change the target path without editing a cue.
The file adapter rechecks the location, protected paths and stage under that
guard. The lock spans the final no-clobber publication and link adoption.
A late cancellation cannot undo the write. No command exposes memory entries
or replaces an existing memory. The UI owns picker interaction and pending
inputs. Only Rust advances the translation epoch and accepts the link.

Subtitle saves protect both captured names and check the current destination
of linked sources before staging and again before replacement. Atomic
replacement leaves other hard links intact. All save leases reject existing
non-regular sidecars before opening them. Export preview admits regular
files only for overwrite identity checks, since an offline memory path can
later point to a pipe. These checks assume a trusted directory during the
final filesystem operations.

`translation::LanguageTag` validates bounded identifiers with ICU4X and
normalizes case while preserving variant order. The loaded target's Rust
translation context owns the optional source and target tags. Only an attached
reference can have a source tag. Applying both fields uses the same generation,
revision and translation epoch guard as offset changes. A changed direction
advances the epoch, invalidates stale work and marks project context dirty
without changing accepted cues or history. Svelte keeps unapplied fields local.

Project v10 and recovery v11 each store this pair once when present. The
separate review context rejects it. A replacement clears the source tag.
Project relocation retains it only for the same digest, format and effective
decoding. For a tagged source with a guessed legacy encoding, the project
stores that guess separately from a confirmed codec so detection can run again.
If the reading changes, the existing reference preflight requires explicit
reload before clearing the tag. Recovery restores the captured bytes and
reading without consulting disk. Both translation and review use the same
embedded reference format. Recovery v11 retains guess evidence alongside the
embedded bytes even for untagged references, without altering review packages.

The [shared review renderer](docs/review-sharing.md) consumes a bounded
standalone JSON package. It reuses the application reader and both validated
subtitle parses, source-aware comparison, discussion anchoring and report
writer. The offline importer can still accept embedded HTML. The service
accepts only the display fields in its upload contract and never supplies
reference or scene data or enables the embedding option. A worker can stop
comparison and rendering at checkpoints. Only successful full-review renders
return package bytes separately. The renderer has no publication, network
or storage authority. A host must enforce resource limits and control expiry
before serving any data.

The loaded document now has a separate `review` context alongside translation.
It reuses immutable Reference and path/provenance validation through a distinct
translation-context value, with its own options and epoch. One comparison worker
owns captures only; Store validates generation/revision/epoch before exposing
results. Discussion-only epochs retain the comparison. A change in the ordered thread IDs invalidates the anchor index for the worker to rebuild. Replies, status events and export bookkeeping reuse both results. Pages are bounded and frontend requests debounce and discard stale
replies. Shutdown cancels and joins outside Store. Start Review invalidates document workers when it installs the reviewed copy and advances the generation. Rust checks format equality before reverting cues or adopting a package revision into the existing editor. The review summary and package inspection return the two format labels and whether conversion is available when the formats differ. The webview localizes the restriction, rendering categories and comparisons of the original and revised reading speed ratings. Rust supplies ratings in cue order, including null for unrated cues. Rust checks the formats again on import. Start Review preserves the
translation slot and any existing comparison base while publishing a new copy.

Review inspection generates bounded decoding samples for guessed legacy files
outside Store. The WebView keeps each choice with its file when swapping sides.
Rust checks the selected codec against the previewed byte digest on open or
attachment. Comparing against an open document retains its accepted decoding.

Review scene cuts live in the current Rust review context. The desktop
reads and validates the bounded sidecar outside Store, checks the review key
again and advances the review epoch without recomputing alignment. Query and
thread pages receive bounded markers from the same interval logic as HTML.
The optional sidecar never enters the media scene store or persisted context.

The Changes panel stores personal display choices in the version-6
`reviewDisplay` preference section. Older preferences receive defaults. The
frontend applies choices immediately and serializes saves through the settings
merger. A failed save restores the last accepted display. Copy consent stays
local to a single button activation. The typed command captures one row by
review key and comparison index, plus any explicitly requested attached
discussion or reference epoch. A blocking worker aligns reference text,
formats the quote through the application crate and rechecks the capture.
Only the clipboard owner writes the result, outside the document lock.
Unposted drafts stay in the webview.

The Changes panel requests translation context by comparison index. Store
checks both the review key and translation epoch, captures only the intervals
and immutable reference, then rechecks both identities after alignment outside
the lock. Panel visibility is transient. HTML export takes a fresh opt-in with
the expected translation epoch and keeps reference text out of package data.

Project v4 captures the review struct and validates expected original identity
before replacement, with explicit relocation/end handling. Publication captures
both contexts under the existing document-to-project lock order; attachment checks
both epochs. Project v5 and recovery v8 additionally retain discussion events, round and exported IDs. The project read/write limit rises from 8 MiB to 128 MiB to accommodate escaped discussion text and event metadata. The recovery envelope is 528 MiB for five independently bounded 16 MiB text budgets at worst-case JSON expansion plus metadata. Older contents retain their minimum save version. Context mutations do not enter subtitle Undo; Save As and conversion
protect both reference slots. `ReviewSession` owns paging, filters, selection,
request lifetime and session-only checked marks. A mark identifies the content key
and its occurrence in comparison order. A completed capture drops missing marks.
Detaching or replacing the document clears the set. Both export paths read the
same progress without writing marks into a package, project, or subtitle edit.
The panel overview consumes the same Rust bucket DTO as the HTML renderer. Review mutations reconcile through DocumentSession's serialized path.

`ReviewSession` holds unsent comments in memory for one document generation
and original. The key uses the change's content key, original source positions
and working cue IDs to distinguish duplicate occurrences. Replies use the
immutable thread ID, including after detachment. A missing anchor leaves the
text available to copy in Changes. Each draft has reactive text so typing
does not invalidate the comparison or the list of draft keys.
`UnsavedChanges` reads only the count when a transition could discard the
review. Cancelled or failed replacements retain the drafts. Replacing the
original at the same path advances the review epoch on attachment, while
reattaching identical bytes preserves it. Only Post sends comment text to Rust.


Review projections and navigation reuse the worker's immutable result with the
same generation/revision/epoch guard. A completed comparison can additionally return a compact index of change identities, affected cue IDs, thread status, shift membership and removal successors. The frontend requests this index once per capture. Filtering the virtual list uses those IDs and keeps full word diffs within the existing visible projection limits. The table previews the first removal per visible successor. The editor shows one removal occurrence and pages within the successor’s compact index. A projection requests at most one supplemental batch of 200 removal details, with the editor’s occurrence first. These use the same capture and viewport sequence guards as the timeline projection.
The frontend owns active filter, selected
content key, ghost visibility and request sequencing. Revert builds one domain
`ReplaceCues` edit: validates IDs and the complete candidate before publishing,
allocates missing IDs monotonically, and trims unchanged edges for ordinary
history. Source metadata comes from the immutable reference, not frontend text.
Report generation captures under the document lock, formats/writes a temporary
outside it, and rechecks identity before atomic new-file promotion. Native video
frames never pass through this path.

The shared `review_package` module validates bounded byte captures, derives discussion identities, merges immutable events and maps anchor snapshots onto comparison results. The CLI and desktop file adapters own IO. Exchange uses ordinary files so review of private subtitles requires no service, account or network connection.

Package inspection and import share the bounded reader. Adoption rechecks the selected file digest and the working generation, revision and review epoch. The review context retains the immutable original, discussion and optional package link. Rust compares the canonical original path and its content fingerprint before replacement. An identical attachment retains the context and its epoch, so current comparison results remain valid. The frontend checks the captured generation, revision and review epoch when the user answers the prompt. Discard keeps that key. Save commits the cue draft and binds consent to the acknowledged revision in the same generation and review epoch. The key must still match after saving. Project paths resolve relative to the project directory, with the expected original SHA-256 verified on relocation. Recovery embeds the original, including its original encoding. Export captures accepted content, prepares an atomic new file and rechecks the workspace before publishing and marking messages exported. Use Their Version delegates the complete cue replacement to the document editor as one history step.

The shared Rust timing engine in `quality::timing_fix` captures the document,
format, profile, lexicon and cut coverage for a review. It walks chronological
units, comparing grid-aligned candidates using the selected families and
priority. A unit can include the following cue’s delayed start. Whole-document
checking covers coupled reading starts, including cues outside the scope.
The same capture validates a selection before returning one domain retime edit.
ReviewDock presents the saved policy, family ticks, Rust counts, changes and manual work within Issues. The Shift command opens a dedicated WorkspaceModal dialog for batch review. The Fix operation replaces the dedicated gap worker and the scene and duration operations. The Rust cue planner composes text and language corrections with this engine using the selected cue as its entire scope. It captures the session’s timing policy on the same worker. A policy change retires the old dock or cue proposal.

The `vsf fix timing` adapter captures bounded subtitle, preset and scene inputs and calls the shared review projection. Its reviewed output uses the same file identity, path protection, lease and atomic new-file publication code as plugin review. The SHA-256 review ID covers the planned result bytes and canonical schema-1 review.

Each recovery inventory poll checks session leases. A bounded process-local cache keeps validated summaries and errors for unchanged snapshot file identities. Listing opens the inactive snapshot under the lease, releases the lease, then parses that file handle. Recover independently reads and validates the current record under the lease.

The extraction worker retains the listed path, canonical media identity and stream descriptors. The chooser sends its listing ID and stream index. Rust checks the selected descriptor after demuxing and rechecks media identity before document adoption.

Review adoption aligns incoming cues against the working version. The editor keeps one-to-one local IDs and allocates fresh IDs for other replacements. The format parser binds source records to those IDs before Rust commits cues and source properties to the same history entry.

Project preflight reserves an open token under the project mutex. The blocking worker then reads the project, verifies marker and reference identities, and prepares the policy outside the mutex. Recent-work capture can read the active attachment throughout verification. The worker rechecks ownership before returning a preflight decision or staging the baseline. A newer open, a successful save, or a detach supersedes an in-flight open.

Project preflight resolves media separately from subtitle and review references. Rust rechecks a confirmed candidate against its inspected identity. The staged projection drops cuts on any strict identity change and retains the original file bytes as the save baseline.

The Rust project attachment holds the video path, identity, playback position and scene results from open or the last successful save. An offline workspace, including a decoder refusal, saves that reference and rebases its path for Save As. A confirmed relink supplies the replacement reference, and saving with loaded media records the current workspace fields. Extraction checks the attachment’s media reference before opening a video.

Project restore failure reconciles under the media, document and project locks in that order. Cancelling preflight releases only its staged token. Once replacement starts, Rust compares the original media session and document generation and retires only the matching pending token. A partially replaced workspace loses the prior save attachment. A committed attachment survives a later projection failure. The frontend clears the previous media projection once when its restore replaces the session, including when it has already adopted a decoder refusal.

For a VSS split preview, the application retains the original document
and inserts a provisional pair into the helper snapshot. It validates both
results and checks the original again at acceptance. A single structural
edit retains the left ID and lets the editor allocate a fresh right ID.

## Reading styled text

The application’s optional `text::reading::Reading` view borrows one cue and
maps visible UTF-8 ranges back to complete source ranges. A selection spans
whole grapheme clusters. Its source envelope can contain protected tags,
so callers must distinguish a range for inspection from an editable span.
Named resets identify the style from which unset properties inherit. Drawing
commands and lyric timing stay in the source while the reading view exposes
only words. The existing text tools retain their conservative protection for
complex markup. The reading view is bounded to 64 KiB of input per cue and
is never retained in editor history or built during playback.

## Local font names and style samples

The style inspector edits the existing draft field list. Only the reviewed
Rust style proposal writes the document. The shared family picker asks a
blocking worker to enumerate local names with fontdb on first use. The worker
caches the database of face metadata and paths for the process lifetime
alongside a bounded list of picker names. The optional font audit uses the
same metadata on the cancellable font review worker. It collects distinct
visible characters on demand and reads bounded font files for cmap checks,
preferring script attachments, then explicitly requested video fonts, then
installed families. One sampled face per family cannot predict shaping or
renderer fallback. Only a summary with cue IDs returns to the dialog.
No font files go to the webview. A fixed-size CSS sample uses the draft values. Expanding the assigned cue samples can reuse the paused picture protocol. Closing the samples removes the frame without changing the document.
Availability is advisory since embedded faces and native renderer fallback
may differ. Counting direct assignments and collecting five examples depends
on the accepted cue list and selected style, independent of keystrokes.

## EBU STL exchange

**Open and edit.** For a [supported master](docs/format-conversion.md#ebu-stl-25-fps),
desktop Open reads the bytes and calls `conversion::import_stl`. The Rust editor
gets SRT cues without a save path, so Save cannot target the binary input.
`ImportedMaster` keeps the protected path, digest and immutable origin in Rust.
`repropose_stl` matches cues by stable ID, reusing encoded fields for unchanged
cues and checking for loss when re-encoding edits. The snapshot exposes
settings and placements, not the master bytes.

**Save and reopen.** `stlLive` owns the draft and its last saved baseline for
one document generation. These three lifetimes are distinct:

- A named local preset holds header fields and a delivery profile, not cue
  positions or the last useful picture.
- A [version 12 project](docs/projects.md#stl-workspace) stores `StlProjectData`:
  header fields, delivery profile, last picture, placement exceptions and an
  optional master reference with the original record mapping. Projects without
  STL data keep the existing version selection.
- Preview, placement Undo and permission to strip open-subtitle attributes stay
  in the session. Neither the working text file nor text recovery embeds the master.

On project save, `document::studio` checks the submitted generation and revision
against the accepted document and the saved subtitle bytes against disk. It maps
cue IDs to one-based ordinals because IDs need not survive reopening. On open,
`project::stl` verifies the working file's SHA-256, placement bounds and, when
present, the sibling master's SHA-256 and record mapping. A mismatch prevents
restoration rather than applying positions to different cues. `stlLive` maps the
verified ordinals back to current cue IDs.

**Review and export.** `ConversionSession` requests a proposal through the typed
client. The desktop conversion worker checks the exact proposed bytes against
the delivery profile, independently of the [editing profile](docs/studio-profiles.md).
`stl_proof` returns rows and diagnostics separately from status polling. `stl_save`
can write a JSON report even for a refusal. Only a passing check permits STL
publication, still subject to the reviewed revision, cancellation and new-file
checks. Export neither saves the project nor changes subtitle history.

`vsf export` instead uses `export_files` to recompute the proposal from text
input. Losses require `--accept` with a review ID binding the input, destination,
options, findings and output digest. Acceptance cannot override a blocker.
Use `vsf check` separately to inspect a file against a delivery profile.

**Preview and placement.** `TeletextEditor` requests a fresh projection for a
move or local Undo, without editing cue text or carrying forward approval.
The media worker checks the document generation and revision. `subtitle_preview::teletext`
matches rows to cue IDs and builds a timed ASS track using accepted cue times,
not a second clock from the webview. This simulation replaces the ordinary
subtitle track in the same slot. Leaving preview invalidates the cached revision
so reconciliation can restore the ordinary track even without a text edit.

## Selection formatting

The dialog holds a cue draft and its captured document revision. Rust takes
a shared source snapshot under the document lock. A blocking worker maps
UTF-16 offsets between the two views, checks graphemes, resolves local and
named properties and splices only the requested override. The UI discards
late responses and commits through the ordinary ungrouped cue edit. Closing
restores the editor focus and selection. No selection lookup runs during
playback or ordinary typing.

[Line color](docs/text-editing.md#color-one-line) first commits pending typing.
`cue-actions.ts` remaps the UTF-16 selection if ASS line breaks became `\N`.
Rust's `text::line_color` resolves the logical line and restores the surrounding
color. The UI rejects stale results and applies the change as a separate Rust
Undo step, unlike a teletext placement override.

## Paused placement picture

The main webview can request one paused image through the vsfframe protocol.
Its numeric key identifies the current media session and playback time in
milliseconds. The blocking handler accepts no path. It creates a private
temporary directory, submits one internal screenshot command to the native
player thread, verifies the returned clock and session, reads at most 32 MiB
of PNG data and drops the directory. Requests never queue behind another
capture. The response disables caching. No ordinary command carries a video
frame. The native surface, ongoing playback and render callback stay under
their existing owners.

SRT timestamp rectangles belong to the imported format source. A sparse map
keyed by original cue identity preserves validated coordinate text, spacing
and padding through ordinary edits and Undo. Newly created identities have
no rectangle. Conversion reports this metadata as a separate loss because
the timestamp carries no reference resolution.

## Whole-cue placement

The dialog holds one local draft. It maps CSS pointer coordinates against
the displayed picture rectangle into script units after zoom and letterboxing.
The native frame key and accepted document version invalidate stale work.
Rust validates the original cue again and applies one event edit preserving
identity, timing and project assignments. Only that cue's text and metadata
enter the replacement span. Extended SRT requires explicit consent on each
placement. Unrelated commands are preserved and timed movement blocks edits.

## Subtitle encoding

The import boundary in vsf-application checks byte-order marks, then strict
UTF-8, then scores bounded line-aligned samples from the start, middle and
end using chardetng. It validates the complete decoded text and format before
returning. Both file and Unicode text budgets are 16 MiB. encoding_rs supplies
Windows-1250, 1251, 1252 and the Windows Shift JIS mapping for CP932. A guess
never authorizes a source overwrite. Output must decode back to identical
Unicode. The quality CLI shares import and keeps encoding notices on stderr.
Reference readers keep the original fingerprint and a decoded Unicode view.
For translation, a guessed reading pauses attachment or target creation for
confirmation. The worker produces samples only for guesses or explicit checks.
A choice must match an offered codec and the current job and reference key.
The worker parses the retained bytes again and acceptance rechecks the file
identity. Changing the reference reading preserves the offset and target.
Portable reviews and recovery can carry a legacy codec alongside the original
bytes. Untagged package members retain strict UTF-8 and BOM-marked UTF-16
validation. Project reference choices apply only to matching byte identities.

The desktop retains the original byte baseline beside the detected codec.
Samples are decoded on demand in a blocking worker. Confirming the current
reading keeps the editor and its history. A different reading validates the
saved bytes first, protects unsaved work with a new UTF-8 copy and advances
the document generation. Save checks the original on disk before replacing
it. A confirmed per-file choice in project version 8 is bound to the digest
of the saved bytes. Recovery version 10 stores a legacy baseline as base64
separately from accepted Unicode edits. Older files keep their minimum versions.
Layout-only and confirmed-encoding updates patch the attached project baseline
under its writer lease. They rotate the attachment token without checkpointing
pending document or project changes. Encoding updates also verify the original
project reference and current on-disk subtitle digest.

Release SRT is an independent projection in the application conversion module.
The projection resolves named styles and local overrides before removing the
style sheet, closes and reopens overlapping emphasis in nesting order, and
keeps cue identity through review. Extended SRT maps static script positions once to the placement module's
384 × 288 canvas. Each axis is scaled independently, rounded to one
thousandth of a unit and flagged when the source dimensions are estimated.
SRT input keeps its original coordinate values. Only the writer renumbers the surviving
cues. The clean and plain outputs share timing and differ in basic emphasis.

Release review runs on a blocking worker, capturing the document, source,
protected paths and checkpoint key under the document lock. At most four
outputs share the capture. Rust keeps the exact reviewed bytes in one slot
and returns bounded examples to the UI. A new review, cancellation or changed
key invalidates the slot. The worker checks every destination, uses strict
encoding, reparses each output and stages all bytes before the final key check.
New paths use no-clobber publication. Replacement requires per-file approval
bound to the resolved path, file identity, timestamp, size and SHA-256 digest.
The application uses same-file for cross-platform identity checks, rejects
links to protected inputs and holds a save lease through each replacement.
It verifies the bytes after staging, outside the document lock. A final
identity check and atomic renames run under the lock. Other applications
can bypass the lease. A last-moment external write between verification and
rename cannot be excluded. A late failure can produce a partial result. The UI shows each
outcome and excludes completed files on retry. Project version 9 can store
filename templates, selection, scope, precision and encoding options. Output
folders, write authority, temporary files and publication state stay local.
The UI caches the last successful folder for up to 20 project paths on this
device. Neither substitutions nor replacement approvals enter the recipe.
Rust validates each proposed substitution against the first unsupported
visible run and its original cue context. A bulk decision matches the same
literal text only within contiguous visible bytes in that output. The 128
decision limit counts a bulk action once. Size checks bound expansion and
strict encoding and reopen checks include the resulting changes. Selecting
a different preview cue retires the plan while retaining substitutions and
destination fingerprints for fresh validation.
The attached project owns a pending recipe. A clean quit autosaves it with
the view. Replacement and other unsaved work share one project decision.
Standalone export cannot change Save behavior.

The native menu, command palette, workspace shortcuts and cue editor share
command dispatch. The Tools popover only moves focus during navigation.
Placement keys belong to that modal and are stored locally. They ignore
text entry and modifier chords. The Rust placement operation still applies
the reviewed changes in one edit.

ASS release copies use conventional Events column order for demuxers that
assume fixed positions. The format layer remaps Dialogue and structured
Comment records and reports omitted custom columns. Ordinary Save retains
the original format lines, field order and private metadata.

## ASS sequence import

The document review worker reads one bounded UTF-8 input and retains an
immutable proposal. Event indices count Dialogue and Comment records in
file order. The format adapter matches declared columns and appends before
trailing sections. The application maps required styles and named resets,
shifts times together, validates the serialized result and checks that every
existing cue is unchanged. Attachments stay with their owning scripts.

The dialog holds only the review ID, settings and summary. Acceptance checks
the capture key, allocates new identities through the structural editor
and binds the full script to that order in one history entry. Source binding
compares identities and serializable fields. The editor retains project-only
timing assignments for existing IDs. Shot review uses the paused frame
protocol on explicit seeks, including visible scene boundaries.

## Lyric timing

The Lyrics dialog holds a segment draft for one accepted ASS cue. A fixed
ruler uses one bounded peak window from the current timeline analysis.
The generation and component lifetime guard late responses. Scrubbing
changes the markers without requesting audio or rebuilding the peak path. Playback
uses the existing media run and settled clock. The modal stops its loop on
exit. Taps round absolute offsets to centiseconds before calculating
durations. A marker edit keeps later boundaries where possible and never
makes a segment negative. A rest is an empty segment with its own duration.

The application parses plain text and isolated k and kf commands, rejects
unsupported combinations, checks timing locks and whole grapheme boundaries
and produces a single cue edit. No segmentation or highlight animation runs
in the closed editor. The generated ASS remains the source of truth for
Undo, saved files, reopening and recovery.

## Motion and shot review

A revision-bound capture reads the selected event and up to 64 overlapping
events. The motion editor samples anchor proximity at shared endpoints,
midpoints and visible cuts. This is a geometric warning. Only the renderer
can establish the shape and visibility of the glyphs. The picture control
fits a preview overlay inside the captured image and keeps the outer viewport
fixed while a seek settles.

The Rust application accepts a single position or linear move and checks
bounded static transforms. A one-operation link applies the same path to
at most 32 co-timed, positioned events, preserving each start offset,
clip, layer and style. Acceptance checks the captured revision and records
one text transaction. External track samples stay in the dialog. Only the
chosen endpoints and time bounds enter the event. Closed tools add no
per-frame collision or tracking work.
