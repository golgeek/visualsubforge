//! Local VSS trust and order are separate from projects. The previous list
//! is compared under a cross-process lease before publishing any change.
use crate::plugin_review::{Input, Mode, Scalar};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use vsf_application::plugin_files::{Budget, inspect_vss};
type Result<T> = std::result::Result<T, String>;
// The window also counts local manifests against this limit in plugin-batch.svelte.ts.
const MAX_PACKAGES: usize = 32;
const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct PluginTrust {
    pub root: String,
    pub entry: String,
    pub fingerprint: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
pub(crate) enum GestureMode {
    Preview,
    Direct,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "lowercase")]
enum PluginSettingType {
    Text,
    Number,
    Boolean,
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct PluginOverride {
    key: String,
    #[serde(rename = "type")]
    kind: PluginSettingType,
    value: String,
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub(crate) struct PluginChoice {
    trust: PluginTrust,
    path: String,
    name: String,
    description: String,
    parameters: Vec<(String, String, String)>,
    enabled: bool,
    settings: Vec<PluginOverride>,
    cps: String,
    rs: String,
    filter: String,
    shortcuts: BTreeMap<String, String>,
    // Older preferences have no grants. Keep each binding beside the
    // exact folder, entry and fingerprint that the user approved.
    gestures: Option<BTreeMap<String, GestureMode>>,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginFolder {
    entries: Vec<PluginChoice>,
    dependencies: Vec<String>,
    windows1252: Vec<String>,
    unavailable: Vec<String>,
    oversized: bool,
    utf8_only: BTreeMap<String, String>,
}

fn location(app: &tauri::AppHandle) -> Result<PathBuf> {
    Ok(crate::preferences::settings_path(app)?.with_file_name("vss-plugins-v1.json"))
}
fn validate(items: &[PluginChoice]) -> Result<()> {
    let mut paths = HashSet::new();
    let mut assigned = HashSet::new();
    if items.len() > MAX_PACKAGES {
        return Err(format!("Choose at most {MAX_PACKAGES} packages"));
    }
    for item in items {
        let trust = &item.trust;
        for (hook, mode) in item.gestures.iter().flatten() {
            if !item.enabled
                || trust.entry != "general/general_plugin.js"
                || !assigned.insert(hook)
                || !matches!(
                    (hook.as_str(), mode),
                    ("OnRangeStartDblClick" | "OnRangeStopDblClick", _)
                        | ("OnSplitSubtitle", GestureMode::Preview)
                )
            {
                return Err("Invalid or duplicate VSS timing gesture".into());
            }
        }
        if !Path::new(&trust.root).is_absolute()
            || trust.root.len() > 32768
            || trust.entry.len() > 255
            || Path::new(&trust.root).join(&trust.entry) != Path::new(&item.path)
            || trust.fingerprint.len() != 64
            || !trust.fingerprint.bytes().all(|c| c.is_ascii_hexdigit())
            || !paths.insert(&item.path)
            || item.settings.len() > 64
            || item.parameters.len() > 64
            || item.shortcuts.len() > 64
            || item.shortcuts.values().any(|key| key.len() > 128)
        {
            return Err("Invalid or duplicate VSS plugin choice".into());
        }
    }
    Ok(())
}
fn read(path: &Path) -> Result<Vec<PluginChoice>> {
    let file = match fs::File::open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
    };
    let mut bytes = Vec::new();
    file.take((MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("VSS plugin preferences exceed 2 MiB".into());
    }
    let items: Vec<PluginChoice> = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid VSS plugin preferences: {e}"))?;
    validate(&items)?;
    Ok(items)
}
fn save(path: &Path, baseline: &[PluginChoice], items: &[PluginChoice]) -> Result<()> {
    validate(items)?;
    let bytes = serde_json::to_vec(items).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("VSS plugin preferences exceed 2 MiB".into());
    }
    fs::create_dir_all(path.parent().ok_or("Missing preferences directory")?)
        .map_err(|e| e.to_string())?;
    let path = vsf_application::document_save::resolve_path(path)?;
    let _lease = vsf_application::save_lease::acquire_with_wait(&path, Duration::from_secs(2))?;
    // A Windows reader can briefly block replacement even though reading the
    // previous choices succeeds. Keep the lease and recheck the baseline
    // before every publish. Never remove the destination to get past a lock.
    let mut delays = [20, 40, 80, 160, 320].into_iter();
    loop {
        let pending = crate::atomic_file::prepare_private(&path, &bytes)?;
        if read(&path)? != baseline {
            return Err(
                "Plugin choices changed in another window. Reload saved choices before editing."
                    .into(),
            );
        }
        let Err(error) = pending.commit_checked() else {
            return Ok(());
        };
        if cfg!(windows)
            && matches!(error.raw_os_error(), Some(5 | 32 | 33))
            && let Some(ms) = delays.next()
        {
            std::thread::sleep(Duration::from_millis(ms));
            continue;
        }
        return Err(format!(
            "Cannot replace VSS preferences: {error}. Previous permissions still apply. Reload saved choices and try again."
        ));
    }
}
impl PluginChoice {
    fn permits(&self, input: &Input) -> bool {
        if !self.enabled
            || input.trust.as_ref() != Some(&self.trust)
            || self.cps.trim().parse::<f64>().ok() != input.cps_target.map(|v| v.get())
            || self.rs.trim().parse::<u32>().ok() != input.rs_target_index
            || self.filter.parse::<u32>().ok() != Some(input.scene_filter_offset_ms)
        {
            return false;
        }
        if let Some(mode) = input.gesture {
            let Some(Scalar::Text(hook)) = input.settings.get("Action") else {
                return false;
            };
            if input.mode != Mode::Fix
                || input.selection.len() != 1
                || input.feedback.is_some()
                || input.expected_fingerprint.as_ref() != Some(&self.trust.fingerprint)
                || self.gestures.as_ref().and_then(|g| g.get(hook)) != Some(&mode)
            {
                return false;
            }
        }
        // Action belongs only to one invocation. Persisted parameters must still
        // match the accepted preferences, even in a second editor process.
        let action = self.trust.entry == "general/general_plugin.js"
            && input.settings.contains_key("Action");
        self.settings.len() + usize::from(action) == input.settings.len()
            && self.settings.iter().all(|setting| {
                match (&setting.kind, input.settings.get(&setting.key)) {
                    (PluginSettingType::Text, Some(Scalar::Text(s))) => &setting.value == s,
                    (PluginSettingType::Boolean, Some(Scalar::Boolean(v))) => {
                        setting.value.parse::<bool>().ok() == Some(*v)
                    }
                    (PluginSettingType::Number, Some(Scalar::Number(v))) => {
                        setting.value.trim().parse::<f64>().ok() == Some(v.get())
                    }
                    _ => false,
                }
            })
    }
}
pub(super) fn check(app: &tauri::AppHandle, input: &Input) -> Result<()> {
    if input.gesture.is_some() && input.trust.is_none() {
        return Err("Import and trust the VSS folder before assigning timing gestures.".into());
    }
    if input.trust.is_some() && !read(&location(app)?)?.iter().any(|c| c.permits(input)) {
        return Err("VSS plugin disabled or changed. Reload saved choices.".into());
    }
    Ok(())
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn plugin_choices(app: tauri::AppHandle) -> Result<Vec<PluginChoice>> {
    tauri::async_runtime::spawn_blocking(move || read(&location(&app)?))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn plugin_choices_save(
    app: tauri::AppHandle,
    baseline: Vec<PluginChoice>,
    items: Vec<PluginChoice>,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || save(&location(&app)?, &baseline, &items))
        .await
        .map_err(|e| e.to_string())?
}

fn inspect(root: String) -> Result<PluginFolder> {
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let budget = Budget::new(&cancel, Duration::from_secs(10));
    let folder = inspect_vss(Path::new(&root), &budget).map_err(|e| e.to_string())?;
    Ok(PluginFolder {
        dependencies: folder.dependencies,
        windows1252: folder.windows1252,
        unavailable: folder.unavailable,
        oversized: folder.oversized,
        utf8_only: folder.utf8_only,
        entries: folder
            .entries
            .into_iter()
            .map(|item| PluginChoice {
                path: Path::new(&root)
                    .join(&item.entry)
                    .to_string_lossy()
                    .into_owned(),
                trust: PluginTrust {
                    root: root.clone(),
                    entry: item.entry,
                    fingerprint: item.fingerprint,
                },
                name: item.name,
                description: item.description,
                parameters: item.parameters,
                enabled: true,
                settings: vec![],
                cps: String::new(),
                rs: String::new(),
                filter: "0".into(),
                shortcuts: BTreeMap::new(),
                gestures: None,
            })
            .collect(),
    })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn plugin_inspect(root: String) -> Result<PluginFolder> {
    tauri::async_runtime::spawn_blocking(move || inspect(root))
        .await
        .map_err(|e| e.to_string())?
}

#[test]
fn full_collection_survives_an_oversized_refresh() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("preferences.json");
    for i in 0..33 {
        fs::write(
            root.path().join(format!("rule{i}.js")),
            "VSSPlugin={HasError:function(){}};",
        )
        .unwrap();
    }
    let mut items = inspect(root.path().to_str().unwrap().into())
        .unwrap()
        .entries;
    assert_eq!(items.len(), 33);
    let extra = items.pop().unwrap();
    items.reverse();
    items[0].enabled = false;
    save(&file, &[], &items).unwrap();
    let baseline = read(&file).unwrap();
    assert!(baseline == items);
    items.push(extra);
    assert!(save(&file, &baseline, &items).unwrap_err().contains("32"));
    assert!(read(&file).unwrap() == baseline);
}

#[test]
fn saved_choices_survive_restart_and_detect_a_stale_writer() {
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("preferences.json");
    std::fs::write(
        root.path().join("rule.js"),
        "VSSPlugin={HasError:function(){}};",
    )
    .unwrap();
    let mut items = inspect(root.path().to_str().unwrap().into())
        .unwrap()
        .entries;
    items[0].rs = "2".into();
    save(&file, &[], &items).unwrap();
    let baseline = read(&file).unwrap();
    assert!(baseline == items);
    let mut request: Input = serde_json::from_value(serde_json::json!({
        "trust":items[0].trust, "mode":"check", "scope":[], "selection":[], "rsTargetIndex":2,
        "settings":{}, "sceneFilterOffsetMs":0
    }))
    .unwrap();
    assert!(baseline[0].permits(&request));
    request.rs_target_index = Some(3);
    assert!(!baseline[0].permits(&request));
    request.rs_target_index = Some(2);
    items[0].enabled = false;
    save(&file, &baseline, &items).unwrap();
    assert!(save(&file, &baseline, &[]).is_err());
    assert!(!read(&file).unwrap()[0].permits(&request));
    save(&file, &items, &[]).unwrap();
    assert!(read(&file).unwrap().is_empty());
}

#[cfg(windows)]
#[test]
fn temporary_windows_lock_allows_forgetting_but_persistent_lock_preserves_the_saved_pack() {
    use std::os::windows::fs::OpenOptionsExt;
    let root = tempfile::tempdir().unwrap();
    let file = root.path().join("preferences.json");
    fs::write(
        root.path().join("rule.js"),
        "VSSPlugin={HasError:function(){}};",
    )
    .unwrap();
    let items = inspect(root.path().to_str().unwrap().into())
        .unwrap()
        .entries;
    assert_eq!(items.len(), 1);
    save(&file, &[], &items).unwrap();
    // FILE_SHARE_READ | FILE_SHARE_WRITE deliberately withholds delete sharing.
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(3)
        .open(&file)
        .unwrap();
    let error = save(&file, &items, &[]).unwrap_err();
    assert!(
        error.contains("Previous permissions still apply"),
        "{error}"
    );
    assert!(read(&file).unwrap() == items);
    let release = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(100));
        drop(lock);
    });
    save(&file, &items, &[]).unwrap();
    release.join().unwrap();
    assert!(read(&file).unwrap().is_empty());
}

