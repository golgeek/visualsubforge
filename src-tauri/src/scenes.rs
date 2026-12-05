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
mod context;
pub(crate) mod markers;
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
}
impl Default for Scenes {
    fn default() -> Self {
        Self {
            job: Arc::default(),
            marker_lookup: Arc::default(),
            worker: Arc::new(Mutex::new(Worker::new("scene-analysis"))),
        }
    }
}
#[derive(Default)]
struct Job {
    source_invalid: bool,
    markers: markers::MarkerOverlay,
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
    note: Option<String>,
}
enum ScanFailure {
    Analysis(String),
    MediaIdentity(String),
}

struct SceneSource {
    path: std::path::PathBuf,
    opened_identity: crate::project::MediaIdentity,
    video_stream: u32,
}

fn verify_detection(
    path: &Path,
    initial: &crate::project::MediaIdentity,
    cached: Option<&crate::project::MediaIdentity>,
    detection: Result<Vec<f64>>,
) -> std::result::Result<Vec<f64>, ScanFailure> {
    let current = crate::project::identify(path)
        .map_err(|error| ScanFailure::MediaIdentity(format!("{error}. Reopen the media.")))?;
    if current != *initial || (detection.is_err() && cached.is_some_and(|old| old != &current)) {
        return Err(ScanFailure::MediaIdentity(
            "Media changed during scene analysis. Reopen the media.".into(),
        ));
    }
    detection.map_err(ScanFailure::Analysis)
}

