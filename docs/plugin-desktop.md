# Desktop subtitle plugins

Stage7 is complete within the initial checker/fix subset. The desktop controls compose the bounded Rust owner
and helper. Eight actual Mac format/API workflows and a separate real macOS
chooser workflow pass, along with ten complete desktop10k workloads. Windows/Linux
ARM64 automated suites and complete subtitle-only plugin editor workflows pass.
The [historical checker/fix comparison](plugin-api.md#historical-vss-comparison--2026-10-18)
also passes with documented intentional differences; ADR0008 is accepted. Physical
GPU/audio, real guest OS choosers and installation acceptance remain separate.

## Workflow

Open **Tools → Subtitle Plugins…** or **Subtitle plugins…** above the cue list.
Import a trusted VSS folder or choose a local package's `manifest.json`.
Examples are in `examples/plugins/`. See the [API matrix](plugin-api.md)
for manifest layout, supported modern/VSS APIs, dependencies and limits.

With a local manifest selected, choose **Inspect package** before running it.
Read the author's name for the package, ID, API, editorial languages, required
capabilities and fingerprint. Expand **Manifest settings** to see literal
values. These are defaults for modern packages and overrides for VSS scripts.
Finding a script's own defaults requires running it. Missing language coverage
means the author made no declaration. Choose the appropriate rules yourself.
A local name or ID cannot establish who published the package.

Inspection reads the manifest and scripts offline, without executing code,
accessing subtitles or granting permissions. It works with a pending cue draft.
In this dialog, manual checks (including **Run enabled**) and previews of
the inspected choice require the same fingerprint. After a change or failed
inspection, inspect again, then review the package before running it. A new
inspection can clear an older preview. Closing the dialog discards inspection
results. After **Reload saved choices**, inspect restored manifests again to
pin manual runs. Existing automatic permissions remain restricted to their approved
fingerprints. If inspection fails or the fingerprint differs, you can still
turn off the previous permission. New overrides leave its saved settings
alone until you verify the package with **Run checker**. **Run enabled**
reports an inspection failure as incomplete and continues with the other
checkers.

Resolve an unapplied cue draft with **Apply cue draft** or **Discard cue draft**.
Choose all cues or the current multi-cue selection. **Run checker** is read-only;
**Preview plugin fixes** prepares a validated proposal without editing subtitles.
The dialog shows the plugin's name, effective preferences/settings, scene coverage,
findings and logs. All script text is rendered literally, never as HTML.

Plugins can include [translation files](plugin-api.md#translate-plugin-text)
for actions, statuses, column titles and findings. VSF uses the interface
language and falls back to the original wording. You can search the palette
by either action caption. Package names, subtitle edits, shortcuts and
saved column widths stay the same. Run the checker again after editing
a translation file.

Follow the [Spanish checker tutorial](spanish-checker.md) to try a local advisory and a separate fix with Undo.

### Import a VSS folder

A [timing INI](timing-presets.md#vss-compatibility) only transfers supported
timing settings. Its checker enable flags and Param values are skipped.
To reproduce a checker result, compare the script version, units and active
options before entering an override. Check the [VSS API matrix](plugin-api.md#vss-general-plugins)
for runtime support. An override cannot supply a missing host API.

Choose **Import VSS folder…** and select the existing `jsplugin` directory.
A folder with just one checker works too. Review the top-level checker files,
`general/general_plugin.js` and shared files. Detection looks for
`VSSPlugin` and `HasError` in top-level scripts. Unrecognized or dynamic
scripts may need a manual manifest. The list also shows dependencies such
as `common/` and action scripts. No JavaScript runs during discovery.

If the review lists scripts under **Read as Windows-1252**, check the box
only if you know those files use that encoding. “ANSI” can mean several
different code pages. Leave it unchecked to use the UTF-8 scripts alone.
VSF always skips scripts flagged as unsupported. If a checker needs a skipped
file, it fails with the file path and **Run enabled** marks the results
incomplete. Convert affected files in a copy of the folder to UTF-8 and
review that copy. The originals stay untouched.

**Refresh** keeps your decoding choice for an unchanged folder. Confirm it
again after a change or **Relocate…**. Skipping a previously imported checker
removes it when you confirm the review. If decoding would exceed 1 MiB,
VSF offers only UTF-8 entries. Try a smaller copy of the folder.

Only choose **Trust and import** if you trust the entire folder. Any
included script can load another captured file and read the complete document.
The helper enforces resource limits but is not an OS sandbox. Each window can hold up to
32 packages, including disabled entries and manual manifests. Each imported
checker and general plugin takes one slot. Shared scripts take no additional
slots. Review shows how many entries will fit after replacing a refreshed folder.

Select a rule, expand **Plugin preferences and settings** and choose
**Override** beside a literal default. Edit its value below and use **Reset**
to discard the override. Names, descriptions, units and defaults are hints
from source. **Run checker** reports the effective settings. Supply your
reading-speed target and complete a scene scan when required. Pixel widths
are estimates. Review line breaks and timing against the video.

VSF stores imported choices, order and settings locally. Untick an imported
entry to disable it. Choose **Refresh** after changing scripts or **Relocate…**
after moving the folder. Review the entire folder again, including shared
dependencies. **Forget folder** removes its choices without deleting files.
Use **Reload saved choices** to pick up another window's changes. A manifest stays local to the window unless you opt into automatic checks.

### Check automatically in Issues & Fixes

Select a trusted checker. For a manifest, first use **Run checker** to review its version. Under **Run options** choose how it participates.

1. **Check automatically in Issues & Fixes** lets this exact package read every cue when you open or edit a document. Its path and preferences are saved locally for future sessions.
2. **Suggest corrections** lets its fixer prepare changes. Each checker sees the accepted subtitles. No selection, playhead, general actions or gestures are supplied.
3. **Include eligible corrections in Apply All** preselects the proposal. You still decide when to apply it. A single Undo restores the whole batch.

Check **Source** to isolate one checker. A fix can span several cues or pages. Its changes stay together, including changes to neighbours. A selection must cover all affected cues. If the fixer needs a playhead or changes protected markup, use **Preview plugin fixes** in this dialog to review it separately. A failed checker leaves other results available. Use **Check again** after correcting the problem.

If a checker changes the same text as a built-in fix, expand the alternatives.
For example, choose between reflowing a long line and replacing quotation
marks across several cues. Selecting one unchecks the competing fixes.
If the checker is excluded from automatic selection, the built-in fix can
still start checked. Opposing checkers can require manual editing.

VSF checks the selected changes again before applying them. If you exclude a correction that another checker needs, adjust the selection or edit manually. VSF never runs a second round of fixes on the proposed text.

Automatic checks allow one second per helper and ten seconds per checking or validation pass. VSF reports incomplete results if a checker times out or a whole group cannot fit within the combined 50,000-row and 16 MiB limits. Try fewer checkers or review a slow package separately.

Disabling a checker clears its automatic choices. After a package changes, review the files and refresh the imported folder or run a manual check for a manifest. Enable automatic checking again only if you trust the new version.

### Run several checkers

Choose **Add checker…** to add another trusted VSF or supported `vss-1` package.
Reopening the dialog retains
their order, checkboxes and individual preferences and settings. Opening a
project never grants permission to run scripts. Closing the window clears manual manifest choices unless you enabled automatic checking.

Tick the checkers to include and use **Move up** to set their order. Choose
**Run enabled** to check the same cues in sequence. **Cancel checks** stops
the current job and skips the rest. Filter the combined findings by checker or
selected cues. Choose a cue number to return to the editor at that cue.
After an edit or a change to the selection, settings, profile or scene evidence,
run the checks again.

**Incomplete results** identifies failed packages. Other checkers can still
report findings. To bound memory, the list keeps at most 50,000 findings and
4,194,304 UTF-16 code units of message text. If it reaches either limit, the
dialog warns you. Choose fewer checkers or a smaller selection to see more detail.

### Use VSS actions

Select cues in the editor, choose a [general package](plugin-api.md#vss-general-plugins)
and use **Run checker**. The first selected cue’s status and extra values appear
in the dialog. Choose a **VSS action** and **Preview action**. Read the log for
statistics or review the proposed edits before accepting. A script can change
neighbors too. The action ID belongs only to that preview. Another check clears
it. Close the dialog to stop a pending request.

For **Toggle case** in the public VSS pack, select **attends** in
“Léa, attends ici.” before opening the dialog. Apply any pending draft,
then preview the action. Look for “Léa, ATTENDS ici.” in the review.
**Mask text** also uses a highlight. **Split text at cursor** inserts a
line break in one cue. Place the caret where you want to split before
opening the dialog. Open the menu or command palette directly from the
text editor to pass the highlight. Moving to the cue list or waveform clears
the text selection supplied to a new command. With no highlight, some actions
affect entire cues.
If you discard changed text or highlight text in a group, close the dialog
and select the intended text in one cue again. After accepting an action,
use the editor’s **Undo** button to restore the previous text and range.

Only individual checks show general tools. **Run enabled** collects rule
findings and never runs actions. An individual check also lists actions in the [command palette and shortcut settings](settings-shortcuts.md#vss-action-shortcuts).

### Resync an SRT with Spirit’s plugin

1. Keep a copy of the original SRT. Open the source video, complete a scene
   scan and run the public pack’s general checker. Preview the first **Resync**
   pass. It adds markers such as `{\SC12}` and `{\FSC183}` to the raw text.
   Review the log and apply the pass. Save a working copy with the markers.
2. Open that copy with the destination video. Complete a fresh scene scan,
   keep the same timing preset and preview the second **Resync** pass.
   Check the proposed times and marker removal across the whole file.
   If the log reports a preset mismatch, check both scene offsets. The
   [public script](https://github.com/hiddenspirit/vss-plugins/blob/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/jsplugin/general/action_resync.js#L229-L238)
   compares both saved offsets with the start offset.
3. **Apply all changes** commits the pass as one edit. **Undo** restores the
   marked cues and their times. If a duration change encounters unsafe markup,
   the whole preview fails. Inspect the reported cue before trying again.

### Live feedback

After **Run checker** on an enabled VSS general package, select **Live feedback
for this document**. Close the dialog. The cue editor shows that script’s
status alongside the native metrics. It uses the focused cue’s accepted text
and times. VSF pauses new checks while you edit a draft and resumes after
commit or discard. During rapid navigation VSF waits briefly for you to settle
on a cue. A change to the focused cue can refresh the status during playback.
Playback ticks alone never schedule a check.

Only enable scripts you trust. One package at a time can supply status in
each window. Opening another document, disabling the checker or choosing
**Off** ends the subscription. An error pauses automatic work until you choose
**Retry**. If the code changed, run a manual check and enable the new version
after reviewing it.

### Choose a timing gesture

Run a trusted general script with **Run checker**. If it provides supported timing
callbacks, expand **Timing gestures**. Choose a source separately for **Split at
playhead**, **Double-click start** and **Double-click end**. Each gesture uses one
handler. With an imported VSS folder, VSF saves these choices locally, including
an explicit return to VSF. A fresh check of the same version keeps the choices.
Manifest assignments last for this window.

VSF verifies the imported folder and callback on use. Restoring a choice does
not run scripts at startup. A missing or changed script blocks the gesture.
Choose **Refresh** or **Relocate…**, review the folder and run the general
checker again. After changing or moving the package, disabling it or forgetting
it, select your handlers again. In another open window, use **Reload saved choices**
to pick up changes.

For either edge of a trusted imported package, you can select **Apply directly
without preview**. Pause playback first. This permission persists for that edge
and package version. The script can retime the selected cue and either immediate
neighbor in one edit. Press **Escape** while waiting to cancel or **Undo** after
the change. Another double-click during a pending edit does not queue a second
edit. Clear the checkbox to review edits, including changes to text or more
distant cues. Split and keyboard actions still open a preview.

Select just the affected cue. If playback moved the editor away from the
selected row, click that row again. If a waveform seek fails, VSF skips
the direct edit. Wait for the video to settle and double-click again.

For a split, pause the playhead inside the cue.
For a boundary adjustment, double-click the selected cue’s corresponding edge
on the waveform. If the video, paused playhead or scene context changes while
the preview opens, choose the action again. Review both parts of a split
before choosing **Apply all changes**. Close a preview to keep the gesture,
or use **Cancel and restore VSF for this gesture**
to try the native operation next time. Choosing **VSF** in the list does the same.
Native behavior remains the default. Split at Cursor and Split in Half keep
their existing behavior.

### Show extra cue columns

Enable live feedback after inspecting a selected cue. Open **Columns** above
the cue list and choose which values to add from the VSS group. Try **Rating**
beside **Blank** to compare reading speed with the pause before the next cue.
With scene data, **Blank** can show the distance to a cut instead.
The choices start hidden. Drag a header edge to resize it, or focus the edge
and use the arrow keys. Double-click to fit the visible values.

A narrow stripe shows the script’s color next to its text. The **≈** marker
on Pixels and Balance reminds you to verify estimated measurements against
the video. An ellipsis means the value is pending. A dash means no value was
returned or the calculation failed. Check the feedback line for errors.
Moving to another cue or playing through a gap keeps existing values visible.
Column calculations use each row and its neighbors with no selected cue.
Scripts that depend on the selection may differ from the manual inspector.
An edit, context change or failure clears cached values. **Retry** refreshes
the status and all visible rows.
Turning live feedback off hides the group. VSF remembers the visibility and
widths locally for the same script version when browser storage is writable.

### Review a single plugin

Select the package name in the list to adjust its settings, **Run checker** or
**Preview plugin fixes** for that package alone. **Run enabled** collects findings only. To include corrections in
a batch, use [automatic checking](#check-automatically-in-issues--fixes).

If preview execution times out, your subtitles and Undo history stay intact.
For a trusted slow fixer, choose **Retry this preview with a 3 s limit**.
This runs a fresh helper once with the same package and input. Cancel or close
the dialog to stop it. A changed package requires a new review. Ordinary checks
and previews retain the one-second helper deadline. If the retry times out,
try selected cues when appropriate. A narrower scope can change the results of
a rule that keeps state across cues or writes to neighbors.

Review raw before/after text and timing. Findings and changes have independent
50-row pages. Long text has a visibly truncated preview and a full-text reader
with bounded UTF-8 chunks. Changes outside the requested scope are labeled:
supported VSS fixes may edit neighboring cues. **Accept plugin changes** commits
every proposed row, including all pages and outside-scope changes, as one Undo
step. Ordinary save, Undo/Redo and recovery then handle the accepted document.
No file is saved merely by running or accepting a plugin.

The advanced form overrides declared settings using their exact name and scalar
type. First run a check to see the effective defaults, then use **Edit effective
settings** to populate the form. Unknown names or changed types are rejected by
the host. A blank CPS target uses the active profile; if that profile has no CPS
target, the host requires an explicit override. The VSS RS target index is
unavailable unless explicitly supplied. Scene filter offset is an explicit value,
separate from the profile's before/after scene offsets; its initial value is0ms.

The current selection is available as plugin context even for whole-document
scope. The optional playhead is available only with loaded, paused, non-seeking
media; otherwise it is explicitly unavailable. Pause before opening the dialog
to provide a stable position. Playback is not automatically paused or resumed.
Only completed standard/reduced scene results provide cuts; coverage is shown.
Changing the document, selection, draft, package, options, profile, media, scenes
or provided cursor invalidates the review. Run again before accepting.

Cancel requests helper termination and retains a visible terminal phase. Closing
cancels pending work, including a start whose job ID arrives after closure. A
native chooser, draft application or acceptance must finish before closing. If
the acceptance reply fails, accepted state is refreshed because Rust may already
have committed. If that refresh also fails, the dialog blocks continuation and
offers **Refresh accepted subtitles**; it never silently assumes rollback or
resubmits the fix. Confirm actual accepted text/history after a lost reply.

## Large projects with the public VSS pack

For a large repair, choose one checker and **Preview plugin fixes** first.
Typography in the public pack can exceed the normal one-second helper limit
on 10,000 cues. A timeout discards the proposal. Review the checker and
input before using the three-second retry. A second timeout leaves the
original document intact. Try a smaller selection only when the rule is
safe to run on part of the document. Selection can change the findings and
the way a script edits neighboring cues.

The [optional desktop benchmarks](../tests/desktop/README.md#optional-live-vss-benchmark)
compare the desktop preview and CLI, check Undo and measure navigation,
typing and playback with feedback off, status alone and all eight columns.
The generated files and virtual display cannot establish physical input
latency or audible playback. On your own project, check that the editor
keeps up with arrow keys, loaded cells stay visible and Undo restores the
original dialogue and timing.

## Ownership and validation

`PluginList` keeps the window's explicit package choices. `PluginSession` owns
the active review. `PluginBatch` reads up to 200 findings per request and
renders 50 at a time. It passes the preceding job ID to Rust so a changed
document, profile, scene key, scope, selection or cursor cannot bridge jobs.
A failed check can serve as the predecessor. Cancelled or stale jobs cannot.
Request epochs reject late poll/page/text replies and cancel late starts. It
compares the captured accepted snapshot and explicit invocation context before
adopting results or accepting. `DocumentSession.acceptPlugin` is the sole frontend
adoption path and serializes with all other subtitle commands. Rust independently
validates the private proposal, package identity, revision and media/scene context
before its atomic history transaction; frontend guards do not replace it.

App uses the existing authoring modal gate, video occlusion and focus restoration.
The native menu dispatches the same operation as the toolbar. Native JSON file
filters are defined for Mac/Windows dialogs and the Linux portal, and file IO
remains behind the Rust package boundary. The installed sibling CLI runs the
helper; the [host guide](plugin-host.md) explains execution and resource limits.

Ten browser harness checks run in both Chromium and WebKit: picker cancellation,
draft gating, literal findings/tags/logs, paging, typed defaults/overrides, complete
Unicode text chunks, outside-scope review, accepted snapshot adoption, context
and late-result races, cancellation, close during startup, and lost-acceptance
reconciliation including failed refresh/retry. The App harness separately checks
toolbar/native-menu dispatch, draft preservation, video occlusion and focus.
These use modeled IPC; real execution/format/history evidence remains in the
separate Rust owner/API/helper tests. They do not prove native plugin workflows.

Evidence and exact final checks are recorded in `test-results/plugin-ui-20261018/`
and the [host guide](plugin-host.md). The initial browser failure came from a test
assertion querying the Accept button before asynchronous review rendering; that
failure is retained and the harness now waits for the actual review. ADR0008
remains Proposed pending the complete stage7 acceptance.

## Native workflows and real chooser — 2026-10-18

The `--plugins` desktop lane passes modern/VSS check and fix workflows across
SRT, ASS, SSA and WebVTT in the actual WebView with the installed sibling CLI.
Each case protects drafts, checks without mutation, reviews literal text/tags,
accepts one transaction, verifies every cue and format property, performs one
Undo/Redo, and checks cancelled/failed Save As, byte-exact save/reopen and recovery
after abruptly terminating only its owned app. Original sources remain unchanged.
The first case also observes a live looping helper, cancels it through the UI and
verifies reaping; thrown fixes and package changes after review preserve exact
accepted state. Every format reaches a native rendered frame acknowledging its
accepted generation/revision. The lane supplies file choices and DOM events.

`test-results/desktop-Mqq8Ir/plugins.json` and `receipt.json` retain all eight
passing cases and normal code0 shutdown. Independently observed native-window
captures show raw-tag review, modal video occlusion and accepted tagged-SRT/CJK
rendering. WebVTT's existing CSS/region preview differences and an emoji missing
glyph remain visible; preservation does not imply browser-equivalent rendering.
Native PNGs and full media/document snapshots accompany the report.
A final complete rerun after correcting a report field also passes in
`test-results/desktop-HejUnC/`; native status records configured video output and
hardware decoder fields instead of an unavailable backend field. No product code
changed. Node syntax, pinned Prettier/ESLint and diff whitespace checks pass.

A separate **non-WebDriver** bundle passes actual macOS Open Subtitles, JSON
manifest selection and Save As sheets, including Unicode paths and cancellation.
An invalid manifest produces a useful error; an unapplied draft blocks execution,
survives chooser cancellation/dialog close, and regains focus. The native Tools
menu and toolbar both work. An independently authored VSS plugin checks one
selected cue, then proposes changes to it and its neighbor. The second row is
labeled **Outside selected scope**. Acceptance changes both; one Undo restores
both and the saved state, and one Redo reapplies both. Native Save As writes a
separate exact-byte output, retaining BOM, CRLF, Unicode and ASS/HTML tags. The
source remains unchanged, and normal Cmd-Q exits code0. Receipt and observations
are in `test-results/plugin-picker-20261018/`.

Identities on Apple M3 Max, macOS27.0 build26A428, Rust1.98.1 and Node24.21.0:

| Artifact | SHA256 |
| --- | --- |
| Native test executable | `568294c89666aba1bdd55b2135d745bcbb2eaaed706fe33dae9eb680fdd86be4` |
| Normal picker executable | `58997891ca40b566d1ab1f6a87b46dfbab221c3fa792a6b3ebbf61fd14bc71ce` |
| Sibling CLI in both bundles | `a08952ff324f5ca22258243c2a26d46d04f42e52442abeec7806177f0f9e3054` |
| Native chooser source (125 bytes) | `4fe27f41f819ca203c4cb8b60dbeee4d218e5f33669b317bc1790c2a951c0fb9` |
| Native chooser output (136 bytes) | `663554449841d98931857b522352f77d14aec17072fa627fa5f314fd61878872` |

Build logs/configurations are in `test-results/plugin-native-20261018/` and
`test-results/plugin-picker-20261018/`. With pinned toolchains, reproduce the
instrumented lane using the private runtime identified in the [Mac build guide](build-macos.md):

```sh
PKG_CONFIG_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build/meson-uninstalled" \
  npm run tauri -- build --debug --bundles app \
  --features desktop-e2e,media-prototype \
  --config "$PWD/test-results/plugin-native-20261018/tauri.json" -- --locked
cargo build --locked -p vsf-cli
# Copy the app to an isolated test location and copy target/debug/vsf into its
# Contents/MacOS directory before launching. Keep both binaries together.
DYLD_LIBRARY_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build" \
  node tests/desktop/run.mjs --plugins \
  --binary "$PWD/test-results/plugin-native-20261018/VisualSubForgePlugins.app/Contents/MacOS/visualsubforge"
```

The normal picker build uses only `--features media-prototype` with its separate
identifier/configuration; it has no test server or supplied chooser queue. The
native lane's optional capture handshake is documented in the [runner guide](../tests/desktop/README.md#subtitle-plugins).
Helper process observation uses Unix `ps` or a prestarted Windows CIM observer.
The observer never terminates plugin helpers; UI cancellation must make the
production owner stop and reap the helper. A separate real-helper observation
test passes on Mac, Ubuntu ARM64 and Windows ARM64. Windows/Linux full plugin UI
acceptance remains pending as recorded below.

Earlier failures are retained: `desktop-bm9Oob` started a review while automatic
scene analysis was still changing context, so stale protection invalidated it.
The harness now waits for completed scene context and a settled paused cursor.
`desktop-cTi2cM` passed cancellation/error controls, then hit an incorrect singular
DOM selector for two review articles. The assertion now checks both rows. No
product guard, execution deadline or fixture content was relaxed. Native workflow
evidence alone does not establish desktop scale or historical/platform acceptance;
see the scale results below. Physical Windows/Linux GPU/audio and release readiness
remain separate gates.

## Subtitle-only VM workflow checkpoint — 2026-10-18

The explicit `--plugins-editor` mode runs the same eight modern/VSS ×
SRT/ASS/SSA/WebVTT workflows without media. It retains all review, source, history,
failed-save, exact-output, reopen, recovery and live-helper cancellation checks.
Windows paths are compared using the existing full canonical-path normalizer;
recovery selection uses the backend's authoritative source path.

The source archive combines base `615030d` with the four harness files listed in
`test-results/plugin-platform-20261018/desktop-source-manifest.json` (790 verified
files). Archive SHA256:
`c0c7cb21519572e822f1d799102ddd9631f174b8d57213023bdced46e0018174`.
Both guests pass `npm run build:desktop-test` and the one real-helper observer
test. Their next commands fail before entering the plugin cases:

```sh
# Windows ARM64
node tests/desktop/run.mjs --plugins-editor
# Ubuntu ARM64, GDK_BACKEND=x11
xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' dbus-run-session -- \
  node tests/desktop/run.mjs --plugins-editor
```

| Instrumented desktop | SHA256 |
| --- | --- |
| Ubuntu ARM64 | `781ed8733be7b348f6bb72851025301ee9d1018ed3977e49b6f5e54e22628284` |
| Windows ARM64 | `31c54250fd41d830f00a6b0b0a538b38ee9e9281087b440c15a8441f8dd6a5ab` |

Sibling CLI hashes are unchanged from the [automated VM record](plugin-host.md#vm-automated-validation--2026-10-18).

Both fail the existing `Problems squeezed out the cue list` assertion in
`qualityChecking`: the visible list must retain at least two 32px rows. Retained
screenshots show the crowded default-size workspace; the table allocation still
uses a fixed minimum despite wrapped platform-dependent control heights. The
next correction must preserve the layout requirement, then rerun both complete
lanes. No plugin UI, GPU/audio or installation pass is claimed for these runs.
Logs, manifests, receipts and screenshots are retained under
`plugin-platform-20261018/{linux,windows}-desktop-*`; Windows evidence was copied
back from the owned Downloads staging folder.

The original Mac native `--plugins` regression passes all eight cases, cancellation,
exception rollback, package revalidation and normal code0 shutdown in
`test-results/desktop-6YUUrg/`. It uses the unchanged native executable/CLI hashes
listed above and the same private runtime. Local JavaScript syntax, ESLint and
Prettier checks pass. Historical VSS-host comparison and stage8 remain open.

## Wrapped toolbar correction and complete VM editor acceptance — 2026-10-18

The shared workspace now measures transport, cue-operation and tool/following
bar heights instead of assuming a fixed allowance. The table keeps its column
header and two full cue rows; preview and editor minima still apply. The existing
ResizeObserver action commits rounded-up measurements on the next animation frame
and disconnects/cancels on unmount. These are transient layout measurements only;
document ownership, IPC, plugin limits and native resource ownership are unchanged.

A production-App regression naturally wraps controls at1100→820→1100px while
Problems and metrics are visible and following is suspended. It requires two
complete cue rows, a usable textarea and no overlap with toolbars/editor/footer.
Both Chromium and WebKit fail on the old implementation at820px, then pass after
the correction. The original failure traces are retained in
`test-results/plugin-platform-20261018/layout-before-browser/`.

The complete subtitle-only lanes now pass on both guests: eight modern/VSS ×
SRT/ASS/SSA/WebVTT cases each, all review rows, exact source/output/format state,
one Undo/Redo, cancelled and failed saves, reopen and durable crash recovery.
Live looping helper observation, UI cancellation/reaping, exception rollback and
package revalidation pass. Both applications exit normally with code0. Supplied
chooser queues and generated DOM events do not prove real OS-sheet or physical
input behavior; no media is loaded in these guest lanes.

| Run | Evidence directory | Desktop SHA256 | Observed cue-list height |
| --- | --- | --- | --- |
| Ubuntu ARM64/Xvfb/X11 | `linux-desktop-layout-results/desktop-OdOvOn` | `7cf8b0694a32a4646f176d0ba5009300e61a229385f0a7ef4b2fb123533d607a` |64px|
| Windows11 ARM64/WebView2 | `windows-desktop-layout-results/desktop-tNC3fd` | `a3d05536e427bc2b972de5eb455f906923d6fb6762d52fe0de7dc8396f7e5354` |64.5px|

Paths above are under `test-results/plugin-platform-20261018/`; sibling CLI hashes
remain those in the automated VM record. Both guests verify790 source-file hashes
from base779eab8 plus `src/App.svelte` and the browser regression. Archive SHA256:
`fc88263e06026cdf5e432ff7c23e9484c31bea87c5ebb55a4a394d469790a94a`.
The `*-desktop-layout-receipt.json` files retain exact build/run commands, tool
paths, durations and binary identities. Commands are the same as the preceding
checkpoint; no assertion, fixture, helper deadline or test timeout was relaxed.

A fresh Mac native build also passes all eight complete workflows and normal
shutdown in `test-results/desktop-vz2qP0/`, including acknowledged preview updates.
Its SHA256 is `d97e25c821cf4f0c134b137e53070cbcbf816f6cbf97923014b9753ae3233056`;
the sibling CLI remains `a08952ff324f5ca22258243c2a26d46d04f42e52442abeec7806177f0f9e3054`.
Build uses the same native configuration/runtime above, with an isolated
`CARGO_TARGET_DIR=test-results/plugin-layout-native-build/target`,
`CARGO_INCREMENTAL=0`, `CARGO_PROFILE_DEV_DEBUG=0` and `CARGO_BUILD_JOBS=4` to bound
rebuild storage. The unoptimized dev profile has no debug symbols. Full commands
and identity are in `layout-mac-native-build.log` and
`test-results/plugin-layout-native-build/identity.json`. The native run uses
`--plugins --binary` pointing to that target's bundled executable and the same
process-local private runtime.

Local `npm run build`, `npm run lint`, `npm run format:check`, `npm test` (44 tests),
`npm run test:browser` (60 cases), and `git diff --check` pass. The focused browser
command is `npm run test:browser -- --grep 'workflow: quality-checking'`; its
before/after logs and full-suite logs are retained with the VM evidence. No Rust
code or IPC contract changed, so the previously passing workspace suites were not
rerun for this layout change. The subsequent complete plugin10k regression
`desktop-jweQbK` passed nine workloads, then exceeded the unchanged1000ms helper
deadline during the fourth fix preview of timed-WebVTT/VSS. This failure is retained
in `layout-plugin-scale.log` and that run's report; the earlier complete pass below
does not establish current regression acceptance. The worker transport and VSS
newline fast paths are corrected and the complete Mac rerun passes, as recorded
below. Windows/Linux reruns of the corrected worker also pass.
Historical-host comparison remains pending because guest UI input is unresponsive.

## Plugin deadline correction — 2026-10-18

The retained `desktop-jweQbK` failure above triggered a measured correction;
no execution limit, workload, assertion or preparation budget changed. The helper
now retains the engine's serialized result as validated `serde_json::RawValue`,
avoiding an intermediate Rust object tree and its reserialization. The parent
still parses the entire reply into `Value` under its existing depth/byte/deadline
bounds, and Rust independently validates every proposed edit. No JS value leaves
the helper. Only the `raw_value` feature of already-locked serde_json is enabled;
there is no dependency version change. VSS text getters/setters avoid newline
regex work when no newline conversion is needed. Unicode, literal ASS escapes,
CRLF/LF normalization, read-your-writes and bare-CR refusal remain tested.

Fifteen real-helper API tests and eleven worker tests pass; one separately
acquired historical-script test remains ignored in that command. New transport
coverage checks JSON escaping/Unicode/nested values and rejection of excessive
nesting by the parent. Twenty diagnostic runs using the actual timed-WebVTT10k
input and current adapter preserve all 10,000 expected changes each. Same-profile
control p95 is 655.314 ms; corrected p95 is 476.105 ms (maximum 705.895 ms). This helper
diagnostic retains the 1000 ms engine limit but does not run the parent watchdog;
it is not desktop acceptance. Raw JSON alone measured p95 587.717 ms. All requests,
binary hashes, failed probes and measurements remain in
`test-results/plugin-platform-20261018/`.

Fresh native workflows pass all eight API/format combinations in
`test-results/desktop-NeysT7/`. The complete scale rerun passes in
`test-results/desktop-mpaa7v/`: ten combinations, 4000 full review pages, 50 cycles,
exact history/save/reopen/recovery, cancellation/stale refusal, and normal code0
shutdown. Maximum interactions and complete asynchronous preparations are:

| Fixture | Modern interaction / preparation ms | VSS interaction / preparation ms |
| --- | ---: | ---: |
| Dense tagged SRT | 689 / 964 | 678 / 1055 |
| ASS | 362 / 1001 | 357 / 1012 |
| SSA | 319 / 1001 | 317 / 1004 |
| Styled WebVTT | 345 / 1203 | 357 / 1418 |
| Timed WebVTT | 323 / 1063 | 329 / 1145 |

The unchanged interaction/preparation budgets are 1000/10000 ms; helper limit is
still 1000 ms. The 4609 RSS samples peak at 340,230,144 bytes for app plus direct helper,
excluding WebKit; this is descriptive and does not replace the separate pure/API/
CLI memory gates. Complete records and compact results are in
`deadline-scale-summary.json`; native executable and sibling CLI SHA256s are
`01ab7fb0777c7d90a517779de97d1b13f8cced6109e6b5b36050e1cb3ffd3089` and
`7fd26b50249333f84bded8953881a335d18ea9a285d5edeef312246777d21b4b`.

Build uses the same isolated dev target/profile, native features/configuration and
private runtime as the layout increment above. Run `--plugins` and
`--plugin-performance` against that rebuilt bundle after copying its matching
`target/debug/vsf` alongside the app executable. Logs are
`deadline-mac-native-{build,workflow,scale}.log`; `deadline-native-identity.json`
pins source patch and binaries. Focused command:

```sh
CARGO_TARGET_DIR="$PWD/test-results/plugin-layout-native-build/target" \
  CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0 CARGO_BUILD_JOBS=4 \
  cargo test --locked -p vsf-plugin-host --test worker --test subtitles -- --test-threads=1
```

The full local suite passes 503 Rust tests/32 ignored, strict Clippy, Rustfmt,
Prettier, ESLint,44 frontend tests, strict frontend build, generated IPC and the
default desktop build. Eleven zero-test harnesses are excluded. The separately
hash-verified archived overlap checker passes again, including all three supported
integer-safe fix modes and Undo. Exact commands/results are in
`deadline-local-checks.json`, its numbered logs and `deadline-legacy-rule.log`.
No browser component changed in this correction; the60-case layout regression
baseline remains separate evidence, not a claimed rerun.

Ubuntu ARM64 passes505 Rust tests/33 ignored; Windows ARM64 passes493/32 ignored.
Both pass strict Clippy, the strict frontend/instrumented desktop/CLI builds and
all eight subtitle-only plugin workflows, including live-helper cancellation/
reaping, rollback, exact history/save/reopen/recovery and normal code0 shutdown.
Eleven zero-test harnesses per guest are excluded. Both verify all790 source-file
hashes before execution: base564f897 plus the recorded correction, archive SHA256
`b40b353b6dd627a05cc50c26ce95d5c4ce76f11919540b313e49dd42dce4adf4`.
Guest commands are:

```sh
cargo test --locked --workspace -- --test-threads=1
cargo clippy --locked --workspace --all-targets -- -D warnings
npm run build:desktop-test
# Windows:
node tests/desktop/run.mjs --plugins-editor
# Ubuntu, GDK_BACKEND=x11:
xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' dbus-run-session -- node tests/desktop/run.mjs --plugins-editor
```

| Guest | Workflow evidence | Desktop SHA256 | CLI SHA256 |
| --- | --- | --- | --- |
| Ubuntu ARM64 | `linux-deadline-results/desktop-thcja5` | `7c0c8615b812094ab318761b3f697db85b067ed010d1f4a8663c15f7ce8a7cd4` | `e8604b6bd4628e2f401cbbbff58d736c85fdfc8321a55857295f57fa86f6544d` |
| Windows ARM64 | `windows-deadline-results/desktop-j3Is7t` | `22138c684f970a036e378c37de48dd06ec673f8854b25949274817839251c0fa` | `7f5b7b0b4408aa85c6bb1bf983ea00c49298f367ce12556e8c98997f383b5463` |

Paths are relative to `test-results/plugin-platform-20261018/`; each guest's
`*-deadline-receipt.json` and validation log record exact tools, commands and
durations. A Parallels Window-menu selection corrects the mismatched VM menu bar,
but guest clicks/keys still produce no observed response to the restart reminder;
the dedicated VM app binding times out and its toolbar action fails. No historical
report or fixed-file comparison is claimed. Historical-host comparison and
physical-platform acceptance remain open; no OS update or restart was performed.

## Complete desktop10k workflows — 2026-10-18

The full `--plugin-performance` lane passes both APIs on the five hash-pinned
plugin API/CLI fixtures: dense tagged SRT, ASS, SSA, styled WebVTT and timed WebVTT.
Every combination visits all200 finding pages and200 change pages, checking each
cue identity, raw before/after text and timing. Five complete checker/fix/accept/
Undo/Redo/save cycles verify the full read-only snapshot, every accepted cue and
format property, exact output bytes, failed-save preservation and unchanged source.
Non-WebVTT fixes combine text edits with a10ms shift; WebVTT fixes preserve embedded
absolute timestamps. Full reopen, cancellation/stale rejection and durable crash
recovery pass. Recovered state requires Save As and has no restored Undo history.
The run ends with normal code0 shutdown. No media is loaded in this scale lane.

Budgets were recorded before measurement: all ordinary measured interactions and
start feedback below1000ms; complete asynchronous check/fix preparation below10s.
The helper's1000ms deadline, pure/API/CLI500ms p95/192MiB gates, fixtures and cycle
counts are unchanged. Results are maxima, not p95 values:

| Fixture | Modern interaction / preparation ms | VSS interaction / preparation ms |
| --- | ---: | ---: |
| Dense tagged SRT | 708 / 1034 | 707 / 1026 |
| ASS | 371 / 985 | 419 / 1304 |
| SSA | 379 / 984 | 374 / 1159 |
| Styled WebVTT | 413 / 1410 | 418 / 1554 |
| Timed WebVTT | 386 / 1079 | 384 / 1422 |

Across4000 review pages and50 ordinary cycles, the largest interaction is708ms
and largest complete preparation1554ms. Unix `ps` sampling records4955 samples,
699 observing a direct helper, and never observes multiple admitted helpers.
Peak combined app/direct-helper RSS is350,912,512 bytes (334.65625MiB). This is a
descriptive desktop measurement including accepted state/history and excludes
WebKit/native subprocesses; it is not the separate pure/API/CLI memory budget or
a hard memory cap. Sampling may miss transient peaks.

Reproduce with the same pinned tools, isolated app/CLI hashes and private runtime
as the native workflow above, after generating the established fixtures:

```sh
python3 scripts/ass-fixtures.py
python3 scripts/webvtt-fixtures.py
DYLD_LIBRARY_PATH="$PWD/tests/fixtures/generated/audio-integration-master-v1/build" \
  node tests/desktop/run.mjs --plugin-performance \
  --binary "$PWD/test-results/plugin-native-20261018/VisualSubForgePlugins.app/Contents/MacOS/visualsubforge"
node --check tests/desktop/plugin-performance.mjs
npm run format:check
npm run lint
git diff --check
```

The final complete pass is `test-results/desktop-Eo4kNB/plugin-performance.json`,
with normal shutdown in its `receipt.json`; the log and compact summary are
`test-results/plugin-native-20261018/scale-final.log` and `scale-final-summary.json`.
All individual timings, per-phase RSS, source/output/recovery hashes and checkpoint
sizes remain in the full report. Node syntax, Prettier, ESLint and diff checks pass.
These changes affect only tests/docs; the501 Rust/44 frontend/60 browser baseline
from the controls increment remains separate evidence rather than a claimed rerun.

The first full attempt, `desktop-ZXnKqr`, passed eight combinations but failed its
timed-WebVTT expected-byte assertion. That fixture deliberately mixesCR/LF/CRLF;
the initial independent oracle assumed one newline style. Removing only the10000
appended markers from the actual saved file restores the source byte-for-byte,
including every mixed separator. `scale-first-oracle-diagnosis.json` records that
proof. The corrected oracle retains each separator and requires exactly10000
payload changes; the final run repeats all ten combinations. No product code,
execution limit or input was changed to pass. Historical-host and available
Windows/Linux checks still keep stage7 and ADR0008 open.

## Historical status receipt: Plugin desktop VM workflows pass (2026-10-18)

Relocated from the status page. This receipt retains the scope and pending
work at that checkpoint; subsequent evidence and the [current status](status.md)
supersede its staging statements. Moving it adds no validation claim.

**Plugin desktop VM workflows pass (2026-10-18):** measured wrapped toolbar heights
fix the cue-list squeeze found in both guests. Ubuntu and Windows ARM64 now pass
all eight format/API cases, exact review/history/save/reopen/recovery, live-helper
cancellation/reaping and normal shutdown. A fresh Mac native run also passes all
eight cases. Both browsers reproduce the old layout failure and pass the new
regression; all60 browser cases and44 frontend tests pass. A subsequent full
plugin10k regression exposed a helper deadline in the final timed-WebVTT/VSS
workload. Validated JSON forwarding and conditional newline conversion correct
that failure: all ten complete workloads now pass with unchanged limits,
maximum interaction689ms and preparation1418ms. The correction passes503 Mac,
505 Ubuntu and493 Windows Rust tests, strict checks and fresh eight-case desktop
workflows on all three systems. Historical-host comparison remains pending. Exact commands, identities,
retained failures and scope are in the [desktop record](plugin-desktop.md#wrapped-toolbar-correction-and-complete-vm-editor-acceptance--2026-10-18).
