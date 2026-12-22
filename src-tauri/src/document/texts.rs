//! One explicit proposal worker and no pending queue. Immutable capture and
//! publication share the document lock; evaluation and shutdown join do not.
use super::*;
use crate::{
    conversion_review::ExportFailure,
    quality_check::Key,
    text_review::{Match, Operation, Phase, Row, Target, TextView},
};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::JoinHandle,
    time::{Duration, Instant},
};
use vsf_application::{
    authoring::styles as style_engine,
    quality::{self as engine, Profile},
    text::{self, Proposal},
};

pub(crate) mod block;
mod conversion;
mod fonts;
mod styles;

enum Request {
    Block,
    Text(Operation),
    Style(style_engine::StyleOperation),
    Font(crate::font_review::FontOperation),
    Conversion(vsf_application::conversion::ConversionOptions),
}
enum Prepared {
    Block(Box<vsf_application::authoring::block::Proposal>),
    Text(Proposal),
    Style(style_engine::Proposal),
    Font(fonts::PreparedFont),
    Conversion(conversion::PreparedConversion),
}
impl Prepared {
    fn text(&self) -> Option<&Proposal> {
        if let Self::Text(proposal) = self {
            Some(proposal)
        } else {
            None
        }
    }
}

#[derive(Default)]
pub(super) struct State {
    next_id: u64,
    closed: bool,
    job: Option<Job>,
}
// Preserve each worker's diagnostic and any domain-specific reason together.
enum WorkerReason {
    Other,
    Export(ExportFailure),
    Style(style_engine::StyleProblem),
    Font(crate::font_review::FontProblem),
}
struct WorkerFailure {
    detail: String,
    reason: WorkerReason,
}
impl WorkerFailure {
    fn export(code: ExportFailure, detail: impl ToString) -> Self {
        Self {
            detail: detail.to_string(),
            reason: WorkerReason::Export(code),
        }
    }
}
impl From<String> for WorkerFailure {
    fn from(detail: String) -> Self {
        Self {
            detail,
            reason: WorkerReason::Other,
        }
    }
}
impl From<&str> for WorkerFailure {
    fn from(detail: &str) -> Self {
        detail.to_owned().into()
    }
}
type WorkerResult = std::result::Result<Prepared, WorkerFailure>;
struct Job {
    id: u64,
    key: Key,
    operation: Request,
    profile: Profile,
    hash: String,
    cancel: Arc<AtomicBool>,
    worker: Option<JoinHandle<WorkerResult>>,
    proposal: Option<Prepared>,
    error: Option<WorkerFailure>,
    stale: bool,
    accepted: bool,
    publishing: bool,
    published_path: Option<String>,
}
impl Job {
    fn diagnostic(&self) -> Option<String> {
        self.error.as_ref().map(|e| e.detail.clone())
    }
    fn cancel(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
        self.proposal = None;
    }
    fn refresh(&mut self) {
        if let Some(worker) = self.worker.take_if(|w| w.is_finished()) {
            self.publishing = false;
            let result = worker
                .join()
                .unwrap_or_else(|_| Err("Document review worker stopped unexpectedly".into()));
            if !self.cancel.load(Ordering::Relaxed) {
                match result {
                    Ok(proposal) => self.proposal = Some(proposal),
                    Err(e) => self.error = Some(e),
                }
            }
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Relaxed);
        // Normally finished work was reaped or shutdown took it outside the lock.
        if let Some(worker) = self.worker.take() {
            // Export briefly upgrades a Weak document owner for its final commit.
            // If the last external owner disappears then, Store may be dropped
            // on that finishing worker. It cannot join itself; dropping its own
            // handle detaches only the current thread, which is already exiting.
            if worker.thread().id() != std::thread::current().id() {
                let _ = worker.join();
            }
        }
    }
}
impl State {
    pub(super) fn invalidate(&mut self, key: Key) {
        if let Some(job) = &mut self.job
            && job.key != key
            && !job.accepted
        {
            job.stale = true;
            job.cancel();
        }
    }
    fn ensure_idle(&mut self) -> Result<()> {
        if let Some(job) = &mut self.job {
            job.refresh();
        }
        if self.closed {
            return Err("Document review is shutting down".into());
        }
        if self.job.as_ref().is_some_and(|j| j.worker.is_some()) {
            return Err("Wait for the current document review to finish cancelling".into());
        }
        Ok(())
    }
    fn launch(
        &mut self,
        key: Key,
        operation: Request,
        profile: Profile,
        run: impl FnOnce(Arc<AtomicBool>) -> Result<Prepared> + Send + 'static,
    ) -> Result<u64> {
        self.launch_detailed(key, operation, profile, move |cancel| {
            run(cancel).map_err(WorkerFailure::from)
        })
    }
    fn launch_detailed(
        &mut self,
        key: Key,
        operation: Request,
        profile: Profile,
        run: impl FnOnce(Arc<AtomicBool>) -> WorkerResult + Send + 'static,
    ) -> Result<u64> {
        self.ensure_idle()?;
        let id = self
            .next_id
            .checked_add(1)
            .filter(|i| *i <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or("Document review identities exhausted")?;
        let hash = profile.fingerprint().map_err(|e| e.to_string())?;
        let cancel = Arc::new(AtomicBool::new(false));
        let token = cancel.clone();
        let worker = std::thread::Builder::new()
            .name("document-review".into())
            .spawn(move || run(token))
            .map_err(|e| format!("Cannot start document review: {e}"))?;
        self.job = Some(Job {
            id,
            key,
            operation,
            profile,
            hash,
            cancel,
            worker: Some(worker),
            proposal: None,
            error: None,
            stale: false,
            accepted: false,
            publishing: false,
            published_path: None,
        });
        self.next_id = id;
        Ok(id)
    }
}
impl Documents {
    pub(crate) fn placement(
        &self,
        generation: u64,
        revision: u64,
        id: u64,
    ) -> Result<vsf_application::placement::PlacementView> {
        let (source, cue) = self.authoring_cue(generation, revision, id)?;
        vsf_application::placement::inspect(&source, &cue)
    }
    pub(crate) fn authoring_cue(
        &self,
        generation: u64,
        revision: u64,
        id: u64,
    ) -> Result<(Source, subtitle_core::Cue)> {
        let store = self.0.lock().map_err(|_| "Document state unavailable")?;
        store
            .check_version(generation, revision)
            .map_err(|_| "stale")?;
        let loaded = store.loaded.as_ref().ok_or("stale")?;
        let cue = loaded
            .editor
            .document()
            .cues()
            .iter()
            .find(|cue| cue.id() == CueId(id))
            .ok_or("stale")?;
        Ok((loaded.source().clone(), cue.clone()))
    }
    pub(crate) fn selection(
        &self,
        context: &crate::text_review::FormattingContext,
        request: text::selection::Selection<'_>,
    ) -> Result<text::selection::SelectionView> {
        let captured = {
            let store = self.0.lock().map_err(|_| "stale")?;
            let loaded = store.loaded.as_ref().ok_or("stale")?;
            if context.generation.get() != store.generation
                || context.revision.get() != loaded.editor.revision()
                || !loaded
                    .editor
                    .document()
                    .cues()
                    .iter()
                    .any(|cue| cue.id().0 == context.cue_id.get())
            {
                return Err("stale".into());
            }
            loaded.source().clone()
        };
        let ass = captured.ass().ok_or("stale")?;
        text::selection::inspect(
            request,
            captured.format(),
            &context.style_name,
            ass.styles(),
        )
        .map_err(|problem| format!("{problem:?}"))
    }

