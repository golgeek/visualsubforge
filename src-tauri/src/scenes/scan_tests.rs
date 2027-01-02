//! Exercise the desktop evidence lifecycle with real Full and Quick publications.
use super::*;
use crate::project::{Projects, identify, marker_media_digest};
use media_analysis::scenes::{VideoInput, scan_video};
use serde_json::{Value, json};
use std::{fs, path::PathBuf};

const SESSION: u64 = 7;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures/generated")
        .join(name)
}

fn scan(
    scenes: &Scenes,
    movie: &Path,
    detail: Detail,
    mut on_update: impl FnMut(u64, Phase) + Send,
) -> u64 {
    let identity = identify(movie).unwrap();
    let generation = {
        let mut job = scenes.job.lock().unwrap();
        job.begin_scan(SESSION, identity, 0, detail);
        job.generation
    };
    let result = scan_video(
        &Tools::default(),
        VideoInput::Selected {
            path: movie,
            index: 0,
        },
        &Cancellation::default(),
        Duration::from_secs(30),
        detail,
        |update| {
            let phase = update.phase;
            scenes
                .job
                .lock()
                .unwrap()
                .update(generation, SESSION, SESSION, update);
            on_update(generation, phase);
        },
    )
    .unwrap();
    assert!(
        scenes
            .job
            .lock()
            .unwrap()
            .finish(generation, SESSION, SESSION, Ok(result.seconds))
    );
    generation
}

#[test]
#[ignore = "requires FFmpeg and generated scene fixtures"]
fn first_scan_uses_the_quick_capture_until_full_finishes() {
    for (name, quick, full) in [
        ("scene-fixed-gop.mkv", &[][..], [1.12, 2.24]),
        ("scene-stripes.mkv", &[1.][..], [1., 2.]),
    ] {
        let movie = fixture(name);
        let identity = identify(&movie).unwrap();
        let scenes = Scenes::default();
        let mut saw_full = false;
        let generation = scan(&scenes, &movie, Detail::Standard, |generation, phase| {
            let during_full = matches!(phase, Phase::Full);
            saw_full |= during_full;
            let expected = if during_full { quick } else { &[] };
            assert_eq!(scenes.view(generation, 0., 4., 0.).unwrap().cuts, expected);
            assert!(scenes.saved(SESSION, &identity).unwrap().is_none());
        });
        assert!(saw_full);
        assert_eq!(scenes.view(generation, 0., 4., 0.).unwrap().cuts, full);
        assert_eq!(
            scenes.saved(SESSION, &identity).unwrap().unwrap().cuts,
            full
        );
    }
}

fn restore_project(scenes: &Scenes, project: &Value) -> u64 {
    let saved = serde_json::from_value(project["scenes"].clone()).unwrap();
    let manual = &project["manualMarkers"];
    let generation = scenes.restore(SESSION, saved).unwrap();
    scenes
        .restore_marker_sets(
            SESSION,
            0.into(),
            serde_json::from_value(manual["sets"].clone()).unwrap(),
            Some(manual["sha256"].as_str().unwrap().to_owned()),
            || Ok(()),
        )
        .unwrap();
    generation
}

