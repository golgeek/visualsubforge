//! Capture and validate evidence under the scene lock. The media selection is
//! held by the adapter before this lock, then the document owns the transaction.
use super::*;
use subtitle_core::Milliseconds;
use vsf_application::quality::scene::Scenes as QualityScenes;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SnapshotCoverage {
    NoMedia,
    Unavailable,
    Manual,
    Pending,
    QuickUnsupported,
    QuickEmpty,
    Quick,
    Complete,
    Reduced,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SceneSnapshot {
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub session: u64,
    pub identity: Option<crate::project::MediaIdentity>,
    pub video_stream: Option<u32>,
    pub analysis_version: Option<u32>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub revision: u64,
    pub coverage: SnapshotCoverage,
}
impl SceneSnapshot {
    pub(crate) fn same_source(&self, other: &Self) -> bool {
        self.session == other.session
            && self.identity == other.identity
            && self.video_stream == other.video_stream
            // A known audio-only source can gain or lose a manual anchor.
            // Anonymous captures still distinguish closed and unresolved media.
            && (self.identity.is_some()
                || (self.coverage == SnapshotCoverage::NoMedia)
                    == (other.coverage == SnapshotCoverage::NoMedia))
    }
}

// Revisions are allocated by the single scene owner and change on source
// replacement. The guard stays cheap even for repeated paged view reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct SceneKey {
    pub session: u64,
    pub attached: bool,
    revision: u64,
    video_stream: Option<u32>,
    analysis_version: Option<u32>,
    coverage: SnapshotCoverage,
}
pub(crate) struct SceneCapture {
    pub key: SceneKey,
    pub snapshot: SceneSnapshot,
    pub data: QualityScenes,
}
impl Job {
    pub(super) fn quality_key(&self, session: u64, attached: bool) -> SceneKey {
        use SnapshotCoverage::*;
        let current = attached && self.session == session;
        let coverage =
            if !attached || (current && self.confirmed_no_video && !self.has_manual_additions()) {
                NoMedia
            } else if !current {
                Unavailable
            } else if self.mode == Some(Mode::Visual)
                && self.identity.is_some()
                && (self.completed.is_some() || (!self.partial && !self.running))
            {
                if Detail::from_analysis_version(self.analysis_version) == Some(Detail::Reduced) {
                    Reduced
                } else {
                    Complete
                }
            } else if let Some(supported) = self.quick_supported {
                if !supported {
                    QuickUnsupported
                } else if self.cuts.is_empty() {
                    QuickEmpty
                } else {
                    Quick
                }
            } else if self.running {
                Pending
            } else if self.has_manual_additions() {
                Manual
            } else {
                Unavailable
            };
        SceneKey {
            session,
            attached,
            revision: if current { self.revision } else { 0 },
            coverage,
            video_stream: current.then_some(self.video_stream).flatten(),
            analysis_version: (current && self.analysis_version != 0)
                .then_some(self.analysis_version),
        }
    }

    pub(super) fn snapshot(&self, key: SceneKey) -> SceneSnapshot {
        SceneSnapshot {
            session: key.session,
            identity: (key.attached && self.session == key.session && !self.source_invalid)
                .then(|| self.identity.clone())
                .flatten(),
            video_stream: key.video_stream,
            analysis_version: key.analysis_version,
            revision: key.revision,
            coverage: key.coverage,
        }
    }
}
impl Scenes {
    #[cfg(test)]
    pub(crate) fn test_completed(&self, session: u64, cuts: Vec<f64>, reduced: bool) {
        let saved = serde_json::from_value(serde_json::json!({
            "version": if reduced { 4 } else { 3 }, "mode": "visual", "cuts": cuts, "videoStream": 0,
            "identity": {"size": 1, "modified": "fixture", "sampleHash": "fixture"}
        }))
        .unwrap();
        self.restore(session, saved).unwrap();
    }