    pub(crate) fn format_text(
        &self,
        text: &str,
        start: u32,
        end: u32,
        style: text::Format,
        context: Option<&crate::text_review::FormattingContext>,
    ) -> Result<text::Formatted> {
        let (format, inherited) = {
            let store = self.0.lock().map_err(|_| "Document state unavailable")?;
            let loaded = store.loaded.as_ref();
            if let Some(context) = context
                && (context.generation.get() != store.generation
                    || loaded.is_none_or(|loaded| {
                        loaded.editor.revision() != context.revision.get()
                            || !loaded
                                .editor
                                .document()
                                .cues()
                                .iter()
                                .any(|cue| cue.id().0 == context.cue_id.get())
                    }))
            {
                return Err("Subtitles changed before formatting; select the cue again".into());
            }
            let format = loaded.map_or(subtitle_formats::Format::Srt, |loaded| {
                loaded.source().format()
            });
            if format == subtitle_formats::Format::WebVtt && context.is_none() {
                return Err(
                    "WebVTT formatting requires a current cue; select the cue again".into(),
                );
            }
            let inherited = if let Some(source) = loaded.and_then(|loaded| loaded.source().ass()) {
                let context = context
                    .ok_or("ASS/SSA formatting requires a current cue and assigned style")?;
                let definition = source.styles().iter().find(|style| style.name == context.style_name)
                    .ok_or("The assigned style is undefined; choose an existing style before formatting")?;
                let field = match style {
                    text::Format::Bold => "Bold",
                    text::Format::Italic => "Italic",
                    text::Format::Underline => "Underline",
                };
                let value = definition
                    .fields
                    .iter()
                    .find(|(name, _)| name.eq_ignore_ascii_case(field))
                    .map(|(_, value)| value.trim())
                    .unwrap_or("0");
                Some(
                    value.parse::<i32>().map_err(|_| {
                        format!("Style {field} is not a valid integer; edit tags manually")
                    })? != 0,
                )
            } else {
                None
            };
            (format, inherited)
        };
        match (format, inherited) {
            (subtitle_formats::Format::WebVtt, _) => {
                text::format_webvtt_selection(text, start, end, style)
            }
            (_, Some(inherited)) => text::format_ass_selection(text, start, end, style, inherited),
            (_, None) => text::format_selection(text, start, end, style),
        }
        .map_err(|error| error.to_string())
    }
    pub(crate) fn text_matches(
        &self,
        id: u64,
        cue_index: u32,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<Match>> {
        if limit > 200 {
            return Err("Match pages are limited to 200 entries".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        let job = store
            .texts
            .job
            .as_ref()
            .filter(|j| j.id == id && j.key == key && !j.cancel.load(Ordering::Relaxed))
            .ok_or("Search changed; search again")?;
        let row = job
            .proposal
            .as_ref()
            .and_then(Prepared::text)
            .and_then(|p| p.rows().iter().find(|r| r.cue_index == cue_index as usize))
            .ok_or("Search result unavailable")?;
        Ok(row
            .matches
            .iter()
            .skip(offset as usize)
            .take(limit as usize)
            .map(match_view)
            .collect())
    }
    pub(crate) fn text_start(
        &self,
        generation: u64,
        revision: u64,
        operation: Operation,
    ) -> Result<u64> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        if !key.loaded || key.generation.get() != generation || key.revision.get() != revision {
            return Err("Subtitles changed before text preview; try again".into());
        }
        // Reject busy admission before cloning another document snapshot.
        store.texts.ensure_idle()?;
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        let document = loaded.editor.document().clone();
        let format = loaded.source().format();
        let profile = store.quality.context().profile;
        let lexicon = store.quality.lexicon();
        let captured = profile.clone();
        let request = operation.clone();
        store
            .texts
            .launch(key, Request::Text(operation), profile, move |cancel| {
                let start = Instant::now();
                let context = engine::Evaluation {
                    profile: &captured,
                    format,
                    lexicon: Some(&lexicon),
                };
                text::propose_for_format(document, format, context, &request, || {
                    if cancel.load(Ordering::Relaxed) {
                        return Err(engine::Error::Cancelled);
                    }
                    if start.elapsed() > Duration::from_secs(10) {
                        return Err(engine::Error::Limit(
                            "Text preview exceeded its 10 second deadline".into(),
                        ));
                    }
                    Ok(())
                })
                .map(Prepared::Text)
                .map_err(|e| e.to_string())
            })
    }
    pub(crate) fn text_view(&self, id: u64, offset: u32, limit: u32) -> Result<TextView> {
        if limit > 200 {
            return Err("Text pages are limited to 200 rows".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        let closed = store.texts.closed;
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id)
            .ok_or("Text proposal was replaced")?;
        job.refresh();
        project(job, closed, offset, limit)
    }
    pub(crate) fn text_cancel(&self, id: u64) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id && matches!(j.operation, Request::Text(_)))
        {
            job.cancel();
        }
        Ok(())
    }
    pub(crate) fn text_accept(&self, id: u64, target: Option<Target>) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        if store.texts.closed {
            return Err("Document review is shutting down".into());
        }
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id)
            .ok_or("Text proposal was replaced")?;
        job.refresh();
        if job.key != key || job.stale || job.cancel.load(Ordering::Relaxed) || job.accepted {
            return Err("Text proposal is no longer current; create a new preview".into());
        }
        let proposal = store
            .texts
            .job
            .as_ref()
            .and_then(|j| j.proposal.as_ref())
            .and_then(Prepared::text)
            .ok_or("Wait for a completed text preview")?;
        let edit = proposal
            .edit(
                store
                    .loaded
                    .as_ref()
                    .ok_or("Open subtitles first")?
                    .editor
                    .document(),
                target.map(|t| (t.cue_index as usize, t.match_index as usize)),
            )
            .map_err(|e| e.to_string())?;
        store.loaded_mut()?.apply_edit(key.revision.get(), edit)?;
        if let Some(job) = &mut store.texts.job {
            job.accepted = true;
            job.proposal = None;
        }
        store.invalidate_checks();
        Ok(store.snapshot())
    }
    pub(super) fn shutdown_texts(&self) -> Result<()> {
        let job = {
            let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
            store.texts.closed = true;
            if let Some(job) = &mut store.texts.job {
                job.cancel();
            }
            store.texts.job.take()
        };
        drop(job); // cancellation and join outside the document mutex
        Ok(())
    }
}

