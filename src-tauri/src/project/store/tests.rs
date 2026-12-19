use super::*;
use crate::project::tests::fixture;

fn attach(projects: &Projects, path: &Path) -> u64 {
    let opened = projects.open(path).unwrap();
    projects.attach(opened.token).unwrap().token
}

#[test]
fn save_and_reopen_full_length_project_names() {
    let dir = tempfile::tempdir().unwrap();
    let project = fixture(dir.path());
    for size in [245, 246, 255] {
        let path = dir
            .path()
            .join("a".repeat(size - ".vsfproject".len()) + ".vsfproject");
        let projects = Projects::default();
        let saved = projects.save(&path, None, &project).unwrap();
        projects.save(&path, Some(saved.token), &project).unwrap();
        assert_eq!(
            read(&path).unwrap().position_seconds,
            project.position_seconds
        );
    }
}

#[test]
fn competing_save_preserves_the_project_and_allows_retry_after_release() {
    let dir = tempfile::tempdir().unwrap();
    let mut project = fixture(dir.path());
    let path = dir.path().join("busy.vsfproject");
    write(&path, &project).unwrap();
    let projects = Projects::default();
    let token = attach(&projects, &path);
    let bytes = fs::read(&path).unwrap();
    project.position_seconds = 12.;
    let held = crate::save_lease::acquire(&path.canonicalize().unwrap()).unwrap();
    let error = projects.save(&path, Some(token), &project).err().unwrap();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        serde_json::json!({"kind":"busy"})
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
    drop(held);
    projects.save(&path, Some(token), &project).unwrap();
    assert_eq!(read(&path).unwrap().position_seconds, 12.);
}

#[test]
fn stale_writer_preserves_newer_metadata_and_can_save_a_separate_copy() {
    let directory = tempfile::tempdir().unwrap();
    let original = fixture(directory.path());
    let path = directory.path().join("shared.vsfproject");
    write(&path, &original).unwrap();
    let a = Projects::default();
    let b = Projects::default();
    let a_token = attach(&a, &path);
    let b_token = attach(&b, &path);
    let mut newer = original.clone();
    newer.options.timing.enabled = true;
    newer.position_seconds = 42.;
    b.save(&path, Some(b_token), &newer).unwrap();
    let saved = fs::read(&path).unwrap();
    assert!(matches!(
        a.save(&path, Some(a_token), &original),
        Err(ProjectSaveFailure::ChangedOnDisk)
    ));
    assert_eq!(fs::read(&path).unwrap(), saved);
    let copy = directory.path().join("my-copy.vsfproject");
    let copied = a.save(&copy, Some(a_token), &original).unwrap();
    assert_eq!(
        read(&copy).unwrap().position_seconds,
        original.position_seconds
    );
    assert_eq!(fs::read(&path).unwrap(), saved);
    assert!(matches!(
        a.save(&copy, Some(a_token), &original),
        Err(ProjectSaveFailure::AttachmentChanged)
    ));
    a.save(&copy, Some(copied.token), &newer).unwrap();
    let reloaded = attach(&a, &path);
    a.save(&path, Some(reloaded), &newer).unwrap();
}

#[test]
fn cancelled_or_failed_open_preserves_active_save_identity_and_stale_attach_fails() {
    let directory = tempfile::tempdir().unwrap();
    let project = fixture(directory.path());
    let a = directory.path().join("active.vsfproject");
    let b = directory.path().join("pending.vsfproject");
    write(&a, &project).unwrap();
    write(&b, &project).unwrap();
    let projects = Projects::default();
    let active = attach(&projects, &a);
    let pending = projects.open(&b).unwrap();
    assert!(
        projects
            .open(&directory.path().join("missing.vsfproject"))
            .is_err()
    );
    let saved = projects.save(&a, Some(active), &project).unwrap();
    assert!(projects.attach(pending.token).is_err());
    projects.save(&a, Some(saved.token), &project).unwrap();
    let obsolete = projects.open(&b).unwrap();
    let newest = projects.open(&b).unwrap();
    assert!(projects.attach(obsolete.token).is_err());
    projects.attach(newest.token).unwrap();
    projects.detach().unwrap();
    assert!(projects.save(&b, Some(newest.token), &project).is_err());
}

