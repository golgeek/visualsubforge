use super::*;
use crate::scenes::Mode;
use subtitle_core::{Cue, CueId, Document, Milliseconds};
use vsf_application::quality::{Profile, Rule, evaluate_with_scenes};

fn manual(at_us: u64) -> ManualMarker {
    ManualMarker {
        at_us,
        tolerance_us: 20_000,
        measured: true,
    }
}
fn target(job: &Job, anchor_ms: u32) -> MarkerTarget {
    let anchor_us = u64::from(anchor_ms) * 1000;
    MarkerTarget {
        session: 7.try_into().unwrap(),
        stream: 0.into(),
        revision: job.markers.revision.try_into().unwrap(),
        anchor_ms: f64::from(anchor_ms).try_into().unwrap(),
        at_us: anchor_us,
        tolerance_us: 20_000,
        measured: true,
        snap_ms: 100,
        remove: job
            .markers
            .sets
            .nearest(job.effective_cuts(), anchor_us, 100_000),
    }
}
#[test]
fn effective_markers_survive_rescan_and_undo_only_the_manual_contribution() {
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![138.125], false);
    scenes
        .restore_marker_sets(
            7,
            0.into(),
            Default::default(),
            Some("source".into()),
            || Ok(()),
        )
        .unwrap();
    let mut job = scenes.job.lock().unwrap();
    let addition = job
        .delta(&target(&job, 141000), MarkerAction::Add)
        .unwrap()
        .unwrap();
    job.apply_marker(addition, true).unwrap();
    assert!(
        job.delta(&target(&job, 141000), MarkerAction::Add)
            .unwrap()
            .is_none()
    );
    assert!(
        job.delta(&target(&job, 138125), MarkerAction::Add)
            .unwrap()
            .is_none()
    );
    drop(job);
    // Detector promotes a cut within half of the measured local frame spacing.
    scenes.test_completed(7, vec![138.125, 141.001], false);
    let mut job = scenes.job.lock().unwrap();
    assert_eq!(job.effective_cuts(), &[138.125, 141.]);
    let unbind = job
        .delta(&target(&job, 141010), MarkerAction::Remove)
        .unwrap()
        .unwrap();
    assert!(matches!(unbind, MarkerDelta::Unbind(_)));
    job.apply_marker(addition, false).unwrap();
    assert_eq!(job.effective_cuts(), &[138.125, 141.001]);
    let suppress = job
        .delta(&target(&job, 141010), MarkerAction::Remove)
        .unwrap()
        .unwrap();
    assert!(matches!(suppress, MarkerDelta::Suppress(141_001_000)));
    job.apply_marker(suppress, true).unwrap();
    drop(job);
    scenes.test_completed(7, vec![138.125, 141.001], false);
    let generation = scenes.job.lock().unwrap().generation;
    let view = scenes.view(generation, 0., 180., 138.125);
    assert_eq!(view.unwrap().cuts, vec![138.125]);
    let mut job = scenes.job.lock().unwrap();
    job.apply_marker(suppress, false).unwrap();
    job.apply_marker(addition, true).unwrap();
    assert_eq!(job.effective_cuts(), &[138.125, 141.]);
    assert_eq!(job.working_cuts(), &[138.125, 141.001]);
}
#[test]
fn manual_cut_changes_endpoint_review_and_preserves_a_crossing_cues_original_finding() {
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![138.125], false);
    scenes
        .restore_marker_sets(
            7,
            0.into(),
            Default::default(),
            Some("source".into()),
            || Ok(()),
        )
        .unwrap();
    let cues = Document::new(
        [(138_000, 142_200), (140_950, 143_000)]
            .iter()
            .enumerate()
            .map(|(i, &(a, b))| {
                Cue::new(
                    CueId(i as u64 + 1),
                    Milliseconds::new(a).unwrap(),
                    Milliseconds::new(b).unwrap(),
                    "Example".into(),
                )
                .unwrap()
            })
            .collect(),
    )
    .unwrap();
    let mut profile = Profile::default();
    profile.timing.scene_before_ms = 130;
    profile.timing.scene_after_ms = 130;
    let starts = |scene| {
        evaluate_with_scenes(&cues, &profile, scene, |_, _| Ok(()))
            .unwrap()
            .findings
            .into_iter()
            .filter(|f| f.rule == Rule::SceneStart)
            .map(|f| f.cue_index)
            .collect::<Vec<_>>()
    };
    let before = scenes.capture_quality(7, true).unwrap();
    assert_eq!(starts(&before.data), [0]);
    scenes
        .job
        .lock()
        .unwrap()
        .apply_marker(MarkerDelta::Add(manual(141_000_000)), true)
        .unwrap();
    assert!(
        scenes
            .with_quality_current(before.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
            .is_err()
    );
    let after = scenes.capture_quality(7, true).unwrap();
    assert_eq!(starts(&after.data), [0, 1]);
    let view = scenes.view(1, 140.5, 141.5, 140.95).unwrap();
    assert_eq!(view.cuts, [141.]);
    assert_eq!(view.previous, Some(138.125));
    assert_eq!(view.next, Some(141.));
}
#[test]
fn failed_save_and_stale_checkpoints_preserve_marker_only_quit_protection() {
    let scenes = Scenes::default();
    let original = MarkerSets {
        added: vec![manual(1_000_000)],
        removed: vec![],
    };
    scenes
        .restore_marker_sets(7, 0.into(), original.clone(), Some("source".into()), || {
            Ok(())
        })
        .unwrap();
    let change = MarkerDelta::Add(manual(2_000_000));
    scenes
        .with_marker_replay(7, |apply| apply(change, true))
        .unwrap();
    let written = scenes.marker_sets(7, 0.into()).unwrap().0;
    assert!(scenes.with_marker_exit(false, || Ok(())).is_err());
    assert!(scenes.with_marker_exit(true, || Ok(())).is_ok());
    let confirmed_revision = scenes.job.lock().unwrap().markers.revision;
    assert!(scenes.check_marker_replacement(7, None).is_err());
    assert!(
        scenes
            .check_marker_replacement(8, Some(confirmed_revision))
            .is_err()
    );
    assert!(
        scenes
            .check_marker_replacement(7, Some(confirmed_revision))
            .is_ok()
    );
    // Concurrent edit after capture must remain dirty after publication.
    scenes
        .with_marker_replay(7, |apply| apply(change, false))
        .unwrap();
    scenes.mark_sets_saved(7, 0.into(), &written).unwrap();
    assert!(
        scenes
            .check_marker_replacement(7, Some(confirmed_revision))
            .is_err()
    );
    assert!(scenes.with_marker_exit(false, || Ok(())).is_err());
    scenes
        .with_marker_replay(7, |apply| apply(change, true))
        .unwrap();
    assert!(scenes.with_marker_exit(false, || Ok(())).is_ok());
    scenes.detach_marker_baseline(7).unwrap();
    assert!(scenes.with_marker_exit(false, || Ok(())).is_err());
}

