# Settings and shortcuts

Settings has a searchable sidebar: Editing, Timing and snapping, Quality profile,
Spelling and language, Video and scene changes, Shortcuts, Appearance and Advanced.
Counting units and speed calculation live in Advanced. Built-in profiles are
read-only; Quality, Language and Advanced offer **Customize a copy**. Custom
profiles remain editable after reopening Settings and retain their identity.
Plugins are available from Review → Subtitle Plugins.

Choose, import or export a profile and review its coverage in **Quality profile**.
To change just the dictionary, open **Spelling and language**. Check the profile
name and choose **Customize a copy** if the profile is built in. Changing the
dictionary preserves timing, speed and line limits. Personal words stay in your
own settings and are excluded from profile exports.

**Manage quality profile** clears the sidebar search and focuses the profile
selector. It keeps pending edits in the current scope, including when you
[edit project rules](subtitle-quality.md#profiles-and-coverage).

From VSF 0.4.0, **Advanced → Text counting** offers **Visible text**
for styled scripts. Keep **Source (VSS)** for historical results. The
[episode tools](episode-release.md) use local keys while their controls have
focus. Use the command palette or shortcut settings to find Export Variants,
Place Subtitle, Motion and Clip, Time Lyrics and Import ASS Sequence.
The cue editor’s Tools menu supports arrow keys and first-letter navigation.
Press Enter or Space to launch an action or Escape to return to Tools.

In Place, use 1–9 like a number pad outside input fields. For example, 7
selects top left. Change each key under **Anchor shortcuts**. Selecting
a key already in use swaps the two assignments. The keys are saved on this
device. Use arrows to nudge the point, Shift with an arrow for a grid step,
and Escape to cancel. In Time lyrics press T during playback outside text fields.

Editing includes **Zoom waveform to the selected cue**, enabled by default.
Double-clicking a list row frames the cue. With zoom enabled the view spans
1.2 times the greater of ten seconds and the cue duration, limited by the media
duration. A waveform cue double-click preserves zoom. Follow Playhead pages
when playback exits the current view. Panning suspends it until playback starts
or Jump is chosen. Wheel pans, Ctrl+wheel or Cmd+wheel zooms about the pointer,
and Shift+wheel adjusts amplitude. Temporary suspension is never saved.

View → Zoom In, Zoom Out and Fit Waveform use Cmd/Ctrl+=, Cmd/Ctrl+− and
Cmd/Ctrl+0. Cmd/Ctrl+Shift+= (the + key) also zooms in. These control the
waveform, not WebView scale. Older bundled presets receive unassigned zoom
bindings when conflict-free; custom bindings are preserved.

Valid changes save after a short pause without closing Settings. The footer shows
confirmation and **Undo settings change**, which restores only the sections and dictionary entries changed by your last save.
Edits made in another app instance to other sections are preserved. Close finishes a valid pending
change. Invalid values remain in their fields, including across page navigation,
with a reason; **Close without saving draft** discards only unaccepted values.
Imports use this same validation path. Export writes the current draft explicitly.

A failed or missing reply does not trigger automatic retries. **Check saved
settings** reads Rust's current policy and saved preferences, keeping the draft.
If the first write succeeded, it is recognized without a duplicate write.
If two instances edit the same section differently, the whole save stops and
names the conflicting sections. The shortcuts table is one section, and quality
and timing form another. Personal word additions and removals combine per
language. Review retained edits and choose **Retry save** to apply them. Undo
uses the same conflict check. A newer policy epoch cannot
be overwritten by a stale dialog. Quality-rule counts represent distinct cues in
the accepted report, including related cues, and are unavailable while checking
or stale. They do not count findings or unsaved cue text.

## Playback and auditions

**Play**, **Pause** and **Resume** share the first transport button. Pause, then
click elsewhere on the waveform. **Paused** shows where Resume will continue.
**Cursor** shows the edit point. **Stop** ends the run and retains the cursor.

The second button always starts a new run. The Playback menu calls it **Play
Range or Play from Cursor**. The button names its current source.

| Button | What you'll hear |
| --- | --- |
| **Play from cursor** | From the edit cursor to the end of the media when no range is selected |
| **Play range** | The free interval marked by dragging on the waveform |
| **Play cue** | The interval bound to a cue by double-clicking it |

**Play** uses that same source when stopped. **Loop range** repeats the selected
interval. Without a selection, **Loop to end** repeats from the edit cursor to
the end of the media. **Clear loop** releases the loop. The Playback menu's
Loop command and its shortcut restart the loop.

**First 500 ms** and **Last 500 ms** play the corresponding edge of a free
range or bound cue, or the whole interval if shorter. **Replay 2 s** starts
two seconds before the playhead (zero at the earliest) and continues playing.
Starting playback resumes paging when the project's Follow Playhead option is on.

A point click places the edit cursor. When stopped it previews the frame containing the final edit position after snapping.
During a running or paused run it preserves the playback position. A primary
point click keeps an active interval loop’s range and clears the editing range otherwise. A secondary click retains the range and
captures the clicked millisecond for menu actions. A replacement range retargets
selection-based playback. Inside the new interval playback continues; outside it
a one-shot ends and a loop moves to its new start. A cursor-to-EOF run keeps
its original bounds.

Frame stepping uses the displayed timestamp on a player with frame-preview support and a video stream. Audio-only media and other players use the changed, settled play position. A slow decode can still move the edit cursor when the frame arrives. The cursor stays in place after 400 ms of paused, non-seeking status without a result, or after five seconds if the player never settles.

Previous Frame and
Next Frame are available in the Playback menu. With Current VSF bindings, comma
steps back one frame and period steps forward when the list or waveform has
focus. They follow the character your keyboard layout produces, including when
it needs Shift. In text fields, comma and period type normally. In the Single-key
editing preset, Left and Right step frames with the cue list or waveform focused.

## Shortcut presets

**Copy Cues** and **Paste Cues** use the reserved platform Copy and Paste shortcuts when the cue list or waveform has focus. Text fields retain their native shortcuts. On Linux, Edit → Cut, Copy, Paste and Select All use WebKit’s editing commands. Their menu items have no accelerators, so keyboard shortcuts reach the focused webview directly. **Paste Cues at Cursor** starts unassigned in every preset and can be bound in Settings → Shortcuts.

**Cue → Merge as Dialog** acts on two adjacent selected cues. It starts with no
shortcut. Assign one under Settings → Shortcuts.

**Cue → Shift / Align Cues…** uses Cmd/Ctrl+D in all three bundled presets.
**Delete Cue** uses Cmd/Ctrl+Shift+D in Current VSF bindings. Older Current and
Single-key editing presets gain Shift's chord when its saved slot still has
the shipped empty value and the chord is free on both platforms. Settings marks
a cleared or reassigned binding as Custom and preserves it across restarts.

Existing settings migrate to **Current VSF bindings**. Replace uses
Cmd/Ctrl+Shift+F, resolving its former macOS collision with Merge with Previous.

**Single-key editing** is opt-in. With the list or waveform focused, N creates,
S splits, M/Shift+M merges next/previous, Backspace deletes, Space plays, and
brackets set start/end at the playhead. In cue text, ordinary keys type, Tab plays
and Shift+Tab replays from two seconds earlier. Escape commits the cue and returns to the waveform.
Other fields keep Tab navigation; other buttons keep Enter/Space activation.
Modified variants remain available. Edge edits commit through Rust and reject
nonpositive intervals; source-format precision controls rounding.

A newly selected **VisualSubSync classic** preset assigns F1 to Play Range or Play from Cursor
and F2 to Loop. Previously saved F1 assignments retain their action. Other classic bindings include
Cmd/Ctrl+O open project, Cmd/Ctrl+D shift and Cmd/Ctrl+Y redo. Other VSF bindings
remain. This is not complete legacy emulation; F4 remains issue navigation.

Search an action and type a chord or use **Record**. Empty removes a binding.
Everywhere and its alternate overlap all focus modes; list/waveform and cue-text
bindings may share a key. Conflicts prevent saving. Escape, text formatting and
OS-reserved keys retain their owners. Ctrl+Alt character bindings are rejected to
preserve AltGr typing; composition is never dispatched as a command.

Older saved shortcuts with Shift before a comma or period load without that
Shift. From VSF 0.4.0, conflicting assignments are
disabled at startup. [Settings review](#settings-review) identifies the affected
actions. Reassign them in **Settings → Shortcuts**. Reserved keys keep their
required actions.

Native menus display the primary Everywhere binding. Scoped and alternate
bindings are handled by the webview. A primary shortcut that also navigates text
appears in parentheses in its menu item and runs through the focused view.
On macOS, Option+Left/Right seeks from the cue list or waveform. In text fields it
moves by word, and adding Shift selects by word. Command+arrows and their Shift
variants also stay with text fields. On Windows and Linux, text fields keep
Ctrl+arrows and Home/End, including Shift selections. In all three macOS presets,
Option+Up/Down moves to a paragraph boundary in any text field. Use
Command+Option+Up/Down to edit the previous or next cue from cue text, or
Option+Up/Down from the list or waveform. On Windows and Linux, Alt+Up/Down
changes cues from all three places. Existing custom bindings are preserved. On
macOS, a custom Alt+Up or Alt+Down binding yields to paragraph navigation while
editing. Confirmed changes update menus, command
help and tooltips. Rust validates persistence and native publication together,
restoring previous accelerators on failure. A failed restoration is reported
explicitly and requires restarting the app.

Before adopting Single-key editing, exercise ordinary typing/IME/AltGr, Tab and
Shift+Tab in cue text versus other controls, N/S/M/Backspace in list and waveform,
Escape focus return, bracket edge edits and Undo. Test a rebind, a conflict,
restart persistence and both menu and keyboard invocation on your platform.

## Testing a beta

Quit VSF and back up your projects and `settings-v1.json` before installing.
Look in the application configuration folder for your account.

- Windows — `%APPDATA%\com.golgeek.visualsubforge`
- macOS — `~/Library/Application Support/com.golgeek.visualsubforge`
- Linux — `$XDG_CONFIG_HOME/com.golgeek.visualsubforge`, usually `~/.config/com.golgeek.visualsubforge`

The packaged 0.4.0 beta starts with your stable preferences, or defaults if
you have never saved any. Its first save creates `settings-v1-0.4.0-beta.json`
and a starting snapshot named `settings-v1-0.4.0-beta.base.json`. Keep both
files. Later 0.4.0 betas share them. Reinstalling 0.3.1 uses the original
`settings-v1.json`. Recent files and plugin choices remain shared. Work on
copies of your files.

When you install stable 0.4.0 or skip ahead to a later stable release, VSF
considers the newest eligible beta once. For example, your new beta shortcuts
and a theme you changed in 0.3.1 can both carry over. If either version has
automatic update checks turned off, they stay off.

You can also skip a stable release. For example, the first time you open
a 0.4.1 beta after testing a 0.4.0 beta, VSF combines your stable changes
with the latest eligible beta settings. It saves the result and a snapshot
of your stable settings in a new pair of files. Both earlier profiles stay
unchanged. Later 0.4.1 betas use that pair. If you already imported the
earlier beta into stable, VSF starts from stable without repeating the import.
When the new beta needs a decision, resolve it before saving preferences.
You can still work on subtitles.

If both versions changed the same setting differently, choose **Review
settings**. Compare the saved values, choose **Keep stable** or **Use beta**
for each conflict, then choose **Apply choices** and restart VSF. Layout,
shortcuts, review display and the combined quality and timing policy each
use a group choice. A missing shortcut and an unassigned one count as the
same setting. If VSF saved a different personal layout, any panel moves
before restart are temporary. Project layouts stay independent.
Dismiss the notice to decide later. VSF waits to apply
the migration and pauses automatic update checks while a decision is pending.
If either file changes before confirmation, restart and review again.

Development builds still use the stable file. VSF 0.3.1 can reject newer
review preferences and shortcut actions even with the language set to
**Automatic**. If it reports invalid settings, quit all instances, move the
incompatible file aside and restore your 0.3.1 backup as `settings-v1.json`.
Without a backup, keep the newer file somewhere safe and reopen 0.3.1 with
defaults.

## Settings review

**Available from VSF 0.4.0.** A startup notice offers
**Review settings** if a saved value is unusable. Dismissing it leaves the
report available in **Settings → Settings review**. This page appears only
when there is something to review. It lists the affected settings and keys
from startup. Fix them on the corresponding Settings page and restart to
refresh the list.

VSF uses defaults for missing values and invalid settings or groups. It
keeps valid preferences, skips unfamiliar fields and retains unknown shortcut
actions when saving. The first save that repairs invalid settings keeps a
`.bak` copy in the configuration folder. New edits still have to pass validation.

If the entire file is damaged or from an unsupported version, VSF starts
with defaults. Ordinary saves cannot replace the original. Quit and restore a
known good file, or confirm **Back up and reset** in Settings review and
restart. If VSF cannot access the files or create a backup, check permissions
and available space before trying again. To restore a backup manually, quit
all instances, keep a copy of the current file, and copy the matching backup
to the original settings filename.

## Appearance

### Interface language

From VSF 0.4.0, the desktop editor includes English and French for offline
use. VSF 0.3.1 predates this setting.

1. Open **Settings → Appearance → Interface language**.
2. Choose **English**, **Français** or **Automatic**.
3. Wait for **Settings saved**, then quit and reopen VisualSubForge.

To switch back from French, open **Paramètres → Apparence → Langue de
l’interface**. Choose **English** or **Automatique**, wait for **Paramètres
enregistrés** and restart the app.

**Automatic** follows your system’s preferred languages in order. A regional
preference such as Canadian French can use the French translation. If no
language matches, VSF uses English. English also fills in missing messages.
VSF translates its menu titles. File dialog controls follow the operating system.
Plugins can supply their own wording. Settings translates the suggested
name and publisher for a local copy of a built-in quality profile. Names
you enter stay as typed. Changing the interface language leaves saved
profiles and their exports unchanged. Exported HTML comparison reports
use English headings regardless of your interface language.

The setting leaves subtitle text, timecodes, spelling dictionaries and
translation references unchanged. Displayed dates use the interface language’s
conventions for your system region when available. For example, French
in Canada shows **20 déc. 2026, 14 h 05**.

### Theme and control spacing

Settings → Appearance selects System, Dark or Light and comfortable or compact
control spacing. Changes use the same confirmed-save and Undo flow as other
settings. System follows the operating system without rewriting the preference
on each color-scheme change. Dark and compact remain the migration defaults.
Control density does not change the row density saved for each layout preset;
choose that separately in Columns. The page body remains transparent for native
video in both themes.

On Linux, **Custom title bar (after restart)** opts into in-app minimize,
maximize/restore and Close buttons. Native decorations remain the default; restart
after enabling or disabling the option. Close still protects unsaved work. macOS
uses inset native traffic lights and a draggable filename area; Windows keeps
native captions and snap behavior. Windows/Linux also provide grouped menus in
the top bar. The filename area supports drag and double-click maximize/restore
when an overlay or custom bar is active.

## Menus and panels

Review → Fix All Timing… filters Issues & Fixes to timing rules. Fix gaps and overlaps…, Fix reading speed… and Snap to shot changes… open its single-family presets.

Cue and Review group their editing and checking operations. Review → Issues & Fixes
(Cmd/Ctrl+1), Statistics (Cmd/Ctrl+2), and View → Translation Reference
(Cmd/Ctrl+3) open docks in the current layout. Closing Translation restores the
Review tab it temporarily replaced. Issue overflow, the title-bar issue count,
and F4 also reveal Issues & Fixes without selecting a different preset. The toolbar and
Recent work count individual findings as issues; affected-cue counts are labelled
separately. The selected-cue strip groups speed findings into chips but exposes
all metric explanations, including line length, through All explanations.

View → Layout contains all five presets, Arrange Panels and Reset Pane Sizes.
Unresized presets inherit the current preview height; explicitly resized presets
retain their saved height. Presets have no number shortcuts because 1–3 belong
to the review/translation panels. Existing custom bindings remain unchanged;
select a bundled preset in Settings to adopt its current defaults.

Edit → Command Palette and Help → Keyboard Shortcuts replace the title-bar
launchers. macOS registers Help for system menu search. Windows/Linux menus use
the same registry and checked-state projection. View's Theme and Density choices
use the same confirmed preference save path as Settings. Unsupported operations,
including WebVTT conversion, are not offered as working menu actions.

## Command palette

Open **Edit → Command Palette** with Cmd/Ctrl+K. Exact command names and
aliases come first, followed by partial command matches and up to 50 cues in
file order. Use ↑ and ↓ to choose a row, then press Enter or click the row.
If the top result is unavailable, the palette explains why and waits for you
to choose another result. Clear the search to browse commands by menu.

| Type | Result |
| --- | --- |
| `issues` | **Issues & Fixes** comes first even if the word also appears in dialogue |
| `text: issues` | Only cues containing “issues” |
| `#12` | Cue 12 in file order |
| `delay` | **Shift / Align Cues…** moves cues by a fixed offset |
| `sync` | **Resynchronize Subtitles…** matches scenes between two videos |
| `translate` | **Translation Reference** opens the read-only reference panel |

## Version updates

Development builds skip network checks. **Check for Updates…** explains that
updates apply to releases only.

On first launch you can enable automatic checks, decline them, or choose
**Ask next launch**. Change the choice under **Settings → Advanced → Version
updates**. Automatic checks run a few seconds after startup, at most once in 24
hours. **Help → Check for Updates…** and the Command Palette work with either
setting. GitHub receives your IP address and the VSF version. VSF sends no file,
project, machine identifier or credentials. A newer release offers **View
release**, which opens the default browser. **Not now** dismisses that version
until a manual check or a newer version.

For packaged-build diagnostics, `VSF_UPDATE_DIAGNOSTICS=1` prints a single
stderr line when a live request starts. `VSF_UPDATE_TEST_FIXTURE` selects a
local JSON release list and `VSF_UPDATE_TEST_VERSION` overrides the comparison
version only when that local fixture is set. Neither setting accepts a server address. The ordinary
request always targets the public GitHub release list.

## VSS action shortcuts

In **Subtitle Plugins**, enable a trusted general script and choose **Run checker**
for that script. Repeat in each window and after changing a package. Find an
action by caption or plugin name in **Settings → Shortcuts**. The source number
matches the checker list. A suggested key is only a hint. Choose **Use** for
a supported suggestion or type an available binding such as `F8`. Clear the
field to remove it. Bindings belong to the plugin, outside the VSF preset and
settings Undo. Manifest bindings last for this window.

Shortcuts work in the cue list, cue text and waveform. Use F2–F9 with optional
Shift, or an available CmdOrCtrl+Shift+letter chord. A conflicting preset takes
priority. Duplicate plugin bindings stay inactive until you resolve the conflict.
The command palette also works without a binding. Press Escape to cancel a
preview. **Apply all changes** accepts the whole preview in one Undo step.