#[test]
fn concurrent_instances_cannot_both_replace_the_same_loaded_version() {
    let directory = tempfile::tempdir().unwrap();
    let original = fixture(directory.path());
    let path = directory.path().join("shared.vsfproject");
    write(&path, &original).unwrap();
    let a = Projects::default();
    let b = Projects::default();
    let a_token = attach(&a, &path);
    let b_token = attach(&b, &path);
    let barrier = std::sync::Barrier::new(2);
    let mut newer = original.clone();
    newer.position_seconds = 42.;
    let results = std::thread::scope(|scope| {
        let a = scope.spawn(|| {
            barrier.wait();
            a.save(&path, Some(a_token), &newer)
        });
        let b = scope.spawn(|| {
            barrier.wait();
            b.save(&path, Some(b_token), &newer)
        });
        [a.join().unwrap().is_ok(), b.join().unwrap().is_ok()]
    });
    assert_eq!(results.into_iter().filter(|success| *success).count(), 1);
    assert_eq!(read(&path).unwrap().position_seconds, 42.);
}

#[test]
fn failed_write_and_external_deletion_preserve_the_attachment() {
    let directory = tempfile::tempdir().unwrap();
    let project = fixture(directory.path());
    let path = directory.path().join("saved.vsfproject");
    write(&path, &project).unwrap();
    let projects = Projects::default();
    let token = attach(&projects, &path);
    let original = fs::read(&path).unwrap();
    let mut invalid = project.clone();
    invalid.position_seconds = -1.;
    assert!(projects.save(&path, Some(token), &invalid).is_err());
    assert!(
        projects
            .save(
                &directory.path().join("missing/new.vsfproject"),
                Some(token),
                &project
            )
            .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), original);
    fs::remove_file(&path).unwrap();
    assert!(matches!(
        projects.save(&path, Some(token), &project),
        Err(ProjectSaveFailure::Destination { .. })
    ));
    assert!(!path.exists());
    fs::write(&path, &original).unwrap();
    projects.save(&path, Some(token), &project).unwrap();
}

#[cfg(unix)]
#[test]
fn symlink_aliases_share_the_canonical_save_identity() {
    let directory = tempfile::tempdir().unwrap();
    let project = fixture(directory.path());
    let path = directory.path().join("real.vsfproject");
    let alias = directory.path().join("alias.vsfproject");
    write(&path, &project).unwrap();
    std::os::unix::fs::symlink(&path, &alias).unwrap();
    let projects = Projects::default();
    let token = attach(&projects, &alias);
    let mut external = project.clone();
    external.position_seconds = 42.;
    write(&path, &external).unwrap();
    assert!(projects.save(&alias, Some(token), &project).is_err());
    assert_eq!(read(&path).unwrap().position_seconds, 42.);
    assert!(alias.is_symlink());
}

#[test]
fn recent_paths_require_the_current_attached_project_without_adopting_pending_work() {
    let directory = tempfile::tempdir().unwrap();
    let project = fixture(directory.path());
    let a = directory.path().join("active.vsfproject");
    let b = directory.path().join("pending.vsfproject");
    write(&a, &project).unwrap();
    write(&b, &project).unwrap();
    let projects = Projects::default();
    assert!(projects.recent_paths(None).unwrap().is_none());
    let active = attach(&projects, &a);
    let pending = projects.open(&b).unwrap();
    assert!(projects.recent_paths(Some(pending.token)).is_err());
    let captured = projects.recent_paths(Some(active)).unwrap().unwrap();
    assert_eq!(captured.path, a.canonicalize().unwrap());
    assert_eq!(
        captured.media_path,
        Some(directory.path().join("clip.mkv").canonicalize().unwrap())
    );
    assert!(captured.subtitle_path.is_none());
    projects.attach(pending.token).unwrap();
    assert!(projects.recent_paths(Some(active)).is_err());
    assert_eq!(
        projects
            .recent_paths(Some(pending.token))
            .unwrap()
            .unwrap()
            .path,
        b.canonicalize().unwrap()
    );
    projects.detach().unwrap();
    assert!(projects.recent_paths(Some(pending.token)).is_err());
    assert!(projects.recent_paths(None).unwrap().is_none());
}