#[test]
fn audio_only_accepts_an_unmeasured_anchor_and_never_adopts_it_for_a_video_stream() {
    let identity = serde_json::from_value(
        serde_json::json!({"size":1,"modified":"fixture","sampleHash":"audio"}),
    )
    .unwrap();
    let track = MarkerTrack(None);
    let marker = ManualMarker {
        at_us: 1_234_000,
        tolerance_us: 0,
        measured: false,
    };
    let sets = MarkerSets {
        added: vec![marker],
        removed: vec![],
    };
    let scenes = Scenes::default();
    scenes.bind_source(8, &identity, None, true).unwrap();
    let empty = scenes.capture_quality(8, true).unwrap();
    assert_eq!(
        empty.snapshot.coverage,
        crate::scenes::SnapshotCoverage::NoMedia
    );
    scenes
        .restore_marker_sets(8, track, sets.clone(), Some("audio".into()), || Ok(()))
        .unwrap();
    let marked = scenes.capture_quality(8, true).unwrap();
    assert!(empty.snapshot.same_source(&marked.snapshot));
    assert_ne!(empty.key, marked.key);
    assert_eq!(
        marked.snapshot.coverage,
        crate::scenes::SnapshotCoverage::Manual
    );
    assert_eq!(scenes.marker_source(8).unwrap(), Some(track));
    assert!(scenes.marker_sets(8, 0.into()).unwrap().0.is_empty());
    let generation = scenes.job.lock().unwrap().generation;
    let view = scenes.view(generation, 0., 2., 0.).unwrap();
    assert_eq!(view.cuts, [1.234]);
    assert!(view.partial && view.mode == Some(Mode::Visual));
    let remove = sets.nearest(&view.cuts, 1_235_000, 1000).unwrap();
    assert_eq!(remove.source, MarkerSource::Manual);
    assert!(!remove.measured);
    scenes
        .job
        .lock()
        .unwrap()
        .clear_changed_media("Media replaced".into());
    assert!(scenes.view(generation, 0., 2., 0.).unwrap().cuts.is_empty());
    assert_eq!(scenes.marker_sets(8, track).unwrap().0, sets);
}

