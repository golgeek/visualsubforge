//! One active capture and one bounded worker slot. No IO or planning under
//! editor locks. Publication and commit both recheck the captured evidence.
use super::{
    Documents, Result, Snapshot, Store, plugins::automatic, timing_repairs::planning_checkpoint,
};
use crate::{
    ipc_number::SafeU64,
    media::Media,
    quality_check::{FindingView, Key},
    scenes::{SceneKey, Scenes},
    timing_review::Input,
};
use serde::Serialize;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use tauri::Manager;
use vsf_application::quality::{
    Evaluation, Finding,
    issue_plan::{self, IssuePlan, IssueProposal, PluginFinding},
    timing_fix::{Manual, Options},
};

#[derive(Default)]
pub(super) struct State {
    next: u64,
    active: Option<Job>,
    worker: Arc<Mutex<()>>,
    closed: bool,
}
struct Job {
    id: u64,
    key: Key,
    cancel: Arc<AtomicBool>,
    review: Option<Arc<Review>>,
}
struct Review {
    key: Key,
    scenes: SceneKey,
    options: Options,
    plan: IssuePlan,
    plugins: automatic::Prepared,
}
const STALE: &str = "The review changed. Check again.";
impl State {
    fn retire(&mut self) {
        if let Some(job) = self.active.take() {
            job.cancel.store(true, Ordering::Relaxed);
        }
    }
    pub(super) fn invalidate(&mut self, key: Key) {
        if self.active.as_ref().is_some_and(|j| j.key != key) {
            self.retire();
        }
    }
    pub(super) fn close(&mut self) {
        self.closed = true;
        self.retire();
    }
    fn job(&mut self, id: SafeU64) -> Result<&mut Job> {
        self.active
            .as_mut()
            .filter(|j| j.id == id.get())
            .ok_or_else(|| STALE.into())
    }
}

