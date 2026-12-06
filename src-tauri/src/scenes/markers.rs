//! Accepted project corrections. The detector can replace its cuts at any time.
//! A history entry addresses one stored contribution, never a detector snapshot.
use super::{Job, Result, Scenes};
use crate::{
    document::Documents,
    ipc_number::{SafeU64, finite::FiniteF64},
    media::Media,
};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use tauri::Manager;

const LIMIT_US: u64 = 14_400_000_000;
const MAX_CORRECTIONS: usize = 100_000;

/// The selected video stream, or a media-only timeline without a mapped video.
/// A missing track never authorizes applying corrections to a different track.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize, specta::Type)]
#[serde(transparent)]
pub struct MarkerTrack(pub Option<u32>);
impl From<u32> for MarkerTrack {
    fn from(index: u32) -> Self {
        Self(Some(index))
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManualMarker {
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    pub at_us: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    pub tolerance_us: u64,
    pub measured: bool,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarkerSets {
    pub added: Vec<ManualMarker>,
    /// Detector PTS rounded to the same microsecond precision as its cache.
    #[specta(type=Vec<SafeU64>)]
    pub removed: Vec<u64>,
}
impl MarkerSets {
    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.removed.is_empty()
    }
    pub fn validate(&self) -> Result<()> {
        if self.added.len() + self.removed.len() > MAX_CORRECTIONS
            || self.added.iter().any(|m| {
                m.at_us > LIMIT_US
                    || m.tolerance_us > LIMIT_US / 2
                    || (!m.measured && m.tolerance_us != 0)
            })
            || self.added.windows(2).any(|p| p[0].at_us >= p[1].at_us)
            || self.removed.last().is_some_and(|&v| v > LIMIT_US)
            || self.removed.windows(2).any(|p| p[0] >= p[1])
        {
            return Err("Invalid or excessive manual scene corrections".into());
        }
        Ok(())
    }
    pub(super) fn effective<'a>(&self, detected: &'a [f64]) -> Cow<'a, [f64]> {
        if self.is_empty() {
            return Cow::Borrowed(detected);
        }
        let mut result = Vec::with_capacity(detected.len() + self.added.len());
        // A short unsnapped marker can lie inside another marker's measured
        // interval. Sweep the full interval union, including nested intervals.
        let mut windows: Vec<_> = self
            .added
            .iter()
            .map(|m| {
                (
                    m.at_us.saturating_sub(m.tolerance_us),
                    m.at_us + m.tolerance_us,
                )
            })
            .collect();
        windows.sort_unstable();
        let mut windows = windows.into_iter().peekable();
        let mut through = None;
        result.extend(detected.iter().copied().filter(|&cut| {
            let time = micros(cut);
            while let Some((_, end)) = windows.next_if(|&(start, _)| start <= time) {
                through = Some(through.map_or(end, |last: u64| last.max(end)));
            }
            through.is_none_or(|end| time > end) && self.removed.binary_search(&time).is_err()
        }));
        result.extend(self.added.iter().map(|m| m.at_us as f64 / 1_000_000.));
        result.sort_unstable_by(f64::total_cmp);
        Cow::Owned(result)
    }
    fn nearest(&self, cuts: &[f64], anchor: u64, radius: u64) -> Option<RemoveTarget> {
        // Only a single candidate per source is needed. Ties go to the earlier
        // boundary. A manual contribution wins over its coalesced detector cut.
        let index = cuts.partition_point(|t| micros(*t) < anchor);
        let time = cuts
            .get(index)
            .into_iter()
            .chain(index.checked_sub(1).and_then(|i| cuts.get(i)))
            .map(|&cut| micros(cut))
            .min_by_key(|&t| (t.abs_diff(anchor), t))?;
        let manual = self
            .added
            .binary_search_by_key(&time, |m| m.at_us)
            .ok()
            .map(|i| self.added[i]);
        (time.abs_diff(anchor) <= radius).then_some(RemoveTarget {
            at_us: time,
            measured: manual.is_none_or(|m| m.measured),
            source: if manual.is_some() {
                MarkerSource::Manual
            } else {
                MarkerSource::Detected
            },
        })
    }
}