fn match_view(found: &text::Match) -> Match {
    Match {
        start: found.start,
        end: found.end,
        skipped: found.skipped,
    }
}
fn phase(job: &Job, closed: bool) -> Phase {
    if closed {
        Phase::Closed
    } else if job.accepted {
        Phase::Accepted
    } else if job.stale {
        Phase::Stale
    } else if job.cancel.load(Ordering::Relaxed) {
        if job.worker.is_some() {
            Phase::Cancelling
        } else {
            Phase::Cancelled
        }
    } else if job.error.is_some() {
        Phase::Failed
    } else if job.proposal.is_some() {
        Phase::Reviewing
    } else {
        Phase::Preparing
    }
}
fn project(job: &Job, closed: bool, offset: u32, limit: u32) -> Result<TextView> {
    let Request::Text(operation) = &job.operation else {
        return Err("This proposal belongs to another document review".into());
    };
    let mut view = TextView {
        id: job.id.try_into()?,
        key: job.key,
        phase: phase(job, closed),
        profile_name: job.profile.name.clone(),
        profile_hash: job.hash.clone(),
        operation: operation.clone(),
        error: job.diagnostic(),
        total: 0,
        changed: 0,
        matches: 0,
        before_findings: 0,
        after_findings: 0,
        offset,
        rows: vec![],
        suggestions: vec![],
    };
    if let Some(p) = job.proposal.as_ref().and_then(Prepared::text) {
        view.suggestions = p.suggestions().to_vec();
        view.total = p.rows().len() as u32;
        view.changed = p.changed() as u32;
        view.matches = p.matches() as u32;
        view.before_findings = p.before_findings() as u32;
        view.after_findings = p.after_findings() as u32;
        view.offset = page_offset(offset, view.total, limit);
        for row in p
            .rows()
            .iter()
            .skip(view.offset as usize)
            .take(limit as usize)
        {
            let cue = &p.document().cues()[row.cue_index];
            view.rows.push(Row {
                cue_id: cue.id().0.try_into()?,
                cue_index: row.cue_index as u32,
                before: if cue.text().len() > text::MAX_CUE_BYTES {
                    format!(
                        "{}\n[… oversized cue; open it in the editor to see all text …]",
                        cue.text().chars().take(512).collect::<String>()
                    )
                } else {
                    cue.text().into()
                },
                after: row.after.clone(),
                skipped: row.skipped,
                match_count: row.matches.len() as u32,
                matches: row.matches.iter().take(100).map(match_view).collect(),
            });
        }
    }
    Ok(view)
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    let (_dir, docs) = tests::fixture();
    let id = tests::start(&docs);
    serde_json::to_value(tests::ready(&docs, id)).unwrap()
}

