//! Thin desktop composition for immutable shared timing proposals. All capture,
//! projection and acceptance work is off the UI thread.
use crate::{
    document::{Documents, Snapshot, TimingStartError},
    ipc_number::SafeU64,
};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use vsf_application::quality::{
    scene::SceneCoverage,
    timing_fix::{
        self, Families, Options,
        review::{Counts, ManualRow, Row},
    },
};

pub(crate) const SCENE_CHANGED: &str =
    "New scene data arrived while applying. Apply again to recheck.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Phase {
    Preparing,
    Reviewing,
    Cancelling,
    Cancelled,
    Stale,
    Failed,
    Accepted,
    Closed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Purpose {
    Fix,
    Batch,
    CueFixes,
}
#[derive(Clone, Copy, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Section {
    Changes,
    Manual,
}
#[derive(Clone, Default, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Input {
    pub families: Families,
    pub options: Options,
    pub scope: Option<Vec<SafeU64>>,
    #[serde(default)]
    pub toggled: Vec<u32>,
    #[serde(default)]
    pub toggled_against: Option<crate::scenes::SceneSnapshot>,
    #[serde(default)]
    pub omit_trades: bool,
}
#[cfg(test)]
impl Input {
    pub(crate) fn preset(gaps: bool, speed: bool, shots: bool) -> Self {
        Self {
            families: Families { gaps, speed, shots },
            ..Self::default()
        }
    }
}
impl Input {
    pub fn domain(&self) -> Result<timing_fix::Request, String> {
        if self.scope.as_ref().is_some_and(|s| s.len() > 100000) || self.toggled.len() > 100000 {
            return Err("Timing review exceeds 100,000 cues".into());
        }
        self.options.validate().map_err(|e| e.to_string())?;
        Ok(timing_fix::Request {
            families: self.families,
            options: self.options,
            scope: self.scope.as_ref().map(|ids| {
                ids.iter()
                    .map(|id| subtitle_core::CueId(id.get()))
                    .collect()
            }),
        })
    }
}
#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FixFailure {
    UnknownTimingUnit,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FixView {
    pub key: crate::quality_check::Key,
    pub profile: vsf_application::quality::Profile,
    pub profile_hash: String,
    pub id: SafeU64,
    pub phase: Phase,
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<FixFailure>,
    pub selection_error: Option<String>,
    pub selection_conflicts: Vec<u32>,
    pub scene_snapshot: crate::scenes::SceneSnapshot,
    pub coverage: Option<SceneCoverage>,
    pub before: Counts,
    pub after: Counts,
    pub total: u32,
    pub changed: u32,
    pub manual_count: u32,
    pub trades: u32,
    pub withheld_all: bool,
    pub without_trades_toggles: Vec<u32>,
    pub offset: u32,
    pub rows: Vec<Row>,
    pub manual: Vec<ManualRow>,
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_fix_start(
    app: tauri::AppHandle,
    session: SafeU64,
    generation: SafeU64,
    revision: SafeU64,
    input: Input,
) -> Result<SafeU64, TimingStartError> {
    tauri::async_runtime::spawn_blocking(move || {
        input.domain()?;
        start_in_context(&app, session, |documents, scenes| {
            documents.timing_fix_start(generation.get(), revision.get(), scenes, input)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// The media owner guards its selection while Rust captures scenes and admits
// the document job. Keep its context failures distinct from typed admission.
pub(crate) fn start_in_context(
    app: &tauri::AppHandle,
    session: SafeU64,
    start: impl FnOnce(&Documents, crate::scenes::SceneCapture) -> Result<u64, TimingStartError>,
) -> Result<SafeU64, TimingStartError> {
    let id = app
        .state::<crate::media::Media>()
        .with_context(session.get(), |path| {
            let scenes = app
                .state::<crate::scenes::Scenes>()
                .capture_quality(session.get(), path.is_some())?;
            Ok(start(&app.state::<Documents>(), scenes))
        })??;
    Ok(id.try_into()?)
}
#[derive(Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TimingSignal {
    Released,
    Finished,
}

/// A retired proposal has already signalled. Each live caller gets its own withdrawable ticket.
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_proposal_watch(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
    purpose: Purpose,
    signal: TimingSignal,
) -> Result<Option<SafeU64>, String> {
    documents.timing_proposal_watch(id.get(), purpose, signal)
}

pub(crate) fn with_current<T>(
    app: &tauri::AppHandle,
    id: u64,
    purpose: Purpose,
    operation: impl FnOnce(&Documents) -> Result<T, String>,
) -> Result<T, String> {
    let documents = app.state::<Documents>();
    let (key, source) = documents.timing_repair_context(id, purpose)?;
    app.state::<crate::media::Media>()
        .with_context(key.session, |path| {
            if path.is_some() != key.attached {
                return Err("Media changed after timing preview".into());
            }
            // Shift only depends on the media session. Timing review pages can
            // show their immutable evidence until the media or stream changes.
            if purpose == Purpose::Batch {
                return operation(&documents);
            }
            app.state::<crate::scenes::Scenes>()
                .with_source_current(key, &source, || operation(&documents))
        })
}

#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub(crate) enum TimingApplyError {
    PublicationRace(String),
    SceneChanged(String),
    Other(String),
}
impl From<String> for TimingApplyError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}
impl From<&str> for TimingApplyError {
    fn from(message: &str) -> Self {
        Self::Other(message.into())
    }
}
pub(crate) const SOURCE_CHANGED: &str = "Scene source changed. Review the timing changes again.";
impl TimingApplyError {
    pub(crate) fn source_changed() -> Self {
        Self::SceneChanged(SOURCE_CHANGED.into())
    }
}

fn with_apply_media<T>(
    media: &crate::media::Media,
    key: crate::scenes::SceneKey,
    operation: impl FnOnce() -> Result<T, TimingApplyError>,
) -> Result<T, TimingApplyError> {
    media
        .with_context(key.session, |path| {
            Ok(if path.is_some() == key.attached {
                operation()
            } else {
                Err(TimingApplyError::source_changed())
            })
        })
        .map_err(|message| {
            if media.current_session() != key.session {
                TimingApplyError::source_changed()
            } else {
                message.into()
            }
        })?
}

pub(crate) fn commit_review(
    documents: &Documents,
    scenes: &crate::scenes::Scenes,
    latest: &crate::scenes::SceneCapture,
    id: u64,
    purpose: Purpose,
) -> Result<Snapshot, TimingApplyError> {
    scenes.with_evidence_current(
        latest.key,
        |current| {
            if latest.snapshot.same_source(&current) {
                TimingApplyError::PublicationRace(SCENE_CHANGED.into())
            } else {
                TimingApplyError::source_changed()
            }
        },
        || {
            documents
                .timing_repair_accept(id, purpose)
                .map_err(Into::into)
        },
    )
}

pub(crate) fn accept_current(
    app: &tauri::AppHandle,
    id: u64,
    purpose: Purpose,
) -> Result<Snapshot, TimingApplyError> {
    let documents = app.state::<Documents>();
    let (key, _) = documents.timing_repair_context(id, purpose)?;
    let media = app.state::<crate::media::Media>();
    let scenes = app.state::<crate::scenes::Scenes>();
    let latest = with_apply_media(&media, key, || {
        scenes
            .capture_quality(key.session, key.attached)
            .map_err(Into::into)
    })?;
    documents.revalidate_timing_scene(id, purpose, &latest)?;
    with_apply_media(&media, key, || {
        commit_review(&documents, &scenes, &latest, id, purpose)
    })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_fix_view(
    app: tauri::AppHandle,
    id: SafeU64,
    offset: u32,
    limit: u32,
    section: Section,
    preview_ids: Option<Vec<SafeU64>>,
) -> Result<FixView, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let preview_ids = crate::review_selection::preview_ids(preview_ids)?;
        with_current(&app, id.get(), Purpose::Fix, |documents| {
            documents.timing_fix_view_for_cues(
                id.get(),
                offset,
                limit,
                section,
                preview_ids.as_ref(),
            )
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_fix_accept(
    app: tauri::AppHandle,
    id: SafeU64,
) -> Result<Snapshot, TimingApplyError> {
    tauri::async_runtime::spawn_blocking(move || accept_current(&app, id.get(), Purpose::Fix))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_fix_cancel(app: tauri::AppHandle, id: SafeU64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Documents>()
            .timing_repair_cancel(id.get(), Purpose::Fix)
    })
    .await
    .map_err(|e| e.to_string())?
}