fn micros(seconds: f64) -> u64 {
    (seconds * 1_000_000.).round() as u64
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum MarkerDelta {
    Add(ManualMarker),
    Unbind(ManualMarker),
    Suppress(u64),
}
impl MarkerDelta {
    fn apply(self, sets: &mut MarkerSets, forward: bool) -> Result<()> {
        match self {
            Self::Add(marker) | Self::Unbind(marker) => {
                let insert = forward == matches!(self, Self::Add(_));
                let index = sets.added.binary_search_by_key(&marker.at_us, |m| m.at_us);
                match (insert, index) {
                    (true, Err(i)) => sets.added.insert(i, marker),
                    (false, Ok(i)) if sets.added[i] == marker => {
                        sets.added.remove(i);
                    }
                    _ => return Err("Manual scene history no longer matches the project".into()),
                }
            }
            Self::Suppress(at) => match (forward, sets.removed.binary_search(&at)) {
                (true, Err(i)) => sets.removed.insert(i, at),
                (false, Ok(i)) => {
                    sets.removed.remove(i);
                }
                _ => return Err("Scene suppression history no longer matches the project".into()),
            },
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct MarkerOverlay {
    session: u64,
    identity: Option<crate::project::MediaIdentity>,
    stream: Option<MarkerTrack>,
    digest: Option<String>,
    pub(super) sets: MarkerSets,
    saved: MarkerSets,
    pub(super) revision: u64,
}
impl MarkerOverlay {
    fn dirty(&self) -> bool {
        self.sets != self.saved
    }
    fn matches(&self, session: u64, stream: MarkerTrack) -> bool {
        self.session == session && self.stream == Some(stream)
    }
    fn apply(&mut self, delta: MarkerDelta, forward: bool) -> Result<()> {
        delta.apply(&mut self.sets, forward)?;
        self.revision += 1;
        Ok(())
    }
}

impl Job {
    fn require_marker_source(
        &self,
        session: u64,
        stream: MarkerTrack,
        identity: &crate::project::MediaIdentity,
    ) -> Result<()> {
        if self.source_invalid
            || self.session != session
            || self.identity.as_ref() != Some(identity)
            || self.video_stream != stream.0
            || (stream.0.is_none() && !self.confirmed_no_video)
        {
            return Err("Media changed or its selected track is unavailable; reopen the media before editing scene changes".into());
        }
        if !self.markers.sets.is_empty() && !self.markers_for_source() {
            return Err("These manual scene changes belong to another media selection".into());
        }
        Ok(())
    }
    fn markers_for_source(&self) -> bool {
        !self.source_invalid
            && self.identity.is_some()
            && self.markers.identity == self.identity
            && self
                .markers
                .matches(self.session, MarkerTrack(self.video_stream))
            && (self.video_stream.is_some() || self.confirmed_no_video)
    }
    pub(super) fn has_manual_additions(&self) -> bool {
        !self.markers.sets.added.is_empty() && self.markers_for_source()
    }
    pub(super) fn effective_cuts(&self) -> &[f64] {
        if self.source_invalid {
            return &[];
        }
        let detected = self.working_cuts();
        if self.markers.sets.is_empty() || !self.markers_for_source() {
            return detected;
        }
        self.effective_cache
            .get_or_init(|| self.markers.sets.effective(detected).into_owned())
    }
    fn apply_marker(&mut self, delta: MarkerDelta, forward: bool) -> Result<()> {
        self.markers.apply(delta, forward)?;
        self.evidence_changed();
        Ok(())
    }
    fn marker_status(&self, session: u64) -> MarkerStatus {
        MarkerStatus {
            generation: self.generation,
            revision: self.markers.revision,
            dirty: self.markers.session == session && self.markers.dirty(),
        }
    }
    fn delta(&self, target: &MarkerTarget, action: MarkerAction) -> Result<Option<MarkerDelta>> {
        let sets = &self.markers.sets;
        let at = target.at_us;
        match action {
            MarkerAction::Add => {
                if sets.added.binary_search_by_key(&at, |m| m.at_us).is_ok()
                    || (sets.removed.binary_search(&at).is_err()
                        && self
                            .working_cuts()
                            .binary_search_by_key(&at, |&v| micros(v))
                            .is_ok())
                {
                    return Ok(None);
                }
                Ok(Some(MarkerDelta::Add(ManualMarker {
                    at_us: at,
                    tolerance_us: target.tolerance_us,
                    measured: target.measured,
                })))
            }
            MarkerAction::Remove => {
                let Some(remove) = target.remove else {
                    return Err("No scene change near this position".into());
                };
                if sets.nearest(
                    self.effective_cuts(),
                    (target.anchor_ms.get() * 1000.).round() as u64,
                    u64::from(target.snap_ms) * 1000,
                ) != Some(remove)
                {
                    return Err("Scene change at the menu position changed; reopen the menu".into());
                }
                Ok(Some(match remove.source {
                    MarkerSource::Manual => {
                        let i = sets
                            .added
                            .binary_search_by_key(&remove.at_us, |m| m.at_us)
                            .map_err(|_| "Manual marker was replaced")?;
                        MarkerDelta::Unbind(sets.added[i])
                    }
                    MarkerSource::Detected => MarkerDelta::Suppress(remove.at_us),
                }))
            }
        }
    }
}

impl Scenes {
    /// The caller keeps the media selection locked through the reset. A stale
    /// discard decision cannot authorize dropping a subsequent correction.
    pub(crate) fn check_marker_replacement(
        &self,
        session: u64,
        discard_revision: Option<u64>,
    ) -> Result<()> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.dirty()
            && (job.markers.session != session || discard_revision != Some(job.markers.revision))
        {
            return Err("Save the manual scene changes or confirm discarding the current revision before replacing media".into());
        }
        Ok(())
    }

    pub(crate) fn with_marker_exit<T>(
        &self,
        discard: bool,
        operation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.dirty() && !discard {
            return Err("Save or discard manual scene changes before quitting".into());
        }
        operation()
    }
    pub(crate) fn marker_source(&self, session: u64) -> Result<Option<MarkerTrack>> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        Ok(job
            .markers
            .stream
            .filter(|_| job.markers.session == session))
    }
    pub(crate) fn marker_sets(
        &self,
        session: u64,
        stream: MarkerTrack,
    ) -> Result<(MarkerSets, Option<String>)> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.matches(session, stream)
            && !(job.markers.sets.is_empty() && job.markers.saved.is_empty())
        {
            Ok((job.markers.sets.clone(), job.markers.digest.clone()))
        } else {
            Ok((MarkerSets::default(), None))
        }
    }
    pub(crate) fn mark_sets_saved(
        &self,
        session: u64,
        stream: MarkerTrack,
        saved: &MarkerSets,
    ) -> Result<()> {
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.matches(session, stream) {
            job.markers.saved = saved.clone();
        }
        Ok(())
    }
    pub(crate) fn detach_marker_baseline(&self, session: u64) -> Result<()> {
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.session == session {
            job.markers.saved = MarkerSets::default();
        }
        Ok(())
    }
    pub(crate) fn restore_marker_sets<T>(
        &self,
        session: u64,
        stream: MarkerTrack,
        sets: MarkerSets,
        digest: Option<String>,
        attach: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        sets.validate()?;
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        if job.markers.dirty() {
            return Err(
                "Save or discard the current manual scene changes before restoring a project"
                    .into(),
            );
        }
        let result = attach()?;
        job.markers = MarkerOverlay {
            session,
            identity: job.identity.clone(),
            stream: Some(stream),
            saved: sets.clone(),
            sets,
            digest,
            revision: job.markers.revision + 1,
        };
        job.evidence_changed();
        Ok(result)
    }
    pub(crate) fn with_marker_replay<T>(
        &self,
        session: u64,
        operation: impl FnOnce(&mut dyn FnMut(MarkerDelta, bool) -> Result<()>) -> Result<T>,
    ) -> Result<T> {
        let mut job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        operation(&mut |delta, forward| {
            if job.markers.session != session || job.markers.stream.is_none() {
                return Err("Manual marker belongs to a different video".into());
            }
            job.apply_marker(delta, forward)
        })
    }
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MarkerStatus {
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    generation: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    revision: u64,
    dirty: bool,
}
#[derive(Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum AnchorSource {
    Pointer,
    Cursor,
    DisplayedFrame,
}
#[derive(Clone, Copy, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MarkerAction {
    Add,
    Remove,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
enum MarkerSource {
    Manual,
    Detected,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
struct RemoveTarget {
    measured: bool,
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    at_us: u64,
    source: MarkerSource,
}
#[derive(Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MarkerTarget {
    session: SafeU64,
    stream: MarkerTrack,
    revision: SafeU64,
    anchor_ms: FiniteF64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    at_us: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type=SafeU64)]
    tolerance_us: u64,
    measured: bool,
    snap_ms: u32,
    remove: Option<RemoveTarget>,
}

