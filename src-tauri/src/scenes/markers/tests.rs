use super::*;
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
            .nearest(job.visual_cuts(), anchor_us, 100_000),
    }
}
#[test]
fn effective_markers_survive_rescan_and_undo_only_the_manual_contribution() {
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![138.125], false);
    let mut job = scenes.job.lock().unwrap();
    let addition = job
        .delta(&target(&job, 141000), MarkerAction::Add)
        .unwrap()
        .unwrap();
    job.markers.apply(addition, true).unwrap();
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
    assert_eq!(
        &*job.markers.sets.effective(job.visual_cuts()),
        &[138.125, 141.]
    );
    let unbind = job
        .delta(&target(&job, 141010), MarkerAction::Remove)
        .unwrap()
        .unwrap();
    assert!(matches!(unbind, MarkerDelta::Unbind(_)));
    job.markers.apply(addition, false).unwrap();
    assert_eq!(
        &*job.markers.sets.effective(job.visual_cuts()),
        &[138.125, 141.001]
    );
    let suppress = job
        .delta(&target(&job, 141010), MarkerAction::Remove)
        .unwrap()
        .unwrap();
    assert!(matches!(suppress, MarkerDelta::Suppress(141_001_000)));
    job.markers.apply(suppress, true).unwrap();
    drop(job);
    scenes.test_completed(7, vec![138.125, 141.001], false);
    let generation = scenes.job.lock().unwrap().generation;
    let view = scenes.view(generation, 0., 180., 138.125);
    assert_eq!(view.unwrap().cuts, vec![138.125]);
    let mut job = scenes.job.lock().unwrap();
    job.markers.apply(suppress, false).unwrap();
    job.markers.apply(addition, true).unwrap();
    assert_eq!(
        &*job.markers.sets.effective(job.visual_cuts()),
        &[138.125, 141.]
    );
    assert_eq!(job.visual_cuts(), &[138.125, 141.001]);
}
#[test]
fn manual_cut_changes_endpoint_review_and_preserves_a_crossing_cues_original_finding() {
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![138.125], false);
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
        .markers
        .apply(MarkerDelta::Add(manual(141_000_000)), true)
        .unwrap();
    assert!(scenes.with_quality_current(before.key, || Ok(())).is_err());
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
    scenes
        .restore_marker_sets(8, track, sets.clone(), Some("audio".into()), || Ok(()))
        .unwrap();
    assert_eq!(scenes.marker_source(8).unwrap(), Some(track));
    assert!(scenes.marker_sets(8, 0.into()).unwrap().0.is_empty());
    let view = scenes.view(0, 0., 2., 0.).unwrap();
    assert_eq!(view.cuts, [1.234]);
    assert!(view.partial && view.mode == Some(Mode::Visual));
    let remove = sets.nearest(&[], 1_235_000, 1000).unwrap();
    assert_eq!(remove.source, MarkerSource::Manual);
    assert!(!remove.measured);
    scenes
        .job
        .lock()
        .unwrap()
        .clear_changed_media("Media replaced".into());
    assert!(scenes.view(0, 0., 2., 0.).unwrap().cuts.is_empty());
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