#[test]
fn skipped_media_survives_saves_until_a_confirmed_relink() {
    let directory = tempfile::tempdir().unwrap();
    let base = directory.path();
    let path = base.join("session.vsfproject");
    let mut original = fixture(base);
    original.media_path = Some("./clip.mkv".into());
    original.scenes = Some(
        serde_json::from_value(serde_json::json!({
            "version": 1, "mode": "visual", "cuts": [1.0, 2.0], "identity": original.media_identity
        }))
        .unwrap(),
    );
    write(&path, &original).unwrap();
    let original_bytes = fs::read(&path).unwrap();
    fs::remove_file(base.join("clip.mkv")).unwrap();

    let projects = Projects::default();
    let open = |choice| {
        projects
            .open_review_with(
                &path,
                &ReferenceOverride::default(),
                &Default::default(),
                Some(&choice),
            )
            .unwrap()
    };
    let skipped = open(MediaChoice::Skip);
    assert!(skipped.project.media_path.is_none() && skipped.project.scenes.is_none());
    assert_eq!(skipped.project.position_seconds, 0.);
    let mut token = projects.attach(skipped.token).unwrap().token;
    assert_eq!(fs::read(&path).unwrap(), original_bytes);
    assert!(
        projects
            .subtitle_reference(token, None, None)
            .unwrap()
            .has_media
    );

    let mut workspace = skipped.project;
    workspace.options.waveform_span = 31.;
    let read_disk = |path: &Path| {
        serde_json::from_slice::<serde_json::Value>(&fs::read(path).unwrap()).unwrap()
    };
    for _ in 0..2 {
        token = projects.save(&path, Some(token), &workspace).unwrap().token;
        let after = read_disk(&path);
        assert_media_fields(&path, &original);
        assert_eq!(after["options"]["waveformSpan"], 31.);
    }

    let other = base.join("other");
    fs::create_dir(&other).unwrap();
    let copy = other.join("copy.vsfproject");
    projects.save(&copy, Some(token), &workspace).unwrap();
    assert_eq!(
        Path::new(read_disk(&copy)["mediaPath"].as_str().unwrap()),
        base.canonicalize().unwrap().join("clip.mkv").as_path()
    );

    let media = base.join("new.mkv");
    fs::write(&media, b"new local video").unwrap();
    let identity = identify(&media).unwrap();
    let relinked = open(MediaChoice::Confirm {
        path: media.to_string_lossy().into_owned(),
        identity: identity.clone(),
    });
    let token = projects.attach(relinked.token).unwrap().token;
    let mut current = relinked.project;
    current.media_path = Some("new.mkv".into());
    projects.save(&path, Some(token), &current).unwrap();
    let after = read_disk(&path);
    assert_eq!(after["mediaPath"], "new.mkv");
    assert_eq!(
        after["mediaIdentity"],
        serde_json::to_value(identity).unwrap()
    );
    assert!(after["scenes"].is_null());
}

