# Current implementation status

This page lists the subtitle editing workflows and platforms VisualSubForge
covers, along with the remaining checks for each.
Exact commands, source/runtime identities, results and unavailable checks belong
in each PR description. [The test guide](../tests/desktop/README.md) explains how
to reproduce suites and what their results can establish.

The [release checklist](releases.md#cutting-a-release)
covers package verification and outstanding desktop acceptance.

[Issues & Fixes](subtitle-quality.md#desktop-checking) prepares timing, text
and opted-in checker proposals across the file. Explicit Apply commits
one checked batch. Spelling choices, unresolved conflicts and writes outside
the chosen scope stay out of automatic corrections. The detailed timing
review and manual plugin tools remain available. Physical lyric playback,
display scaling and external player comparisons still need separate platform
acceptance. See the [station guide](../tests/desktop/README.md#native-station-playback).

Cue-list columns, widths and 24/32 px density save per layout preset. Issues and
Text stay visible; text/file-number and Issues filters preserve original cue
indices. Metrics come from Rust's checker, and ASS/SSA also expose Style/Actor.
The cue list’s context menu follows the selection. Group delete and contiguous
merges use one history entry. Two adjacent cues can merge as speaker dialogue.
For a single cue, **Split in half** rounds the midpoint to the format’s time step
and keeps the full text in both halves. Use **Split at Playhead** for a chosen
boundary, or choose **Split at Cursor** where you right-clicked the waveform.
See [cue editing](cue-editor.md).

Manual list scrolling pauses following; row clicks retain it and Jump resumes.
Waveform follow pages on viewport exit and waits during pointer gestures. A single waveform click places the edit cursor and preserves an active interval loop’s bounds. The pressed Loop button releases the loop. Double-clicking a cue body marks its interval, and double-clicking a row also frames it. Double-clicking the waveform end edge fits the cue end toward RS 20, subject to timing constraints and scene evidence. List following preserves disjoint batches and focused drafts.
During playback the waveform reuses its cue layer and redraws the playhead at
most once per animation frame. Cue-edge drags and keyboard adjustments display
preview duration, reading rates and spacing. The scene scan uses separate worker limits to
publish provisional cuts and leave CPU time for playback during full decoding.
Full combines whole-picture and local color-layout changes with the verified
H.264 cuts. Previously saved visual scans stay usable until an explicit rescan.
The waveform menu can suppress false detections.
See [waveform drawing](../ARCHITECTURE.md#timeline-visual-projections) and
[scene detection](scene-quality.md).

The empty cue list previews [first cue timing](cue-editor.md#create-the-first-cue) and offers the [track chooser](subtitle-extraction.md#desktop-workflow) for embedded subtitles.
[Cue editing](cue-editor.md) commits on pause, ordinary blur or Escape with Rust-owned
text history grouping. **Discard draft** restores the last confirmed cue.
The fixed-height issue strip explains the selected finding. The editor and
Issues show the prepared cue’s text corrections, timing changes and remaining
issue count before applying the plan in one Undo step.
The interaction defaults still require owner trial. Nominal frame nudges do not
establish variable-rate frame-boundary accuracy.

The [transport bar](settings-shortcuts.md#playback-and-auditions) shows the
playback and edit positions, names the restart source and offers looping,
500 ms edge auditions and two-second replay. The Playback menu includes frame stepping. On macOS, ⌘⌥↑/↓ jumps to the previous or next cue from cue
text. ⌥↑/↓ retains paragraph navigation in text fields and jumps cues from the
list or waveform. **Single-key editing** is an opt-in preset. See
[Settings and shortcuts](settings-shortcuts.md#shortcut-presets).

Issues shows the findings and affected cue counts and opens a timing review in place.
The active review owns the timing ghosts and checked proposal units. Back returns
to the finding list. The Review panel also provides Statistics and Changes.
The Cue menu, cue-list context menu and Commands open the [Shift dialog](batch-timing.md#shift--align-cues). It shows the scope count and starts the first valid preview
immediately. Subsequent input changes wait briefly for typing to settle.
Review menu actions and issue entry points reveal the dock in the current layout;
Translation restores a displaced Review dock when closed. Layout presets inherit
the current preview height until explicitly resized. Windows and Linux native
geometry and input still require platform trials.
Live proposals stay read-only until Apply; Rust validates checked subsets and
commits one Undo step. Visible ghost/list projections are bounded to 200 cue IDs;
complete plans remain in Rust.

## Feature and platform matrix

| Area | Implemented scope | Remaining limits |
| --- | --- | --- |
| Desktop cue clipboard | [Whole-cue copy and paste](cue-editor.md#copy-and-paste-whole-cues) supports copying selected SRT or ASS/SSA dialogue as SRT, chronological paste from SRT or ASS/SSA text into SRT, and group placement at a cursor. | Keyboard placement uses the edit cursor and pointer menus retain the clicked millisecond. macOS, Windows and Linux. Linux requires Wayland data-control or an accessible X11/XWayland clipboard. |
| SRT combine | [Headless combine](cue-editor.md#combine-srt-files-in-the-cli) merges named SRT files or a blank-line-separated stdin stream into a new chronological SRT. | Keeps absolute times and exact ties in input order. |
| [Rich editing and release](episode-release.md) (development) | Selection formatting, placement, timing groups, visible counts, font checks, ASS sequences, motion, lyrics and reviewed variants. Original fixtures exercise legacy input, Undo, round trips and strict exports. | Browser previews use sample data. FFmpeg 7.1.5 decoder and libass frame checks cover specific files. Native picture, device playback, external editors and packaged high-DPI behavior still need separate verification. |
| Subtitle formats | SRT, [ASS/SSA](ass-ssa-documents.md) and [WebVTT](webvtt.md), cue/history operations and same-format source preservation. [Tag policy](subtitle-tags.md) covers fansub SRT. | ASS/SSA uses 10 ms ticks; SRT/WebVTT use milliseconds. WebVTT CSS/region/ruby/font preview limits remain; no WebVTT conversion or settings-authoring UI. Native preview has a separate 4 MiB cap. |
| Styles, fonts and conversion | Reviewed [ASS/SSA style/font authoring](style-authoring.md), [font diagnostics](preview-fonts.md) and all six [SRT/ASS/SSA conversion directions](format-conversion.md). | Unsupported attachments stay read-only; unsafe references/effects are refused. Conversion publishes a separate file after loss review. Font rendering depends on the runtime. |
| [Line color](text-editing.md#color-one-line) | Apply one of seven colors to a whole logical line in ASS/SSA, extended SRT or an imported STL working copy. Undo the color separately from typing. | Plain SRT requires opt-in. Some players display the tags literally. No WebVTT control. |
| [EBU STL exchange](format-conversion.md#ebu-stl-25-fps) (development) | Desktop Open creates a detached text copy. Export SRT, ASS or SSA to a new STL25.01 file after review. The desktop checks the proposed bytes and can save a JSON report. | 25 fps, level 1 teletext, Latin CCT 00, one block per cue. No in-place binary edits. Failed or incomplete delivery checks prevent export. |
| [Command-line conversion](format-conversion.md#command-line) | `vsf export` previews conversions from SRT, ASS or SSA to another text format or 25 fps STL. Losses require the matching review ID. | New files only. No binary input or project settings. Run the delivery check separately. |
| [Binary STL checks](stl-check.md) | `vsf check` inspects 25 and 30 fps files without changing them. Optional JSON profiles add delivery rules and can require the last useful picture. | An incomplete result is not a pass. Inspecting a 30 fps file does not enable 30 fps import or export. |
| [Teletext preview and placement](format-conversion.md#desktop-delivery-settings) | Preview the proposed rows on a 40 × 23 grid. Move a cue on a paused picture with the pointer or arrow keys. Placement has its own Undo. | Static SRT positions are approximate. Control codes consume cells. Review again after edits. The preview simulates the layout, not a broadcast receiver. |
| [STL workspace](projects.md#stl-workspace) | A version 12 project retains header fields, the delivery profile, last useful picture, placement exceptions and an optional link to the original master. | Save the whole project. Keep the working text and linked master together and unchanged between saves and reopening. The project embeds neither file. |
| [Offline templates](studio-profiles.md) | Choose an editing profile independently of the STL delivery rules. Save named local delivery presets for reuse. | Partial 25 fps checks, not publisher approval. Presets exclude cue positions and the last useful picture. |
| Text, quality and language | [Find while editing and review tag-aware replacements](text-editing.md), [12 SW2–SW4 FR/EN preset subsets, Problems and gap repairs](subtitle-quality.md), [English/French tools](language-tools.md) and [statistics](statistics.md), with desktop/CLI operations. | No regex/cross-cue search; ambiguous transformations stay manual. Text tools skip individual cues above 64 KiB. Statistics and quality checking do not change save eligibility. |
| Timing and scenes | [Undoable manual additions and suppressions](scene-quality.md#manual-scene-changes), solid cut markers, drag-only buffers, gap lane, accepted issue stripes, full-file minimap and a video scrubber outside native bounds. [Batch timing](batch-timing.md), [joint desktop and CLI timing repairs](timing-repair-all.md) and [timing presets](timing-presets.md); accepted batches use one Undo step. | Bounded chronological units can include the following cue’s start. Desktop repairs can use a stable Quick capture. Incomplete scene evidence requires explicit opt-in for batch units. Completed detection is heuristic and Reduced detail can miss cuts. Timed/ambiguous effects remain protected. |
| Saves, recovery, projects and settings | One Rust accepted-state/history owner; atomic save, writer-conflict protection, durable accepted-state recovery, one Save action for the project and edited subtitles, separate status for each file, destination selection before writes and project-only retry after a subtitle save, [confirmed project subtitle references](projects.md) and [cross-instance Settings merges, scoped Undo and shortcut presets](settings-shortcuts.md). See [persistence ownership](../ARCHITECTURE.md#persistence-and-recovery). | Persistence is capped at 16 MiB. External writers need not honor leases. Recovery excludes drafts/history and requires a new file. No power-loss guarantee. Project files reference separate subtitle files. |
| Legacy import and translation | Reviewed [VisualSubSync project import](legacy-project-import.md), [manual translation references](manual-translation.md), protected copies and project/recovery integration. | Only the documented legacy subset; explicit missing-file relocation. Translation is manual reference matching, not machine translation. The legacy checkout remains optional and unchanged. |
| Analysis and resynchronization | Bounded FFmpeg waveform/scene analysis, verified PCM WAV origin fallback and [visual resync](resynchronization.md) for SRT/ASS/SSA through CLI/desktop. See the [synthetic corpus](../tests/fixtures/resync/README.md). | Visual sampling can miss indistinguishable edits; ambiguous cues stay unresolved. No audio matching. Unknown origins outside the verified PCM case remain refused. Blocking filesystem calls can delay cancellation. |
| Plugins | [Import a VSS folder](plugin-desktop.md#import-a-vss-folder), run mixed checker batches, use [VSS actions and text selections](plugin-desktop.md#use-vss-actions) and review fixes in the editor or [CLI](plugin-cli.md). | Trust only local code you have reviewed. The [bounded helper](plugin-host.md) does not provide an OS sandbox. See the [supported callbacks and limitations](plugin-api.md#vss-general-plugins) and [reference cases](../tests/fixtures/plugins/vss-reference/README.md). |
| Frontend and IPC | Registry-backed command discovery, cue search, searchable shortcut help and delayed tooltips; shared modal/decision/menu video lifecycle, tagged document errors, draft-preserving reconciliation, generated contracts and checked numeric boundaries. [Architecture](../ARCHITECTURE.md) and the [frontend guide](../src/lib/README.md) describe ownership. | Already-dispatched Rust mutations can finish after frontend disposal. Browser models cannot prove native focus/input/composition. App creates owners and lays out regions; behavior lives with the named owners and components. |
| Start and recent work | [Launching with files](projects.md#launching-the-editor-with-files), opening, creating, importing and dropping files reuse protected workspace operations. Each launch has its own window. Recovery appears as a card or modal. Recent work retains up to 12 entries with historical saved-file check counts. | Pair opening is sequential, not atomic. Counts are labelled historical/partial or unavailable; list rendering does not recheck disk files. Removing an entry only clears metadata. |
| Desktop build paths | [Native Make builds](build.md) for macOS, Windows x64 and Linux amd64/arm64; media-free Cargo/Tauri builds for isolated tests. macOS overlay title bar, Windows native-caption fallback, Linux native decorations/custom-caption opt-in after restart, and grouped Windows/Linux top-bar menus. Tauri editor builds and automated WebView/IPC/persistence suites for macOS, Windows and Linux; no native player is required. See [setup](../CONTRIBUTING.md) and [test scope](../tests/desktop/README.md). | A configured CI job is not evidence of execution. Supplied file choices and generated input do not establish real choosers, physical input, installation or display-scale acceptance. Startup readiness can fail before a workflow runs. |
| Version notifications | Optional [GitHub release checks](settings-shortcuts.md#version-updates) use the Rust desktop client. Help checks on demand and automatic checks require consent. | Users install newer releases themselves. |
| Native runtime and distribution | Pinned mpv recipes, SDK preflight, runtime identity, native build contracts and preview packaging. See [Windows Dolby Vision playback](native-runtime.md#windows-dolby-vision-playback), [runtime policy](native-runtime.md), [release preparation](releases.md) and [preview acceptance](preview-acceptance.md). | Mac ANGLE/OpenGL, Windows D3D11 and Linux GTK remain experiments. Candidate audio/content, clocks, composition, lifetime and distribution gates remain open. A package or hosted pass is not release acceptance. |

## Remaining gates

- Run the [STL desktop workflow](../tests/desktop/README.md#optional-feature-suites)
  on each target platform. It exercises import, editing, project save/close/reopen
  and reviewed binary export together. The optional IRT SCF check reads that export,
  not the input. File selections are supplied by the test. Verify real dialogs,
  placement on video and the intended receiver and delivery profile separately.
- Resolve retained CoreAudio loop-clear interruption and Linux Pulse clock/content
  failures on identified runtimes. The interpolation option remains unadopted;
  see [native reliability](native-reliability.md) and the
  [runtime adoption gates](native-runtime.md#remaining-adoption-gates).
- Complete held-pointer cancellation, dialog parenting/modality, lifetime,
  display-scale and composition checks. Keep generated input, physical interaction,
  native frame observations and presentation latency distinct.
- Long-GOP stopped previews can miss intermediate targets during rapid clicking.
  Validate click-to-visible-frame latency on representative media and hardware.
- Complete physical-device/GPU/audio and install/distribution acceptance for each
  claimed platform, including source/license inventories and package identities.
  Follow [preview acceptance](preview-acceptance.md); VM/software-renderer and
  hosted/package results alone do not close these gates.
- Expand visual matching/content coverage while retaining conservative refusal.
  Broader plugin compatibility and unsupported format authoring remain separate work.

The [feature roadmap](feature-roadmap.md) describes product scope. Public setup,
contracts and test instructions work without local task histories or research.

Workspace layout provides five user presets, per-preset pane sizes and active-preset
reset. Shared presets start with a 35% preview row; Big Picture starts at 50%.
Untouched legacy 13% heights upgrade on read; resized and inherited nondefault
heights are preserved. User preferences migrate from versions 1–5 to 6 without
rewriting on read.
Desktop screenshots and modeled native hide/bounds ordering are separate from
native playback/composition acceptance.

Arrange Panels supports constrained row moves/swaps, panel visibility, user defaults
and optional project layouts. It pauses and hides video until Done/Escape. Minimum
sizes are refused for new moves; saved layouts scroll when the window is smaller.
Review includes Statistics. A project layout requires at least version 3.
Removing it lowers the saved version only if no other feature requires that
version or a later one.
The custom-layout native GPU/input trials remain separate from playback-free
webview and modeled occlusion checks.

Embedded text track extraction, desktop adoption/recovery and reviewed font embedding: [contract](subtitle-extraction.md).

The [version comparison engine and CLI](version-comparison.md) provide immutable
comparison and HTML reports. Desktop review entry points, paged comparisons,
independent original protection, project persistence and recovery are implemented.
The review-only Original column, changed/thread filters, session checks, script-free report overview, media-optional navigation, original timing
ghosts, one-step undoable revert and filtered batch revert are implemented.
The [review package contract](review-packages.md) covers comments, project and recovery persistence, exporting and reopening offline reviews in the desktop and CLI.
