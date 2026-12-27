//! One explicit proposal worker and no pending queue. Immutable capture and
//! publication share the document lock; evaluation and shutdown join do not.
use super::*;
use crate::batch_timing::{BatchRow, BatchView};
use crate::cue_fixes::Origin;
use crate::ipc_number::SafeU64;
use crate::timing_review::{TimingApplyError, TimingSignal};
use crate::{
    quality_check::Key,
    scenes::{SceneCapture, SceneKey, SceneSnapshot},
    timing_review::{FixView, Input, Phase, Purpose, Section},
};
use std::collections::{HashMap, HashSet};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::JoinHandle,
    time::{Duration, Instant},
};
use tokio_util::sync::{CancellationToken, DropGuard};
use vsf_application::batch_timing as batch;
use vsf_application::quality::{self as engine, Profile, timing_fix, timing_selection};

#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum TimingStartKind {
    WorkerBusy,
    PolicyChanged,
    SelectionEvidenceChanged,
    ReviewOpen,
    Rejected,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TimingStartError {
    wait_id: Option<SafeU64>,
    kind: TimingStartKind,
    pub(crate) message: String,
}

impl From<String> for TimingStartError {
    fn from(message: String) -> Self {
        Self {
            kind: TimingStartKind::Rejected,
            wait_id: None,
            message,
        }
    }
}

impl From<&str> for TimingStartError {
    fn from(message: &str) -> Self {
        message.to_owned().into()
    }
}

type StartResult<T> = std::result::Result<T, TimingStartError>;

#[derive(Clone)]
enum Operation {
    Fix(Input),
    Batch(batch::Request),
    CueFixes(CueId, Origin),
}
impl Operation {
    fn purpose(&self) -> Purpose {
        match self {
            Self::Fix(_) => Purpose::Fix,
            Self::Batch(_) => Purpose::Batch,
            Self::CueFixes(..) => Purpose::CueFixes,
        }
    }
}
enum Proposal {
    Fix(
        Box<timing_fix::review::Review>,
        engine::scene::SceneCoverage,
    ),
    Batch(batch::Proposal),
    CueFixes(engine::cue_fixes::Proposal),
}
impl Proposal {
    fn edit(&self, document: &subtitle_core::Document) -> engine::Result<Edit> {
        match self {
            Self::Fix(review, _) => review.plan.edit(document),
            Self::Batch(p) => p.edit(document),
            Self::CueFixes(p) => p.edit(document),
        }
    }
}

struct Prepared {
    proposal: Proposal,
    selection: Option<timing_selection::Plan>,
}
impl Proposal {
    fn select(
        &self,
        document: &subtitle_core::Document,
        selection: timing_selection::Selection,

        checkpoint: impl FnMut() -> engine::Result<()>,
    ) -> engine::Result<timing_selection::Plan> {
        match self {
            Self::Batch(p) => {
                timing_selection::prepare_shift(document, p.edit(document)?, selection, checkpoint)
            }
            Self::Fix(..) => Err(engine::Error::Invalid(
                "Fix units have already been selected".into(),
            )),
            Self::CueFixes(_) => Err(engine::Error::Invalid(
                "Cue fixes are not a timing selection".into(),
            )),
        }
    }
}