#[tauri::command]
#[specta::specta]
pub async fn scene_marker_status(app: tauri::AppHandle, session: SafeU64) -> Result<MarkerStatus> {
    let media = app.state::<Media>();
    media.with_context(session.get(), |_| {
        let scenes = app.state::<Scenes>();
        let job = scenes.job.lock().map_err(|_| "Scene state unavailable")?;
        Ok(job.marker_status(session.get()))
    })
}

#[tauri::command]
#[specta::specta]
pub async fn scene_marker_target(
    app: tauri::AppHandle,
    session: SafeU64,
    anchor_ms: FiniteF64,
    source: AnchorSource,
    snap_ms: u32,
) -> Result<MarkerTarget> {
    tauri::async_runtime::spawn_blocking(move || {
        if !(0. ..=14_400_000.).contains(&anchor_ms.get()) {
            return Err("Scene marker outside timeline".into());
        }
        let media = app.state::<Media>();
        let stream = media.selected_marker_track(session.get())?;
        let (path, identity) = media.scene_source(session.get())?;
        let at = (anchor_ms.get() * 1000.).round() as u64;
        let scenes = app.state::<Scenes>();
        let cancel = scenes.begin_marker_lookup()?;
        let boundary = match (source, stream.0) {
            (AnchorSource::Cursor, _) | (_, None) => None,
            (_, Some(video)) => media_analysis::Tools::discover().ok().and_then(|tools| {
                media_analysis::scenes::frame_target::nearest_frame(
                    &tools,
                    &path,
                    video,
                    at,
                    &cancel,
                    std::time::Duration::from_secs(3),
                )
                .ok()
                .flatten()
            }),
        };
        if cancel.is_cancelled() {
            return Err("Scene marker lookup replaced".into());
        }
        if crate::project::identify(&path)? != identity {
            return Err(
                "Media changed since opening; reopen it before editing scene changes".into(),
            );
        }
        let displayed = stream.0.is_some() && matches!(source, AnchorSource::DisplayedFrame);
        let boundary = boundary.filter(|frame| !displayed || frame.at_us == at);
        let measured = displayed || boundary.is_some();
        let at_us = boundary.as_ref().map(|f| f.at_us).unwrap_or_else(|| {
            if displayed {
                at
            } else {
                anchor_ms.get().round() as u64 * 1000
            }
        });
        media.with_current(session.get(), |_| {
            let job = scenes.job.lock().map_err(|_| "Scene state unavailable")?;
            job.require_marker_source(session.get(), stream, &identity)?;
            Ok(MarkerTarget {
                session,
                stream,
                revision: job.markers.revision.try_into()?,
                anchor_ms,
                at_us,
                tolerance_us: boundary.map_or(0, |f| f.tolerance_us),
                measured,
                snap_ms,
                remove: job.markers.sets.nearest(
                    job.effective_cuts(),
                    at,
                    u64::from(snap_ms) * 1000,
                ),
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn scene_marker_edit(
    app: tauri::AppHandle,
    target: MarkerTarget,
    action: MarkerAction,
    generation: SafeU64,
    revision: SafeU64,
) -> Result<MarkerStatus> {
    tauri::async_runtime::spawn_blocking(move || {
        if target.at_us > LIMIT_US
            || target.tolerance_us > LIMIT_US / 2
            || (!target.measured && target.tolerance_us != 0)
            || !(0. ..=14_400_000.).contains(&target.anchor_ms.get())
        {
            return Err("Invalid scene marker target".into());
        }
        let media = app.state::<Media>();
        let session = target.session.get();
        let stream = media.selected_marker_track(session)?;
        if target.stream != stream {
            return Err("Video track changed; reopen the scene menu".into());
        }
        let scenes = app.state::<Scenes>();
        let (path, identity) = media.scene_source(session)?;
        let needs_digest = {
            let job = scenes.job.lock().map_err(|_| "Scene state unavailable")?;
            !job.markers.matches(session, stream) || job.markers.digest.is_none()
        };
        let digest = if needs_digest {
            Some(crate::project::marker_media_digest(&path, &identity)?)
        } else {
            if crate::project::identify(&path)? != identity {
                return Err("Media changed; reopen the video before editing scene changes".into());
            }
            None
        };
        media.with_current(session, |_| {
            let mut job = scenes.job.lock().map_err(|_| "Scene state unavailable")?;
            job.require_marker_source(session, stream, &identity)?;
            if job.markers.revision != target.revision.get() {
                return Err("Manual scene changes changed; reopen the menu".into());
            }
            if let Some(delta) = job.delta(&target, action)? {
                if !matches!(delta, MarkerDelta::Unbind(_))
                    && job.markers.sets.added.len() + job.markers.sets.removed.len()
                        >= MAX_CORRECTIONS
                {
                    return Err("Too many manual scene corrections".into());
                }
                app.state::<Documents>().record_marker(
                    session,
                    delta,
                    generation.get(),
                    revision.get(),
                )?;
                job.markers.session = session;
                job.markers.stream = Some(stream);
                if let Some(digest) = digest {
                    job.markers.digest = Some(digest);
                }
                job.markers.identity = Some(identity);
                job.apply_marker(delta, true)?;
            }
            Ok(job.marker_status(session))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;
