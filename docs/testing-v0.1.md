# Try VisualSubForge in 15 minutes

This 15-minute walkthrough uses short, synthetic clips. Please report what happened on your machine, including a clean run. You can stop at any step and mark the rest **Not tried**.

## Download and install

Open [GitHub Releases](https://github.com/golgeek/visualsubforge/releases) and choose the version you are testing. Use its install table to pick a package. Download the **test-media.zip** asset from that same release and extract it into a writable folder. Keep edited files in a separate folder. Check both downloads against **SHA256SUMS**. The media pack has its own checksums and provenance inside.

The [Getting started guide](https://visualsubforge.app/guides/getting-started/) introduces the editor. Its optional guide samples are separate from the synthetic clips used here.

| Platform | Installation |
| --- | --- |
| macOS | Choose the disk image for Apple Silicon or Intel. Drag VisualSubForge onto the Applications shortcut, eject the image and open the installed app from Applications. |
| Windows x64 | Run the setup executable or extract the entire portable ZIP and open **visualsubforge.exe**. Both use WebView2. Check the release notes for signing status and record any SmartScreen warning. |
| Ubuntu or Debian | Download the matching amd64 or arm64 package. In its directory, type `sudo apt install ./` followed by the exact filename. Remove with `sudo apt remove visualsubforge`. |
| Other supported Linux systems or a per-user install | Extract the Linux tarball for your architecture, enter the extracted directory and run `./install.sh`. Open VisualSubForge from Applications. |

The per-user installer creates an Applications launcher pointing directly to
the executable in `~/.local/opt/visualsubforge/bin`. It works even when the
graphical session omits `~/.local/bin` from its search path. Use
`~/.local/opt/visualsubforge/uninstall.sh` to remove it. For all users run
`./install.sh --system` and later `/opt/visualsubforge/uninstall.sh --system`.
If the app needs a system library, run `~/.local/bin/visualsubforge` in a terminal.
It prints the missing libraries and a single install command for your distribution.
Run that command and open the app again.

## The test

1. **Open the sample project.** Choose **File → Open Project…** and open `sample.vsfproject`. Two subtitle cues appear, including “VSF preview: Café”.
2. **Open the video.** Choose **File → Open Media…** and select `h264-1080p.mp4`. The test pattern should appear alongside the cues.
3. **Play and seek.** Press Play, listen for a steady tone, then seek from before six seconds to after it. The image changes colour and playback resumes at the chosen time.
4. **Preview subtitles.** Pause around two seconds. The first cue appears on the video. Around seven seconds the second cue appears.
5. **Use the waveform.** Wait for the waveform, then click an empty part between the two cues. The playhead and picture should follow.
6. **Scan for shot changes.** Choose **Review → Scan Scene Changes**. Enable **Scene changes** if needed. Look for a marker near the colour change at six seconds.
7. **Edit one cue.** Select the first cue and change “Café” to “Coffee”. Press **Escape**. Check that the edit stays in the list and focus returns to the waveform.
8. **Split a cue.** Select the first cue, place the playhead inside it around two seconds and choose **Cue → Split at Playhead**. Two adjacent cues should replace it.
9. **Merge the parts.** Select the earlier part and choose **Cue → Merge with Next**. The two parts should become one cue.
10. **Undo.** Choose **Edit → Undo**. The split cues should return.
11. **Save and reopen.** Choose **File → Save Subtitles As…** and save a new SRT outside the sample folder. Use the arrow next to **Save** to choose **Create Project…** and confirm the project name and folder. Quit and reopen the saved `.vsfproject`. Check the edited text and cue times.
12. **Switch audio tracks.** Open `vfr-offset.mkv`. In **Audio track**, try each of the two tracks from the beginning. Listen for a short impulse around 1.25 seconds on one and 2 seconds on the other.
13. **Resynchronize.** Open `resync/offset.mkv` and `resync/source.srt`. Choose **Review → Resynchronize Subtitles…** and select `resync/source.mkv` as the source video. Choose **Analyze videos** and review the proposed timings. Compare them to `resync/offset.expected.srt` (the first cue starts at six seconds). Choose **Close** to return to the editor.
14. **Export a copy.** With an SRT open, choose **File → Export Subtitles…**, choose ASS, then **Review conversion → Choose new output file…**. When **Export complete** appears, close the dialog and open that file and check the text and times. The pack also includes `subtitles/styles.ass` to try.
15. **Check for updates.** Choose **Help → Check for Updates…**. Expect a current-version message, a newer release link, or an explanation if GitHub cannot be reached. Development builds identify themselves and skip live checks. Automatic checks are optional in **Settings → Advanced**.

## Send your results

Open the [test report form](https://github.com/golgeek/visualsubforge/issues/new?template=test-report.yml). Choose **Pass**, **Fail** or **Not tried** for each step. Include your audio output, install method and any security prompt.

- **Mac:** Apple menu → About This Mac gives the macOS version and chip. System Information → Graphics/Displays lists the GPU. Record the selected size in System Settings → Displays.
- **Windows:** Run `winver` for the OS build. Settings → System → About shows the system type. Task Manager → Performance → GPU or `dxdiag` shows graphics details. Settings → System → Display shows Scale.
- **Ubuntu:** Settings → System → About shows OS and graphics information. `uname -m` gives the architecture and `echo "$XDG_SESSION_TYPE"` gives Wayland or X11. Record the scale shown in Settings → Displays and the GPU driver if known.

VSF has no automatic crash upload or general application log file. Copy the exact on-screen error. For a crash, macOS Console → Crash Reports, Windows Event Viewer → Windows Logs → Application, or the Linux journal may contain an entry at the time of the failure. Please review any excerpt for names and paths before attaching it.

Please use the sample files for screenshots and attachments. For private or copyrighted media, describe the container, codecs, resolution and duration, and keep the media and subtitles on your machine.