#[derive(Default)]
pub(super) struct State {
    next_id: u64,
    next_wait: u64,
    closed: bool,
    job: Option<Job>,
}
struct Job {
    id: u64,
    key: Key,
    operation: Operation,
    scenes: SceneKey,
    scene_snapshot: SceneSnapshot,
    revalidating: Arc<Mutex<()>>,
    profile: Profile,
    hash: String,
    cancel: Arc<AtomicBool>,
    worker: Option<JoinHandle<engine::Result<Prepared>>>,
    finished: CancellationToken,
    released: DropGuard,
    waits: HashMap<u64, DropGuard>,
    proposal: Option<Arc<Proposal>>,
    selection: Option<timing_selection::Plan>,
    error: Option<engine::Error>,
    stale: bool,
    accepted: bool,
}
impl Job {
    fn cancel(&mut self) {
        self.released.token().cancel();
        self.cancel.store(true, Ordering::Relaxed);
        self.proposal = None;
        self.selection = None;
    }
    fn refresh(&mut self) {
        // The worker drops its completion guard as it returns. A released busy
        // waiter can reap immediately, even before is_finished would turn true.
        if let Some(worker) = self.worker.take_if(|_| self.finished.is_cancelled()) {
            let result = worker.join().unwrap_or_else(|_| {
                Err(engine::Error::Invalid(
                    "Timing proposal worker stopped unexpectedly".into(),
                ))
            });
            if !self.cancel.load(Ordering::Relaxed) {
                match result {
                    Ok(prepared) => {
                        self.proposal = Some(Arc::new(prepared.proposal));
                        self.selection = prepared.selection;
                    }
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
            let _ = worker.join();
        }
    }
}
impl State {
    fn job_for(&mut self, id: u64, purpose: Purpose) -> Result<&mut Job> {
        match self.job.as_mut() {
            Some(job) if job.id == id && job.operation.purpose() == purpose => Ok(job),
            _current => {
                #[cfg(feature = "desktop-e2e")]
                eprintln!(
                    "Timing proposal lookup: requested id={id} purpose={purpose:?}, current={:?}",
                    _current
                        .as_ref()
                        .map(|job| (job.id, job.operation.purpose()))
                );
                Err("Timing proposal was replaced or has a different kind".into())
            }
        }
    }

    /// A marker edit advances the optimistic workspace version without editing
    /// the subtitle. Keep the reviewed subtitle inputs. Apply still compares
    /// the captured scene revision and revalidates the whole checked selection.
    pub(super) fn advance_marker_revision(&mut self, before: Key, after: Key) {
        if let Some(job) = &mut self.job
            && job.key == before
            && !job.stale
        {
            job.key = after;
        }
    }

    pub(super) fn invalidate(&mut self, key: Key) {
        if let Some(job) = &mut self.job
            && job.key != key
            && !job.accepted
        {
            job.stale = true;
            job.cancel();
        }
    }
    /// Register under the admission lock. A late wait then sees either its
    /// latched token or a retired ticket, both of which complete immediately.
    fn register_admission_wait(&mut self, mut error: TimingStartError) -> TimingStartError {
        let signal = match error.kind {
            TimingStartKind::ReviewOpen => TimingSignal::Released,
            TimingStartKind::WorkerBusy => TimingSignal::Finished,
            _ => return error,
        };
        match self.register_wait(signal) {
            Ok(ticket) => error.wait_id = ticket,
            Err(reason) => return reason.into(),
        }
        error
    }

    fn register_wait(&mut self, signal: TimingSignal) -> Result<Option<SafeU64>> {
        let Some(job) = self.job.as_mut() else {
            return Ok(None);
        };
        let token = match signal {
            TimingSignal::Released => job.released.token(),
            TimingSignal::Finished => &job.finished,
        };
        let id = self
            .next_wait
            .checked_add(1)
            .and_then(|id| SafeU64::try_from(id).ok())
            .ok_or("Timing wait identities exhausted")?;
        self.next_wait = id.get();
        job.waits.insert(id.get(), token.child_token().drop_guard());
        Ok(Some(id))
    }

    fn ensure_idle(&mut self) -> StartResult<()> {
        if let Some(job) = &mut self.job {
            job.refresh();
        }
        if self.closed {
            return Err("Timing preview is shutting down".into());
        }
        if self.job.as_ref().is_some_and(|j| j.worker.is_some()) {
            return Err(TimingStartError {
                kind: TimingStartKind::WorkerBusy,
                wait_id: None,
                message: "Wait for the current timing proposal to finish cancelling".into(),
            });
        }
        Ok(())
    }
    fn launch(
        &mut self,
        key: Key,
        scenes: SceneCapture,
        operation: Operation,
        profile: Profile,
        run: impl FnOnce(Arc<AtomicBool>, engine::scene::Scenes) -> engine::Result<Prepared>
        + Send
        + 'static,
    ) -> StartResult<u64> {
        self.ensure_idle()?;
        let id = self
            .next_id
            .checked_add(1)
            .filter(|i| *i <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or("Timing identities exhausted")?;
        let hash = profile.fingerprint().map_err(|e| e.to_string())?;
        let cancel = Arc::new(AtomicBool::new(false));
        let token = cancel.clone();
        let finished = CancellationToken::new();
        let completion = finished.clone().drop_guard();
        let worker = std::thread::Builder::new()
            .name("timing-proposal".into())
            .spawn(move || {
                let _completion = completion;
                run(token, scenes.data)
            })
            .map_err(|e| format!("Cannot start timing proposal: {e}"))?;
        self.job = Some(Job {
            id,
            key,
            operation,
            scenes: scenes.key,
            scene_snapshot: scenes.snapshot,
            revalidating: Default::default(),
            profile,
            hash,
            cancel,
            worker: Some(worker),
            finished,
            released: CancellationToken::new().drop_guard(),
            waits: HashMap::new(),
            proposal: None,
            selection: None,
            error: None,
            stale: false,
            accepted: false,
        });
        self.next_id = id;
        Ok(id)
    }
}
pub(super) fn planning_checkpoint(cancel: &AtomicBool) -> impl FnMut() -> engine::Result<()> {
    let start = Instant::now();
    move || {
        if cancel.load(Ordering::Relaxed) {
            return Err(engine::Error::Cancelled);
        }
        if start.elapsed() > Duration::from_secs(10) {
            return Err(engine::Error::Limit(
                "Timing preview exceeded its 10 second deadline".into(),
            ));
        }
        Ok(())
    }
}
impl Documents {
    pub(crate) fn timing_proposal_watch(
        &self,
        id: u64,
        purpose: Purpose,
        signal: TimingSignal,
    ) -> Result<Option<SafeU64>> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let state = &mut store.timing_repairs;
        if !state
            .job
            .as_ref()
            .is_some_and(|job| job.id == id && job.operation.purpose() == purpose)
        {
            return Ok(None);
        }
        state.register_wait(signal)
    }

    pub(crate) async fn timing_slot_wait(&self, id: u64) -> Result<()> {
        let token = {
            let store = self.0.lock().map_err(|_| "Document state unavailable")?;
            store
                .timing_repairs
                .job
                .as_ref()
                .and_then(|job| job.waits.get(&id))
                .map(|guard| guard.token().clone())
        };
        if let Some(token) = token {
            token.cancelled().await;
            self.timing_slot_cancel_wait(id)?;
        }
        Ok(())
    }

    pub(crate) fn timing_slot_cancel_wait(&self, id: u64) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) = &mut store.timing_repairs.job {
            job.waits.remove(&id);
        }
        Ok(())
    }