#[test]
fn remove_refuses_a_new_nearest_detector_cut_after_the_menu_opened() {
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![4.050], false);
    let captured = target(&scenes.job.lock().unwrap(), 4000);
    assert_eq!(captured.remove.unwrap().at_us, 4_050_000);
    scenes.test_completed(7, vec![4.010, 4.050], false);
    let job = scenes.job.lock().unwrap();
    assert!(job.delta(&captured, MarkerAction::Remove).is_err());
    assert!(job.markers.sets.removed.is_empty());
}

#[test]
fn provisional_manual_cuts_use_the_same_snapshot_before_quick_and_during_rescan() {
    use super::super::{Detail, Phase, Update};
    use crate::scenes::{SceneKey, SnapshotCoverage};
    use vsf_application::quality::scene::SceneCoverage;
    let identity = serde_json::from_value(
        serde_json::json!({"size":1,"modified":"fixture","sampleHash":"fixture"}),
    )
    .unwrap();
    let scenes = Scenes::default();
    let session = 8;
    scenes
        .bind_source(session, &identity, Some(0), false)
        .unwrap();
    let unedited = scenes.capture_quality(session, true).unwrap();
    scenes
        .restore_marker_sets(
            session,
            0.into(),
            MarkerSets::default(),
            Some("video".into()),
            || Ok(()),
        )
        .unwrap();
    let correction = MarkerDelta::Add(manual(141_000_000));
    scenes
        .with_marker_replay(session, |apply| apply(correction, true))
        .unwrap();
    assert!(
        scenes
            .with_quality_current(unedited.key, crate::quality_check::SCENE_CHANGED, || Ok(()))
            .is_err()
    );
    let document = Document::new(vec![
        Cue::new(
            CueId(1),
            Milliseconds::new(140_950).unwrap(),
            Milliseconds::new(143_000).unwrap(),
            "An endpoint".into(),
        )
        .unwrap(),
    ])
    .unwrap();
    let mut profile = Profile::default();
    profile.timing.scene_before_ms = 130;
    profile.timing.scene_after_ms = 130;
    let check = |coverage: SnapshotCoverage, expected: &[f64]| -> SceneKey {
        let capture = scenes.capture_quality(session, true).unwrap();
        assert_eq!(capture.snapshot.coverage, coverage);
        let report =
            evaluate_with_scenes(&document, &profile, &capture.data, |_, _| Ok(())).unwrap();
        let complete = matches!(
            coverage,
            SnapshotCoverage::Complete | SnapshotCoverage::Reduced
        );
        assert_eq!(
            report.scene_coverage,
            if complete {
                SceneCoverage::Checked
            } else {
                SceneCoverage::Partial
            }
        );
        assert_eq!(
            report.findings.iter().any(|f| f.rule == Rule::SceneStart),
            expected.contains(&141.)
        );
        let generation = scenes.job.lock().unwrap().generation;
        let view = scenes.view(generation, 0., 160., 140.95).unwrap();
        assert_eq!(view.cuts, expected);
        assert_eq!(view.snapshot, capture.snapshot);
        capture.key
    };
    check(SnapshotCoverage::Manual, &[141.]);
    let start = || {
        let mut job = scenes.job.lock().unwrap();
        job.begin_scan(session, identity.clone(), 0, Detail::Standard);
        job.generation
    };
    let gen1 = start();
    check(SnapshotCoverage::Pending, &[141.]);
    let quick = |g, supported, cuts| {
        scenes.job.lock().unwrap().update(
            g,
            session,
            session,
            Update {
                phase: Phase::Full,
                quick_supported: Some(supported),
                progress: 0.,
                cuts: Some(cuts),
                unverified_candidates: 0,
            },
        )
    };
    quick(gen1, true, vec![140.]);
    let key = check(SnapshotCoverage::Quick, &[140., 141.]);
    let cache = || scenes.job.lock().unwrap().effective_cuts().as_ptr() as usize;
    let cached = cache();
    scenes.test_progress(session, 0.8);
    assert_eq!(key, check(SnapshotCoverage::Quick, &[140., 141.]));
    assert_eq!(cache(), cached);
    assert!(scenes.saved(session, &identity).unwrap().is_none());
    assert!(
        scenes
            .job
            .lock()
            .unwrap()
            .finish(gen1, session, session, Ok(vec![140., 141.001]))
    );
    let baseline = check(SnapshotCoverage::Complete, &[140., 141.]);
    assert!(
        scenes
            .with_quality_current(key, crate::quality_check::SCENE_CHANGED, || Ok(()))
            .is_err()
    );
    let gen2 = start();
    quick(gen2, true, vec![80.]);
    assert_eq!(baseline, check(SnapshotCoverage::Complete, &[140., 141.]));
    assert_eq!(
        scenes.saved(session, &identity).unwrap().unwrap().cuts,
        [140., 141.001]
    );
    scenes
        .with_marker_replay(session, |apply| apply(correction, false))
        .unwrap();
    let after = scenes.capture_quality(session, true).unwrap();
    assert_ne!(after.key, baseline);
    assert_eq!(
        scenes.view(gen2, 0., 160., 140.95).unwrap().cuts,
        [140., 141.001]
    );
}

