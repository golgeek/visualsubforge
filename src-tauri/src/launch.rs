//! One initial file group per desktop process. Finder can deliver its first
//! Opened event before Tauri setup, and subsequent ones to a running process.
use std::ffi::OsString;
use std::path::Path;
use std::sync::Mutex;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LaunchFailure {
    FileCount,
    InvalidPath,
    InvalidUnicode,
    ResolvePath {
        detail: String,
    },
    LaunchUnavailable,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    // A stable IPC contract on every OS, including Finder errors.
    FinderLocal,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    BundleMissing,
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    StartFailed {
        detail: String,
    },
}

type Files = Result<Vec<String>, LaunchFailure>;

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
            .map_err(|_| LaunchFailure::LaunchUnavailable)?
            .take()
            .unwrap_or_else(|| Ok(Vec::new()))
    }

    #[cfg(any(target_os = "macos", test))]
    fn finder(&self, files: Files) -> Files {
        let mut slot = self
            .0
            .lock()
            .map_err(|_| LaunchFailure::LaunchUnavailable)?;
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
            return Err(LaunchFailure::FileCount);
        }
        if arg.is_empty() {
            return Err(LaunchFailure::InvalidPath);
        }
        // Resolve relative paths before the desktop runtime starts. Avoid
        // canonicalization and filesystem probes on the UI thread.
        let path =
            std::path::absolute(Path::new(&arg)).map_err(|e| LaunchFailure::ResolvePath {
                detail: e.to_string(),
            })?;
        files.push(
            path.into_os_string()
                .into_string()
                .map_err(|_| LaunchFailure::InvalidUnicode)?,
        );
    }
    Ok(files)
}

#[tauri::command]
#[specta::specta]
pub fn take_launch_files(
    launch: tauri::State<'_, LaunchFiles>,
) -> Result<Vec<String>, LaunchFailure> {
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
            Err(LaunchFailure::FinderLocal)
        })
        .collect::<Result<Vec<_>, _>>()?;
    paths(args.into_iter())
}

#[cfg(any(target_os = "macos", test))]
impl LaunchFailure {
    pub(crate) fn dialog(&self, label: impl Fn(&str) -> Option<String>) -> (String, String) {
        let (key, detail) = match self {
            Self::FileCount => ("fileCount", None),
            Self::InvalidPath => ("invalidPath", None),
            Self::InvalidUnicode => ("invalidUnicode", None),
            Self::ResolvePath { detail } => ("resolvePath", Some(detail)),
            Self::LaunchUnavailable => ("launchUnavailable", None),
            Self::FinderLocal => ("finderLocal", None),
            Self::BundleMissing => ("bundleMissing", None),
            Self::StartFailed { detail } => ("startFailed", Some(detail)),
        };
        // A second Finder request can arrive before the first webview publishes
        // its language. Keep the same English reference available at that point.
        let english = std::cell::OnceCell::new();
        let text = |id: &str| {
            label(id).unwrap_or_else(|| {
                let catalog: &serde_json::Value = english.get_or_init(|| {
                    serde_json::from_str(include_str!("../../src/lib/i18n/locales/en/start.json"))
                        .unwrap_or_default()
                });
                catalog[id]
                    .as_str()
                    .unwrap_or("Cannot open files")
                    .to_owned()
            })
        };
        let mut message = text(key);
        if let Some(detail) = detail {
            message.push_str("\n\n");
            message.push_str(detail);
        }
        (text("openFailed"), message)
    }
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
        if let Err(failure) = next.and_then(open_instance) {
            // Only read the published snapshot on a worker. Shortcut updates can
            // hold its lock while waiting for the UI thread.
            let (title, message) = crate::desktop::launch_dialog(&app, &failure);
            app.dialog().message(message).title(title).show(|_| {});
        }
    });
}

#[cfg(target_os = "macos")]
fn open_instance(files: Vec<String>) -> Result<(), LaunchFailure> {
    // Finder routes document opens to a running app. Ask Launch Services
    // for a new instance of this exact bundle and pass paths as arguments
    // instead of generating another Finder event in the original instance.
    let exe = std::env::current_exe().map_err(|_| LaunchFailure::BundleMissing)?;
    let bundle = exe
        .ancestors()
        .nth(3)
        .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
        .ok_or(LaunchFailure::BundleMissing)?;
    let status = std::process::Command::new("/usr/bin/open")
        .args(["-n", "-a"])
        .arg(bundle)
        .args(["--args", "--"])
        .args(files)
        .status()
        .map_err(|e| LaunchFailure::StartFailed {
            detail: e.to_string(),
        })?;
    if !status.success() {
        return Err(LaunchFailure::StartFailed {
            detail: status.to_string(),
        });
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
        assert_eq!(
            paths([OsString::new()].into_iter()),
            Err(LaunchFailure::InvalidPath)
        );
        let excessive = launch(&["one.mkv", "two.srt", "three.srt"]);
        assert_eq!(excessive.take(), Err(LaunchFailure::FileCount));
        assert_eq!(excessive.take(), Ok(vec![]));
    }

    #[cfg(unix)]
    #[test]
    fn invalid_unicode_never_delivers_a_partial_group() {
        use std::os::unix::ffi::OsStringExt;
        let args = [OsString::from("valid.mkv"), OsString::from_vec(vec![0xff])];
        let pending = LaunchFiles::from_args(args.into_iter());
        assert_eq!(pending.take(), Err(LaunchFailure::InvalidUnicode));
        assert_eq!(pending.take(), Ok(vec![]));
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
    fn finder_dialog_uses_published_labels_and_keeps_native_detail_literal() {
        let failure = LaunchFailure::StartFailed {
            detail: "Épisode <1> & 東京".into(),
        };
        let labels = |key: &str| match key {
            "openFailed" => Some("Ouverture impossible".into()),
            "startFailed" => Some("Démarrage impossible.".into()),
            _ => None,
        };
        assert_eq!(
            failure.dialog(labels),
            (
                "Ouverture impossible".into(),
                "Démarrage impossible.\n\nÉpisode <1> & 東京".into()
            )
        );
        let fallback = LaunchFailure::FinderLocal.dialog(|_| None);
        let reference: serde_json::Value =
            serde_json::from_str(include_str!("../../src/lib/i18n/locales/en/start.json")).unwrap();
        assert_eq!(fallback.0, reference["openFailed"]);
        assert_eq!(fallback.1, reference["finderLocal"]);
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
        assert_eq!(
            finder_paths(vec![file, remote]),
            Err(LaunchFailure::FinderLocal)
        );
    }
}