    #[cfg(test)]
    pub(crate) fn test_quick(&self, session: u64, cuts: Vec<f64>) {
        let identity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        let mut job = self.job.lock().unwrap();
        job.begin_scan(session, identity, 0, Detail::Standard);
        let generation = job.generation;
        job.update(
            generation,
            session,
            session,
            Update {
                phase: Phase::Full,
                quick_supported: Some(true),
                progress: 0.,
                cuts: Some(cuts),
                unverified_candidates: 0,
            },
        );
    }
    #[cfg(test)]
    pub(crate) fn test_progress(&self, session: u64, fraction: f64) {
        let mut job = self.job.lock().unwrap();
        let generation = job.generation;
        job.update(
            generation,
            session,
            session,
            Update {
                phase: Phase::Full,
                quick_supported: None,
                progress: fraction,
                cuts: None,
                unverified_candidates: 0,
            },
        );
    }
    pub(crate) fn capture_quality(&self, session: u64, attached: bool) -> Result<SceneCapture> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        let key = job.quality_key(session, attached);
        use SnapshotCoverage::*;
        let data = match key.coverage {
            NoMedia => QualityScenes::NoMedia,
            Unavailable => QualityScenes::Unavailable,
            Manual | Pending | QuickEmpty | QuickUnsupported | Quick | Reduced | Complete => {
                let seconds = job.effective_cuts();
                if seconds.len() > 100_000 || seconds.windows(2).any(|p| p[0] >= p[1]) {
                    return Err("Timing preview requires bounded ordered scene timestamps".into());
                }
                let mut cuts = Vec::with_capacity(seconds.len());
                for seconds in seconds {
                    let ms = (seconds * 1000.).round();
                    if !ms.is_finite() || ms < 0. || ms > Milliseconds::MAX as f64 {
                        return Err("Invalid scene timestamp for timing preview".into());
                    }
                    cuts.push(Milliseconds::new(ms as u64)?);
                }
                cuts.dedup();
                match key.coverage {
                    Complete => QualityScenes::Complete(cuts),
                    Reduced => QualityScenes::Reduced(cuts),
                    _ => QualityScenes::Provisional(cuts),
                }
            }
        };
        Ok(SceneCapture {
            key,
            snapshot: job.snapshot(key),
            data,
        })
    }
    pub(crate) fn with_source_current<T>(
        &self,
        key: SceneKey,
        source: &SceneSnapshot,
        operation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        let current = job.snapshot(job.quality_key(key.session, key.attached));
        if !source.same_source(&current) {
            return Err(crate::timing_review::SOURCE_CHANGED.into());
        }
        operation()
    }

    pub(crate) fn with_quality_current<T>(
        &self,
        key: SceneKey,
        changed_message: &'static str,
        operation: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        self.with_evidence_current(key, |_| changed_message.into(), operation)
    }
    pub(crate) fn with_evidence_current<T, E: From<&'static str>>(
        &self,
        key: SceneKey,
        changed: impl FnOnce(SceneSnapshot) -> E,
        operation: impl FnOnce() -> std::result::Result<T, E>,
    ) -> std::result::Result<T, E> {
        let job = self.job.lock().map_err(|_| "Scene state unavailable")?;
        let current = job.quality_key(key.session, key.attached);
        if current != key {
            return Err(changed(job.snapshot(current)));
        }
        operation()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn publication_race_reports_the_operation_that_needs_retrying() {
        let scenes = Scenes::default();
        scenes.test_quick(7, vec![]);
        let key = scenes.capture_quality(7, true).unwrap().key;
        scenes.test_completed(7, vec![], false);
        for (consumer, expected) in [
            (
                crate::timing_review::SCENE_CHANGED,
                "New scene data arrived while applying. Apply again to recheck.",
            ),
            (
                crate::statistics::SCENE_CHANGED,
                "Scene evidence changed. Recalculate statistics.",
            ),
            (
                crate::recent::SCENE_CHANGED,
                "Scene evidence changed. Capture recent work again.",
            ),
            (
                crate::quality_check::SCENE_CHANGED,
                "Scene evidence changed. Run the quality check again.",
            ),
            (
                crate::plugin_review::SCENE_CHANGED,
                "Scene evidence changed. Review the plugin result again.",
            ),
        ] {
            let error = scenes
                .with_quality_current(key, consumer, || Ok(()))
                .unwrap_err();
            assert_eq!(error, expected);
        }
    }

    #[test]
    fn review_pages_survive_promotion_but_reject_source_replacement() {
        let scenes = Scenes::default();
        scenes.test_quick(7, vec![1.]);
        let capture = scenes.capture_quality(7, true).unwrap();
        let page = || scenes.with_source_current(capture.key, &capture.snapshot, || Ok(()));
        scenes.test_completed(7, vec![1., 10.], true);
        assert!(page().is_ok());
        let identity = capture.snapshot.identity.as_ref().unwrap();
        scenes.cancel();
        scenes.bind_source(7, identity, Some(1), false).unwrap();
        assert!(page().is_err());
        let other = serde_json::from_value(serde_json::json!({
            "size": 2, "modified": "other", "sampleHash": "other"
        }))
        .unwrap();
        scenes.bind_source(7, &other, Some(0), false).unwrap();
        assert!(page().is_err());
    }
    #[test]
    fn capture_preserves_actual_fractional_timestamps_and_restored_reduced_provenance() {
        let scenes = Scenes::default();
        scenes.test_completed(
            7,
            vec![0., 1001. / 24000., 1001. / 30000. * 2., 1.2345, 1.2346],
            true,
        );
        let capture = scenes.capture_quality(7, true).unwrap();
        let QualityScenes::Reduced(cuts) = capture.data else {
            panic!("reduced coverage lost")
        };
        assert_eq!(
            cuts.iter().map(|t| t.get()).collect::<Vec<_>>(),
            [0, 42, 67, 1235]
        );
        scenes.test_completed(7, vec![], false);
        assert!(
            scenes
                .with_quality_current(capture.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_err()
        );
        assert!(
            matches!(scenes.capture_quality(7,true).unwrap().data,QualityScenes::Complete(c) if c.is_empty())
        );
        assert!(matches!(
            scenes.capture_quality(8, true).unwrap().data,
            QualityScenes::Unavailable
        ));
    }
    #[test]
    fn identified_audio_only_media_uses_no_video_policy_but_keeps_the_media_guard() {
        let scenes = Scenes::default();
        let identity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        scenes.bind_source(7, &identity, None, false).unwrap();
        let unknown = scenes.capture_quality(7, true).unwrap();
        assert_eq!(unknown.snapshot.coverage, SnapshotCoverage::Unavailable);
        scenes.bind_source(7, &identity, None, true).unwrap();
        let audio = scenes.capture_quality(7, true).unwrap();
        assert!(audio.key.attached);
        assert!(matches!(audio.data, QualityScenes::NoMedia));
        assert_eq!(audio.snapshot.coverage, SnapshotCoverage::NoMedia);
        assert_eq!(audio.snapshot.identity.as_ref(), Some(&identity));
        assert!(
            scenes
                .with_quality_current(unknown.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_err()
        );
        assert!(
            scenes
                .with_quality_current(audio.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_ok()
        );
        let generation = scenes.job.lock().unwrap().generation;
        assert_eq!(
            scenes.view(generation, 0., 1., 0.).unwrap().snapshot,
            audio.snapshot
        );
    }

    #[test]
    fn first_scan_freezes_quick_at_its_explicit_boundary_until_promotion() {
        let scenes = Scenes::default();
        let identity: crate::project::MediaIdentity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "test", "sampleHash": "a"
        }))
        .unwrap();
        for (supported, quick, expected) in [
            (false, vec![], SnapshotCoverage::QuickUnsupported),
            (true, vec![], SnapshotCoverage::QuickEmpty),
            (true, vec![10.05], SnapshotCoverage::Quick),
        ] {
            scenes.cancel();
            scenes.bind_source(9, &identity, Some(4), false).unwrap();
            let missing = scenes.capture_quality(9, true).unwrap();
            assert_eq!(missing.snapshot.coverage, SnapshotCoverage::Unavailable);
            assert_eq!(missing.snapshot.identity.as_ref(), Some(&identity));
            let mut job = scenes.job.lock().unwrap();
            job.begin_scan(9, identity.clone(), 4, Detail::Reduced);
            let g = job.generation;
            job.update(
                g,
                9,
                9,
                Update {
                    phase: Phase::Verifying,
                    quick_supported: None,
                    progress: 1.,
                    cuts: Some(vec![3.]),
                    unverified_candidates: 0,
                },
            );
            drop(job);
            let pending = scenes.capture_quality(9, true).unwrap();
            assert_eq!(pending.snapshot.coverage, SnapshotCoverage::Pending);
            assert_eq!(
                pending.snapshot.analysis_version,
                Some(Detail::Reduced.analysis_version())
            );
            assert!(pending.snapshot.same_source(&missing.snapshot));
            assert!(scenes.view(g, 0., 20., 0.).unwrap().cuts.is_empty());

            let mut job = scenes.job.lock().unwrap();
            job.update(
                g,
                9,
                9,
                Update {
                    phase: Phase::Full,
                    quick_supported: Some(supported),
                    progress: 0.,
                    cuts: Some(quick.clone()),
                    unverified_candidates: 0,
                },
            );
            drop(job);
            let capture = scenes.capture_quality(9, true).unwrap();
            assert_eq!(capture.snapshot.coverage, expected);
            assert!(capture.snapshot.revision > pending.snapshot.revision);
            scenes.test_progress(9, 0.5);
            let mut job = scenes.job.lock().unwrap();
            job.update(
                g,
                9,
                9,
                Update {
                    phase: Phase::Full,
                    quick_supported: None,
                    progress: 1.,
                    cuts: Some(vec![20.]),
                    unverified_candidates: 0,
                },
            );
            drop(job);
            assert_eq!(scenes.capture_quality(9, true).unwrap().key, capture.key);
            let view = scenes.view(g, 0., 20., 0.).unwrap();
            assert_eq!(view.snapshot, capture.snapshot);
            assert_eq!(view.cuts, quick);
            assert!(scenes.saved(9, &identity).unwrap().is_none());
            let full = vec![10.05, 20.];
            assert!(scenes.job.lock().unwrap().finish(g, 9, 9, Ok(full.clone())));
            assert_eq!(scenes.saved(9, &identity).unwrap().unwrap().cuts, full);
            assert!(
                scenes
                    .with_quality_current(capture.key, crate::quality_check::SCENE_CHANGED, || Ok(
                        ()
                    ))
                    .is_err()
            );
            assert_eq!(
                scenes.capture_quality(9, true).unwrap().snapshot.coverage,
                SnapshotCoverage::Reduced
            );
        }
    }

    #[test]
    fn completed_rescan_reuses_only_the_same_identity_session_and_stream() {
        let scenes = Scenes::default();
        scenes.test_completed(7, vec![1.], true);
        let baseline = scenes.capture_quality(7, true).unwrap();
        let identity = baseline.snapshot.identity.unwrap();
        let different = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "changed"
        }))
        .unwrap();
        for (session, source, stream, matches) in [
            (7, &identity, 0, true),
            (7, &identity, 2, false),
            (8, &identity, 0, false),
            (7, &different, 0, false),
        ] {
            scenes.test_completed(7, vec![1.], true);
            let baseline = scenes.capture_quality(7, true).unwrap();
            let mut job = scenes.job.lock().unwrap();
            job.begin_scan(session, source.clone(), stream, Detail::Standard);
            let g = job.generation;
            job.update(
                g,
                session,
                session,
                Update {
                    phase: Phase::Full,
                    quick_supported: Some(true),
                    progress: 0.,
                    cuts: Some(vec![2.]),
                    unverified_candidates: 0,
                },
            );
            drop(job);
            let current = scenes.capture_quality(session, true).unwrap();
            let view = scenes.view(g, 0., 5., 0.).unwrap();
            assert_eq!(current.snapshot.same_source(&baseline.snapshot), matches);
            assert_eq!(current.key == baseline.key, matches);
            assert_eq!(view.cuts, if matches { vec![1.] } else { vec![2.] });
            assert_eq!(view.partial, !matches);
            assert_eq!(scenes.saved(session, source).unwrap().is_some(), matches);
        }
    }

    #[test]
    fn stopped_or_failed_before_quick_reverts_to_unavailable() {
        let identity: crate::project::MediaIdentity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        for failed in [false, true] {
            let scenes = Scenes::default();
            let mut job = scenes.job.lock().unwrap();
            job.begin_scan(7, identity.clone(), 3, Detail::Standard);
            let g = job.generation;
            if failed {
                job.finish(g, 7, 7, Err(ScanFailure::Analysis("header failed".into())));
                drop(job);
            } else {
                drop(job);
                scenes.stop(7, || Ok(identity.clone())).unwrap();
            }
            let capture = scenes.capture_quality(7, true).unwrap();
            assert_eq!(capture.snapshot.coverage, SnapshotCoverage::Unavailable);
            assert_eq!(capture.snapshot.video_stream, Some(3));
            assert!(scenes.saved(7, &identity).unwrap().is_none());
        }
    }

    #[test]
    fn stopping_or_failing_a_first_scan_preserves_only_finalized_quick_for_matching_input() {
        let scenes = Scenes::default();
        for failed in [false, true] {
            scenes.test_quick(7, vec![1.5]);
            let capture = scenes.capture_quality(7, true).unwrap();
            let identity = capture.snapshot.identity.as_ref().unwrap();
            let mut job = scenes.job.lock().unwrap();
            let g = job.generation;
            assert!(job.running);
            if failed {
                assert!(job.finish(g, 7, 7, Err(ScanFailure::Analysis("decode failed".into()))));
                drop(job);
            } else {
                drop(job);
                scenes.stop(7, || Ok(identity.clone())).unwrap();
            }
            assert_eq!(scenes.capture_quality(7, true).unwrap().key, capture.key);
            assert!(scenes.saved(7, identity).unwrap().is_none());
        }
        scenes.stop(7, || Err("source disappeared".into())).unwrap();
        assert_eq!(
            scenes.capture_quality(7, true).unwrap().snapshot.coverage,
            SnapshotCoverage::Unavailable
        );
    }

    #[test]
    fn scene_capture_rejects_partial_stale_and_replaced_data_and_rounds_once() {
        let scenes = Scenes::default();
        assert!(matches!(
            scenes.capture_quality(0, false).unwrap().data,
            QualityScenes::NoMedia
        ));
        assert!(matches!(
            scenes.capture_quality(7, true).unwrap().data,
            QualityScenes::Unavailable
        ));
        {
            let mut job = scenes.job.lock().unwrap();
            job.session = 7;
            job.mode = Some(Mode::Visual);
            job.identity = Some(
                serde_json::from_value(serde_json::json!({
                    "size": 1, "modified": "fixture", "sampleHash": "fixture"
                }))
                .unwrap(),
            );
            job.cuts = vec![1.0001, 1.0002, 1.2346];
        }
        let capture = scenes.capture_quality(7, true).unwrap();
        let QualityScenes::Complete(cuts) = capture.data else {
            panic!("completed scene data absent")
        };
        assert_eq!(
            cuts.iter().map(|t| t.get()).collect::<Vec<_>>(),
            [1000, 1235]
        );
        assert!(
            scenes
                .with_quality_current(capture.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_ok()
        );
        scenes.job.lock().unwrap().running = true;
        assert!(
            scenes
                .with_quality_current(capture.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_err()
        );
        assert!(matches!(
            scenes.capture_quality(7, true).unwrap().data,
            QualityScenes::Provisional(_)
        ));
        scenes.job.lock().unwrap().running = false;
        scenes.job.lock().unwrap().partial = true;
        assert!(matches!(
            scenes.capture_quality(7, true).unwrap().data,
            QualityScenes::Unavailable
        ));
        scenes.invalidate();
        assert!(
            scenes
                .with_quality_current(capture.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
                .is_err()
        );
    }
}