#[test]
fn manual_cuts_participate_in_ass_repair_on_the_centisecond_grid() {
    use vsf_application::quality::{
        Evaluation,
        timing_fix::{Families, Request, propose},
    };
    let scenes = Scenes::default();
    scenes.test_quick(5, vec![]);
    let marker = manual(141_004_000);
    scenes
        .restore_marker_sets(
            5,
            0.into(),
            MarkerSets {
                added: vec![marker],
                removed: vec![],
            },
            Some("source".into()),
            || Ok(()),
        )
        .unwrap();
    let capture = scenes.capture_quality(5, true).unwrap();
    assert_eq!(
        capture.snapshot.coverage,
        crate::scenes::SnapshotCoverage::QuickEmpty
    );
    let doc = Document::new(vec![
        Cue::new(
            CueId(1),
            Milliseconds::new(140_950).unwrap(),
            Milliseconds::new(143_000).unwrap(),
            "One short line.".into(),
        )
        .unwrap(),
    ])
    .unwrap();
    let mut profile = Profile::default();
    profile.timing.scene_before_ms = 130;
    profile.timing.scene_after_ms = 130;
    let result = propose(
        doc,
        Evaluation::from(&profile).with_format(subtitle_formats::Format::Ass),
        &capture.data,
        Request {
            families: Families {
                gaps: false,
                speed: false,
                shots: true,
            },
            ..Default::default()
        },
        || Ok(()),
    )
    .unwrap();
    // A 141.004 s cut plus the 130 ms buffer rounds outward to 141.140 s.
    assert_eq!(result.units()[0].endpoints[0].after.start_ms, 141_140);
}

#[test]
fn missing_track_or_replaced_identity_withholds_the_previous_overlay() {
    use crate::scenes::SnapshotCoverage;
    let scenes = Scenes::default();
    let session = 5;
    let make_identity = |sample: &str| {
        serde_json::from_value(serde_json::json!({
            "size":1, "modified":"fixture", "sampleHash":sample
        }))
        .unwrap()
    };
    let original = make_identity("original");
    scenes
        .bind_source(session, &original, Some(0), false)
        .unwrap();
    scenes
        .restore_marker_sets(
            session,
            0.into(),
            MarkerSets {
                added: vec![manual(2_000_000)],
                removed: vec![],
            },
            Some("video".into()),
            || Ok(()),
        )
        .unwrap();
    for (identity, track) in [
        (&original, None),
        (&original, Some(2)),
        (&make_identity("other"), Some(0)),
    ] {
        scenes.bind_source(session, identity, track, false).unwrap();
        let capture = scenes.capture_quality(session, true).unwrap();
        assert_eq!(capture.snapshot.coverage, SnapshotCoverage::Unavailable);
        let generation = scenes.job.lock().unwrap().generation;
        assert!(scenes.view(generation, 0., 5., 0.).unwrap().cuts.is_empty());
    }
}