#[test]
#[ignore = "requires FFmpeg and generated scene fixtures"]
fn rescan_preserves_saved_additions_and_suppressions_at_both_details() {
    let temp = tempfile::tempdir().unwrap();
    let movie = temp.path().join("movie.mkv");
    fs::copy(fixture("scene-fixed-gop.mkv"), &movie).unwrap();
    let identity = identify(&movie).unwrap();
    let digest = marker_media_digest(&movie, &identity).unwrap();
    for (detail, previous) in [(Detail::Standard, 5), (Detail::Reduced, 6)] {
        let path = temp.path().join(format!("rescan-{previous}.vsfproject"));
        let mut old = serde_json::to_value(crate::project::tests::fixture(temp.path())).unwrap();
        old["version"] = 6.into();
        old["mediaPath"] = json!("movie.mkv");
        old["mediaIdentity"] = json!(identity);
        old["scenes"] = json!({
            "version": previous, "mode": "visual", "videoStream": 0,
            "identity": identity, "cuts": [2.24]
        });
        old["manualMarkers"] = json!({
            "videoStream": 0, "sha256": digest, "sets": {
                "added": [{"atUs": 1500000, "toleranceUs": 20000, "measured": true}],
                "removed": [2240000]
            }
        });
        let before = serde_json::to_vec(&old).unwrap();
        fs::write(&path, &before).unwrap();

        let projects = Projects::default();
        let opened = projects.open(&path).unwrap();
        let attached = projects.attach(opened.token).unwrap();
        let scenes = Scenes::default();
        let opened = serde_json::to_value(opened).unwrap();
        restore_project(&scenes, &opened);
        let generation = scan(&scenes, &movie, detail, |generation, _| {
            let view = scenes.view(generation, 0., 4., 0.).unwrap();
            assert!(view.older_scan);
            assert_eq!(view.cuts, [1.5]);
            assert_eq!(
                scenes.saved(SESSION, &identity).unwrap().unwrap().version,
                previous
            );
        });
        let view = scenes.view(generation, 0., 4., 0.).unwrap();
        assert_eq!(view.cuts, [1.12, 1.5]);
        assert!(!view.older_scan);
        assert_eq!(fs::read(&path).unwrap(), before);
        let (sets, saved_digest) = scenes.marker_sets(SESSION, 0.into()).unwrap();
        let mut snapshot = old.clone();
        snapshot["manualMarkers"] = json!({"videoStream": 0, "sha256": saved_digest, "sets": sets});
        let mut updated: crate::project::Project = serde_json::from_value(snapshot).unwrap();
        updated.scenes = scenes.saved(SESSION, &identity).unwrap();
        projects
            .save(&path, Some(attached.token), &updated)
            .unwrap();

        let reopened = serde_json::to_value(projects.open(&path).unwrap()).unwrap();
        assert_eq!(reopened["manualMarkers"], old["manualMarkers"]);
        assert_eq!(reopened["scenes"]["version"], detail.analysis_version());
        assert_eq!(reopened["scenes"]["cuts"], json!([1.12, 2.24]));
        let restored = Scenes::default();
        let generation = restore_project(&restored, &reopened);
        assert_eq!(
            restored.view(generation, 0., 4., 0.).unwrap().cuts,
            [1.12, 1.5]
        );
    }
}

#[tokio::test]
#[ignore = "requires FFmpeg and generated scene fixtures"]
async fn local_search_uses_selected_video_without_changing_quick_or_full_evidence() {
    let path = fixture("scene-color-layout.mkv");
    let identity = identify(&path).unwrap();
    let scenes = Scenes::default();
    scenes.test_quick(SESSION, vec![1.25, 2.]);
    scenes.test_progress(SESSION, 0.5);
    let generation = scenes.job.lock().unwrap().generation;
    let view = || serde_json::to_value(scenes.view(generation, 0., 4., 1.).unwrap()).unwrap();
    let baseline = view();
    for stream in [0, 1] {
        let request = json!({
            "session": SESSION, "sequence": stream + 1, "startUs": 0, "endUs": 2_500_000
        });
        let mut ticket = scenes
            .search
            .start(
                path.clone(),
                identity.clone(),
                stream,
                serde_json::from_value(request.clone()).unwrap(),
            )
            .unwrap()
            .unwrap();
        let result = serde_json::to_value(ticket.receive().await.unwrap().unwrap()).unwrap();
        assert_eq!(result["request"], request);
        assert_eq!(result["identity"], json!(identity));
        assert_eq!(result["videoStream"], stream);
        let hits = result["candidates"].as_array().unwrap();
        if stream == 0 {
            assert!(hits.is_empty());
        } else {
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0]["atUs"], 1_000_000);
            assert!(hits[0]["strength"].as_f64().unwrap() > 0.);
        }
        assert_eq!(view(), baseline);
    }
    scenes.shutdown();
}
