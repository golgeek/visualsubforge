# Working with projects

A `.vsfproject` stores references to your media and working subtitle file, along
with workspace settings. The extension is case-insensitive. Saving an attached project preserves its filename. Choose **File → Create Project…** to create one. Keep the
project and its files together when moving a folder between machines. References
inside the project folder use relative paths with forward slashes.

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

The toolbar shows subtitle and project status separately. Unsaved project
changes can include rules, review discussions, translation, media or subtitle
references and manual scene changes. In a narrow window, open **Save…** to see the same
save actions.

- **Save subtitles** (Ctrl+S or ⌘S) writes only the working subtitles in their
  current format. **Save as → Save Subtitles As…** makes the chosen file the
  working file.
- **Create project…** shows the project name and destination. It lists any
  existing subtitles it will save in place or asks for a companion filename.
- **Save project** writes the attached project. If subtitles also need saving,
  the toolbar says **Save both**. The File menu's **Save Project** does the same.
- **Save as → Save Project As…** makes the copy your active project. Check
  the paths before confirming. When both projects share one subtitle file,
  edits saved there affect both. For independent copies, save subtitles under a
  new name first, then save the project copy.
- **Export converted copy…** reviews a different format and leaves the working
  file open. See [conversion](format-conversion.md) for supported formats.

Cancelling while choosing destinations writes neither file. Once confirmed,
subtitles are saved first. If the project write fails, **Retry project** uses
the saved subtitles without writing them again.

When quitting with changes to both files, choose **Save project**, check the
two paths, then choose **Save both**. **Cancel** keeps the workspace open
with both sets of edits.

## Restoring and changing references

Saving records the edit cursor in the existing position field, including during playback. Opening restores that position with the player paused. Waveform and list follow settings and the saved viewport are restored independently.

**Keep scene changes across restarts.** Let the scan finish, choose
**Create project…** or **Save project**, then reopen the `.vsfproject`.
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
workspace immediately. Save Project writes the new reference to disk.

An attached project keeps its last saved video path, identity, playback position and scene cuts while the video is offline. This applies when you choose **Open Without Media** and when the decoder cannot reopen the project's video. You can save the project with the video offline. Its saved cuts become available again only when the matching media is restored. Saving with media loaded records the current video, position and cuts. While a seek is pending, the project stores the requested playhead position. Once the seek settles, it stores the displayed position. To use a different video, confirm a relink or open it outside the project. Quitting immediately after **Open Without Media** leaves the project file untouched.


If video content changes in place, **Save without scene changes** saves other project work and keeps the last saved additions and suppressions bound to the original video. New marker edits remain unsaved in the workspace. Reopen with the original video to restore the saved corrections. On Quit, **Quit without updating the project** leaves the file untouched.

**Manual scene changes** are saved with the project. Additions and removals use
the selected video track and retain their times across visual scans. Audio-only
media keeps an explicit audio-only correction set. A project
with manual changes uses format version 6. Projects with an empty correction set
use the earliest format that can represent their other features. Unsaved manual
scene changes are lost after a crash. Use **Save Project** to keep them.

On reopen, VSF compares the entire video with the SHA-256 digest saved with
the corrections. Touching the file preserves the corrections. When video
content differs, you can choose the original file, open without media, or
confirm the displayed replacement to work without the original corrections.
If you then save that explicit relink, the project records the replacement
video’s corrections. Use **Save Project As** to keep the original project too.
Saving a project offline retains its saved corrections for a later reopen.
