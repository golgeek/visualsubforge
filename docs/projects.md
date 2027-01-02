# Working with projects

A `.vsfproject` stores references to your media and working subtitle file, along
with workspace settings. The extension is case-insensitive. Saving an attached project preserves its filename. Choose **File → Save** to create one. Keep the
project and its files together when moving a folder between machines. References
inside the project folder use relative paths with forward slashes.

## STL workspace

Saving the project with STL settings uses version 12. Without them, the existing
version selection is unchanged. Use a copy when sharing with earlier releases.
The project stores header fields, the delivery profile, the last useful picture
and placement exceptions, not the subtitle text, timing, colours or binary master.
The preview and permission to remove open-subtitle attributes are never saved.

After importing STL, save the working text beside the original regular `.stl`
file, then save the project. Keep the three files together. Cue positions are
numbered in saved order and linked to original records where available. Opening
checks the SHA-256 of both referenced files before restoring. If either changed,
restore the matching files or open the text separately without those placements.
Save the whole project after editing: saving only text does not publish STL data.

## Cues and Review widths

Each standard layout remembers the Cues and Review divider on your computer,
even when the project remembers the rest of the layout. Double-click the divider
or press Home while it has focus to reset the width. In a custom layout, the
divider belongs to its row and travels with a saved project layout.

## Timing groups

