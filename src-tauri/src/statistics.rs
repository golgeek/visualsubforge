//! Generated transport only; the document owner handles snapshot and job lifetime.
use crate::{document::Documents, ipc_number::SafeU64, quality_check::Key};
use serde::Serialize;
use tauri::Manager;
use vsf_application::quality::{
    Finding,
    statistics::{Selection, Summary},
};
pub(crate) const SCENE_CHANGED: &str = "Scene evidence changed. Recalculate statistics.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Phase {
    Preparing,
    Ready,
    Cancelling,
    Cancelled,
    Stale,
    Failed,
    Closed,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StatisticsView {
    pub id: SafeU64,
    pub key: Key,
    pub session: SafeU64,
    pub phase: Phase,
    pub scene_snapshot: crate::scenes::SceneSnapshot,
    pub error: Option<String>,
    pub summary: Option<Summary>,
    pub offset: u32,
    #[serde(serialize_with = "crate::quality_check::serialize_findings")]
    #[specta(type = Vec<crate::quality_check::FindingView<'static>>)]
    pub findings: Vec<Finding>,
}
#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub(crate) enum StatisticsStartError {
    DocumentChanged,
    Busy,
    InvalidScope(String),
    Other(String),
}
impl From<String> for StatisticsStartError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}
impl From<&str> for StatisticsStartError {
    fn from(message: &str) -> Self {
        Self::Other(message.into())
    }
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn statistics_start(
    app: tauri::AppHandle,
    session: SafeU64,
    generation: SafeU64,
    revision: SafeU64,
    selection: Selection,
) -> Result<SafeU64, StatisticsStartError> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = app
            .state::<crate::media::Media>()
            .with_context(session.get(), |path| {
                let scenes = app
                    .state::<crate::scenes::Scenes>()
                    .capture_quality(session.get(), path.is_some())?;
                Ok(app.state::<Documents>().statistics_start(
                    generation.get(),
                    revision.get(),
                    scenes,
                    selection,
                ))
            })??;
        Ok(id.try_into()?)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub(crate) enum StatisticsViewError {
    SceneSuperseded(String),
    Other(String),
}
impl StatisticsViewError {
    pub(crate) fn superseded(_: crate::scenes::SceneSnapshot) -> Self {
        Self::SceneSuperseded(SCENE_CHANGED.into())
    }
}
impl From<String> for StatisticsViewError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}
impl From<&str> for StatisticsViewError {
    fn from(message: &str) -> Self {
        Self::Other(message.into())
    }
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn statistics_view(
    app: tauri::AppHandle,
    id: SafeU64,
    offset: u32,
    limit: u32,
) -> Result<StatisticsView, StatisticsViewError> {
    tauri::async_runtime::spawn_blocking(move || {
        let docs = app.state::<Documents>();
        let key = docs.statistics_context(id.get())?;
        let result = app
            .state::<crate::media::Media>()
            .with_context(key.session, |path| {
                if path.is_some() != key.attached {
                    return Err("Media changed after statistics; calculate again".into());
                }
                Ok(app.state::<crate::scenes::Scenes>().with_evidence_current(
                    key,
                    StatisticsViewError::superseded,
                    || Ok(docs.statistics_view(id.get(), offset, limit)),
                ))
            });
        match result.map_err(StatisticsViewError::from).and_then(|v| v) {
            Ok(view) => view.map_err(Into::into),
            Err(error) => {
                let _ = docs.statistics_cancel(id.get());
                Err(error)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn statistics_cancel(app: tauri::AppHandle, id: SafeU64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>().statistics_cancel(id.get())
    })
    .await
    .map_err(|e| e.to_string())?
}