#[derive(Serialize, specta::Type)]
pub(crate) struct IssueFinding {
    id: String,
    #[serde(serialize_with = "serialize_native")]
    #[specta(type=Option<FindingView<'static>>)]
    native: Option<Finding>,
    plugin: Option<PluginFinding>,
}
fn serialize_native<S: serde::Serializer>(
    f: &Option<Finding>,
    s: S,
) -> std::result::Result<S::Ok, S::Error> {
    f.as_ref()
        .map(|finding| FindingView {
            finding,
            expectation: finding.expectation.as_ref(),
        })
        .serialize(s)
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IssuePlanView {
    #[serde(skip_serializing_if = "Option::is_none")]
    next_offset: Option<u32>,
    id: SafeU64,
    findings: Vec<IssueFinding>,
    proposals: Vec<IssueProposal>,
    manual: Vec<Manual>,
    failures: Vec<automatic::Failure>,
}
#[derive(Serialize, specta::Type)]
pub(crate) struct IssueCounts {
    before: u32,
    after: u32,
}

fn locked<T>(docs: &Documents, f: impl FnOnce(&mut Store) -> Result<T>) -> Result<T> {
    let mut store = docs.0.lock().map_err(|_| "Document state unavailable")?;
    f(&mut store)
}
fn verify(store: &mut Store, id: SafeU64, key: Key, options: Options) -> Result<()> {
    if store.issues.job(id)?.key != key
        || store.quality_key()? != key
        || store.timing_options.is_some_and(|o| o != options)
    {
        return Err(STALE.into());
    }
    Ok(())
}
fn verify_commit(store: &Store, ids: &[String], plan: &IssuePlan) -> Result<()> {
    if store.checks.has_draft()
        || ids.is_empty()
        || store.loaded.as_ref().ok_or(STALE)?.editor.document() != plan.original()
    {
        return Err(STALE.into());
    }
    Ok(())
}
fn current<T>(
    app: &tauri::AppHandle,
    id: SafeU64,
    review: &Review,
    f: impl FnOnce(&mut Store) -> Result<T>,
) -> Result<T> {
    app.state::<Media>()
        .with_context(review.scenes.session, |_| {
            app.state::<Scenes>()
                .with_quality_current(review.scenes, STALE, || {
                    locked(&app.state::<Documents>(), |store| {
                        verify(store, id, review.key, review.options)?;
                        f(store)
                    })
                })
        })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_begin(
    documents: tauri::State<'_, Documents>,
    generation: SafeU64,
    revision: SafeU64,
) -> Result<SafeU64> {
    begin(&documents, generation, revision)
}

fn begin(documents: &Documents, generation: SafeU64, revision: SafeU64) -> Result<SafeU64> {
    locked(documents, |store| {
        let key = store.quality_key()?;
        if !key.loaded
            || key.generation != generation
            || key.revision != revision
            || store.issues.closed
        {
            return Err(STALE.into());
        }
        let state = &mut store.issues;
        let id = SafeU64::try_from(state.next.checked_add(1).ok_or(STALE)?)?;
        state.retire();
        state.next = id.get();
        state.active = Some(Job {
            id: id.get(),
            key,
            cancel: Arc::default(),
            review: None,
        });
        Ok(id)
    })
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_cancel(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
) -> Result<()> {
    locked(&documents, |store| {
        if store.issues.job(id).is_ok() {
            store.issues.retire();
        }
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_prepare(
    app: tauri::AppHandle,
    id: SafeU64,
    session: SafeU64,
    input: Input,
) -> Result<IssuePlanView> {
    tauri::async_runtime::spawn_blocking(move || {
        let request = input.domain()?;
        let docs = app.state::<Documents>();
        let gate = locked(&docs, |s| Ok(s.issues.worker.clone()))?;
        let _guard = gate.lock().map_err(|_| STALE)?;
        let scenes = app.state::<Media>().with_context(session.get(), |path| {
            app.state::<Scenes>()
                .capture_quality(session.get(), path.is_some())
        })?;
        let (key, cancel, document, source, profile, lexicon) = locked(&docs, |s| {
            let key = s.quality_key()?;
            let job = s.issues.job(id)?;
            if job.key != key || job.review.is_some() {
                return Err(STALE.into());
            }
            let cancel = job.cancel.clone();
            let loaded = s.loaded.as_ref().ok_or(STALE)?;
            Ok((
                key,
                cancel,
                loaded.editor.document().clone(),
                loaded.source().clone(),
                s.quality.context().profile,
                s.quality.lexicon(),
            ))
        })?;
        let mut plugins = automatic::run(
            crate::plugin_choices::automatic_path(&app),
            &document,
            &source,
            &profile,
            key,
            &scenes.data,
            &cancel,
        )?;
        let context = Evaluation {
            profile: &profile,
            format: source.format(),
            lexicon: Some(&lexicon),
        };
        let mut plan = issue_plan::prepare(
            document,
            context,
            &scenes.data,
            request,
            &plugins.groups,
            planning_checkpoint(&cancel),
        )
        .map_err(|e| e.to_string())?;
        plugins.validate_defaults(&mut plan, &cancel)?;
        let review = Arc::new(Review {
            key,
            scenes: scenes.key,
            options: input.options,
            plan,
            plugins,
        });
        let view = review.page(id, 0);
        current(&app, id, &review, |s| {
            s.issues.job(id)?.review = Some(review.clone());
            Ok(view)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// Bound each IPC projection independently of UI filters. The webview
// publishes only the final complete index, never a partially loaded batch.
impl Review {
    fn page(&self, id: SafeU64, offset: usize) -> IssuePlanView {
        const PAGE: usize = 500;
        let plan = &self.plan;
        let native = plan.findings();
        let total = (native.len() + plan.plugins.len())
            .max(plan.proposals.len())
            .max(plan.manual().len());
        let end = offset.saturating_add(PAGE);
        let findings = (offset..end.min(native.len() + plan.plugins.len()))
            .map(|i| {
                if let Some(f) = native.get(i) {
                    IssueFinding {
                        id: format!("n{i}"),
                        native: Some(f.clone()),
                        plugin: None,
                    }
                } else {
                    let index = i - native.len();
                    IssueFinding {
                        id: format!("p{index}"),
                        native: None,
                        plugin: Some(plan.plugins[index].clone()),
                    }
                }
            })
            .collect();
        IssuePlanView {
            id,
            findings,
            proposals: plan
                .proposals
                .iter()
                .skip(offset)
                .take(PAGE)
                .cloned()
                .collect(),
            manual: plan
                .manual()
                .iter()
                .skip(offset)
                .take(PAGE)
                .cloned()
                .collect(),
            failures: if offset == 0 {
                self.plugins.failures.clone()
            } else {
                Vec::new()
            },
            next_offset: (end < total).then_some(end as u32),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_page(
    app: tauri::AppHandle,
    id: SafeU64,
    offset: u32,
) -> Result<IssuePlanView> {
    tauri::async_runtime::spawn_blocking(move || {
        let review = locked(&app.state::<Documents>(), |s| {
            s.issues.job(id)?.review.clone().ok_or_else(|| STALE.into())
        })?;
        let page = review.page(id, offset as usize);
        current(&app, id, &review, |_| Ok(page))
    })
    .await
    .map_err(|e| e.to_string())?
}

fn selected<T>(
    app: &tauri::AppHandle,
    id: SafeU64,
    ids: &[String],
    commit: bool,
    f: impl FnOnce(&mut Store, issue_plan::SelectionResult) -> Result<T>,
) -> Result<T> {
    let docs = app.state::<Documents>();
    let gate = locked(&docs, |s| Ok(s.issues.worker.clone()))?;
    let _guard = gate.lock().map_err(|_| STALE)?;
    let (review, cancel) = locked(&docs, |s| {
        let job = s.issues.job(id)?;
        Ok((job.review.clone().ok_or(STALE)?, job.cancel.clone()))
    })?;
    let mut result = review
        .plan
        .select(ids, planning_checkpoint(&cancel))
        .map_err(|e| e.to_string())?;
    review.plugins.validate_selection(&mut result, &cancel)?;
    let publish = || {
        current(app, id, &review, |s| {
            if commit {
                verify_commit(s, ids, &review.plan)?;
            }
            f(s, result)
        })
    };
    if commit {
        review.plugins.with_current(publish)
    } else {
        publish()
    }
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_preview(
    app: tauri::AppHandle,
    id: SafeU64,
    ids: Vec<String>,
) -> Result<IssueCounts> {
    tauri::async_runtime::spawn_blocking(move || {
        selected(&app, id, &ids, false, |_, r| {
            Ok(IssueCounts {
                before: r.before,
                after: r.after,
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn issue_accept(
    app: tauri::AppHandle,
    id: SafeU64,
    ids: Vec<String>,
) -> Result<Snapshot> {
    tauri::async_runtime::spawn_blocking(move || {
        selected(&app, id, &ids, true, |s, r| {
            let revision = s.revision();
            s.loaded_mut()?.apply_edit(revision, r.edit)?;
            s.invalidate_checks();
            Ok(s.snapshot())
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