impl Job {
    fn clear_changed_media(&mut self, error: String) {
        self.source_invalid = true;
        // A retained cache can only be saved after matching its original identity.
        self.cuts.clear();
        self.mode = None;
        self.partial = false;
        self.phase = None;
        self.progress = 0.;
        self.note = None;
        self.error = Some(error);
    }
    fn restore_completed(&mut self, note: &str) {
        if self.mode == Some(Mode::Visual)
            && let Some(cuts) = self.completed.take()
        {
            self.cuts = cuts;
            self.partial = false;
            self.progress = 1.;
            self.phase = None;
            self.note = Some(note.into());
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
        self.note = update.note;
        self.partial = true;
        self.mode = Some(Mode::Visual);
        let Some(cuts) = update.cuts else { return };
        self.cuts = cuts;
        if let Some(completed) = &self.completed {
            self.cuts.extend(completed);
            self.cuts.sort_by(f64::total_cmp);
            self.cuts.dedup_by(|a, b| (*a - *b).abs() <= 0.000001);
        }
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
        self.running = false;
        match result {
            Ok(cuts) => {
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
                self.restore_completed("Rescan failed; showing the previous scan");
                self.error = Some(error);
            }
        }
        self.scanning = None;
        true
    }
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SceneView {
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
    note: Option<String>,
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
        if !matches!(self.version, 1..=6) {
            return Err("Unsupported scene analysis version; rescan media".into());
        }
        if self.cuts.len() > 100_000
            || self
                .cuts
                .iter()
                .any(|t| !t.is_finite() || *t < 0. || *t > 14_400.)
            || self.cuts.windows(2).any(|p| p[0] >= p[1])
        {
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
        self.replace_restored_job(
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
        matches: Result<bool>,
    ) -> Result<u64> {
        let note = match matches {
            Ok(true) => return self.restore(session, saved),
            Ok(false) => "Saved scene data is for another video track; rescan the selected track",
            Err(_) => "The saved video track could not be checked; rescan the selected track",
        };
        self.replace_restored_job(
            session,
            Job {
                note: Some(note.into()),
                ..Job::default()
            },
        )
    }
    fn replace_restored_job(&self, session: u64, state: Job) -> Result<u64> {
        let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
        if worker.is_closing() {
            return Err("Application is shutting down".into());
        }
        worker.cancel();
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        job.cancellation.cancel();
        *job = Job {
            generation: job.generation + 1,
            session,
            markers: std::mem::take(&mut job.markers),
            ..state
        };
        Ok(job.generation)
    }
    pub fn cancel(&self) {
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
            job.generation += 1;
            job.running = false;
            job.error = None;
            job.source_invalid = false;
            job.markers = markers::MarkerOverlay::default();
            job.cuts.clear();
            job.mode = None;
            job.scanning = None;
            job.identity = None;
            job.completed = None;
            job.partial = false;
            job.phase = None;
            job.progress = 0.;
            job.note = None;
        }
    }
    pub(crate) fn pause_for_resync(&self) -> Result<()> {
        let mut worker = self.worker.lock().map_err(|_| "Scene worker unavailable")?;
        worker.cancel();
        {
            let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
            job.cancellation.cancel();
            if job.running {
                job.running = false;
                job.scanning = None;
                job.error = None;
                job.note = Some("Scene scanning paused for resynchronization".into());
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
            job.running = false;
            job.scanning = None;
            job.error = None;
            if job.completed.is_none() {
                return Ok(job.generation);
            }
            // Keep coverage unavailable while the blocking worker reads file identity.
            job.partial = true;
            (job.generation, job.identity.clone())
        };
        let current = identify();
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.generation != generation || job.session != session {
            return Err("Scene analysis was replaced".into());
        }
        match current {
            Ok(identity) if Some(&identity) == cached_identity.as_ref() => {
                job.restore_completed("Rescan stopped; showing the previous scan")
            }
            Ok(_) => job.clear_changed_media("Media changed during scene analysis".into()),
            Err(error) => job.clear_changed_media(error),
        }
        Ok(generation)
    }
    pub fn shutdown(&self) {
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
        let (generation, cancellation, cached_identity) = {
            let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
            job.cancellation.cancel();
            let generation = job.generation + 1;
            let same_stream = job.session == session && job.video_stream == Some(video_stream);
            let identity = if same_stream {
                job.identity.clone()
            } else {
                None
            };
            let completed = if same_stream {
                if job.partial {
                    job.completed.clone()
                } else if job.mode == Some(Mode::Visual) {
                    Some(job.cuts.clone())
                } else {
                    None
                }
            } else {
                None
            };
            let (cuts, previous_mode, analysis_version) = if same_stream {
                (
                    std::mem::take(&mut job.cuts),
                    job.mode,
                    job.analysis_version,
                )
            } else {
                (Vec::new(), None, 0)
            };
            *job = Job {
                markers: std::mem::take(&mut job.markers),
                cuts,
                identity,
                mode: previous_mode,
                analysis_version,
                completed,
                partial: true,
                phase: Some(Phase::Candidates),
                scanning: Some(mode),
                scanning_detail: detail,
                generation,
                session,
                video_stream: Some(video_stream),
                running: true,
                ..Job::default()
            };
            (generation, job.cancellation.clone(), job.identity.clone())
        };
        let state = self.clone();
        worker
            .replace(cancellation.clone(), move || {
                let result = crate::project::identify(&path)
                    .map_err(|error| {
                        ScanFailure::MediaIdentity(format!("{error}. Reopen the media."))
                    })
                    .and_then(|current| {
                        if current != opened_identity {
                            return Err(ScanFailure::MediaIdentity(
                                "Media changed since opening. Reopen the media.".into(),
                            ));
                        }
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
                                        if let Ok(mut job) = state.job.lock() {
                                            job.update(
                                                generation,
                                                session,
                                                app.state::<crate::media::Media>()
                                                    .current_session(),
                                                update,
                                            );
                                        }
                                    },
                                )
                            })
                            .map(|data| data.seconds)
                            .map_err(|error| error.to_string());
                        verify_detection(
                            &path,
                            &opened_identity,
                            cached_identity.as_ref(),
                            detection,
                        )
                    });
                if let Ok(mut job) = state.job.lock() {
                    let succeeded = result.is_ok();
                    if job.finish(
                        generation,
                        session,
                        app.state::<crate::media::Media>().current_session(),
                        result,
                    ) && succeeded
                    {
                        job.identity = Some(opened_identity);
                    }
                }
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
    fn view(&self, generation: u64, start: f64, end: f64, position: f64) -> Result<SceneView> {
        if ![start, end, position].iter().all(|n| n.is_finite()) || start < 0.0 || end <= start {
            return Err("Invalid scene viewport".into());
        }
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if generation != job.generation {
            return Err("Scene analysis was replaced".into());
        }
        let cuts = job.effective_cuts();
        let has_manual = !job.source_invalid && !job.markers.sets.added.is_empty();
        let first = cuts.partition_point(|t| *t < start);
        let last = cuts.partition_point(|t| *t <= end);
        let before = cuts.partition_point(|t| *t < position - 0.001);
        let after = cuts.partition_point(|t| *t <= position + 0.001);
        Ok(SceneView {
            mode: (has_manual || job.mode == Some(Mode::Visual)).then_some(Mode::Visual),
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
            partial: job.partial || (has_manual && job.mode != Some(Mode::Visual)),
            older_scan: job.mode == Some(Mode::Visual)
                && !job.running
                && !job.partial
                && matches!(job.analysis_version, 1..=4),
            note: job.note.clone(),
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
) -> Result<crate::ipc_number::SafeU64> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let stream = media.selected_video_stream(session.get())?;
        let (selected, opened_identity) = media.scene_source(session.get())?;
        same_media(&selected, Path::new(&path))?;
        media.with_current(session.get(), |_| {
            let generation = app.state::<crate::resync::Resync>().admit_scene(|| {
                app.state::<Scenes>().inner().clone().start(
                    app.clone(),
                    SceneSource {
                        path: path.into(),
                        opened_identity,
                        video_stream: stream,
                    },
                    session.get(),
                    mode,
                    detail.unwrap_or_default(),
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
        let selected = media.with_current(session, |path| Ok(path.to_owned()))?;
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
        if crate::project::identify(path)? != saved.identity {
            return Err("Media changed before restoring scene results".into());
        }
        media.with_current(session, |_| {
            let scenes = app.state::<Scenes>();
            let generation = scenes.restore_checked_stream(session, saved, matches)?;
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
        let generation = scenes.restore_checked_stream(7, saved, matches).unwrap();
        assert!(generation > previous_generation);
        let view = scenes.view(generation, 0., 10., 0.).unwrap();
        assert!(view.cuts.is_empty() && view.mode.is_none());
        let note = view.note.as_deref().unwrap();
        assert!(note.contains("could not be checked") && note.contains("rescan"));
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
                    progress: 0.5,
                    cuts: Some(vec![1.]),
                    note: None,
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
        assert!(!view.running && view.partial);
        assert_eq!(view.cuts, vec![1., 2., 3.]);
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
            vec![1., 2., 3.]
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
        for version in 1..=6 {
            let saved = Saved {
                video_stream: Some(0),
                mode: Mode::Visual,
                version,
                cuts: vec![1.],
                identity: identity.clone(),
            };
            let generation = scenes.restore(1, saved).unwrap();
            let view = scenes.view(generation, 0., 2., 0.).unwrap();
            assert_eq!(view.older_scan, version <= 4);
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
        for (detail, version) in [(Detail::Standard, 5), (Detail::Reduced, 6)] {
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
            progress: 0.4,
            cuts: Some(vec![2.]),
            note: None,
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
            assert_eq!(job.cuts, vec![1., 2.]);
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
            assert_eq!(job.cuts, vec![1., 2.]);
        }
        let saved = scenes.saved(7, &identity).unwrap().unwrap();
        assert_eq!(saved.cuts, vec![1.]);
        assert_eq!(saved.version, 1);
        let stopped = scenes.stop(7, || Ok(identity.clone())).unwrap();
        let view = scenes.view(stopped, 0., 4., 0.).unwrap();
        assert!(!view.partial && !view.running);
        assert_eq!(view.cuts, saved.cuts);
        assert!(view.note.as_deref().unwrap().contains("previous scan"));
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
        assert_eq!(saved.version, 5);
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
        assert!(view.note.as_deref().unwrap().contains("previous scan"));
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
            let outcome = verify_detection(&path, &original, Some(&original), Ok(vec![2.]));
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
            assert!(view.cuts.is_empty() && view.note.is_none());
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
    {
        let mut job = scenes.job.lock().unwrap();
        job.mode = Some(Mode::Visual);
        job.cuts = vec![1.25, 3.5];
        job.phase = Some(Phase::Full);
        job.progress = 0.5;
    }
    serde_json::to_value(scenes.view(0, 0., 10., 2.).unwrap()).unwrap()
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
