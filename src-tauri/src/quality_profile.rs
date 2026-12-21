//! Desktop policy projection and bounded profile-file commands. Rules remain in
//! the shared application crate; Documents owns the accepted workspace snapshot.
use crate::timing_preset::{PresetFailure, Settings as Timing};
use serde::Serialize;
use tauri::Manager;
pub(crate) use vsf_application::quality::Profile;

type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Default, PartialEq, Serialize, specta::Type)]
pub(crate) struct Policy {
    pub profile: Profile,
    pub timing: Timing,
}
impl Policy {
    pub fn new(profile: Profile, timing: Timing) -> Result<Self> {
        profile.validate().map_err(|e| e.to_string())?;
        timing.validate()?;
        let policy = Self { profile, timing };
        if policy.profile.timing != policy.thresholds() {
            return Err("Quality and timing thresholds differ; apply one effective profile".into());
        }
        Ok(policy)
    }
    fn thresholds(&self) -> vsf_application::quality::profile::Timing {
        vsf_application::quality::profile::Timing {
            cue_gap_ms: self.timing.cue_gap_ms,
            scene_before_ms: self.timing.scene_before_ms,
            scene_after_ms: self.timing.scene_after_ms,
        }
    }
    /// Old settings/projects have timing only. Preserve those values and use
    /// explicitly named default quality rules, never a fabricated historical norm.
    pub fn legacy(timing: Timing, origin: &str) -> Result<Self> {
        timing.validate()?;
        let mut policy = Self {
            timing,
            ..Self::default()
        };
        if policy.profile.timing != policy.thresholds() {
            policy.profile = policy.profile.custom(
                format!("legacy-{origin}-timing"),
                format!("Existing {origin} timing · default quality"),
            );
            policy.profile.timing = policy.thresholds();
        }
        Self::new(policy.profile, policy.timing)
    }
}

#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Context {
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub epoch: u64,
    pub profile: Profile,
    pub timing: Timing,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsData {
    pub current: Context,
    pub defaults: Policy,
    pub project_owned: bool,
    /// Available to the unsaved-work dialog when Discard must restore project rules.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saved_project_rules: Option<Policy>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovered_save: Option<crate::preferences::SavedPreferences>,
    pub builtins: Vec<Profile>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn quality_settings(
    app: tauri::AppHandle,
    recover_save: Option<String>,
) -> Result<SettingsData> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::document::Documents>()
            .quality_settings_for(recover_save.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn project_quality_apply(
    app: tauri::AppHandle,
    epoch: crate::ipc_number::SafeU64,
    profile: Profile,
    timing: Timing,
) -> Result<crate::document::Snapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::document::Documents>()
            .apply_project_policy(epoch.get(), Policy::new(profile, timing)?)
    })
    .await
    .map_err(|e| e.to_string())?
}
impl From<vsf_application::quality::Error> for PresetFailure {
    fn from(error: vsf_application::quality::Error) -> Self {
        use vsf_application::quality::Error;
        match error {
            Error::Limit(_) => Self::TooLarge,
            Error::Invalid(detail) => Self::Quality { detail },
            other => Self::Detail {
                detail: other.to_string(),
            },
        }
    }
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn quality_profile_open(
    path: String,
) -> std::result::Result<Profile, PresetFailure> {
    tauri::async_runtime::spawn_blocking(move || {
        vsf_application::quality::read_profile(std::path::Path::new(&path))
            .map_err(PresetFailure::from)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn quality_profile_save(
    path: String,
    profile: Profile,
) -> std::result::Result<(), PresetFailure> {
    tauri::async_runtime::spawn_blocking(move || {
        vsf_application::quality::write_profile(std::path::Path::new(&path), &profile)
            .map_err(PresetFailure::from)
    })
    .await
    .map_err(|e| e.to_string())?
}
