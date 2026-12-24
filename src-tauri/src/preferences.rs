//! Small versioned user preferences; blocking IO stays off the UI thread.
//! Projects retain their own timing policy and never write these defaults.
pub mod appearance;
#[cfg(test)]
mod beta_tests;
pub mod layout;
mod merge;
pub mod shortcuts;
#[cfg(test)]
mod writer_tests;
use crate::timing_preset::Settings as Timing;
use layout::LayoutPreferences;
use media_analysis::scenes::Detail;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::Manager;
type Result<T> = std::result::Result<T, String>;
pub(crate) type SettingsResult<T> = std::result::Result<T, SettingsFailure>;

/// These are the atomic sections of the three-way merge. Coupled fields
/// (such as quality and timing) produce one conflict.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum SettingsSection {
    Appearance,
    Shortcuts,
    QualityTiming,
    CueMetrics,
    WaveformZoom,
    SceneScan,
    ReviewName,
    ReviewDisplay,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum SettingsFailure {
    Conflict { sections: Vec<SettingsSection> },
    WorkspaceChanged,
    UnsupportedVersion,
    Invalid { detail: String },
    Detail { detail: String },
}
impl From<String> for SettingsFailure {
    fn from(detail: String) -> Self {
        Self::Detail { detail }
    }
}

/// Presentation only. Copying optional context always requires a separate action.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewDisplay {
    inline: bool,
    highlight: bool,
    identifiers: bool,
    characters: bool,
    speed: bool,
    reference: bool,
}
impl Default for ReviewDisplay {
    fn default() -> Self {
        Self {
            inline: false,
            highlight: true,
            identifiers: true,
            characters: true,
            speed: true,
            reference: true,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    version: u32,
    layout: LayoutPreferences,
    pub(crate) appearance: appearance::Appearance,
    pub(crate) shortcuts: shortcuts::Shortcuts,
    #[serde(default)]
    review_name: String,
    #[serde(default)]
    review_display: ReviewDisplay,
    #[serde(default)]
    pub(crate) automatic_updates: Option<bool>,
    auto_scan_scenes: bool,
    scene_detail: Detail,
    timing: Timing,
    quality: crate::quality_profile::Profile,
    show_quality_metrics: bool,
    #[serde(default = "enabled_by_default")]
    zoom_waveform_to_cue: bool,
    #[serde(default)]
    pub(crate) timing_repair: vsf_application::quality::timing_fix::Options,
    #[serde(default)]
    pub(crate) personal_words: vsf_application::language::WordLists,
}
fn enabled_by_default() -> bool {
    true
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            version: 6,
            review_name: String::new(),
            review_display: Default::default(),
            automatic_updates: None,
            appearance: Default::default(),
            layout: Default::default(),
            shortcuts: Default::default(),
            auto_scan_scenes: true,
            scene_detail: Detail::Standard,
            timing: Timing::default(),
            quality: Default::default(),
            show_quality_metrics: true,
            zoom_waveform_to_cue: true,
            timing_repair: Default::default(),
            personal_words: Default::default(),
        }
    }
}
impl Preferences {
    #[cfg(test)]
    pub(crate) fn from_policy(
        policy: crate::quality_profile::Policy,
        personal_words: vsf_application::language::WordLists,
    ) -> Self {
        Self {
            quality: policy.profile,
            timing: policy.timing,
            personal_words,
            ..Self::default()
        }
    }
    fn validate(&self) -> Result<()> {
        if self.version != 6 {
            return Err("Unsupported settings version".into());
        }
        if !self.review_name.is_empty() {
            vsf_application::review_package::validate_name(&self.review_name)?;
        }
        if let Some(tag) = &self.appearance.ui_language
            && (tag.len() > 64
                || tag.split('-').any(|part| {
                    part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_alphanumeric())
                }))
        {
            return Err("Invalid interface language".into());
        }
        self.timing_repair.validate().map_err(|e| e.to_string())?;
        self.layout.validate()?;
        self.shortcuts.validate()?;
        self.personal_words.validate().map_err(|e| e.to_string())?;
        self.policy().map(|_| ())
    }
    pub(crate) fn policy(&self) -> Result<crate::quality_profile::Policy> {
        crate::quality_profile::Policy::new(self.quality.clone(), self.timing.clone())
    }
}
const STABLE_SETTINGS: &str = "settings-v1.json";

// build/identity.rs supplies a validated X.Y.Z-beta.N for packaged betas.
// Keep the same profile across beta iterations, never across release series.
fn settings_file(dir: &Path, identity: &str) -> PathBuf {
    match identity.split_once("-beta.") {
        Some((base, _)) => dir.join(format!("settings-v1-{base}-beta.json")),
        None => dir.join(STABLE_SETTINGS),
    }
}

fn is_beta_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with("settings-v1-") && name.ends_with("-beta.json"))
}

