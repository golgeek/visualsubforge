//! Selected-cue fixes reuse the bounded timing-proposal worker and acceptance
//! lock order. No second accepted editor or additional background worker.
use crate::{
    document::{Documents, Snapshot, TimingStartError},
    ipc_number::{SafeI64, SafeU64},
    quality_check::Key,
    timing_review::{self, Phase, Purpose},
};
use serde::{Deserialize, Serialize};
use tauri::Manager;
#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Origin {
    #[default]
    Automatic,
    User,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CueFixesView {
    pub id: SafeU64,
    pub key: Key,
    pub phase: Phase,
    pub error: Option<String>,
    pub cue_id: Option<String>,
    pub scene_snapshot: crate::scenes::SceneSnapshot,
    pub provisional: bool,
    pub fixed: u32,
    pub remaining: u32,
    pub reflowed: bool,
    pub language_corrections: u32,
    pub start_delta_ms: SafeI64,
    pub end_delta_ms: SafeI64,
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn cue_fixes_start(
    app: tauri::AppHandle,
    session: SafeU64,
    generation: SafeU64,
    revision: SafeU64,
    cue_id: SafeU64,
    origin: Option<Origin>,
) -> Result<SafeU64, TimingStartError> {
    tauri::async_runtime::spawn_blocking(move || {
        timing_review::start_in_context(&app, session, |documents, scenes| {
            documents.cue_fixes_start(
                generation.get(),
                revision.get(),
                scenes,
                subtitle_core::CueId(cue_id.get()),
                origin.unwrap_or_default(),
            )
        })
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn cue_fixes_view(
    app: tauri::AppHandle,
    id: SafeU64,
) -> Result<CueFixesView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        timing_review::with_current(&app, id.get(), Purpose::CueFixes, |documents| {
            documents.cue_fixes_view(id.get())
        })
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn cue_fixes_accept(
    app: tauri::AppHandle,
    id: SafeU64,
) -> Result<Snapshot, timing_review::TimingApplyError> {
    tauri::async_runtime::spawn_blocking(move || {
        timing_review::accept_current(&app, id.get(), Purpose::CueFixes)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn cue_fixes_cancel(app: tauri::AppHandle, id: SafeU64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>()
            .timing_repair_cancel(id.get(), Purpose::CueFixes)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_slot_wait(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
) -> Result<(), String> {
    documents.timing_slot_wait(id.get()).await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_slot_cancel_wait(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
) -> Result<(), String> {
    documents.timing_slot_cancel_wait(id.get())
}
