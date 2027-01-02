//! One active scene job and one coalesced pending request. No frame pixels cross
//! IPC. The worker owns supervised children and joins off the UI thread.
use crate::analysis_worker::Worker;
use media_analysis::{
    Cancellation, Tools,
    scenes::{Detail, Phase, Update},
};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::Manager;
mod cache;
mod context;
pub(crate) mod markers;
#[cfg(test)]
mod scan_tests;
pub(crate) mod search;
pub use context::SceneSnapshot;
#[cfg(test)]
pub(crate) use context::SnapshotCoverage;
pub(crate) use context::{SceneCapture, SceneKey};
pub(crate) use markers::{MarkerDelta, MarkerSets, MarkerTrack};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    // Retained only to read projects written by the former keyframe experiment.
    Keyframes,
    Visual,
}

type Result<T> = std::result::Result<T, String>;
#[derive(Clone)]
pub struct Scenes {
    job: Arc<Mutex<Job>>,
    worker: Arc<Mutex<Worker>>,
    marker_lookup: Arc<Mutex<Cancellation>>,
    search: Arc<search::Search>,
}
impl Default for Scenes {
    fn default() -> Self {
        Self {
            job: Arc::default(),
            marker_lookup: Arc::default(),
            search: Arc::default(),
            worker: Arc::new(Mutex::new(Worker::new("scene-analysis"))),
        }
    }
}
#[derive(Default)]
struct Job {
    // Separate from the worker generation: progress and matching rescans retain the evidence.
    revision: u64,
    markers: markers::MarkerOverlay,
    effective_cache: std::cell::OnceCell<Vec<f64>>,
    quick_supported: Option<bool>,
    source_invalid: bool,
    confirmed_no_video: bool,
    generation: u64,
    session: u64,
    cancellation: Cancellation,
    running: bool,
    error: Option<String>,
    cuts: Vec<f64>,
    mode: Option<Mode>,
    analysis_version: u32,
    scanning_detail: Detail,
    video_stream: Option<u32>,
    scanning: Option<Mode>,
    identity: Option<crate::project::MediaIdentity>,
    // Last completed cache stays separate from live display results.
    completed: Option<Vec<f64>>,
    partial: bool,
    phase: Option<Phase>,
    progress: f64,
    note: Option<SceneNote>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum SceneNote {
    TrackMismatch,
    TrackUnchecked,
    StoppedForResync,
    RescanStopped,
    RescanFailed,
    SourceInvalid,
    Unverified {
        #[serde(serialize_with = "crate::ipc_number::serialize_usize")]
        #[specta(type = crate::ipc_number::SafeU64)]
        count: usize,
    },
}
enum ScanFailure {
    Analysis(String),
    MediaIdentity(String),
}

struct SceneSource {
    path: std::path::PathBuf,
    opened_identity: crate::project::MediaIdentity,
    verified: std::result::Result<Option<Vec<f64>>, ScanFailure>,
    cache: Option<cache::Entry>,
    video_stream: u32,
}

fn verify_source(
    path: &Path,
    initial: &crate::project::MediaIdentity,
) -> std::result::Result<(), ScanFailure> {
    let current = crate::project::identify(path)
        .map_err(|error| ScanFailure::MediaIdentity(format!("{error}. Reopen the media.")))?;
    if current != *initial {
        return Err(ScanFailure::MediaIdentity(
            "Media changed during scene analysis. Reopen the media.".into(),
        ));
    }
    Ok(())
}

impl Job {
    /// All consumers of current evidence share a revision. Pure progress and
    /// geometry changes keep both the revision and cached projection.
    fn evidence_changed(&mut self) {
        self.revision += 1;
        self.effective_cache.take();
    }
    fn working_cuts(&self) -> &[f64] {
        if self.mode != Some(Mode::Visual) {
            return &[];
        }
        self.completed.as_deref().unwrap_or(&self.cuts)
    }
    fn begin_scan(
        &mut self,
        session: u64,
        identity: crate::project::MediaIdentity,
        video_stream: u32,
        detail: Detail,
    ) {
        let matching = self.session == session
            && self.identity.as_ref() == Some(&identity)
            && self.video_stream == Some(video_stream)
            && self.mode == Some(Mode::Visual);
        let completed = if matching {
            self.completed
                .take()
                .or_else(|| (!self.partial).then(|| std::mem::take(&mut self.cuts)))
        } else {
            None
        };
        let baseline = completed.is_some();
        self.cancellation.cancel();
        *self = Job {
            generation: self.generation + 1,
            revision: self.revision + u64::from(!baseline),
            markers: std::mem::take(&mut self.markers),
            session,
            video_stream: Some(video_stream),
            identity: Some(identity),
            mode: baseline.then_some(Mode::Visual),
            completed,
            partial: !baseline,
            analysis_version: if baseline {
                self.analysis_version
            } else {
                detail.analysis_version()
            },
            phase: Some(Phase::Candidates),
            scanning: Some(Mode::Visual),
            scanning_detail: detail,
            running: true,
            ..Job::default()
        };
    }
    fn clear_changed_media(&mut self, error: String) {
        // A retained cache can only be saved after matching its original identity.
        self.evidence_changed();
        self.quick_supported = None;
        self.source_invalid = true;
        self.cuts.clear();
        self.mode = None;
        self.partial = false;
        self.phase = None;
        self.progress = 0.;
        self.note = Some(SceneNote::SourceInvalid);
        self.error = Some(error);
    }
    fn restore_completed(&mut self, note: SceneNote) {
        if self.mode == Some(Mode::Visual)
            && let Some(cuts) = self.completed.take()
        {
            self.cuts = cuts;
            self.partial = false;
            self.progress = 1.;
            self.phase = None;
            self.note = Some(note);
        }
    }
    fn update(&mut self, generation: u64, session: u64, current: u64, update: Update) {
        if self.generation != generation
            || self.session != session
            || current != session
            || !self.running
            || self.cancellation.is_cancelled()
        {
            return;
        }
        self.phase = Some(update.phase);
        self.progress = update.progress;
        self.note = (update.unverified_candidates > 0).then_some(SceneNote::Unverified {
            count: update.unverified_candidates,
        });
        // Only the explicit end-of-Quick publication may become working evidence.
        // Full progress is not a presentation-order or coverage guarantee.
        if self.completed.is_none()
            && self.quick_supported.is_none()
            && let Some(supported) = update.quick_supported
            && let Some(cuts) = update.cuts
        {
            self.cuts = cuts;
            self.mode = Some(Mode::Visual);
            self.partial = true;
            self.quick_supported = Some(supported);
            self.evidence_changed();
        }
    }
    fn stop_progress(&mut self) {
        // An interrupted first scan with no published Quick no longer promises
        // forthcoming evidence. A retained baseline or finalized Quick is unchanged.
        if self.running && self.completed.is_none() && self.quick_supported.is_none() {
            self.evidence_changed();
        }
        self.running = false;
    }
    fn finish(
        &mut self,
        generation: u64,
        session: u64,
        current: u64,
        result: std::result::Result<Vec<f64>, ScanFailure>,
    ) -> bool {
        if self.generation != generation
            || self.session != session
            || current != session
            || self.cancellation.is_cancelled()
        {
            return false;
        }
        match result {
            Ok(cuts) => {
                self.evidence_changed();
                self.quick_supported = None;
                self.cuts = cuts;
                self.mode = self.scanning;
                self.analysis_version = self.scanning_detail.analysis_version();
                self.partial = false;
                self.completed = None;
                self.progress = 1.;
            }
            Err(ScanFailure::MediaIdentity(error)) => {
                self.clear_changed_media(error);
            }
            Err(ScanFailure::Analysis(error)) => {
                self.stop_progress();
                self.restore_completed(SceneNote::RescanFailed);
                self.error = Some(error);
            }
        }
        self.running = false;
        self.scanning = None;
        true
    }
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SceneView {
    pub(crate) snapshot: SceneSnapshot,
    pub(crate) mode: Option<Mode>,
    scanning: Option<Mode>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    generation: u64,
    pub(crate) running: bool,
    pub(crate) error: Option<String>,
    #[serde(serialize_with = "crate::ipc_number::serialize_usize")]
    #[specta(type = crate::ipc_number::SafeU64)]
    total: usize,
    truncated: bool,
    #[serde(serialize_with = "crate::ipc_number::finite::serialize_cuts")]
    #[specta(type = Vec<crate::ipc_number::finite::FiniteF64>)]
    cuts: Vec<f64>,
    previous: Option<f64>,
    next: Option<f64>,
    phase: Option<Phase>,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    progress: f64,
    pub(crate) partial: bool,
    older_scan: bool,
    note: Option<SceneNote>,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Saved {
    /// Projects written before stream selection used the first non-artwork video.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    video_stream: Option<u32>,
    version: u32,
    mode: Mode,
    #[serde(serialize_with = "crate::ipc_number::finite::serialize_cuts")]
    #[specta(type = Vec<crate::ipc_number::finite::FiniteF64>)]
    cuts: Vec<f64>,
    pub identity: crate::project::MediaIdentity,
}
const MAX_CUTS: usize = 100_000;
fn valid_cuts(cuts: &[f64]) -> bool {
    cuts.len() <= MAX_CUTS
        && cuts.iter().all(|t| (0.0..=14_400.0).contains(t))
        && cuts.windows(2).all(|p| p[0] < p[1])
}
impl Saved {
    fn matches_video(
        &mut self,
        selected: u32,
        first_video: impl FnOnce() -> Result<u32>,
    ) -> Result<bool> {
        let source = match self.video_stream {
            Some(index) => index,
            None => first_video()?,
        };
        self.video_stream = Some(source);
        Ok(source == selected)
    }
    pub fn validate(&self) -> Result<()> {
        if Detail::from_analysis_version(self.version).is_none() {
            return Err("Unsupported scene analysis version; rescan media".into());
        }
        if !valid_cuts(&self.cuts) {
            return Err("Invalid project scene timestamps".into());
        }
        Ok(())
    }
}
impl Scenes {
    fn begin_marker_lookup(&self) -> Result<Cancellation> {
        let mut active = self
            .marker_lookup
            .lock()
            .map_err(|_| "Marker lookup unavailable")?;
        active.cancel();
        *active = Cancellation::default();
        Ok(active.clone())
    }
    pub fn saved(
        &self,
        session: u64,
        identity: &crate::project::MediaIdentity,
    ) -> Result<Option<Saved>> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        let cuts = if let Some(completed) = &job.completed {
            completed
        } else if job.mode == Some(Mode::Visual) && !job.partial {
            &job.cuts
        } else {
            return Ok(None);
        };
        if session != job.session || job.identity.as_ref() != Some(identity) {
            return Err("Media changed since scene analysis; rescan before saving project".into());
        }
        Ok(Some(Saved {
            video_stream: job.video_stream,
            version: job.analysis_version,
            mode: Mode::Visual,
            cuts: cuts.clone(),
            identity: identity.clone(),
        }))
    }
    fn restore(&self, session: u64, saved: Saved) -> Result<u64> {
        saved.validate()?;
        if saved.mode != Mode::Visual {
            return Err("Keyframes are not scene changes; run a visual scan".into());
        }
        self.replace_job(
            session,
            Job {
                mode: Some(saved.mode),
                video_stream: saved.video_stream,
                analysis_version: saved.version,
                cuts: saved.cuts,
                identity: Some(saved.identity),
                ..Job::default()
            },
        )
    }
    fn restore_checked_stream(
        &self,
        session: u64,
        saved: Saved,
        selected_stream: u32,
        matches: Result<bool>,
    ) -> Result<u64> {
        let note = match matches {
            Ok(true) => return self.restore(session, saved),
            Ok(false) => SceneNote::TrackMismatch,
            Err(_) => SceneNote::TrackUnchecked,
        };
        self.replace_job(
            session,
            Job {
                identity: Some(saved.identity),
                video_stream: Some(selected_stream),
                note: Some(note),
                ..Job::default()
            },
        )
    }
    fn replace_job(&self, session: u64, state: Job) -> Result<u64> {
        let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
        if worker.is_closing() {
            return Err("Application is shutting down".into());
        }
        worker.cancel();
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        job.cancellation.cancel();
        *job = Job {
            generation: job.generation + 1,
            revision: job.revision + 1,
            markers: std::mem::take(&mut job.markers),
            session,
            ..state
        };
        Ok(job.generation)
    }
    // Called with the media selection locked, after the decoder confirms Open.
    pub(crate) fn bind_source(
        &self,
        session: u64,
        identity: &crate::project::MediaIdentity,
        video_stream: Option<u32>,
        confirmed_no_video: bool,
    ) -> Result<()> {
        self.replace_job(
            session,
            Job {
                identity: Some(identity.clone()),
                video_stream,
                confirmed_no_video,
                ..Job::default()
            },
        )
        .map(|_| ())
    }
    pub fn cancel(&self) {
        self.search.cancel();
        if let Ok(mut worker) = self.worker.lock() {
            worker.cancel();
            self.invalidate();
        }
    }
    fn invalidate(&self) {
        if let Ok(lookup) = self.marker_lookup.lock() {
            lookup.cancel();
        }
        if let Ok(mut job) = self.job.lock() {
            job.cancellation.cancel();
            *job = Job {
                generation: job.generation + 1,
                revision: job.revision + 1,
                ..Job::default()
            };
        }
    }
    pub(crate) fn pause_for_resync(&self) -> Result<()> {
        self.search.drain()?;
        let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
        worker.cancel();
        {
            let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
            job.cancellation.cancel();
            if job.running {
                job.stop_progress();
                job.scanning = None;
                job.error = None;
                job.restore_completed(SceneNote::StoppedForResync);
                job.note = Some(SceneNote::StoppedForResync);
            }
            // Keep the generation: existing frontend polls must observe this
            // stop without a separate scene-command acknowledgment. Cancelled
            // token/running checks reject callbacks from the drained worker.
        }
        worker.cancel_and_wait()
    }
    fn stop(
        &self,
        session: u64,
        identify: impl FnOnce() -> Result<crate::project::MediaIdentity>,
    ) -> Result<u64> {
        let (generation, cached_identity) = {
            let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
            let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
            if job.session != session {
                return Err("Scene analysis was replaced".into());
            }
            worker.cancel();
            job.cancellation.cancel();
            job.generation += 1;
            job.stop_progress();
            job.scanning = None;
            job.error = None;
            if job.completed.is_none() && job.quick_supported.is_none() {
                return Ok(job.generation);
            }
            // Never hold a scene or document lock while reading media identity.
            (job.generation, job.identity.clone())
        };
        let current = identify();
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.generation != generation || job.session != session {
            return Err("Scene analysis was replaced".into());
        }
        match current {
            Ok(identity) if Some(&identity) == cached_identity.as_ref() => {
                job.restore_completed(SceneNote::RescanStopped);
            }
            Ok(_) => job.clear_changed_media("Media changed during scene analysis".into()),
            Err(error) => job.clear_changed_media(error),
        }
        Ok(generation)
    }
    pub fn shutdown(&self) {
        self.search.shutdown();
        if let Ok(mut worker) = self.worker.lock() {
            self.invalidate();
            worker.shutdown();
        }
    }
    fn start(
        &self,
        app: tauri::AppHandle,
        source: SceneSource,
        session: u64,
        mode: Mode,
        detail: Detail,
    ) -> Result<u64> {
        let SceneSource {
            path,
            opened_identity,
            verified,
            cache,
            video_stream,
        } = source;
        if mode != Mode::Visual {
            return Err(
                "Keyframe scene detection is no longer supported; run a visual scan".into(),
            );
        }
        let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
        if worker.is_closing() {
            return Err("Application is shutting down".into());
        }
        if app.state::<crate::media::Media>().current_session() != session {
            return Err("Media changed before scene detection started".into());
        }
        let (generation, cancellation) = {
            let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
            job.begin_scan(session, opened_identity.clone(), video_stream, detail);
            let generation = job.generation;
            // Publish a cache hit before exposing the new generation. The
            // first poll sees completed cuts without flashing scan progress.
            if let Some(result) = verified.transpose() {
                worker.cancel();
                job.finish(generation, session, session, result);
                return Ok(generation);
            }
            (generation, job.cancellation.clone())
        };
        let state = self.clone();
        worker
            .replace(cancellation.clone(), move || {
                let result = verify_source(&path, &opened_identity).and_then(|()| {
                    let detection = Tools::discover()
                        .and_then(|tools| {
                            media_analysis::scenes::scan_video(
                                &tools,
                                media_analysis::scenes::VideoInput::Selected {
                                    path: &path,
                                    index: video_stream,
                                },
                                &cancellation,
                                Duration::from_secs(1800),
                                detail,
                                |update| {
                                    // Quick verification may have opened many independent
                                    // FFmpeg children. Validate their source before the
                                    // first actionable publication, outside the scene lock.
                                    let checked = if update.quick_supported.is_some() {
                                        verify_source(&path, &opened_identity)
                                    } else {
                                        Ok(())
                                    };
                                    if let Ok(mut job) = state.job.lock() {
                                        let current =
                                            app.state::<crate::media::Media>().current_session();
                                        match checked {
                                            Ok(()) => {
                                                job.update(generation, session, current, update)
                                            }
                                            Err(error) => {
                                                job.finish(
                                                    generation,
                                                    session,
                                                    current,
                                                    Err(error),
                                                );
                                                cancellation.cancel();
                                            }
                                        }
                                    }
                                },
                            )
                        })
                        .map(|data| data.seconds)
                        .map_err(|error| error.to_string());
                    verify_source(&path, &opened_identity)?;
                    detection.map_err(ScanFailure::Analysis)
                });
                state.finish_scan(
                    &app.state::<crate::media::Media>(),
                    generation,
                    session,
                    result,
                    cache.as_ref(),
                );
            })
            .inspect_err(|e| {
                if let Ok(mut job) = self.job.lock() {
                    job.finish(
                        generation,
                        session,
                        session,
                        Err(ScanFailure::Analysis(e.clone())),
                    );
                }
            })?;
        Ok(generation)
    }
    fn finish_scan(
        &self,
        media: &crate::media::Media,
        generation: u64,
        session: u64,
        result: std::result::Result<Vec<f64>, ScanFailure>,
        cache: Option<&cache::Entry>,
    ) {
        let Ok(mut job) = self.job.lock() else { return };
        let success = result.is_ok();
        if job.finish(generation, session, media.current_session(), result)
            && success
            && let Some(cache) = cache
        {
            // Capture only the accepted detector result. The effective
            // timeline may also include private, unsaved corrections.
            let cuts = job.cuts.clone();
            drop(job);
            cache.store(&cuts);
        }
    }
    fn view(&self, generation: u64, start: f64, end: f64, position: f64) -> Result<SceneView> {
        if ![start, end, position].iter().all(|n| n.is_finite()) || start < 0.0 || end <= start {
            return Err("Invalid scene viewport".into());
        }
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if generation != job.generation {
            return Err("Scene analysis was replaced".into());
        }
        let cuts = job.effective_cuts();
        let manual = job.has_manual_additions();
        let first = cuts.partition_point(|t| *t < start);
        let last = cuts.partition_point(|t| *t <= end);
        let before = cuts.partition_point(|t| *t < position - 0.001);
        let after = cuts.partition_point(|t| *t <= position + 0.001);
        Ok(SceneView {
            snapshot: job.snapshot(job.quality_key(
                job.session,
                job.identity.is_some() || job.running || job.session != 0,
            )),
            mode: (manual || job.mode == Some(Mode::Visual)).then_some(Mode::Visual),
            scanning: job.scanning,
            generation,
            running: job.running,
            error: job.error.clone(),
            total: cuts.len(),
            truncated: last - first > 4096,
            cuts: cuts[first..last.min(first + 4096)].to_vec(),
            previous: before.checked_sub(1).map(|i| cuts[i]),
            next: cuts.get(after).copied(),
            phase: job.phase,
            progress: job.progress,
            partial: (job.partial && job.completed.is_none())
                || (manual && job.mode != Some(Mode::Visual)),
            older_scan: job.mode == Some(Mode::Visual)
                && (!job.partial || job.completed.is_some())
                && Detail::from_analysis_version(job.analysis_version)
                    .is_some_and(|detail| detail.analysis_version() != job.analysis_version),
            note: job.note,
        })
    }
}
#[tauri::command]
#[specta::specta]
pub async fn scenes_start(
    app: tauri::AppHandle,
    path: String,
    session: crate::ipc_number::SafeU64,
    mode: Mode,
    detail: Option<Detail>,
    automatic: Option<bool>,
) -> Result<crate::ipc_number::SafeU64> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let stream = media.selected_video_stream(session.get())?;
        let (selected, opened_identity) = media.scene_source(session.get())?;
        // Check the selected file before admitting a rescan against its saved
        // baseline. The worker rechecks when scheduled and at both publications.
        let detail = detail.unwrap_or_default();
        let verified = verify_source(&selected, &opened_identity);
        if verified.is_ok() {
            same_media(&selected, Path::new(&path))?;
        }
        // Keep disk access on this blocking thread, outside media and scene locks.
        let cache = cache::root(&app)
            .and_then(|root| cache::Entry::new(&root, &selected, &opened_identity, stream, detail));
        let verified = verified.and_then(|()| {
            let cuts = cache
                .as_ref()
                .and_then(|entry| entry.load(automatic.unwrap_or(false)));
            if cuts.is_some() {
                verify_source(&selected, &opened_identity)?;
            }
            Ok(cuts)
        });
        media.with_current(session.get(), |_| {
            let generation = app.state::<crate::resync::Resync>().admit_scene(|| {
                app.state::<Scenes>().inner().clone().start(
                    app.clone(),
                    SceneSource {
                        path: selected,
                        opened_identity,
                        verified,
                        cache,
                        video_stream: stream,
                    },
                    session.get(),
                    mode,
                    detail,
                )
            })?;
            Ok(crate::ipc_number::SafeU64::try_from(generation)?)
        })
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn scenes_cancel(
    app: tauri::AppHandle,
    session: crate::ipc_number::SafeU64,
) -> Result<crate::ipc_number::SafeU64> {
    tauri::async_runtime::spawn_blocking(move || {
        let session = session.get();
        let media = app.state::<crate::media::Media>();
        let path = media.with_current(session, |path| Ok(path.to_owned()))?;
        let generation = app
            .state::<Scenes>()
            .stop(session, || crate::project::identify(&path))?;
        Ok(crate::ipc_number::SafeU64::try_from(generation)?)
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn scenes_view(
    state: tauri::State<'_, Scenes>,
    generation: crate::ipc_number::SafeU64,
    start: crate::ipc_number::finite::FiniteF64,
    end: crate::ipc_number::finite::FiniteF64,
    position: crate::ipc_number::finite::FiniteF64,
) -> Result<SceneView> {
    let start = start.get();
    let end = end.get();
    let position = position.get();
    state.view(generation.get(), start, end, position)
}
#[tauri::command]
#[specta::specta]
pub async fn scenes_restore(
    app: tauri::AppHandle,
    path: String,
    session: crate::ipc_number::SafeU64,
    saved: Saved,
) -> Result<crate::ipc_number::SafeU64> {
    let session = session.get();
    tauri::async_runtime::spawn_blocking(move || {
        saved.validate()?;
        let media = app.state::<crate::media::Media>();
        let selected_stream = media.selected_video_stream(session)?;
        let (selected, opened_identity) = media.scene_source(session)?;
        let path = Path::new(&path);
        same_media(&selected, path)?;
        let mut saved = saved;
        let matches = saved.matches_video(selected_stream, || {
            Tools::discover()
                .and_then(|tools| {
                    media_analysis::scenes::first_video_stream(
                        &tools,
                        path,
                        &Cancellation::default(),
                        Duration::from_secs(10),
                    )
                })
                .map_err(|error| error.to_string())
        });
        if opened_identity != saved.identity || crate::project::identify(path)? != saved.identity {
            return Err("Media changed before restoring scene results".into());
        }
        media.with_current(session, |_| {
            let scenes = app.state::<Scenes>();
            let generation =
                scenes.restore_checked_stream(session, saved, selected_stream, matches)?;
            Ok(crate::ipc_number::SafeU64::try_from(generation)?)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
fn same_media(selected: &Path, requested: &Path) -> Result<()> {
    let selected = selected
        .canonicalize()
        .map_err(|e| format!("Cannot identify selected media: {e}"))?;
    let requested = requested
        .canonicalize()
        .map_err(|e| format!("Cannot identify scene source: {e}"))?;
    if selected != requested {
        return Err("Scene source differs from the selected media".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scene_source_must_match_selected_media() {
        let directory = tempfile::tempdir().unwrap();
        let a = directory.path().join("a.mkv");
        let b = directory.path().join("b.mkv");
        std::fs::write(&a, b"same bytes").unwrap();
        std::fs::write(&b, b"same bytes").unwrap();
        assert!(same_media(&a, &a).is_ok());
        assert!(same_media(&a, &b).is_err());
        assert!(same_media(&a, &directory.path().join("missing")).is_err());
    }
    #[test]
    fn project_cache_restores_only_for_its_selected_or_historical_video_stream() {
        let old: Saved = serde_json::from_value(serde_json::json!({
            "version":5, "mode":"visual", "cuts":[1.0],
            "identity":{"size":1, "modified":"fixture", "sampleHash":"fixture"},
        }))
        .unwrap();
        assert!(!old.clone().matches_video(3, || Ok(2)).unwrap());
        let mut matched = old;
        assert!(matched.matches_video(2, || Ok(2)).unwrap());
        assert_eq!(serde_json::to_value(&matched).unwrap()["videoStream"], 2);
        assert!(!matched.matches_video(3, || panic!("known stream")).unwrap());
        assert!(matched.matches_video(2, || panic!("known stream")).unwrap());
        assert_eq!(matched.cuts, [1.0]);
    }

    #[test]
    fn historical_stream_probe_failure_leaves_project_open_without_a_scene_cache() {
        let mut saved: Saved = serde_json::from_value(serde_json::json!({
            "version":5, "mode":"visual", "cuts":[1.0],
            "identity":{"size":1, "modified":"fixture", "sampleHash":"fixture"},
        }))
        .unwrap();
        let scenes = Scenes::default();
        let identity = saved.identity.clone();
        let previous_generation = scenes.restore(7, saved.clone()).unwrap();
        let matches = saved.matches_video(0, || Err("ffprobe unavailable".into()));
        let generation = scenes.restore_checked_stream(7, saved, 0, matches).unwrap();
        assert!(generation > previous_generation);
        let view = scenes.view(generation, 0., 10., 0.).unwrap();
        assert!(view.cuts.is_empty() && view.mode.is_none());
        assert_eq!(view.snapshot.identity.as_ref(), Some(&identity));
        assert_eq!(view.snapshot.video_stream, Some(0));
        assert_eq!(view.snapshot.coverage, SnapshotCoverage::Unavailable);
        assert_eq!(view.note, Some(SceneNote::TrackUnchecked));
        assert!(scenes.saved(7, &identity).unwrap().is_none());
    }

    #[test]
    fn stopped_verification_cannot_restore_across_a_new_generation() {
        let scenes = Scenes::default();
        let identity: crate::project::MediaIdentity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        let saved = Saved {
            version: 5,
            mode: Mode::Visual,
            cuts: vec![1.],
            video_stream: Some(0),
            identity: identity.clone(),
        };
        scenes.restore(7, saved.clone()).unwrap();
        scenes.job.lock().unwrap().completed = Some(vec![1.]);
        let replacement = Saved {
            cuts: vec![3.],
            ..saved
        };
        assert!(
            scenes
                .stop(7, || {
                    scenes.restore(8, replacement)?;
                    Ok(identity)
                })
                .is_err()
        );
        assert_eq!(scenes.job.lock().unwrap().cuts, [3.]);
    }

    #[test]
    fn stopping_a_rescan_checks_identity_before_restoring_coverage() {
        for invalidation in [None, Some("replaced"), Some("removed")] {
            let root = tempfile::tempdir().unwrap();
            let path = root.path().join("movie.mkv");
            std::fs::write(&path, b"original").unwrap();
            let identity = crate::project::identify(&path).unwrap();
            let scenes = Scenes::default();
            let generation = scenes
                .restore(
                    7,
                    Saved {
                        video_stream: Some(0),
                        version: 5,
                        mode: Mode::Visual,
                        cuts: vec![1.],
                        identity,
                    },
                )
                .unwrap();
            {
                let mut job = scenes.job.lock().unwrap();
                job.generation += 1;
                job.completed = Some(job.cuts.clone());
                job.cuts.push(2.);
                job.partial = true;
                job.running = true;
                job.scanning = Some(Mode::Visual);
            }
            let changed = invalidation.is_some();
            match invalidation {
                Some("removed") => std::fs::remove_file(&path).unwrap(),
                Some(_) => std::fs::write(&path, b"replacement").unwrap(),
                None => {}
            }
            let stopped = scenes.stop(7, || crate::project::identify(&path)).unwrap();
            assert!(
                !scenes
                    .job
                    .lock()
                    .unwrap()
                    .finish(generation + 1, 7, 7, Ok(vec![3.]))
            );
            let view = scenes.view(stopped, 0., 10., 0.).unwrap();
            assert_eq!(view.cuts, if changed { vec![] } else { vec![1.] });
            let coverage = scenes.capture_quality(7, true).unwrap().data;
            assert_eq!(
                matches!(
                    coverage,
                    vsf_application::quality::scene::Scenes::Unavailable
                ),
                changed
            );
        }
    }
    #[test]
    fn stale_or_cancelled_results_are_never_published() {
        let mut job = Job {
            generation: 2,
            session: 3,
            running: true,
            ..Job::default()
        };
        assert!(!job.finish(1, 3, 3, Ok(vec![1.])));
        assert!(!job.finish(2, 3, 4, Ok(vec![1.])));
        assert!(job.finish(2, 3, 3, Ok(vec![2.])));
        job.cancellation.cancel();
        assert!(!job.finish(2, 3, 3, Ok(vec![3.])));
        assert_eq!(job.cuts, vec![2.]);
    }
    #[test]
    fn incomplete_first_scan_and_late_success_supply_no_project_cache() {
        let scenes = Scenes::default();
        let identity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        {
            let mut job = scenes.job.lock().unwrap();
            job.session = 1;
            job.running = true;
            job.scanning = Some(Mode::Visual);
            job.update(
                0,
                1,
                1,
                Update {
                    phase: Phase::Verifying,
                    quick_supported: None,
                    progress: 0.5,
                    cuts: Some(vec![1.]),
                    unverified_candidates: 0,
                },
            );
            assert!(!job.finish(0, 1, 2, Ok(vec![1.])));
            assert!(job.finish(
                0,
                1,
                1,
                Err(ScanFailure::Analysis("verification failed".into()))
            ));
            assert_eq!(job.analysis_version, 0);
        }
        assert!(scenes.saved(1, &identity).unwrap().is_none());
        scenes.stop(1, || Ok(identity.clone())).unwrap();
        assert!(!scenes.job.lock().unwrap().finish(0, 1, 1, Ok(vec![1.])));
        assert!(scenes.saved(1, &identity).unwrap().is_none());
    }

    #[test]
    fn view_bounds_and_navigation_are_independent_of_visible_window() {
        let scenes = Scenes::default();
        scenes.job.lock().unwrap().cuts = vec![1., 2., 3., 9.];
        scenes.job.lock().unwrap().mode = Some(Mode::Visual);
        let view = scenes.view(0, 1.5, 3., 3.).unwrap();
        assert_eq!(view.cuts, vec![2., 3.]);
        assert_eq!(view.previous, Some(2.));
        assert_eq!(view.next, Some(9.));
        scenes.cancel();
        assert!(scenes.view(0, 0., 10., 0.).is_err());
        assert_eq!(scenes.view(1, 0., 10., 0.).unwrap().total, 0);
        assert!(scenes.view(1, 0., f64::NAN, 0.).is_err());
        scenes.job.lock().unwrap().mode = Some(Mode::Visual);
        scenes.job.lock().unwrap().cuts = (0..5000).map(|n| n as f64).collect();
        let dense = scenes.view(1, 0., 5000., 4998.).unwrap();
        assert_eq!(dense.cuts.len(), 4096);
        assert!(dense.truncated);
        assert_eq!(dense.total, 5000);
        assert_eq!(dense.next, Some(4999.));
    }
    #[test]
    fn resync_pause_keeps_poll_identity_and_saved_cache_but_rejects_late_updates() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip");
        std::fs::write(&path, b"fixture").unwrap();
        let identity = crate::project::identify(&path).unwrap();
        let scenes = Scenes::default();
        let generation = scenes
            .restore(
                7,
                Saved {
                    video_stream: Some(0),
                    version: 3,
                    mode: Mode::Visual,
                    cuts: vec![1., 2.],
                    identity: identity.clone(),
                },
            )
            .unwrap();
        {
            let mut job = scenes.job.lock().unwrap();
            job.running = true;
            job.partial = true;
            job.scanning = Some(Mode::Visual);
            job.completed = Some(job.cuts.clone());
            job.cuts.push(3.);
        }
        scenes.pause_for_resync().unwrap();
        let view = scenes.view(generation, 0., 4., 0.).unwrap();
        assert!(!view.running && !view.partial);
        assert_eq!(view.cuts, vec![1., 2.]);
        assert_eq!(
            scenes.saved(7, &identity).unwrap().unwrap().cuts,
            vec![1., 2.]
        );
        assert!(
            !scenes
                .job
                .lock()
                .unwrap()
                .finish(generation, 7, 7, Ok(vec![9.]))
        );
        assert_eq!(
            scenes.view(generation, 0., 4., 0.).unwrap().cuts,
            vec![1., 2.]
        );
        scenes.shutdown();
    }

    #[test]
    fn cancellation_and_failure_keep_last_completed_markers() {
        let scenes = Scenes::default();
        {
            let mut job = scenes.job.lock().unwrap();
            job.cuts = vec![1., 2.];
            job.mode = Some(Mode::Visual);
            job.scanning = Some(Mode::Visual);
            job.running = true;
        }
        let generation = scenes.stop(0, || panic!("no completed scan")).unwrap();
        let view = scenes.view(generation, 0., 5., 0.).unwrap();
        assert_eq!(view.cuts, vec![1., 2.]);
        assert_eq!(view.mode, Some(Mode::Visual));
        assert!(!view.running);
        let mut job = Job {
            mode: Some(Mode::Visual),
            cuts: vec![1.],
            scanning: Some(Mode::Visual),
            ..Job::default()
        };
        assert!(job.finish(0, 0, 0, Err(ScanFailure::Analysis("failed".into()))));
        assert_eq!(job.cuts, vec![1.]);
        assert_eq!(job.mode, Some(Mode::Visual));
    }
    #[test]
    fn restored_generation_rejects_previous_worker_and_wrong_save_session() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip");
        std::fs::write(&path, b"fixture").unwrap();
        let identity = crate::project::identify(&path).unwrap();
        let scenes = Scenes::default();
        let token = scenes.job.lock().unwrap().cancellation.clone();
        let (started, started_rx) = std::sync::mpsc::channel();
        let (release, release_rx) = std::sync::mpsc::channel();
        let (finished, finished_rx) = std::sync::mpsc::channel();
        let result_state = scenes.job.clone();
        scenes
            .worker
            .lock()
            .unwrap()
            .replace(token.clone(), move || {
                started.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
                let accepted = result_state.lock().unwrap().finish(0, 0, 0, Ok(vec![3.]));
                finished.send(accepted).unwrap();
            })
            .unwrap();
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        let generation = scenes
            .restore(
                7,
                Saved {
                    video_stream: Some(0),
                    version: 1,
                    mode: Mode::Visual,
                    cuts: vec![1., 2.],
                    identity: identity.clone(),
                },
            )
            .unwrap();
        assert!(token.is_cancelled());
        release.send(()).unwrap();
        assert!(!finished_rx.recv_timeout(Duration::from_secs(5)).unwrap());
        assert!(!scenes.job.lock().unwrap().finish(0, 7, 7, Ok(vec![3.])));
        assert_eq!(
            scenes.view(generation, 0., 4., 0.).unwrap().cuts,
            vec![1., 2.]
        );
        assert!(scenes.saved(6, &identity).is_err());
        assert_eq!(
            scenes.saved(7, &identity).unwrap().unwrap().mode,
            Mode::Visual
        );
        scenes.shutdown();
    }
    #[test]
    fn historical_visual_versions_remain_usable_until_a_completed_rescan_is_saved() {
        let scenes = Scenes::default();
        let identity: crate::project::MediaIdentity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        for version in 1..=10 {
            let saved = Saved {
                video_stream: Some(0),
                mode: Mode::Visual,
                version,
                cuts: vec![1.],
                identity: identity.clone(),
            };
            let generation = scenes.restore(1, saved).unwrap();
            let view = scenes.view(generation, 0., 2., 0.).unwrap();
            assert_eq!(view.older_scan, version <= 8);
            assert_eq!(view.cuts, [1.]);
            let data = scenes.capture_quality(1, true).unwrap().data;
            use vsf_application::quality::scene::Scenes::{Complete, Reduced};
            if version % 2 == 0 {
                assert!(matches!(data, Reduced(_)));
            } else {
                assert!(matches!(data, Complete(_)));
            }
            assert_eq!(
                scenes.saved(1, &identity).unwrap().unwrap().version,
                version
            );
        }
    }

    #[test]
    fn visual_cache_version_tracks_completed_analysis_not_rescan_attempts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("scan.vsfproject");
        let mut project = crate::project::tests::fixture(dir.path());
        let identity = project.media_identity.clone().unwrap();
        let projects = crate::project::Projects::default();
        let scenes = Scenes::default();
        let generation = scenes
            .restore(
                7,
                Saved {
                    video_stream: Some(0),
                    version: 1,
                    mode: Mode::Visual,
                    cuts: vec![1.],
                    identity: identity.clone(),
                },
            )
            .unwrap();
        project.scenes = scenes.saved(7, &identity).unwrap();
        let attachment = projects.save(&path, None, &project).unwrap();
        let original = std::fs::read(&path).unwrap();
        {
            let mut job = scenes.job.lock().unwrap();
            job.scanning = Some(Mode::Visual);
            assert!(job.finish(
                generation,
                7,
                7,
                Err(ScanFailure::Analysis("failed".into()))
            ));
        }
        assert_eq!(scenes.saved(7, &identity).unwrap().unwrap().version, 1);
        let mut token = attachment.token;
        for (detail, version) in [(Detail::Standard, 9), (Detail::Reduced, 10)] {
            let previous = std::fs::read(&path).unwrap();
            {
                let mut job = scenes.job.lock().unwrap();
                job.scanning = Some(Mode::Visual);
                job.scanning_detail = detail;
                assert!(job.finish(generation, 7, 7, Ok(vec![2.])));
            }
            assert_eq!(std::fs::read(&path).unwrap(), previous);
            project.scenes = scenes.saved(7, &identity).unwrap();
            token = projects.save(&path, Some(token), &project).unwrap().token;
            let reopened: crate::project::Project =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            let saved = reopened.scenes.unwrap();
            assert_eq!(saved.version, version);
            assert_eq!(saved.cuts, [2.]);
            assert_ne!(std::fs::read(&path).unwrap(), original);
            let restored = Scenes::default();
            restored.restore(8, saved).unwrap();
            assert_eq!(
                restored.saved(8, &identity).unwrap().unwrap().version,
                version
            );
        }
        let mut future = project.scenes.unwrap();
        future.version = 999;
        assert!(future.validate().unwrap_err().contains("rescan"));
    }
    #[test]
    fn legacy_keyframes_cannot_be_restored_displayed_or_saved_as_cuts() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip");
        std::fs::write(&path, b"fixture").unwrap();
        let identity = crate::project::identify(&path).unwrap();
        let saved: Saved = serde_json::from_value(serde_json::json!({
            "version": 1, "mode": "keyframes", "cuts": [1., 2.], "identity": identity
        }))
        .unwrap();
        saved.validate().unwrap(); // Old projects remain readable.
        let scenes = Scenes::default();
        assert!(scenes.restore(0, saved).is_err());
        {
            let mut job = scenes.job.lock().unwrap();
            job.mode = Some(Mode::Keyframes);
            job.cuts = vec![1., 2.];
            job.identity = Some(identity.clone());
        }
        let view = scenes.view(0, 0., 4., 1.).unwrap();
        assert!(view.cuts.is_empty());
        assert_eq!(view.total, 0);
        assert_eq!(view.mode, None);
        assert_eq!(view.previous, None);
        assert_eq!(view.next, None);
        assert!(scenes.saved(0, &identity).unwrap().is_none());
    }
    #[test]
    fn live_updates_are_guarded_and_partial_cuts_never_replace_saved_cache() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("clip");
        std::fs::write(&path, b"fixture").unwrap();
        let identity = crate::project::identify(&path).unwrap();
        let scenes = Scenes::default();
        let generation = scenes
            .restore(
                7,
                Saved {
                    video_stream: Some(0),
                    version: 1,
                    mode: Mode::Visual,
                    cuts: vec![1.],
                    identity: identity.clone(),
                },
            )
            .unwrap();
        let update = || Update {
            phase: Phase::Full,
            quick_supported: None,
            progress: 0.4,
            cuts: Some(vec![2.]),
            unverified_candidates: 0,
        };
        {
            let mut job = scenes.job.lock().unwrap();
            job.completed = Some(job.cuts.clone());
            job.partial = true;
            job.running = true;
            job.scanning = Some(Mode::Visual);
            job.update(generation - 1, 7, 7, update());
            job.update(generation, 7, 8, update());
            assert_eq!(job.cuts, vec![1.]);
            job.update(generation, 7, 7, update());
            assert_eq!(job.working_cuts(), &[1.]);
            job.update(
                generation,
                7,
                7,
                Update {
                    progress: 0.8,
                    cuts: None,
                    ..update()
                },
            );
            assert_eq!(job.progress, 0.8);
            assert_eq!(job.working_cuts(), &[1.]);
        }
        let saved = scenes.saved(7, &identity).unwrap().unwrap();
        assert_eq!(saved.cuts, vec![1.]);
        assert_eq!(saved.version, 1);
        let stopped = scenes.stop(7, || Ok(identity.clone())).unwrap();
        let view = scenes.view(stopped, 0., 4., 0.).unwrap();
        assert!(!view.partial && !view.running);
        assert_eq!(view.cuts, saved.cuts);
        assert_eq!(view.note, Some(SceneNote::RescanStopped));
        assert!(
            matches!(scenes.capture_quality(7, true).unwrap().data, vsf_application::quality::scene::Scenes::Complete(cuts) if cuts.len() == 1 && cuts[0].get() == 1000)
        );
        scenes
            .job
            .lock()
            .unwrap()
            .update(generation, 7, 7, update());
        assert_eq!(scenes.saved(7, &identity).unwrap().unwrap().cuts, vec![1.]);
        {
            let mut job = scenes.job.lock().unwrap();
            job.cancellation = Cancellation::default();
            job.scanning = Some(Mode::Visual);
            job.finish(stopped, 7, 7, Ok(vec![2., 3.]));
        }
        let saved = scenes.saved(7, &identity).unwrap().unwrap();
        assert_eq!(saved.version, Detail::Standard.analysis_version());
        assert_eq!(saved.cuts, vec![2., 3.]);
        scenes.cancel();
        {
            let mut job = scenes.job.lock().unwrap();
            job.mode = Some(Mode::Visual);
            job.partial = true;
            job.cuts = vec![9.];
        }
        assert!(scenes.saved(7, &identity).unwrap().is_none());
    }
    #[test]
    fn failed_rescan_restores_reduced_cache_and_reports_the_error() {
        let scenes = Scenes::default();
        scenes.test_completed(7, vec![1.], true);
        let (generation, identity) = {
            let mut job = scenes.job.lock().unwrap();
            let generation = job.generation;
            job.completed = Some(std::mem::take(&mut job.cuts));
            job.cuts = vec![2.];
            job.partial = true;
            job.running = true;
            assert!(job.finish(
                generation,
                7,
                7,
                Err(ScanFailure::Analysis("decoder failed".into()))
            ));
            (generation, job.identity.clone().unwrap())
        };
        let view = scenes.view(generation, 0., 4., 0.).unwrap();
        assert!(!view.partial && !view.running);
        assert_eq!(view.error.as_deref(), Some("decoder failed"));
        assert_eq!(view.note, Some(SceneNote::RescanFailed));
        assert!(
            matches!(scenes.capture_quality(7, true).unwrap().data, vsf_application::quality::scene::Scenes::Reduced(cuts) if cuts.len() == 1 && cuts[0].get() == 1000)
        );
        let saved = scenes.saved(7, &identity).unwrap().unwrap();
        assert_eq!(saved.version, 4);
        assert_eq!(saved.cuts, vec![1.]);
        assert_eq!(view.cuts, saved.cuts);
    }
    #[test]
    fn identity_failure_makes_rescan_unavailable_and_preserves_the_save_guard() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("video");
        std::fs::write(&path, b"original media").unwrap();
        let original = crate::project::identify(&path).unwrap();
        std::fs::write(&path, b"replacement").unwrap();
        let replacement = crate::project::identify(&path).unwrap();
        for missing in [false, true] {
            if missing {
                std::fs::remove_file(&path).unwrap();
            }
            let outcome = verify_source(&path, &original).map(|()| vec![2.]);
            let scenes = Scenes::default();
            let generation = scenes
                .restore(
                    7,
                    Saved {
                        video_stream: Some(0),
                        mode: Mode::Visual,
                        version: 3,
                        cuts: vec![1.],
                        identity: original.clone(),
                    },
                )
                .unwrap();
            {
                let mut job = scenes.job.lock().unwrap();
                job.completed = Some(job.cuts.clone());
                job.cuts.push(2.);
                job.partial = true;
                job.running = true;
                assert!(job.finish(generation, 7, 7, outcome));
            }
            assert!(matches!(
                scenes.capture_quality(7, true).unwrap().data,
                vsf_application::quality::scene::Scenes::Unavailable
            ));
            let view = scenes.view(generation, 0., 4., 0.).unwrap();
            assert!(view.error.unwrap().starts_with(if missing {
                "Cannot read media"
            } else {
                "Media changed during scene analysis"
            }));
            assert!(view.cuts.is_empty());
            assert_eq!(view.note, Some(SceneNote::SourceInvalid));
            assert!(scenes.saved(7, &replacement).is_err());
            assert_eq!(scenes.saved(7, &original).unwrap().unwrap().cuts, [1.]);
        }
    }

    #[test]
    fn shutdown_cancels_and_joins_workers() {
        let scenes = Scenes::default();
        let token = scenes.job.lock().unwrap().cancellation.clone();
        let (started, started_rx) = std::sync::mpsc::channel();
        scenes
            .worker
            .lock()
            .unwrap()
            .replace(token.clone(), move || {
                started.send(()).unwrap();
                while !token.is_cancelled() {
                    std::thread::yield_now();
                }
            })
            .unwrap();
        started_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        scenes.shutdown();
        assert!(scenes.worker.lock().unwrap().is_closing());
    }
}

#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    let scenes = Scenes::default();
    scenes.test_quick(7, vec![1.25, 3.5]);
    scenes.test_progress(7, 0.5);
    let generation = scenes.job.lock().unwrap().generation;
    serde_json::to_value(scenes.view(generation, 0., 10., 2.).unwrap()).unwrap()
}

#[test]
fn ipc_scene_note_carries_the_unverified_count() {
    assert_eq!(
        serde_json::to_value(SceneNote::Unverified { count: 2 }).unwrap(),
        serde_json::json!({"kind": "unverified", "count": 2})
    );
    #[cfg(target_pointer_width = "64")]
    assert!(serde_json::to_value(SceneNote::Unverified { count: usize::MAX }).is_err());
}

#[test]
fn ipc_scenes_reject_nonfinite_cuts_and_progress() {
    let scenes = Scenes::default();
    let mut view = scenes.view(0, 0., 10., 2.).unwrap();
    view.cuts = vec![f64::NAN];
    assert!(serde_json::to_value(&view).is_err());
    view.cuts.clear();
    view.progress = f64::INFINITY;
    assert!(serde_json::to_value(&view).is_err());
}
