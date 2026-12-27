//! Thin generated IPC for the document-owned, bounded quality worker.
use crate::ipc_number::{SafeI64, SafeU64};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use vsf_application::quality::metrics::{Rate, Rating};
use vsf_application::quality::{CueMetrics, Finding, Profile, Rule, Severity};

pub(crate) const SCENE_CHANGED: &str = "Scene evidence changed. Run the quality check again.";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Key {
    pub generation: crate::ipc_number::SafeU64,
    pub revision: crate::ipc_number::SafeU64,
    pub epoch: crate::ipc_number::SafeU64,
    pub loaded: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Draft {
    pub cue_id: crate::ipc_number::SafeU64,
    pub start_ms: crate::ipc_number::SafeU64,
    pub end_ms: crate::ipc_number::SafeU64,
    pub text: String,
}

#[derive(Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct TimingMetricRequest {
    pub session: SafeU64,
    pub generation: SafeU64,
    pub revision: SafeU64,
    pub cue_id: SafeU64,
    pub start_ms: SafeU64,
    pub end_ms: SafeU64,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TimingMetric {
    cps: Rate,
    rs: Rate,
    rating: Option<Rating>,
    previous_gap_ms: Option<SafeI64>,
    next_gap_ms: Option<SafeI64>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_metric(
    app: tauri::AppHandle,
    request: TimingMetricRequest,
) -> Result<TimingMetric, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let session = request.session.get();
        media.with_context(session, |_| Ok(()))?;
        let value = app
            .state::<crate::document::Documents>()
            .timing_metrics(request)?;
        media.with_context(session, |_| {
            Ok(TimingMetric {
                cps: value.cps,
                rs: value.rs,
                rating: value.rating,
                previous_gap_ms: value.previous_gap_ms.map(SafeI64::try_from).transpose()?,
                next_gap_ms: value.next_gap_ms.map(SafeI64::try_from).transpose()?,
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Clone, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum DraftChange {
    Clear,
    Update { value: Draft },
}
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    pub session: crate::ipc_number::SafeU64,
    pub generation: crate::ipc_number::SafeU64,
    pub revision: crate::ipc_number::SafeU64,
    pub run: bool,
    pub restart: bool,
    pub offset: u32,
    pub limit: u32,
    pub metrics_offset: u32,
    pub metrics_limit: u32,
    pub selected: Option<crate::ipc_number::SafeU64>,
    #[serde(default)]
    pub selected_offset: u32,
    pub rule: Option<Rule>,
    pub severity: Option<Severity>,
    pub draft: Option<DraftChange>,
    #[serde(default)]
    pub index_since: Option<crate::ipc_number::SafeU64>,
    #[serde(default)]
    pub after_worker: Option<crate::ipc_number::SafeU64>,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Metric {
    pub data: CueMetrics,
    pub line_count: u32,
    pub longest_line: u32,
    pub lines_truncated: bool,
}
impl From<&CueMetrics> for Metric {
    fn from(row: &CueMetrics) -> Self {
        // Do not clone an arbitrarily long line vector just to truncate it.
        let data = CueMetrics {
            cue_id: row.cue_id.clone(),
            cue_index: row.cue_index,
            start_ms: row.start_ms,
            end_ms: row.end_ms,
            duration_ms: row.duration_ms,
            reading_start_ms: row.reading_start_ms,
            effective_duration_ms: row.effective_duration_ms,
            characters: row.characters,
            line_characters: row.line_characters.iter().take(20).copied().collect(),
            empty: row.empty,
            cps: row.cps.clone(),
            rs: row.rs.clone(),
            rating: row.rating,
            next_cue_id: row.next_cue_id.clone(),
            gap_ms: row.gap_ms,
        };
        Self {
            data,
            line_count: row.line_characters.len() as u32,
            longest_line: row.line_characters.iter().copied().max().unwrap_or(0),
            lines_truncated: row.line_characters.len() > 20,
        }
    }
}
// Only bounded desktop pages expose the typed evidence. Borrow the original
// findings during serialization so the CLI keeps its existing report schema.
#[derive(Serialize, specta::Type)]
pub(crate) struct FindingView<'a> {
    #[serde(flatten)]
    pub(crate) finding: &'a Finding,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) expectation: Option<&'a vsf_application::quality::Expectation>,
}

pub(crate) fn serialize_findings<S: serde::Serializer>(
    findings: &[Finding],
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.collect_seq(findings.iter().map(|finding| FindingView {
        finding,
        expectation: finding.expectation.as_ref(),
    }))
}

/// Selected-cue projection is independent of the Problems filters. Speed rules
/// share one issue, while each other finding retains its own identity/detail.
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CueIssue {
    pub rule: Rule,
    #[serde(serialize_with = "serialize_findings")]
    #[specta(type = Vec<FindingView<'static>>)]
    pub findings: Vec<Finding>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CueIssues {
    pub cue_id: String,
    pub count: u32,
    pub offset: u32,
    pub issues: Vec<CueIssue>,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RuleCues {
    pub rule: Rule,
    pub cues: u32,
}
#[derive(Clone, Default, Serialize, specta::Type)]
pub(crate) struct IssueIndex {
    pub violations: Vec<String>,
    pub advisories: Vec<String>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct View {
    pub key: Key,
    pub id: crate::ipc_number::SafeU64,
    pub phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_id: Option<crate::ipc_number::SafeU64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue_index: Option<IssueIndex>,
    pub profile: Profile,
    pub profile_hash: Option<String>,
    pub scene_coverage: Option<vsf_application::quality::scene::SceneCoverage>,
    pub scene_snapshot: Option<crate::scenes::SceneSnapshot>,
    pub scene_pending_cues: u32,
    pub language_coverage: Option<vsf_application::language::Coverage>,
    pub error: Option<String>,
    pub findings_count: u32,
    pub timing_findings_count: u32,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub rule_cues: Vec<RuleCues>,
    pub affected_cues: u32,
    pub filtered_count: u32,
    pub filtered_cues: u32,
    pub offset: u32,
    #[serde(serialize_with = "serialize_findings")]
    #[specta(type = Vec<FindingView<'static>>)]
    pub findings: Vec<Finding>,
    pub metrics: Vec<Metric>,
    pub selected: Option<Metric>,
    pub selected_issues: Option<CueIssues>,
    pub previous_cue: Option<String>,
    pub next_cue: Option<String>,
    pub draft: Option<Metric>,
    pub draft_checking: bool,
    pub draft_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub draft_problem: Option<crate::document::CueTextProblem>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Phase {
    Idle,
    Checking,
    Ready,
    Cancelling,
    Cancelled,
    Failed,
    Closed,
}

// Use the same admission and projection path as a normal read. Only wait
// briefly for a warm worker, outside all locks. The frontend can wait for
// the returned worker ID as usual if the scan takes longer.
pub(crate) async fn read_after_edit(
    app: tauri::AppHandle,
    mut request: Request,
) -> Option<Box<View>> {
    request.restart = false;
    request.after_worker = None;
    request.draft = Some(DraftChange::Clear);
    let admitted = quality_read(app.clone(), request.clone()).await.ok()?;
    if admitted.phase == Phase::Checking {
        request.after_worker = Some(admitted.id);
        request.run = false;
        request.draft = None;
        if let Ok(Ok(view)) = tokio::time::timeout(
            std::time::Duration::from_millis(25),
            quality_read(app, request),
        )
        .await
        {
            return Some(Box::new(view));
        }
    }
    Some(Box::new(admitted))
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn quality_read(app: tauri::AppHandle, request: Request) -> Result<View, String> {
    if let Some(id) = request.after_worker {
        let docs = app.state::<crate::document::Documents>().inner().clone();
        let finished =
            tauri::async_runtime::spawn_blocking(move || docs.quality_completion(id.get()))
                .await
                .map_err(|e| e.to_string())??;
        if let Some(finished) = finished {
            finished.cancelled().await;
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::media::Media>()
            .with_context(request.session.get(), |path| {
                let scenes = app.state::<crate::scenes::Scenes>();
                let capture = scenes.capture_quality(request.session.get(), path.is_some())?;
                scenes.with_quality_current(capture.key, SCENE_CHANGED, || {
                    app.state::<crate::document::Documents>()
                        .quality_read_scenes(request, capture)
                })
            })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn quality_cancel(
    app: tauri::AppHandle,
    id: crate::ipc_number::SafeU64,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::document::Documents>()
            .quality_cancel(id.get())
    })
    .await
    .map_err(|e| e.to_string())?
}