pub(crate) fn read(path: &Path) -> Result<Preferences> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        // Seed in memory only. The first write (including update consent) goes
        // through the normal beta lease. Never hide a malformed beta profile.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound && is_beta_file(path) => {
            return read(&path.with_file_name(STABLE_SETTINGS));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Preferences::default()),
        Err(e) => return Err(format!("Cannot read settings: {e}")),
    };
    let mut bytes = Vec::new();
    file.take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 256 * 1024 {
        return Err("Settings file exceeds limit".into());
    }
    let mut json: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|e| format!("Invalid settings: {e}"))?;
    let object = json.as_object_mut().ok_or("Settings must be an object")?;
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(1) {
        object.insert("version".into(), 2.into());
        object.insert(
            "layout".into(),
            serde_json::to_value(LayoutPreferences::default()).map_err(|e| e.to_string())?,
        );
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(2) {
        let layout = object
            .get_mut("layout")
            .and_then(serde_json::Value::as_object_mut)
            .ok_or("Settings lack layout values")?;
        for preset in [
            "timing",
            "editorAbove",
            "review",
            "translation",
            "bigPicture",
        ] {
            let sizes = layout
                .get_mut(preset)
                .and_then(serde_json::Value::as_object_mut)
                .ok_or("Settings lack a layout preset")?;
            sizes.insert(
                "columns".into(),
                serde_json::to_value(if preset == "translation" {
                    layout::columns::Columns {
                        density: layout::columns::Density::Comfortable,
                        ..Default::default()
                    }
                } else {
                    layout::columns::Columns::default()
                })
                .map_err(|e| e.to_string())?,
            );
        }
        object.insert("version".into(), 3.into());
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(3) {
        object.insert(
            "shortcuts".into(),
            serde_json::to_value(shortcuts::Shortcuts::default()).map_err(|e| e.to_string())?,
        );
        object.insert("version".into(), 4.into());
    }
    // v4 has only preset layouts. Reading migrates in memory; no file rewrite.
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(4) {
        object.insert("version".into(), 5.into());
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(5) {
        object.insert("version".into(), 6.into());
        object.insert(
            "appearance".into(),
            serde_json::to_value(appearance::Appearance::default()).map_err(|e| e.to_string())?,
        );
    }
    if !object.contains_key("quality") {
        let timing: Timing = serde_json::from_value(
            object
                .get("timing")
                .cloned()
                .ok_or("Settings lack timing values")?,
        )
        .map_err(|e| format!("Invalid timing settings: {e}"))?;
        let policy = crate::quality_profile::Policy::legacy(timing, "workspace")?;
        object.insert(
            "quality".into(),
            serde_json::to_value(policy.profile).map_err(|e| e.to_string())?,
        );
    }
    object
        .entry("showQualityMetrics")
        .or_insert(serde_json::Value::Bool(true));
    let mut value: Preferences =
        serde_json::from_value(json).map_err(|e| format!("Invalid settings: {e}"))?;
    value.shortcuts.normalize_saved_punctuation();
    value.shortcuts.upgrade_zoom_defaults();
    value.shortcuts.upgrade_scoped_defaults();
    value.shortcuts.upgrade_shift_cues_default();
    value.layout.upgrade_preview_defaults();
    value
        .quality
        .upgrade_archived_sw3()
        .map_err(|e| e.to_string())?;
    value.validate()?;
    Ok(value)
}
pub(crate) fn write(path: &Path, value: &Preferences) -> Result<()> {
    value.validate()?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    if bytes.len() > 256 * 1024 {
        return Err("Settings file exceeds limit".into());
    }
    fs::create_dir_all(
        path.parent()
            .ok_or_else(|| "Settings path has no parent".to_owned())?,
    )
    .map_err(|e| e.to_string())?;
    crate::atomic_file::write_private(path, &bytes)
}
// Blocking workers only. If needed, acquire the document mutex BEFORE this lease.
// The shortcut runtime comes last. Never acquire a document lock from these callbacks.
// Independent opens contend even in one process (flock / LockFileEx).
const SETTINGS_WAIT: Duration = Duration::from_secs(2);

pub(crate) fn with_writer<T, E: From<String>>(
    path: &Path,
    change: impl FnOnce(&Path, Preferences) -> std::result::Result<T, E>,
) -> std::result::Result<T, E> {
    fs::create_dir_all(
        path.parent()
            .ok_or_else(|| "Settings path has no parent".to_owned())?,
    )
    .map_err(|e| e.to_string())?;
    let target = vsf_application::document_save::resolve_path(path)?;
    if is_beta_file(path) && target.file_name() != path.file_name() {
        return Err("Cannot save beta settings through a redirected filename"
            .to_owned()
            .into());
    }
    let _lease = vsf_application::save_lease::acquire_with_wait(&target, SETTINGS_WAIT)?;
    change(&target, read(&target)?)
}
pub(crate) fn update(path: &Path, change: impl FnOnce(&mut Preferences)) -> Result<()> {
    with_writer(path, |target, mut value| {
        change(&mut value);
        write(target, &value)
    })
}

fn save_layout(path: &Path, layout: LayoutPreferences) -> Result<()> {
    update(path, |p| p.layout = layout)
}

pub(crate) fn save_consent(path: &Path, enabled: bool) -> Result<()> {
    update(path, |p| p.automatic_updates = Some(enabled))
}

fn save_repair_options(
    path: &Path,
    docs: &crate::document::Documents,
    options: vsf_application::quality::timing_fix::Options,
) -> Result<()> {
    options.validate().map_err(|e| e.to_string())?;
    docs.save_timing_options(options, || update(path, |p| p.timing_repair = options))
}

#[tauri::command]
#[specta::specta]
pub async fn layout_save(app: tauri::AppHandle, layout: LayoutPreferences) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || save_layout(&settings_path(&app)?, layout))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn preferences_get(app: tauri::AppHandle) -> SettingsResult<Preferences> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = settings_path(&app)?;
        let docs = app.state::<crate::document::Documents>();
        let mut saved = docs
            .sync_preferences(None, || {
                let value = read(&path)?;
                crate::desktop::with_shortcuts(&app, &value.shortcuts, || Ok(()))?;
                Ok((value, None))
            })?
            .preferences;
        saved.timing_repair = docs.initialize_timing_options(saved.timing_repair)?;
        Ok(saved)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Clone, Serialize, specta::Type)]
