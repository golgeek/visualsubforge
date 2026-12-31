# Magnetic timing and portable presets

Use the **Snap** toggle in the transport strip; configure its policy in
Settings › Timing and snapping.
Cue gaps and scene buffers can be enabled independently. Drag a cue edge near a
guide or drag a new waveform range; release commits the result. Hold **Alt/Option**
to bypass. Arrow-key nudges stay exact (10 ms, Shift 100 ms, Alt 1 ms). Escape
cancels the preview and restores an enabled loop. Changing settings never retimes
existing cues or runs a batch quality check.

- Between cues: a start snaps to another cue's end plus the gap; an end snaps to
  another cue's start minus the gap. Hatched bands show these gaps while dragging.
  When zoomed out, cue and scene bands narrower than a device pixel share one hatch per color in each occupied column.
- Before cut: a cue end can snap this many milliseconds before a scene marker.
- After cut: a cue start can snap this many milliseconds after a scene marker.
  Violet ruler brackets remain visible at rest; hatched bands appear during a drag. Hide **Scenes** to remove scene targets too.
- Snap distance is measured in logical pixels, so zoom controls timing precision.
  Starts round up and ends round down to the format grid (10 ms for ASS/SSA,
  1 ms for SRT/WebVTT) before targets are checked or ranked. The snap guide
  shows the landing and its actual distance from the cue or cut.
  Nearest valid target wins; ties prefer a cue gap, then the earlier timestamp.
  Targets inside another cue/gap, inside an overlapping scene buffer, outside
  media or leaving less than one format tick are skipped. Intentional manual
  overlaps remain possible. An entire cue/range may still span other cues or cuts.

Defaults are optional/off, with 80 ms between cues, 130 ms before/after cuts and
8 px snap distance. These are starting values, not a broadcaster's standard.
Values are milliseconds in this increment. Frame-based policies need actual
frame-time mapping, especially for VFR; average FPS conversion is not provided.
Scene targets come only from visual analysis; raw keyframe candidates are no
longer displayed or used for snapping. Review detected cuts: snapping does not
improve detector accuracy.

## Share a preset

**Export timing preset** writes a `.vsfpreset` JSON file. **Import timing preset**
validates the complete file before replacing current settings. Cancel/error leaves
settings intact. Projects store a snapshot of these settings, so sharing a project
does not require installing its original preset. Older projects default to
snapping off. Changes to defaults persist in [Settings](settings-shortcuts.md).

A website can offer [this example](examples/example-timing.vsfpreset) as a download.
Change the name and values to the intended norm; no plugin package or executable
code is needed. A UTF-8 version-1 document has exactly:

```json
{
  "version": 1,
  "name": "My timing policy",
  "timing": {
    "enabled": true,
    "snapCues": true,
    "snapScenes": true,
    "cueGapMs": 80,
    "sceneBeforeMs": 130,
    "sceneAfterMs": 130,
    "snapDistancePx": 8
  }
}
```

All fields are required. Buffer values are integers from 0 to 10000 milliseconds;
snap distance is an integer from 1 to 32 pixels. Names contain 1–120 printable
characters. Files are limited to 256 KiB. Unknown fields/versions are rejected
rather than silently dropping rules. `.json` imports use the same schema;
exports use `.vsfpreset`. Export labels the current values as `Custom timing`;
publishers can supply a descriptive name in their distributed JSON.

