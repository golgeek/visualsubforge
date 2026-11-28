//! Construct each FFmpeg/ffprobe command before the supervisor configures its
//! pipes and takes ownership of the child.
use std::{path::Path, process::Command};

#[derive(Clone, Copy)]
pub(crate) enum ToolLaunch {
    Normal,
    SceneScan,
}

impl ToolLaunch {
    #[cfg(any(windows, test))]
    fn windows_flags(self) -> u32 {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        match self {
            Self::Normal => CREATE_NO_WINDOW,
            Self::SceneScan => CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS,
        }
    }

    #[expect(clippy::disallowed_methods, reason = "Media tool command constructor")]
    pub(crate) fn command(self, tool: &Path) -> Command {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let mut command = Command::new(tool);
            // A second creation_flags call would replace the first flag set.
            command.creation_flags(self.windows_flags());
            command
        }
        #[cfg(not(windows))]
        {
            #[cfg(unix)]
            if matches!(self, Self::SceneScan) {
                static NICE_AVAILABLE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
                return unix_scan_command(tool, Path::new("/usr/bin/nice"), &NICE_AVAILABLE);
            }
            Command::new(tool)
        }
    }
}

#[cfg(unix)]
#[expect(
    clippy::disallowed_methods,
    reason = "Unix scan launcher owns the optional nice wrapper"
)]
fn unix_scan_command(tool: &Path, nice: &Path, available: &std::sync::OnceLock<bool>) -> Command {
    use std::os::unix::fs::PermissionsExt;

    if !available.get_or_init(|| {
        nice.metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
    }) {
        return Command::new(tool);
    }

    let mut command = Command::new(nice);
    command.args(["-n", "5"]).arg(tool);
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_launch_flags_hide_tools_and_lower_only_scene_scans() {
        assert_eq!(ToolLaunch::Normal.windows_flags(), 0x0800_0000);
        assert_eq!(ToolLaunch::SceneScan.windows_flags(), 0x0800_4000);
    }

    #[cfg(unix)]
    #[test]
    fn scan_launch_checks_the_optional_nice_program_once() {
        use std::os::unix::fs::PermissionsExt;
        use std::sync::OnceLock;

        let dir = tempfile::tempdir().unwrap();
        let nice = dir.path().join("nice");
        let tool = Path::new("ffmpeg");
        let available = OnceLock::new();
        let direct = unix_scan_command(tool, &nice, &available);
        assert_eq!(direct.get_program(), tool);
        assert_eq!(direct.get_args().count(), 0);

        std::fs::write(&nice, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&nice, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            unix_scan_command(tool, &nice, &available).get_program(),
            tool
        );
        let lowered = unix_scan_command(tool, &nice, &OnceLock::new());
        assert_eq!(lowered.get_program(), nice);
        assert_eq!(
            lowered.get_args().collect::<Vec<_>>(),
            ["-n", "5", "ffmpeg"]
        );
    }
}
