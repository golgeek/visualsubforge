//! Typed conversion review/export adapters. Preparation and publication reuse the
//! document review owner; handlers never perform filesystem work on the UI thread.
use crate::{document::Documents, ipc_number::SafeU64, quality_check::Key};
use serde::Serialize;

#[derive(serde::Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StlRequest {
    pub settings: vsf_application::conversion::StlSettings,
    pub profile: String,
    pub last_picture: String,
    #[serde(default)]
    pub normalize_open_attributes: bool,
}

// Retrieved once per review, never sent on the 400 ms status poll.
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StlProof {
    pub frames: Vec<vsf_application::conversion::StlFrame>,
    // The desktop only checks one generated TTI per cue (max 65,535); all
    // counts and offsets fit the u32 wire representation.
    pub quality: Option<vsf_application::stl_check::profile::ProfileReport>,
    pub passed: bool,
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn stl_cue_layout(
    app: tauri::AppHandle,
    generation: SafeU64,
    revision: SafeU64,
    cue_id: SafeU64,
) -> Result<(u32, Option<vsf_application::conversion::StlPlacement>), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (source, cue) = app.state::<Documents>().authoring_cue(
            generation.get(),
            revision.get(),
            cue_id.get(),
        )?;
        Ok(vsf_application::conversion::stl_cue_layout(&cue, &source))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn stl_proof(app: tauri::AppHandle, id: SafeU64) -> Result<StlProof, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Documents>().stl_proof(id.get()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn stl_save(
    app: tauri::AppHandle,
    id: SafeU64,
    path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>()
            .stl_save(id.get(), std::path::Path::new(&path))
    })
    .await
    .map_err(|e| e.to_string())?
}

use tauri::Manager;
use vsf_application::conversion::{ConversionOptions, ConversionReport};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ConversionPhase {
    Preparing,
    Reviewing,
    Publishing,
    Published,
    Cancelling,
    Cancelled,
    Stale,
    Failed,
    Closed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ExportFailure {
    Destination,
    Directory,
    Extension,
    Protected,
    Busy,
    Write,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConversionReview {
    pub id: SafeU64,
    pub key: Key,
    pub phase: ConversionPhase,
    pub options: ConversionOptions,
    pub report: Option<ConversionReport>,
    pub output_path: Option<String>,
    pub error: Option<String>,
    pub export_failure: Option<ExportFailure>,
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn conversion_start(
    app: tauri::AppHandle,
    generation: SafeU64,
    revision: SafeU64,
    options: ConversionOptions,
    studio: Option<StlRequest>,
) -> Result<SafeU64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>()
            .conversion_start(generation.get(), revision.get(), options, studio)?
            .try_into()
            .map_err(str::to_owned)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn conversion_view(
    app: tauri::AppHandle,
    id: SafeU64,
) -> Result<ConversionReview, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Documents>().conversion_view(id.get()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn conversion_cancel(app: tauri::AppHandle, id: SafeU64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>().conversion_cancel(id.get())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn conversion_publish(
    app: tauri::AppHandle,
    id: SafeU64,
    path: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>().conversion_publish(id.get(), &path)
    })
    .await
    .map_err(|e| e.to_string())?
}