pub(crate) struct SavedPreferences {
    pub epoch: crate::ipc_number::SafeU64,
    pub preferences: Preferences,
    /// Actual preimage under the lease, for Undo of changes made by this write.
    pub previous: Option<Preferences>,
}

fn save_general_preferences(
    path: &Path,
    baseline: &Preferences,
    draft: &Preferences,
    publish: impl FnOnce(&shortcuts::Shortcuts, &mut dyn FnMut() -> Result<()>) -> Result<()>,
) -> SettingsResult<(Preferences, Option<Preferences>)> {
    with_writer(path, |target, latest| {
        let merged = merge::merge(&latest, baseline, draft)?;
        let changed = latest != merged;
        publish(&merged.shortcuts, &mut || {
            if changed {
                write(target, &merged)?;
            }
            Ok(())
        })?;
        Ok((merged, changed.then_some(latest)))
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn preferences_save(
    app: tauri::AppHandle,
    baseline: Preferences,
    draft: Preferences,
    save_id: Option<String>,
    epoch: crate::ipc_number::SafeU64,
) -> SettingsResult<SavedPreferences> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = settings_path(&app)?;
        app.state::<crate::document::Documents>().sync_preferences(
            Some((epoch.get(), save_id)),
            || {
                save_general_preferences(&path, &baseline, &draft, |shortcuts, persist| {
                    crate::desktop::with_shortcuts(&app, shortcuts, persist)
                })
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn settings_path(app: &tauri::AppHandle) -> Result<PathBuf> {
    #[cfg(feature = "desktop-e2e")]
    let dir = app
        .state::<crate::desktop_test::Driver>()
        .root()
        .to_path_buf();
    #[cfg(not(feature = "desktop-e2e"))]
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(settings_file(&dir, crate::desktop::build_identity()))
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_repair_options_save(
    app: tauri::AppHandle,
    options: vsf_application::quality::timing_fix::Options,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        save_repair_options(
            &settings_path(&app)?,
            &app.state::<crate::document::Documents>(),
            options,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn save_draft(path: &Path, draft: Preferences) -> SettingsResult<()> {
        save_general_preferences(path, &read(path)?, &draft, |_, persist| persist()).map(|_| ())
    }
    #[test]
    fn cue_metrics_default_on_and_preserve_saved_visibility() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut settings = read(&path).unwrap();
        assert!(settings.show_quality_metrics);
        settings.show_quality_metrics = false;
        write(&path, &settings).unwrap();
        assert!(!read(&path).unwrap().show_quality_metrics);
    }

    #[test]
    fn shift_cues_upgrades_only_the_old_free_named_slot_and_never_rewrites_on_read() {
        use shortcuts::{Binding, Mode, Preset};

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let bundled: std::collections::BTreeMap<String, Vec<Binding>> = serde_json::from_str(
            include_str!("../../src/lib/workspace/shortcut-presets.json"),
        )
        .unwrap();

        for (preset, name) in [
            (Preset::Current, "current"),
            (Preset::VsfDefault, "vsfDefault"),
        ] {
            let mut old = Preferences {
                shortcuts: shortcuts::Shortcuts {
                    preset,
                    bindings: bundled[name].clone(),
                },
                ..Preferences::default()
            };
            let index = old
                .shortcuts
                .bindings
                .iter()
                .position(|b| b.action == "shiftCues" && b.mode == Mode::Global)
                .unwrap();
            old.shortcuts.bindings[index].key.clear();
            write(&path, &old).unwrap();
            let bytes = fs::read(&path).unwrap();
            let upgraded = read(&path).unwrap();
            assert_eq!(upgraded.shortcuts.bindings, bundled[name]);
            assert_eq!(fs::read(&path).unwrap(), bytes);

            for mac_only in [false, true] {
                let mut occupied = old.clone();
                occupied.shortcuts.bindings.push(Binding {
                    action: "save".into(),
                    mode: Mode::Text,
                    key: if mac_only {
                        String::new()
                    } else {
                        "CmdOrCtrl+D".into()
                    },
                    mac_key: mac_only.then(|| "CmdOrCtrl+D".into()),
                });
                write(&path, &occupied).unwrap();
                assert_eq!(read(&path).unwrap().shortcuts, occupied.shortcuts);
            }

            for key in ["", "F23"] {
                let mut custom = old.clone();
                custom.shortcuts.preset = Preset::Custom;
                custom.shortcuts.bindings[index].key = key.into();
                write(&path, &custom).unwrap();
                assert_eq!(read(&path).unwrap().shortcuts, custom.shortcuts);
            }
            old.shortcuts.bindings[index].key = "F24".into();
            write(&path, &old).unwrap();
            assert_eq!(read(&path).unwrap().shortcuts, old.shortcuts);
        }
    }

    #[test]
    fn saved_shift_punctuation_normalizes_portable_and_mac_keys_on_read() {
        use shortcuts::Mode;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut saved = Preferences::default();
        saved.shortcuts.preset = shortcuts::Preset::Custom;
        let next = saved
            .shortcuts
            .bindings
            .iter_mut()
            .find(|b| b.action == "nextFrame" && b.mode == Mode::Workspace)
            .unwrap();
        next.key = "Shift+.".into();
        next.mac_key = Some("Alt+Shift+,".into());
        let bytes = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(
            migrated
                .shortcuts
                .key_for("nextFrame", Mode::Workspace, false),
            Some(".")
        );
        assert_eq!(
            migrated
                .shortcuts
                .key_for("nextFrame", Mode::Workspace, true),
            Some("Alt+,")
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        write(&path, &migrated).unwrap();
        assert_eq!(read(&path).unwrap().shortcuts, migrated.shortcuts);
    }

    #[test]
    fn saved_shift_punctuation_conflict_names_both_actions_and_preserves_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut saved = Preferences::default();
        let previous = saved
            .shortcuts
            .bindings
            .iter_mut()
            .find(|b| b.action == "previousFrame" && b.mode == shortcuts::Mode::Workspace)
            .unwrap();
        previous.mac_key = Some("Shift+.".into());
        let bytes = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &bytes).unwrap();
        let error = read(&path).expect_err("ambiguous macOS binding");
        assert!(
            error.contains("previousFrame") && error.contains("nextFrame"),
            "{error}"
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }

    #[test]
    fn current_frame_steps_upgrade_only_missing_conflict_free_workspace_slots() {
        use shortcuts::{Mode, Preset};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = Preferences::default();
        old.shortcuts.bindings.retain(|b| {
            !(b.mode == Mode::Workspace
                && matches!(b.action.as_str(), "previousFrame" | "nextFrame"))
        });
        write(&path, &old).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(
            migrated
                .shortcuts
                .key_for("previousFrame", Mode::Workspace, false),
            Some(",")
        );
        assert_eq!(
            migrated
                .shortcuts
                .key_for("nextFrame", Mode::Workspace, true),
            Some(".")
        );
        write(&path, &migrated).unwrap();
        assert_eq!(read(&path).unwrap().shortcuts, migrated.shortcuts);
        old.shortcuts.preset = Preset::Custom;
        write(&path, &old).unwrap();
        assert_eq!(read(&path).unwrap().shortcuts, old.shortcuts);
        old.shortcuts.preset = Preset::Current;
        old.shortcuts.bindings.push(shortcuts::Binding {
            action: "find".into(),
            mode: Mode::Workspace,
            key: ",".into(),
            mac_key: None,
        });
        write(&path, &old).unwrap();
        let kept = read(&path).unwrap().shortcuts;
        assert_eq!(kept.key_for("find", Mode::Workspace, false), Some(","));
        assert_eq!(kept.key_for("previousFrame", Mode::Workspace, false), None);
        assert_eq!(kept.key_for("nextFrame", Mode::Workspace, false), Some("."));
    }

    #[test]
    fn timing_policy_defaults_for_old_settings_and_survives_general_writes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old.as_object_mut().unwrap().remove("timingRepair");
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(read(&path).unwrap().timing_repair, Default::default());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let options = vsf_application::quality::timing_fix::Options {
            start_tolerance_ms: 120,
            ..Default::default()
        };
        update(&path, |p| p.timing_repair = options).unwrap();
        save_draft(&path, Preferences::default()).unwrap();
        assert_eq!(read(&path).unwrap().timing_repair, options);
    }

    #[test]
    fn general_saves_preserve_stored_consent_even_with_a_stale_draft() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        for consent in [None, Some(false), Some(true)] {
            update(&path, |value| value.automatic_updates = consent).unwrap();
            let stale = Preferences {
                automatic_updates: Some(consent != Some(true)),
                show_quality_metrics: true,
                ..Preferences::default()
            };
            save_draft(&path, stale).unwrap();
            let stored = read(&path).unwrap();
            assert_eq!(stored.automatic_updates, consent);
            assert!(stored.show_quality_metrics);
        }
    }

    #[test]
    fn archived_sw3_settings_upgrade_on_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let saved = Preferences {
            quality: serde_json::from_str(include_str!(
                "../../tests/fixtures/subtitles/sw3-uk-vo-v0.1.0.vsfpreset"
            ))
            .unwrap(),
            timing: Timing {
                cue_gap_ms: 160,
                scene_before_ms: 120,
                scene_after_ms: 120,
                ..Timing::default()
            },
            ..Preferences::default()
        };
        let bytes = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(read(&path).unwrap().quality.id, "sw3-uk-en-subset");
        assert_eq!(fs::read(path).unwrap(), bytes);
    }

    #[test]
    fn old_preview_defaults_upgrade_without_writing_or_changing_custom_heights() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        for preset in [
            "timing",
            "editorAbove",
            "review",
            "translation",
            "bigPicture",
        ] {
            old["layout"][preset]["topPct"] = 13.0.into();
        }
        old["layout"]["review"]["topPct"] = 36.46.into();
        old["layout"]["review"]["topResized"] = true.into();
        old["layout"]["translation"]["topPct"] = 28.25.into();
        old["layout"]["editorAbove"]["topResized"] = true.into();
        let bytes = serde_json::to_vec(&old).unwrap();
        std::fs::write(&path, &bytes).unwrap();
        let upgraded = read(&path).unwrap();
        assert_eq!(upgraded.layout.timing.top_pct, 35.0);
        assert_eq!(upgraded.layout.big_picture.top_pct, 35.0);
        assert_eq!(upgraded.layout.editor_above.top_pct, 13.0);
        assert_eq!(upgraded.layout.review.top_pct, 36.46);
        assert_eq!(upgraded.layout.translation.top_pct, 28.25);
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        update(&path, |_| {}).unwrap();
        assert_eq!(read(&path).unwrap().layout, upgraded.layout);
    }

    #[test]
    fn appearance_migrates_without_writes_and_roundtrips_independently_of_layout() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["version"] = 5.into();
        old.as_object_mut().unwrap().remove("appearance");
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            read(&path).unwrap().appearance,
            appearance::Appearance::default()
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        for theme in [
            appearance::Theme::System,
            appearance::Theme::Light,
            appearance::Theme::Dark,
        ] {
            update(&path, |p| {
                p.appearance.theme = theme;
                p.appearance.density = appearance::Density::Comfortable;
                p.appearance.custom_title_bar = true;
            })
            .unwrap();
            update(&path, |p| p.layout.timing.wave_pct = 52.).unwrap();
            let restored = read(&path).unwrap();
            assert_eq!(restored.appearance.theme, theme);
            assert_eq!(
                restored.appearance.density,
                appearance::Density::Comfortable
            );
            assert!(restored.appearance.custom_title_bar);
            assert_eq!(
                restored.layout.timing.columns.density,
                layout::columns::Density::Compact
            );
        }
        let mut invalid = serde_json::to_value(read(&path).unwrap()).unwrap();
        invalid["appearance"]["theme"] = "unknown".into();
        fs::write(&path, serde_json::to_vec(&invalid).unwrap()).unwrap();
        assert!(read(&path).is_err());
    }
    #[test]
    fn interface_language_defaults_to_automatic_and_survives_other_writes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["appearance"]
            .as_object_mut()
            .unwrap()
            .remove("uiLanguage");
        fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();
        assert_eq!(read(&path).unwrap().appearance.ui_language, None);
        // The previous release rejects unknown appearance fields, even null.
        save_consent(&path, true).unwrap();
        let appearance = || {
            let saved: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            saved["appearance"].clone()
        };
        assert_eq!(appearance(), old["appearance"]);
        for code in ["fr", "fr-CA", "zz"] {
            update(&path, |p| p.appearance.ui_language = Some(code.into())).unwrap();
            save_consent(&path, true).unwrap();
            assert_eq!(
                read(&path).unwrap().appearance.ui_language.as_deref(),
                Some(code)
            );
        }
        assert!(update(&path, |p| p.appearance.ui_language = Some("../fr".into())).is_err());
        assert_eq!(
            read(&path).unwrap().appearance.ui_language.as_deref(),
            Some("zz")
        );
        update(&path, |p| p.appearance.ui_language = None).unwrap();
        assert_eq!(appearance(), old["appearance"]);
    }

    #[test]
    fn version_four_layout_migrates_without_rewriting_or_losing_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["version"] = 4.into();
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(migrated.version, 6);
        assert!(migrated.layout.custom.is_none());
        assert_eq!(
            serde_json::to_value(migrated.shortcuts).unwrap(),
            old["shortcuts"]
        );
        assert_eq!(
            serde_json::to_value(migrated.quality).unwrap(),
            old["quality"]
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
    #[test]
    fn version_three_shortcuts_migrate_and_rebinding_survives_reload() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["version"] = 3.into();
        old.as_object_mut().unwrap().remove("shortcuts");
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(migrated.version, 6);
        assert_eq!(migrated.shortcuts, shortcuts::Shortcuts::default());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        update(&path, |value| {
            value.shortcuts.preset = shortcuts::Preset::Custom;
            value
                .shortcuts
                .bindings
                .iter_mut()
                .find(|binding| {
                    binding.action == "splitCue" && binding.mode == shortcuts::Mode::Global
                })
                .unwrap()
                .key = "CmdOrCtrl+Shift+L".into();
        })
        .unwrap();
        let restored = read(&path).unwrap();
        assert_eq!(
            restored
                .shortcuts
                .key_for("splitCue", shortcuts::Mode::Global, false),
            Some("CmdOrCtrl+Shift+L")
        );
        let saved = fs::read(&path).unwrap();
        assert!(
            update(&path, |value| value
                .shortcuts
                .bindings
                .iter_mut()
                .find(|binding| binding.action == "splitCue")
                .unwrap()
                .key = "CmdOrCtrl+S".into())
            .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), saved);
    }
    #[test]
    fn version_one_layout_migrates_without_writing_and_invalid_sizes_preserve_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["version"] = 1.into();
        old.as_object_mut().unwrap().remove("layout");
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(migrated.version, 6);
        assert_eq!(migrated.layout, LayoutPreferences::default());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        update(&path, |p| {
            p.layout.active = layout::Preset::BigPicture;
            p.layout.big_picture.wave_pct = 29.0;
        })
        .unwrap();
        let saved = fs::read(&path).unwrap();
        assert_eq!(read(&path).unwrap().layout.big_picture.wave_pct, 29.0);
        assert!(update(&path, |p| p.layout.timing.top_pct = f64::NAN).is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
        assert!(update(&path, |p| p.layout.timing.top_pct = 100.0).is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
    }
    #[test]
    fn version_two_columns_migrate_without_rewriting_and_preserve_preset_sizes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old["version"] = 2.into();
        for preset in [
            "timing",
            "editorAbove",
            "review",
            "translation",
            "bigPicture",
        ] {
            old["layout"][preset]
                .as_object_mut()
                .unwrap()
                .remove("columns");
        }
        old["layout"]["translation"]["wavePct"] = 45.into();
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(migrated.version, 6);
        assert_eq!(migrated.layout.translation.wave_pct, 45.0);
        assert_eq!(
            migrated.layout.timing.columns,
            layout::columns::Columns::default()
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        update(&path, |p| {
            p.layout.translation.columns.items.swap(1, 4);
            p.layout.translation.columns.items[1].visible = true;
            p.layout.translation.columns.items[1].width = 150;
        })
        .unwrap();
        let saved = read(&path).unwrap();
        assert_eq!(
            saved.layout.timing.columns,
            layout::columns::Columns::default()
        );
        assert_eq!(
            saved.layout.translation.columns.items[1].id,
            layout::columns::ColumnId::Duration
        );
        assert_eq!(saved.layout.translation.columns.items[1].width, 150);
        let bytes = fs::read(&path).unwrap();
        assert!(update(&path, |p| p.layout.timing.columns.items[0].visible = false).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
    #[test]
    fn independent_layout_and_word_updates_preserve_each_other() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                barrier.wait();
                for size in 20..40 {
                    update(&path, |p| p.layout.timing.top_pct = f64::from(size)).unwrap();
                }
            });
            scope.spawn(|| {
                barrier.wait();
                update(&path, |p| {
                    p.personal_words.french = vec!["Élodiex".into()];
                    p.auto_scan_scenes = false;
                })
                .unwrap();
            });
        });
        let saved = read(&path).unwrap();
        assert_eq!(saved.layout.timing.top_pct, 39.0);
        assert_eq!(saved.personal_words.french, ["Élodiex"]);
        assert!(!saved.auto_scan_scenes);
        assert_eq!(saved.quality, Preferences::default().quality);
    }
    fn attached_rules(
        root: &Path,
    ) -> (
        crate::document::Documents,
        crate::project::Projects,
        crate::quality_profile::Policy,
    ) {
        let docs = crate::document::Documents::default();
        let defaults = Preferences::default();
        write(&root.join("settings-v1.json"), &defaults).unwrap();
        docs.initialize_quality(defaults.policy().unwrap()).unwrap();
        let media = root.join("clip.mkv");
        fs::write(&media, b"fixture").unwrap();
        let media = media.canonicalize().unwrap();
        let profile = crate::quality_profile::Profile::builtin("sw3-uk-en-subset").unwrap();
        let timing = Timing {
            cue_gap_ms: 160,
            scene_before_ms: 120,
            scene_after_ms: 120,
            ..Timing::default()
        };
        let policy = crate::quality_profile::Policy::new(profile, timing).unwrap();
        let path = root.join("rules.vsfproject");
        fs::write(&path, serde_json::to_vec(&serde_json::json!({
            "version":1,"mediaPath":"clip.mkv","mediaIdentity":crate::project::identify(&media).unwrap(),
            "positionSeconds":0, "options":{"waveformStart":0,"waveformSpan":20,
            "followPlayback":false,"followSubtitle":false,"showScenes":true,"timing":policy.timing,"quality":policy.profile}
        })).unwrap()).unwrap();
        let projects = crate::project::Projects::default();
        let staged = projects.open(&path).unwrap();
        docs.attach_quality_project(&projects, staged.token, 0, 0, Some(&media), 0)
            .unwrap();
        (docs, projects, policy)
    }

    #[test]
    fn attached_appearance_and_default_saves_preserve_project_rules_until_detach() {
        let dir = tempfile::tempdir().unwrap();
        let (docs, projects, project) = attached_rules(dir.path());
        let path = dir.path().join("settings-v1.json");
        let original = Preferences::default().policy().unwrap();
        let mut preferences = read(&path).unwrap();
        preferences.appearance.theme = appearance::Theme::Light;
        let save = |value: Preferences| {
            let epoch = docs.quality_settings().unwrap().current.epoch;
            let baseline = read(&path).unwrap();
            docs.sync_preferences(Some((epoch, None)), || {
                save_general_preferences(&path, &baseline, &value, |_, write| write())
            })
        };
        save(preferences.clone()).unwrap();
        assert_eq!(read(&path).unwrap().policy().unwrap(), original);
        assert_eq!(
            read(&path).unwrap().appearance.theme,
            appearance::Theme::Light
        );
        assert_eq!(docs.default_quality_policy().unwrap(), original);
        assert_eq!(docs.quality_context().unwrap().profile, project.profile);
        assert_eq!(docs.quality_context().unwrap().timing, project.timing);
        preferences.quality = preferences
            .quality
            .custom("alternate".into(), "Alternate".into());
        preferences.quality.rules.lines.maximum_characters = 57;
        preferences.timing.cue_gap_ms = 96;
        preferences.quality.timing.cue_gap_ms = 96;
        let updated = preferences.policy().unwrap();
        save(preferences).unwrap();
        assert_eq!(read(&path).unwrap().policy().unwrap(), updated);
        let state = docs.quality_settings().unwrap();
        assert!(state.project_owned);
        assert_eq!(state.defaults, updated);
        assert_eq!(state.current.profile, project.profile);
        assert_eq!(state.current.timing, project.timing);
        let status = docs.apply(crate::document::Action::Status, 0, 0).unwrap();
        assert!(
            serde_json::to_value(status)
                .unwrap()
                .get("projectRulesDirty")
                .is_none()
        );
        docs.detach_quality_project(&projects).unwrap();
        let detached = docs.quality_settings().unwrap();
        assert!(!detached.project_owned);
        assert_eq!(detached.current.profile, updated.profile);
        assert_eq!(detached.current.timing, updated.timing);
    }

    #[test]
    fn failed_defaults_write_preserves_attached_settings_and_epoch() {
        let dir = tempfile::tempdir().unwrap();
        let (docs, _, _) = attached_rules(dir.path());
        let before = docs.quality_settings().unwrap();
        let different = crate::quality_profile::Policy::new(
            before.current.profile.clone(),
            before.current.timing.clone(),
        )
        .unwrap();
        let bytes = fs::read(dir.path().join("settings-v1.json")).unwrap();
        assert!(
            docs.apply_quality_defaults(before.current.epoch, different, || Err(
                "failed persist".into()
            ))
            .is_err()
        );
        assert_eq!(
            serde_json::to_value(docs.quality_settings().unwrap()).unwrap(),
            serde_json::to_value(before).unwrap()
        );
        assert_eq!(
            fs::read(dir.path().join("settings-v1.json")).unwrap(),
            bytes
        );
    }

    #[test]
    fn project_apply_guards_epoch_marks_unsaved_and_preserves_settings_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let (docs, _, _) = attached_rules(dir.path());
        let path = dir.path().join("settings-v1.json");
        let before = fs::read(&path).unwrap();
        let state = docs.quality_settings().unwrap();
        let edited = docs
            .apply_project_policy(state.current.epoch, state.defaults.clone())
            .unwrap();
        let edited = serde_json::to_value(edited).unwrap();
        assert_eq!(edited["projectRulesDirty"], true);
        assert_eq!(edited["dirty"], false);
        assert_eq!(edited["canUndo"], false);
        assert!(
            docs.apply(crate::document::Action::Close { discard: false }, 0, 0)
                .is_err()
        );
        assert!(
            docs.apply_project_policy(state.current.epoch, state.defaults.clone())
                .is_err()
        );
        assert!(docs.quality_settings().unwrap().project_owned);
        assert_eq!(docs.default_quality_policy().unwrap(), state.defaults);
        assert_eq!(fs::read(&path).unwrap(), before);
        // The edited project now has values equal to defaults but is still project-owned.
        let mut changed_defaults = read(&path).unwrap();
        changed_defaults.quality = changed_defaults
            .quality
            .custom("new-default".into(), "New default".into());
        docs.apply_quality_defaults(
            docs.quality_context().unwrap().epoch,
            changed_defaults.policy().unwrap(),
            || save_draft(&path, changed_defaults).map_err(|error| format!("{error:?}")),
        )
        .unwrap();
        assert_eq!(
            docs.quality_context().unwrap().profile,
            state.defaults.profile
        );
        assert!(
            docs.with_project_subtitle::<()>(
                None,
                |_, _, _, _, _| Err("failed publication".into())
            )
            .is_err()
        );
        assert!(
            docs.apply(crate::document::Action::Close { discard: false }, 0, 0)
                .is_err()
        );
        docs.with_project_subtitle(None, |ctx, _, _, _, _| {
            assert_eq!(ctx.profile, state.defaults.profile);
            assert_eq!(ctx.timing, state.defaults.timing);
            Ok(())
        })
        .unwrap();
        docs.apply(crate::document::Action::Close { discard: false }, 0, 0)
            .unwrap();
    }

    #[test]
    fn personal_words_roundtrip_but_ignores_are_session_only_and_failed_writes_preserve_both() {
        use crate::{document::Documents, language_tools::Change};
        use vsf_application::language::{Language, WordLists};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let preferences = Preferences {
            personal_words: WordLists {
                french: vec!["Élodiex".into()],
                ..WordLists::default()
            },
            ..Preferences::default()
        };
        write(&path, &preferences).unwrap();
        let docs = Documents::default();
        let restored = read(&path).unwrap();
        docs.initialize_preferences(restored.policy().unwrap(), restored.personal_words)
            .unwrap();
        let epoch = docs.quality_context().unwrap().epoch;
        docs.language_words_change(
            epoch,
            Change::Ignore {
                language: Language::French,
                word: "Fanword".into(),
            },
            |_| panic!("session ignores must not write"),
        )
        .unwrap();
        let epoch = docs.quality_context().unwrap().epoch;
        let before = fs::read(&path).unwrap();
        assert!(
            docs.language_words_change(
                epoch,
                Change::Remember {
                    language: Language::French,
                    word: "Namex".into()
                },
                |_| Err("injected failure".to_owned().into())
            )
            .is_err()
        );
        assert_eq!(docs.quality_context().unwrap().epoch, epoch);
        assert_eq!(fs::read(&path).unwrap(), before);
        docs.language_words_change(
            epoch,
            Change::Remember {
                language: Language::French,
                word: "Namex".into(),
            },
            |edit| edit.persist(&path),
        )
        .unwrap();
        let fresh = Documents::default();
        let restored = read(&path).unwrap();
        fresh
            .initialize_preferences(restored.policy().unwrap(), restored.personal_words)
            .unwrap();
        let words = fresh.language_words().unwrap();
        assert_eq!(words.personal.french, ["Élodiex", "Namex"]);
        assert!(words.ignored.french.is_empty());
        assert_eq!(docs.language_words().unwrap().ignored.french, ["Fanword"]);
        let saved = fs::read(&path).unwrap();
        let mut oversized = read(&path).unwrap();
        oversized.personal_words.english_us = (0..2046u32)
            .map(|i| {
                let mut word: String = [i / 676, i / 26 % 26, i % 26]
                    .into_iter()
                    .map(|n| char::from_u32(0x10428 + n).unwrap())
                    .collect();
                word.push_str(&"\u{10428}".repeat(29));
                word
            })
            .collect();
        oversized.personal_words.validate().unwrap();
        assert!(
            write(&path, &oversized)
                .unwrap_err()
                .contains("exceeds limit")
        );
        assert_eq!(fs::read(&path).unwrap(), saved);
        let mut legacy = serde_json::to_value(Preferences::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("personalWords");
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        assert_eq!(read(&path).unwrap().personal_words, WordLists::default());
    }
    #[test]
    fn old_timing_preferences_migrate_without_writes_and_invalid_profiles_preserve_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut old = serde_json::to_value(Preferences::default()).unwrap();
        old.as_object_mut().unwrap().remove("quality");
        old.as_object_mut().unwrap().remove("showQualityMetrics");
        old["timing"]["cueGapMs"] = 167.into();
        let bytes = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &bytes).unwrap();
        let migrated = read(&path).unwrap();
        assert_eq!(migrated.quality.id, "legacy-workspace-timing");
        assert_eq!(
            migrated.quality.rules,
            crate::quality_profile::Profile::default().rules
        );
        assert_eq!(migrated.quality.timing.cue_gap_ms, 167);
        assert!(migrated.show_quality_metrics);
        assert_eq!(fs::read(&path).unwrap(), bytes);
        write(&path, &migrated).unwrap();
        let saved = fs::read(&path).unwrap();
        assert_eq!(read(&path).unwrap().quality, migrated.quality);
        let mut mismatch = migrated.clone();
        mismatch.timing.cue_gap_ms = 80;
        assert!(write(&path, &mismatch).is_err());
        assert_eq!(fs::read(&path).unwrap(), saved);
        let mut invalid = serde_json::to_value(&migrated).unwrap();
        invalid["quality"]["textAlgorithm"] = "unknown".into();
        let bytes = serde_json::to_vec(&invalid).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert!(read(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::write(&path, vec![b' '; 256 * 1024 + 1]).unwrap();
        assert!(read(&path).err().unwrap().contains("limit"));
    }
    #[test]
    fn defaults_roundtrip_and_failed_write_preserves_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        assert!(read(&path).unwrap().auto_scan_scenes);
        let value = Preferences {
            auto_scan_scenes: false,
            scene_detail: Detail::Reduced,
            ..Preferences::default()
        };
        write(&path, &value).unwrap();
        let restored = read(&path).unwrap();
        assert!(!restored.auto_scan_scenes);
        assert!(matches!(restored.scene_detail, Detail::Reduced));
        let original = fs::read(&path).unwrap();
        let mut invalid = value;
        invalid.timing.cue_gap_ms = 10_001;
        assert!(write(&path, &invalid).is_err());
        assert_eq!(fs::read(&path).unwrap(), original);
        assert!(write(dir.path(), &Preferences::default()).is_err());
        fs::write(&path, b"invalid").unwrap();
        assert!(read(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"invalid");
    }
}