#[cfg(test)]
pub(crate) use conversion::ipc_samples as conversion_ipc_samples;
#[cfg(test)]
pub(crate) use fonts::ipc_samples as font_ipc_samples;
#[cfg(test)]
pub(crate) use styles::ipc_samples as style_ipc_samples;

impl Documents {
    pub(crate) fn motion_view(
        &self,
        generation: u64,
        revision: u64,
        ids: Vec<CueId>,
    ) -> Result<Vec<Option<vsf_application::authoring::motion::MotionView>>> {
        if ids.is_empty() || ids.len() > 65 {
            return Err("invalid".into());
        }
        let (source, cues) = {
            let store = self.0.lock().map_err(|_| "stale")?;
            store
                .check_version(generation, revision)
                .map_err(|_| "stale")?;
            let loaded = store.loaded.as_ref().ok_or("stale")?;
            let mut selected = ids
                .iter()
                .copied()
                .collect::<std::collections::HashSet<_>>();
            let cues = loaded
                .editor
                .document()
                .cues()
                .iter()
                .filter(|c| selected.remove(&c.id()))
                .map(|c| (c.id(), c.clone()))
                .collect::<std::collections::HashMap<_, _>>();
            (loaded.source().clone(), cues)
        };
        Ok(ids
            .iter()
            .map(|id| {
                cues.get(id)
                    .and_then(|c| vsf_application::authoring::motion::inspect(&source, c).ok())
            })
            .collect())
    }

    pub(crate) fn motion_apply(
        &self,
        generation: u64,
        revision: u64,
        id: CueId,
        motion: vsf_application::authoring::motion::Motion,
        links: Vec<CueId>,
    ) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "stale")?;
        store
            .check_version(generation, revision)
            .map_err(|_| "stale")?;
        let loaded = store.loaded_mut()?;
        let edit = vsf_application::authoring::motion::edit(
            loaded.source(),
            loaded.editor.document(),
            id,
            motion,
            &links,
        )?;
        loaded.apply_edit(revision, edit)?;
        store.invalidate_checks();
        Ok(store.snapshot())
    }
}