#[test]
fn gestures_bind_exact_trust_and_mode_and_default_to_native() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("general")).unwrap();
    fs::write(
        root.join("general/general_plugin.js"),
        "VSSPlugin={OnRangeStartDblClick(c){c.Start+=20}}",
    )
    .unwrap();
    let mut items = inspect(root.to_str().unwrap().into()).unwrap().entries;
    let file = root.join("choices.json");
    let mut old = serde_json::to_value(&items).unwrap();
    old[0].as_object_mut().unwrap().remove("gestures");
    fs::write(&file, old.to_string()).unwrap();
    let baseline = read(&file).unwrap();
    assert!(baseline[0].gestures.is_none());
    let hook = "OnRangeStartDblClick";
    let mut request: Input = serde_json::from_value(serde_json::json!({
        "trust":items[0].trust, "mode":"fix", "scope":[], "selection":["2"],
        "gesture":"direct", "expectedFingerprint":items[0].trust.fingerprint,
        "settings":{"Action":hook}, "sceneFilterOffsetMs":0
    }))
    .unwrap();
    assert!(!items[0].permits(&request));
    items[0].gestures = Some(BTreeMap::from([(hook.into(), GestureMode::Direct)]));
    save(&file, &baseline, &items).unwrap();
    assert!(read(&file).unwrap()[0].permits(&request));
    request.gesture = Some(GestureMode::Preview);
    assert!(!items[0].permits(&request));
    request.gesture = Some(GestureMode::Direct);
    request.trust.as_mut().unwrap().root.push('x');
    assert!(!items[0].permits(&request));
    request.trust = Some(items[0].trust.clone());
    request.expected_fingerprint = Some("f".repeat(64));
    assert!(!items[0].permits(&request));
    items[0].enabled = false;
    assert!(validate(&items).is_err());
    items[0].enabled = true;
    items[0].gestures = Some(BTreeMap::from([(
        "OnSplitSubtitle".into(),
        GestureMode::Direct,
    )]));
    assert!(validate(&items).is_err());
}