Projects with [cue roles and timing groups](subtitle-quality.md#timing-groups)
use at least version 7. Save the project after editing the subtitle file so the
assignments match its latest saved bytes. If another program changes the
file, VSF leaves the saved assignments aside. In **Timing → Timing groups**,
check the current cues and confirm the new assignments before replacing
the old ones. Reopen the original matching pair of files to retain the old
assignments.

## Subtitle languages

Saving either [subtitle language](manual-translation.md#set-the-subtitle-languages)
uses at least project version 10 and recovery version 11. The choices belong to the
translation context. They stay out of subtitle files and review packages.
Earlier projects open with both fields unset. Clearing both and saving uses
the earliest version that supports the remaining project settings.

Missing references still require a decision before the project opens.
Locating the same file preserves its language. If the file contents or format
change, or a different encoding is detected for a tagged source, VSF asks
before reloading. Reloading clears the source language. Recovery uses
the captured reference, even if the file on disk has since changed.
Recovery also uses version 11 for a guessed legacy reference encoding, even
without language tags. This keeps an estimate from becoming a confirmed
choice after recovery. Older checkpoints cannot recover evidence they lack.

A [translation memory link](translation-memory.md#project-links) requires
project version 11 and recovery version 12. A missing memory does not
require a decision before editing. Older projects have no memory link.
[Create, attach or locate a memory](manual-translation.md#share-a-translation-memory-across-projects)
in Translation Reference, then save each participating project.

## Encoding and release settings

Development projects can remember a [confirmed encoding](episode-release.md#check-the-encoding)
from version 8. The saved subtitle bytes must match. A changed file triggers
fresh detection. **Keep these settings on the next project save** stores
the checked variants, patterns, scope, precision and code pages in version 9.
Only an attached project offers that checkbox. A clean quit saves pending
settings with the layout and playhead. Switching projects lets you save,
discard or cancel. A layout-only save leaves pending subtitle and timing
group edits alone. Saving just the subtitles updates a confirmed encoding
for the new file bytes without publishing pending project settings.

The last successful export folder is a local suggestion for each of the
20 most recent project paths. Check the folder and review each export.
Substitutions and overwrite permissions expire with the review. Older
projects without these options retain their existing defaults.

Recovery version 10 can keep the original legacy bytes alongside the edited
Unicode text. Open the recovered copy and check the reading before saving.
Changing the encoding by reopening starts a new Undo history. Keep a separate
copy of edits before switching.

## Launching the editor with files

Pass a project path to the desktop executable to open the workspace directly.
You can also pass a video, audio or subtitle file, or pair one media file with
one subtitle file in either order. Quote paths that contain spaces.

```sh
visualsubforge "Film 01.vsfproject"
visualsubforge "Film 01.mkv" "Film 01.fr.srt"
```

Use the path to the executable if it isn't on your PATH. Each launch opens a
separate window with its own undo history. If you open the same subtitle file
in two windows, both still refer to the same file on disk.

## Which file will change?

Choose **Save** in the toolbar or File menu, or press Ctrl+S (⌘S on Mac).
The toolbar shows the subtitle and project status separately.

- **First save.** Check the proposed name and destination in **Create Project**.
  VSF suggests the working file’s folder, the video’s folder or your Documents folder when available. With
  video alone, it creates just the project. With new, recovered or extracted
  subtitles, check **Subtitle filename**. For existing subtitles, the dialog
  shows which file will be updated or used unchanged.
- **Working in a project.** Save writes the project and any edited subtitles
  together, keeping the subtitle format. You only need to confirm new or changed
  destinations. Reopen the `.vsfproject` to restore rules, translation references,
  posted review comments and scene changes.
- **Quick subtitle edits.** Choose **Save subtitles only** to keep working
  without a project. Save remembers your choice for that open file in this window.
  The arrow next to Save offers **Create Project…** if you change your mind.
  When you have unsaved work that needs a project, such as manual scene changes
  or a translation reference, Save asks you to create one.

### Change destinations or export

Use the arrow next to **Save** or the File menu.

- **Save Project As…** makes the copy your active project. When both projects
  share one subtitle file, edits saved there affect both.
- **Save Subtitles As…** (Ctrl+Shift+S or ⌘⇧S) changes your working subtitle
  file, keeping its format. Use this first for an independent project copy.
  Without a project this also chooses standalone saving for the new file.
- **Export Subtitles…** creates a delivery copy in a different format after a
  [conversion review](format-conversion.md). It leaves the working paths,
  unsaved changes and Undo history intact.

Cancelling while choosing destinations writes neither file. After confirmation,
VSF saves subtitles first. If the project write fails, **Retry project** uses
the saved subtitles without writing them again.

### If Windows cannot replace the subtitle file

Keep the editor open. Your edits are still in memory. If **Save** failed, close other
programs using the file and try **Save** again. If **Save Subtitles As…** failed,
Windows still refuses or VSF reports that the file changed on disk, choose **Save Subtitles As…** with a new filename
in a writable folder. Compare both versions before replacing either one.

### When quitting

Choose **Save changes** or **Save project** to use the same save workflow.
**Cancel** keeps your edits open. Post or copy unsent review comments before
leaving. Opening and closing a video alone never creates a project.

## Restoring and changing references

Saving records the edit cursor in the existing position field, including during playback. Opening restores that position with the player paused. Waveform and list follow settings and the saved viewport are restored independently.

**Keep scene changes across restarts.** Let the scan finish, choose
**Save**, create the project if prompted, then reopen the `.vsfproject`.
Saving subtitles alone does not create a project. With **Scan when opening
video** enabled, opening a video directly can reuse a recent completed scan
on this computer. The local cache can be cleared or replaced. Save a project
to keep the results with your work, including any manual corrections.

When you open different subtitles, recover or extract a copy, start a review or
choose a revised file for comparison, the dialog shows the project's saved
subtitle reference. **Use in project** keeps the project attached. **Open without
project** detaches it before opening the subtitles. **Cancel** keeps your current
workspace. Closing subtitles offers **Close without project** in place of Open.

If the same action opens a different video, including a subtitle/video pair from
a drop or Recent, choose **Open without project** to open both files or **Cancel**
to keep working. If the video is the project's own media you can also choose
**Use in project**. When closing the only subtitle in a subtitle-only project,
**Close without project** leaves the saved project available to reopen.

Saving the subtitles under another name changes the working file. On the next
project save, check the displayed subtitle reference before confirming.
**Update project** changes the reference even when saving only the layout. **Cancel** leaves the project file as
saved. When only the project update remains, **Quit without updating the project**
exits with the previous reference. Choosing **Discard changes** at the unsaved-work prompt also leaves
the saved relationship intact.

When the saved video is missing or changed, choose **Choose Media…** to inspect a
replacement, **Use This Media** to confirm the displayed file, or **Open Without
Media** to restore the rest of the project. Matching size and sampled bytes only
suggest a candidate. A changed timestamp or sampled identity invalidates the
saved automatic scan. Run a new visual scan to replace it. Relinking takes effect in the
workspace immediately. Save writes the new reference to disk.

An attached project keeps its last saved video path, identity, playback position and scene cuts while the video is offline. This applies when you choose **Open Without Media** and when the decoder cannot reopen the project's video. You can save the project with the video offline. Its saved cuts become available again only when the matching media is restored. Saving with media loaded records the current video, position and cuts. While a seek is pending, the project stores the requested playhead position. Once the seek settles, it stores the displayed position. To use a different video, confirm a relink or open it outside the project. Quitting immediately after **Open Without Media** leaves the project file untouched.


If video content changes in place, **Save without scene changes** saves other project work and keeps the last saved additions and suppressions bound to the original video. New marker edits remain unsaved in the workspace. Reopen with the original video to restore the saved corrections. On Quit, **Quit without updating the project** leaves the file untouched.

**Manual scene changes** are saved with the project. Additions and removals use
the selected video track and retain their times across visual scans. Audio-only
media keeps an explicit audio-only correction set. A project
with manual changes uses at least format version 6. Projects with an empty correction set
use the earliest format that can represent their other features. Unsaved manual
scene changes are lost after a crash. Use **Save** to keep them.

On reopen, VSF compares the entire video with the SHA-256 digest saved with
the corrections. Touching the file preserves the corrections. When video
content differs, you can choose the original file, open without media, or
confirm the displayed replacement to work without the original corrections.
If you then save that explicit relink, the project records the replacement
video’s corrections. Use **Save Project As** to keep the original project too.
Saving a project offline retains its saved corrections for a later reopen.