#[test]
fn offline_save_after_own_media_decoder_refusal_keeps_the_opened_reference() {
    let directory = tempfile::tempdir().unwrap();
    let base = directory.path();
    let path = base.join("session.vsfproject");
    let mut original = fixture(base);
    original.media_path = Some("./clip.mkv".into());
    original.scenes = Some(
        serde_json::from_value(serde_json::json!({
            "version": 1, "mode": "visual", "cuts": [1.0], "identity": original.media_identity
        }))
        .unwrap(),
    );
    write(&path, &original).unwrap();

    let projects = Projects::default();
    let opened = projects.open(&path).unwrap();
    let attached = projects.attach(opened.token).unwrap();
    // A decoder refusal clears the session and its scenes while keepProject
    // retains this token. Save consequently receives an offline workspace.
    let mut workspace = opened.project;
    workspace.media_path = None;
    workspace.media_identity = None;
    workspace.position_seconds = 0.;
    workspace.scenes = None;
    projects
        .save(&path, Some(attached.token), &workspace)
        .unwrap();
    assert_media_fields(&path, &original);
}

fn assert_media_fields(path: &Path, expected: &Project) {
    let actual: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    let expected = serde_json::to_value(expected).unwrap();
    for key in ["mediaPath", "mediaIdentity", "positionSeconds", "scenes"] {
        assert_eq!(actual[key], expected[key], "{key}");
    }
}

#[test]
fn saving_loaded_media_replaces_the_held_reference_for_subsequent_saves() {
    let directory = tempfile::tempdir().unwrap();
    let base = directory.path();
    let path = base.join("session.vsfproject");
    let mut loaded = fixture(base);
    write(&path, &loaded).unwrap();
    let projects = Projects::default();
    let skipped = projects
        .open_review_with(
            &path,
            &ReferenceOverride::default(),
            &Default::default(),
            Some(&MediaChoice::Skip),
        )
        .unwrap();
    let mut token = projects.attach(skipped.token).unwrap().token;
    let video = base.join("clip.mkv").canonicalize().unwrap();
    assert!(
        !projects
            .subtitle_reference(token, None, Some(&video))
            .unwrap()
            .different_media
    );
    assert!(
        projects
            .subtitle_reference(token, None, Some(&base.join("other.mkv")))
            .unwrap()
            .different_media
    );
    fs::write(&video, b"reloaded video").unwrap();
    loaded.media_identity = Some(identify(&video).unwrap());
    loaded.position_seconds = 24.;
    loaded.scenes = Some(
        serde_json::from_value(serde_json::json!({
            "version": 1, "mode": "visual", "cuts": [3.0], "identity": loaded.media_identity
        }))
        .unwrap(),
    );

    for workspace in [&loaded, &loaded, &skipped.project] {
        token = projects.save(&path, Some(token), workspace).unwrap().token;
        assert_media_fields(&path, &loaded);
    }
}

#[test]
fn failed_restore_cleanup_belongs_to_its_token_and_workspace() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("restore.vsfproject");
    write(&path, &fixture(dir.path())).unwrap();
    let projects = Projects::default();
    let a = attach(&projects, &path);
    let b = projects.open(&path).unwrap().token;
    assert_eq!(
        projects
            .abort_restore(b, false, || panic!())
            .unwrap()
            .unwrap()
            .token,
        a
    );
    let b = projects.open(&path).unwrap().token;
    let c = projects.open(&path).unwrap().token;
    assert_eq!(
        projects
            .abort_restore(b, true, || panic!())
            .unwrap()
            .unwrap()
            .token,
        a
    );
    projects.attach(c).unwrap();
    assert_eq!(
        projects
            .abort_restore(c, true, || panic!())
            .unwrap()
            .unwrap()
            .token,
        c
    );
    let partial = projects.open(&path).unwrap().token;
    let mut detached = false;
    assert!(
        projects
            .abort_restore(partial, true, || detached = true)
            .unwrap()
            .is_none()
    );
    assert!(detached);
    projects.require_unattached().unwrap();
    projects
        .save(
            &dir.path().join("after.vsfproject"),
            None,
            &read(&path).unwrap(),
        )
        .unwrap();
}