Use [quality preset version 2](subtitle-quality.md#profiles-and-coverage)
to share checking rules along with the three timing thresholds.

## VSS compatibility

In **Settings → Timing and snapping**, choose **Import timing preset** for a
UTF-8 `.ini`. Check the imported and skipped counts and the Snap switch.
**Missing fields reset to VSF defaults**, even if you previously enabled Snap.
To change only a project's rules, start with **Edit project rules** and finish
with **Apply project rules**. Changing application defaults leaves an active
project's own rules intact.

| Section / key | What VSF imports | Default if absent |
| --- | --- | --- |
| Misc / EnableMouseSnapping | Snap on or off (`1`, `0`, `true`, `false`) | Off |
| Misc / SpaceKeyBlankBetweenSubtitles | Gap between cues in ms | 80 |
| WAVDisplay / SceneChangeStartOffset | End margin before a cut in ms | 130 |
| WAVDisplay / SceneChangeStopOffset | Start margin after a cut in ms | 130 |

Each time must be an integer from 0 to 10000. Cue and scene snapping are both
selected with an 8 px distance. They take effect when Snap is on. The gap
and margins also affect quality checks when snapping is off. Changing any of
those three thresholds creates a custom profile with the other rules intact.
Changing only the Snap switch keeps the profile identity. Selecting a different
quality profile later replaces the three thresholds with that profile's values.

Section and key matching ignores ASCII case. A UTF-8 BOM is accepted.
Blank lines, whole-line comments starting with `;` or `#`, and section
headers do not count as settings. Each unsupported assignment counts once,
including repeats. A duplicate supported key, malformed entry without `=`,
invalid supported value, no supported field or invalid UTF-8 stops import
before it replaces settings. Convert UTF-16 or legacy text to UTF-8 in a copy.
VSF does not export INI.

### Compare editions

The table gives the result of reading these particular files in VSF.
It does not predict what a Windows installation with existing preferences
will do. Times are milliseconds. The counts apply to the linked revisions.

| Input | Snap | Gap | Before / after | Imported / skipped |
| --- | --- | ---: | ---: | ---: |
| [Spirit plugin pack, SW2_UK_FR](https://github.com/hiddenspirit/vss-plugins/blob/4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf/presets/SW2_UK_FR.ini) | Off | 120 | 80 / 80 | 3 / 59 |
| [Enhanced 1.2.33.0 portable](https://github.com/Red5goahead/VisualSubSync-Enhanced/releases/tag/1.2.33.0) | On | 30 | 0 / 0 | 4 / 489 |
| [Baguette SW2_UK_FR](https://github.com/ChippedW/VisualSubSync_Baguette/blob/b05cd33afeec8bc89d41ad3d02c615c70665ef0b/presets/SW2_UK_FR.ini) | Off | 120 | 80 / 80 | 3 / 54 |
| [Baguette ITASA_IT](https://github.com/ChippedW/VisualSubSync_Baguette/blob/b05cd33afeec8bc89d41ad3d02c615c70665ef0b/presets/ITASA_IT.ini) | Off | 30 | 0 / 0 | 3 / 65 |
| [Baguette VSS2_EL](https://github.com/ChippedW/VisualSubSync_Baguette/blob/b05cd33afeec8bc89d41ad3d02c615c70665ef0b/presets/VSS2_EL.ini) | Off | 120 | 130 / 130 | 3 / 69 |

[Spirit](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/PreferencesFormUnit.pas#L509),
[Baguette](https://github.com/ChippedW/VisualSubSync_Baguette/blob/b05cd33afeec8bc89d41ad3d02c615c70665ef0b/PreferencesFormUnit.pas#L1355)
and [VSS 2](https://github.com/ChippedW/VisualSubSync_Baguette/blob/8779df15d7ec70b31d01c1a3bedd35712080a591/PreferencesFormUnit.pas#L935)
default to snapping on. The four standalone presets omit `EnableMouseSnapping`,
so importing any of them in VSF turns Snap off.
[Spirit can retain the current setting](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/PreferencesFormUnit.pas#L726)
when the key is missing. ITASA_IT and VSS2_EL are adaptations.
No original VSS 2 INI was available for comparison.

For the Enhanced row, use `deploy/VisualSubSync.ini` from
`VisualSubSyncEnh-portable-1.2.33.0.zip`. The extracted INI's SHA-256 is
`ed5fd78c5d4ed08e096cdd75967bfe37419bab892e37c06148d9a3aef0579b84`.

### What to check by hand

| Skipped setting | Where to check |
| --- | --- |
| Misc / TargetLanguage, General / Dictionary | **Spelling and language** offers bundled French and US English dictionaries. An INI cannot install an Italian or Greek dictionary or select a subtitle language. |
| WAVDisplay / ShowSceneChange, SceneChangeFilterOffset (ms) | Check scene visibility and detected cuts separately. The filter has no direct equivalent in the two cut margins. |
| Misc / SpaceKeyMinimalDuration, MaximumSubtitleDuration (ms), SpaceKeyCPSTarget (characters/s) | These editing targets do not set checker bounds. Review timing and the active quality profile separately. |
| Duration / ParamStrictMinDuration, ParamStrictMaxDuration (ms) | Set minimum and maximum duration on a custom quality profile. Exemptions and detection modes can differ. |
| Speed / ParamMode, ParamMinRsLevel, ParamMaxRsLevel, ParamMinCps, ParamMaxCps | Check the active mode and units. RS level numbers are indices, not direct RS bounds. CPS counts characters/s. Compare the [quality metrics](subtitle-quality.md) before choosing limits. |
| Line / ParamMaxPerLine, ParamStrictMaxPerLine, ParamMaxLines | Compare preferred and strict character limits and line count under [Quality profile](subtitle-quality.md#profiles-and-coverage). Pixel width and linguistic splitting differ. |
| Overlapping & minimum blank / ParamMinBlank (ms) | Enhanced specifies 75 here but 30 for the space key. VSF imports 30. Choose the shared gap deliberately. |
| Checker Enabled and other Param entries | Review each [trusted checker and its overrides](plugin-desktop.md#import-a-vss-folder) separately. Importing timing never discovers, approves or runs scripts. |

For a 120 ms gap, a cue ending at 2500 ms gives a snap target of 2620 ms.
At a 4000 ms cut with 80 ms margins, the targets are 3920 and 4080 ms.
Try this on a copy with Snap enabled and compare the results with your
[checking profile](subtitle-quality.md#profiles-and-coverage).

## Timeline display

Solid violet lines and ruler markers show visual shot changes. The gap lane uses
neutral marks for sufficient gaps, warning marks below the effective minimum and
error marks for overlaps. Distance tags mark cue endpoints inside a shot buffer;
hatching collapses below six logical pixels. Multiple endpoints near one cut share
a tag showing the nearest distance and the number of affected edges. These are display aids, not a second
quality report. Existing accepted Issues and **Snap to cut…** open the Rust-owned
review; snapping lands on a legal buffer endpoint, not necessarily the cut itself.

The minimap shows full-file density, accepted issue dots, cut ticks and the visible
window. Drag or use arrows/Home/End to navigate. Partial cut coverage is labelled;
bounded reads never silently treat viewport cuts as the whole file. The video
scrubber shows the same window and previews a seek until release. Escape, blur,
resize, media replacement or disabling cancels it without seeking. Cut buttons use
the existing scene navigation. Native video remains above the scrubber, never
under a DOM control. Real cut-detection accuracy and native playback require the
optional media build; browser fixtures model them.
