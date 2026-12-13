//! One initial file group per desktop process. Finder can deliver its first
//! Opened event before Tauri setup, and subsequent ones to a running process.
use std::ffi::OsString;
use std::path::Path;
use std::sync::Mutex;

type Files = Result<Vec<String>, String>;

pub struct LaunchFiles(Mutex<Option<Files>>);

impl LaunchFiles {
    pub fn from_environment() -> Self {
        Self::from_args(std::env::args_os().skip(1))
    }

    fn from_args(args: impl Iterator<Item = OsString>) -> Self {
        let mut args = args.peekable();
        // Older Finder launches can include a process serial number.
        #[cfg(target_os = "macos")]
        args.next_if(|arg| arg.to_string_lossy().starts_with("-psn_"));
        args.next_if(|arg| arg == "--");
        Self(Mutex::new(Some(paths(args))))
    }

    fn take(&self) -> Files {
        self.0
            .lock()
            .map_err(|_| "Cannot read launch files")?
            .take()
            .unwrap_or_else(|| Ok(Vec::new()))
    }

    #[cfg(any(target_os = "macos", test))]
    fn finder(&self, files: Files) -> Files {
        let mut slot = self.0.lock().map_err(|_| "Cannot receive Finder files")?;
        if let Some(initial) = slot.as_mut()
            && (matches!(initial, Ok(paths) if paths.is_empty()) || *initial == files)
        {
            *initial = files;
            return Ok(Vec::new());
        }
        // Never replace an existing workspace. One Finder selection, including
        // a media/subtitle pair, goes to one independent instance.
        files
    }
}

fn paths(args: impl Iterator<Item = OsString>) -> Files {
    let mut files = Vec::new();
    for arg in args {
        if files.len() == 2 {
            return Err("Open one project, or one video/audio file and one subtitle file.".into());
        }
        if arg.is_empty() {
            return Err("Expected a file path.".into());
        }
        // Resolve relative paths before the desktop runtime starts. Avoid
        // canonicalization and filesystem probes on the UI thread.
        let path = std::path::absolute(Path::new(&arg))
            .map_err(|e| format!("Cannot resolve launch path: {e}"))?;
        files.push(
            path.into_os_string()
                .into_string()
                .map_err(|_| "Cannot open a filename that is not valid Unicode.")?,
        );
    }
    Ok(files)
}

#[tauri::command]
#[specta::specta]
pub fn take_launch_files(launch: tauri::State<'_, LaunchFiles>) -> Result<Vec<String>, String> {
    launch.take()
}

#[cfg(any(target_os = "macos", test))]
fn finder_paths(urls: Vec<tauri::Url>) -> Files {
    let args = urls
        .into_iter()
        .map(|url| {
            if url.scheme() == "file"
                && url.host_str().is_none()
                && let Ok(path) = url.to_file_path()
            {
                return Ok(path.into_os_string());
            }
            Err("Only local files can be opened from Finder.")
        })
        .collect::<Result<Vec<_>, _>>()?;
    paths(args.into_iter())
}

#[cfg(target_os = "macos")]
pub fn opened(app: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;

    if urls.is_empty() {
        return;
    }
    let next = app.state::<LaunchFiles>().finder(finder_paths(urls));
    if matches!(&next, Ok(paths) if paths.is_empty()) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(message) = next.and_then(open_instance) {
            app.dialog()
                .message(message)
                .title("Cannot open files")
                .show(|_| {});
        }
    });
}

#[cfg(target_os = "macos")]
fn open_instance(files: Vec<String>) -> Result<(), String> {
    // Finder routes document opens to a running app. Ask Launch Services
    // for a new instance of this exact bundle and pass paths as arguments
    // instead of generating another Finder event in the original instance.
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let bundle = exe
        .ancestors()
        .nth(3)
        .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
        .ok_or("Cannot locate the VisualSubForge app bundle.")?;
    let status = std::process::Command::new("/usr/bin/open")
        .args(["-n", "-a"])
        .arg(bundle)
        .args(["--args", "--"])
        .args(files)
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("Cannot start VisualSubForge ({status})."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn launch(args: &[&str]) -> LaunchFiles {
        LaunchFiles::from_args(args.iter().map(OsString::from))
    }

    #[test]
    fn desktop_launcher_delimiter_is_optional_even_without_files() {
        assert!(launch(&[]).take().unwrap().is_empty());
        assert!(launch(&["--"]).take().unwrap().is_empty());
        assert_eq!(
            launch(&["--", "A.vsfproject"]).take(),
            launch(&["A.vsfproject"]).take()
        );
        assert_eq!(
            launch(&["--", "A.mkv", "-test.srt"]).take(),
            launch(&["A.mkv", "-test.srt"]).take()
        );
    }

    #[test]
    fn relative_pair_survives_spaces_and_unicode_and_is_delivered_once() {
        let pair = ["Test film.mkv", "épisode 字幕.srt"];
        let pending = launch(&pair);
        assert_eq!(
            pending.take().unwrap(),
            pair.map(|name| std::env::current_dir()
                .unwrap()
                .join(name)
                .to_str()
                .unwrap()
                .to_owned())
        );
        assert!(pending.take().unwrap().is_empty());
        assert!(paths([OsString::new()].into_iter()).is_err());
        assert!(launch(&["one.mkv", "two.srt", "three.srt"]).take().is_err());
    }

    #[test]
    fn finder_uses_the_cold_slot_once_then_routes_each_group_separately() {
        let launch = launch(&[]);
        let project = Ok(vec!["A.vsfproject".to_owned()]);
        assert!(launch.finder(project.clone()).unwrap().is_empty());
        assert!(launch.finder(project.clone()).unwrap().is_empty());
        let pair = Ok(vec!["B.mkv".to_owned(), "B.srt".to_owned()]);
        assert_eq!(launch.finder(pair.clone()), pair);
        assert_eq!(launch.take(), project);
        assert_eq!(launch.finder(pair.clone()), pair);
        assert!(launch.take().unwrap().is_empty());
    }

    #[test]
    fn finder_decodes_local_paths_and_rejects_an_entire_mixed_request() {
        let name = std::env::current_dir()
            .unwrap()
            .join("Café #1 %.vsfproject");
        let file = tauri::Url::from_file_path(&name).unwrap();
        assert_eq!(
            finder_paths(vec![file.clone()]).unwrap(),
            [name.to_str().unwrap()]
        );
        let remote = tauri::Url::parse("https://example.org/captions.srt").unwrap();
        assert!(finder_paths(vec![file, remote]).is_err());
    }
}