    pub(crate) fn initialize_timing_options(
        &self,
        stored: timing_fix::Options,
    ) -> Result<timing_fix::Options> {
        Ok(*self
            .0
            .lock()
            .map_err(|_| "Document state unavailable")?
            .timing_options
            .get_or_insert(stored))
    }
    #[cfg(test)]
    pub(crate) fn set_timing_options(&self, value: timing_fix::Options) -> Result<()> {
        self.save_timing_options(value, || Ok(()))
    }
    pub(crate) fn save_timing_options(
        &self,
        value: timing_fix::Options,
        persist: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        persist()?;
        let previous = store.timing_options.replace(value).unwrap_or_default();
        if let Some(job) = &mut store.timing_repairs.job
            && (matches!(&job.operation,Operation::Fix(input) if input.options!=value)
                || matches!(job.operation, Operation::CueFixes(..)) && previous != value)
        {
            job.stale = true;
            job.cancel();
        }
        Ok(())
    }

    pub(crate) fn timing_fix_start(
        &self,
        generation: u64,
        revision: u64,
        scenes: SceneCapture,
        input: Input,
    ) -> StartResult<u64> {
        self.timing_repair_start(generation, revision, scenes, Operation::Fix(input), None)
    }
    #[cfg(test)]
    pub(crate) fn batch_timing_start(
        &self,
        generation: u64,
        revision: u64,
        scenes: SceneCapture,
        request: batch::Request,
    ) -> StartResult<u64> {
        self.batch_timing_start_selected(generation, revision, scenes, request, None)
    }
    pub(crate) fn batch_timing_start_selected(
        &self,
        generation: u64,
        revision: u64,
        scenes: SceneCapture,
        request: batch::Request,
        selection: Option<timing_selection::Selection>,
    ) -> StartResult<u64> {
        self.timing_repair_start(
            generation,
            revision,
            scenes,
            Operation::Batch(request),
            selection,
        )
    }
    pub(crate) fn cue_fixes_start(
        &self,
        generation: u64,
        revision: u64,
        scenes: SceneCapture,
        cue: CueId,
        origin: Origin,
    ) -> StartResult<u64> {
        self.timing_repair_start(
            generation,
            revision,
            scenes,
            Operation::CueFixes(cue, origin),
            None,
        )
    }
    pub(crate) fn cue_fixes_view(&self, id: u64) -> Result<crate::cue_fixes::CueFixesView> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.timing_repairs.invalidate(key);
        let closed = store.timing_repairs.closed;
        let job = store
            .timing_repairs
            .job
            .as_mut()
            .filter(|job| job.id == id && job.operation.purpose() == Purpose::CueFixes)
            .ok_or("Cue fixes were replaced")?;
        job.refresh();
        let mut view = crate::cue_fixes::CueFixesView {
            id: id.try_into()?,
            key: job.key,
            phase: phase(job, closed),
            error: job.error.as_ref().map(ToString::to_string),
            scene_snapshot: job.scene_snapshot.clone(),
            provisional: false,
            cue_id: None,
            fixed: 0,
            remaining: 0,
            reflowed: false,
            language_corrections: 0,
            start_delta_ms: 0_i64.try_into()?,
            end_delta_ms: 0_i64.try_into()?,
        };
        if view.phase == Phase::Reviewing
            && let Some(Proposal::CueFixes(plan)) = job.proposal.as_deref()
        {
            view.cue_id = Some(plan.cue_id.0.to_string());
            view.provisional = plan.provisional;
            view.fixed = plan.fixed;
            view.remaining = plan.remaining;
            view.reflowed = plan.changes.reflowed;
            view.language_corrections = plan.changes.language_corrections;
            view.start_delta_ms = plan.changes.start_delta_ms.try_into()?;
            view.end_delta_ms = plan.changes.end_delta_ms.try_into()?;
        }
        Ok(view)
    }
    #[cfg(test)]
    pub(crate) fn cue_fixes_accept(&self, id: u64) -> Result<Snapshot> {
        self.timing_repair_accept(id, Purpose::CueFixes)
    }
    fn timing_repair_start(
        &self,
        generation: u64,
        revision: u64,
        scenes: SceneCapture,
        operation: Operation,
        selection: Option<timing_selection::Selection>,
    ) -> StartResult<u64> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        if !key.loaded || key.generation.get() != generation || key.revision.get() != revision {
            return Err("Subtitles changed before timing preview; try again".into());
        }
        if let Operation::Fix(input) = &operation
            && store
                .timing_options
                .is_some_and(|saved| input.options != saved)
        {
            return Err(TimingStartError {
                kind: TimingStartKind::PolicyChanged,
                wait_id: None,
                message: "Timing policy changed before preview; try again".into(),
            });
        }
        if let Operation::Fix(input) = &operation
            && !input.toggled.is_empty()
            && input.toggled_against.as_ref() != Some(&scenes.snapshot)
        {
            return Err(TimingStartError {
                kind: TimingStartKind::SelectionEvidenceChanged,
                wait_id: None,
                message:
                    "The scene evidence for your checked changes has changed. Refresh the review."
                        .into(),
            });
        }
        // Reject busy admission before cloning another document snapshot.
        let automatic = matches!(operation, Operation::CueFixes(_, Origin::Automatic));
        if let Err(error) = store.timing_repairs.ensure_idle() {
            return Err(if automatic {
                store.timing_repairs.register_admission_wait(error)
            } else {
                error
            });
        }
        // A completed worker still owns its review until it is accepted, retired or closed.
        if automatic
            && store.timing_repairs.job.as_ref().is_some_and(|job| {
                !matches!(job.operation, Operation::CueFixes(_, Origin::Automatic))
                    && job.key == key
                    && (job.scene_snapshot.same_source(&scenes.snapshot)
                        || matches!(job.operation, Operation::Batch(_))
                            && job.scenes.session == scenes.key.session)
                    && phase(job, false) == Phase::Reviewing
            })
        {
            return Err(store
                .timing_repairs
                .register_admission_wait(TimingStartError {
                    kind: TimingStartKind::ReviewOpen,
                    wait_id: None,
                    message: "Finish the current timing review to preview cue fixes".into(),
                }));
        }
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        let document = loaded.editor.document().clone();
        let format = loaded.source().format();
        let profile = store.quality.context().profile;
        let captured = profile.clone();
        let lexicon = store.quality.lexicon();
        let options = store.timing_options.unwrap_or_default();
        store.timing_repairs.launch(
            key,
            scenes,
            operation.clone(),
            profile,
            move |cancel, data| {
                let mut checkpoint = planning_checkpoint(&cancel);
                let context = engine::Evaluation {
                    profile: &captured,
                    format,
                    lexicon: Some(&lexicon),
                };
                let original = selection.as_ref().map(|_| document.clone());
                let proposal = match operation {
                    Operation::CueFixes(cue, _) => engine::cue_fixes::propose(
                        document,
                        context,
                        &data,
                        cue,
                        options,
                        &mut checkpoint,
                    )
                    .map(Proposal::CueFixes),
                    Operation::Batch(request) => {
                        batch::propose(document, format, request, &mut checkpoint)
                            .map(Proposal::Batch)
                    }
                    Operation::Fix(input) => {
                        let request = input.domain().map_err(engine::Error::Invalid)?;
                        timing_fix::propose(document, context, &data, request, &mut checkpoint)
                            .and_then(|p| {
                                p.review(&input.toggled, input.omit_trades, &mut checkpoint)
                                    .map(|r| Proposal::Fix(Box::new(r), p.before().scene_coverage))
                            })
                    }
                }?;
                let selection = if let (Some(selection), Some(original)) = (selection, original) {
                    Some(proposal.select(&original, selection, checkpoint)?)
                } else {
                    None
                };
                Ok(Prepared {
                    proposal,
                    selection,
                })
            },
        )
    }
    pub(crate) fn timing_repair_context(
        &self,
        id: u64,
        purpose: Purpose,
    ) -> Result<(SceneKey, SceneSnapshot)> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let job = store.timing_repairs.job_for(id, purpose)?;
        Ok((job.scenes, job.scene_snapshot.clone()))
    }
    /// Rebuild from immutable inputs outside the media, scene and document locks.
    /// The caller must recheck the scene key under both owners at commit.
    pub(crate) fn revalidate_timing_scene(
        &self,
        id: u64,
        purpose: Purpose,
        scenes: &SceneCapture,
    ) -> std::result::Result<(), TimingApplyError> {
        let gate;
        let _admission;
        let (proposal, operation, profile, cancel, document, format, lexicon, options) = {
            let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
            let key = store.quality_key()?;
            store.timing_repairs.invalidate(key);
            let job = store.timing_repairs.job_for(id, purpose)?;
            if job.scenes == scenes.key {
                return Ok(());
            }
            if !job.scene_snapshot.same_source(&scenes.snapshot) {
                return Err(TimingApplyError::source_changed());
            }
            job.refresh();
            if phase(job, false) != Phase::Reviewing {
                return Err(
                    "Timing proposal is no longer available. Review the timing changes again."
                        .into(),
                );
            }
            // Refuse duplicate recalculations before copying another document.
            gate = job.revalidating.clone();
            _admission = gate
                .try_lock()
                .map_err(|_| "The checked timing changes are already being validated")?;
            let proposal = job.proposal.clone().ok_or("Wait for the timing review")?;
            let operation = job.operation.clone();
            let profile = job.profile.clone();
            let cancel = job.cancel.clone();
            let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
            (
                proposal,
                operation,
                profile,
                cancel,
                loaded.editor.document().clone(),
                loaded.source().format(),
                store.quality.lexicon(),
                store.timing_options.unwrap_or_default(),
            )
        };
        let context = engine::Evaluation {
            profile: &profile,
            format,
            lexicon: Some(&lexicon),
        };
        let mut checkpoint = planning_checkpoint(&cancel);
        let same = match (&*proposal, operation) {
            (Proposal::CueFixes(original), Operation::CueFixes(cue, _)) => {
                let replacement = engine::cue_fixes::propose(
                    document,
                    context,
                    &scenes.data,
                    cue,
                    options,
                    checkpoint,
                )
                .map_err(|e| e.to_string())?;
                original.same_outcome(&replacement)
                    && (original.provisional || !replacement.provisional)
            }
            (Proposal::Fix(original, coverage), Operation::Fix(input)) => {
                let replacement = timing_fix::propose(
                    document,
                    context,
                    &scenes.data,
                    input.domain()?,
                    &mut checkpoint,
                )
                .map_err(|e| e.to_string())?;
                // A formerly complete review cannot consent to a downgrade.
                (coverage.provisional() || !replacement.before().scene_coverage.provisional())
                    && replacement
                        .same_selected_outcome(original, checkpoint)
                        .map_err(|e| e.to_string())?
            }
            _ => return Err("Unexpected timing review kind".into()),
        };
        if same {
            Ok(())
        } else {
            Err(TimingApplyError::SceneChanged(
                "Scene data changed the reviewed outcome. Review the timing changes again.".into(),
            ))
        }
    }
    pub(crate) fn timing_fix_view_for_cues(
        &self,
        id: u64,
        offset: u32,
        limit: u32,
        section: Section,
        preview: Option<&HashSet<CueId>>,
    ) -> Result<FixView> {
        if limit > 200 {
            return Err("Timing review pages are limited to 200 rows".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.timing_repairs.invalidate(key);
        let closed = store.timing_repairs.closed;
        let job = store.timing_repairs.job_for(id, Purpose::Fix)?;
        job.refresh();
        let mut view = FixView {
            key: job.key,
            id: job.id.try_into()?,
            profile: job.profile.clone(),
            profile_hash: job.hash.clone(),
            phase: phase(job, closed),
            error: job.error.as_ref().map(ToString::to_string),
            failure: matches!(job.error, Some(engine::Error::UnknownTimingUnit))
                .then_some(crate::timing_review::FixFailure::UnknownTimingUnit),
            selection_error: None,
            selection_conflicts: Vec::new(),
            scene_snapshot: job.scene_snapshot.clone(),
            coverage: None,
            before: Default::default(),
            after: Default::default(),
            total: 0,
            changed: 0,
            manual_count: 0,
            trades: 0,
            withheld_all: false,
            without_trades_toggles: Vec::new(),
            offset,
            rows: vec![],
            manual: vec![],
        };
        if let Some(Proposal::Fix(review, coverage)) = job.proposal.as_deref() {
            view.withheld_all = review.withheld_all;
            view.coverage = Some(*coverage);
            view.before = review.before;
            view.after = review.after;
            view.selection_error = review.plan.error.clone();
            view.selection_conflicts = review.plan.selection_conflicts.clone();
            view.total = review.changes.len() as u32;
            view.changed = review.selected;
            view.trades = review.trades;
            view.without_trades_toggles = review.without_trades_toggles.clone();
            view.manual_count = review.manual.len() as u32;
            let visible = |r: &&vsf_application::quality::timing_fix::review::Row| {
                preview.is_none_or(|ids| {
                    r.unit.endpoints.iter().any(|e| {
                        review
                            .plan
                            .cue_id_at(e.index as usize)
                            .is_some_and(|id| ids.contains(&id))
                    })
                })
            };
            let count = match section {
                Section::Changes if preview.is_some() => {
                    review.changes.iter().filter(visible).count() as u32
                }
                Section::Changes => view.total,
                Section::Manual => view.manual_count,
            };
            view.offset = page_offset(offset, count, limit);
            match section {
                Section::Changes => {
                    view.rows = review
                        .changes
                        .iter()
                        .filter(visible)
                        .skip(view.offset as usize)
                        .take(limit as usize)
                        .cloned()
                        .collect();
                    if let Some(ids) = preview {
                        for row in &mut view.rows {
                            row.ghosts.retain(|g| {
                                g.cue_id.parse().is_ok_and(|id| ids.contains(&CueId(id)))
                            });
                        }
                    }
                }
                Section::Manual => {
                    view.manual = review
                        .manual
                        .iter()
                        .skip(view.offset as usize)
                        .take(limit as usize)
                        .cloned()
                        .collect()
                }
            }
        }
        Ok(view)
    }
    #[cfg(test)]
    pub(crate) fn timing_fix_view(&self, id: u64, offset: u32, limit: u32) -> Result<FixView> {
        self.timing_fix_view_for_cues(id, offset, limit, Section::Changes, None)
    }
    #[cfg(test)]
    pub(crate) fn batch_timing_view(&self, id: u64, offset: u32, limit: u32) -> Result<BatchView> {
        self.batch_timing_view_for_cues(id, offset, limit, None)
    }
    pub(crate) fn batch_timing_view_for_cues(
        &self,
        id: u64,
        offset: u32,
        limit: u32,
        preview: Option<&HashSet<CueId>>,
    ) -> Result<BatchView> {
        if limit > 200 {
            return Err("Batch pages are limited to 200 rows".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.timing_repairs.invalidate(key);
        let closed = store.timing_repairs.closed;
        let job = store.timing_repairs.job_for(id, Purpose::Batch)?;
        job.refresh();
        let mut view = BatchView {
            id: job.id.try_into()?,
            key: job.key,
            session: job.scenes.session.try_into()?,
            phase: phase(job, closed),
            error: job.error.as_ref().map(ToString::to_string),
            selection_error: job.selection.as_ref().and_then(|s| s.error.clone()),
            total: 0,
            changed: 0,
            offset,
            offset_ms: None,
            aligned_ms: None,
            rows: vec![],
        };
        if let Some(Proposal::Batch(p)) = job.proposal.as_deref() {
            let rows: Vec<_> = p
                .rows
                .iter()
                .filter(|row| {
                    job.selection
                        .as_ref()
                        .is_none_or(|s| s.in_scope(row.before.id))
                        && preview.is_none_or(|ids| ids.contains(&row.before.id))
                })
                .collect();
            view.total = rows.len() as u32;
            view.changed = job.selection.as_ref().map_or(p.rows.len(), |s| s.changed) as u32;
            view.offset_ms = Some(p.offset_ms.to_string());
            view.aligned_ms = p.aligned_ms.map(|t| t.get().try_into()).transpose()?;
            view.offset = page_offset(offset, view.total, limit);
            for row in rows
                .into_iter()
                .skip(view.offset as usize)
                .take(limit as usize)
            {
                view.rows.push(BatchRow {
                    cue_id: row.before.id.0.to_string(),
                    cue_index: row.cue_index as u32,
                    selected: job
                        .selection
                        .as_ref()
                        .is_none_or(|s| s.selected(row.before.id)),
                    old_start_ms: row.before.start.get().try_into()?,
                    old_end_ms: row.before.end.get().try_into()?,
                    new_start_ms: row.after.start.get().try_into()?,
                    new_end_ms: row.after.end.get().try_into()?,
                });
            }
        }
        Ok(view)
    }
    pub(crate) fn batch_timing_accept(&self, id: u64) -> Result<Snapshot> {
        self.timing_repair_accept(id, Purpose::Batch)
    }
    pub(crate) fn timing_repair_cancel(&self, id: u64, purpose: Purpose) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) = store.timing_repairs.job.as_mut().filter(|j| j.id == id) {
            if job.operation.purpose() != purpose {
                return Err("Timing proposal has a different kind".into());
            }
            job.cancel();
        }
        Ok(())
    }
    /// Called while media selection and scene state remain locked and current.
    pub(crate) fn timing_repair_accept(&self, id: u64, purpose: Purpose) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.timing_repairs.invalidate(key);
        if store.timing_repairs.closed {
            return Err("Timing preview is shutting down".into());
        }
        let job = store.timing_repairs.job_for(id, purpose)?;
        job.refresh();
        if job.key != key || job.stale || job.cancel.load(Ordering::Relaxed) || job.accepted {
            return Err("Timing proposal is no longer current; create a new preview".into());
        }
        let proposal = store
            .timing_repairs
            .job
            .as_ref()
            .and_then(|j| j.proposal.as_ref())
            .ok_or("Wait for a completed timing preview")?;
        let edit = proposal
            .edit(
                store
                    .loaded
                    .as_ref()
                    .ok_or("Open subtitles first")?
                    .editor
                    .document(),
            )
            .map_err(|e| e.to_string())?;
        let edit = if let Some(selection) = store
            .timing_repairs
            .job
            .as_ref()
            .and_then(|job| job.selection.as_ref())
        {
            selection
                .edit(
                    store
                        .loaded
                        .as_ref()
                        .ok_or("Open subtitles first")?
                        .editor
                        .document(),
                )
                .map_err(|e| e.to_string())?
        } else {
            edit
        };
        store.loaded_mut()?.apply_edit(key.revision.get(), edit)?;
        if let Some(job) = &mut store.timing_repairs.job {
            job.released.token().cancel();
            job.accepted = true;
            job.proposal = None;
            job.selection = None;
        }
        store.invalidate_checks();
        Ok(store.snapshot())
    }
    pub(super) fn shutdown_timing_repairs(&self) -> Result<()> {
        let job = {
            let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
            store.timing_repairs.closed = true;
            if let Some(job) = &mut store.timing_repairs.job {
                job.cancel();
            }
            store.timing_repairs.job.take()
        };
        drop(job); // cancellation and join outside the document mutex
        Ok(())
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
#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    let (_directory, docs, scenes) = tests::fixture();
    let id = tests::start(&docs, &scenes);
    let mut view = tests::ready(&docs, id);
    view.manual = docs
        .timing_fix_view_for_cues(id, 0, 100, Section::Manual, None)
        .unwrap()
        .manual;
    serde_json::to_value(view).unwrap()
}

#[cfg(test)]
mod batch_tests;
#[cfg(test)]
mod duration_tests;
#[cfg(test)]
mod gap_tests;

#[cfg(test)]
pub(crate) fn batch_ipc_sample() -> serde_json::Value {
    let (_dir, docs, scenes) = tests::fixture();
    let id = batch_tests::start(&docs, &scenes, 123);
    serde_json::to_value(batch_tests::ready(&docs, id)).unwrap()
}

#[cfg(test)]
pub(crate) fn preset_samples() -> Vec<(&'static str, &'static str, serde_json::Value)> {
    let (_tmp, docs) = gap_tests::fixture();
    let id = gap_tests::start(&docs);
    let mut gaps = gap_tests::ready(&docs, id);
    gaps.manual = docs
        .timing_fix_view_for_cues(id, 0, 100, Section::Manual, None)
        .unwrap()
        .manual;
    let (_tmp, docs, scenes) = duration_tests::fixture();
    let id = duration_tests::start(&docs, &scenes, None);
    let mut speed = duration_tests::ready(&docs, id);
    speed.manual = docs
        .timing_fix_view_for_cues(id, 0, 100, Section::Manual, None)
        .unwrap()
        .manual;
    vec![
        (
            "fixGapsSample",
            "TimingFixView",
            serde_json::to_value(&gaps).unwrap(),
        ),
        (
            "fixSpeedSample",
            "TimingFixView",
            serde_json::to_value(speed).unwrap(),
        ),
    ]
}
