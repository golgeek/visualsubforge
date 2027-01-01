use super::*;
use crate::document::{Action, Documents};
use serde::Deserialize;
use serde_json::json;

const SRT: &str = "1\n00:00:01,000 --> 00:00:03,000\n{\\an8}<i>Été 世界</i>\n\n";

fn fixture(root: &Path, extension: &str, text: &str) -> (Project, PathBuf, PathBuf) {
    let target = root.join(format!("target.{extension}"));
    let reference = root.join(format!("reference.{extension}"));
    fs::write(&target, text).unwrap();
    fs::write(&reference, text).unwrap();
    let parsed = vsf_application::translation::Reference::parse(
        text.as_bytes().to_vec(),
        Some(extension),
        || Ok(()),
    )
    .unwrap();
    let mut project = tests::fixture(root);
    project.version = 2;
    project.media_path = None;
    project.media_identity = None;
    project.position_seconds = 0.;
    project.subtitle_path = Some(format!("target.{extension}"));
    project.subtitle_format = Some(extension.into());
    project.translation = Some(
        serde_json::from_value(json!({
            "reference": {"path": format!("reference.{extension}"), "format": extension,
                "sha256": parsed.fingerprint(), "offsetMs": -1500},
            "copiedFrom": {"path": format!("reference.{extension}"),
                "selected": format!("reference.{extension}")}
        }))
        .unwrap(),
    );
    (project, target, reference)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    generation: u64,
    revision: u64,
    dirty: bool,
    can_undo: bool,
    can_redo: bool,
    translation: Option<Summary>,
}
#[derive(Deserialize)]
struct Summary {
    languages: vsf_application::translation::TranslationLanguages,
    epoch: u64,
    dirty: bool,
    reference: Option<Reference>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reference {
    path: String,
    format: String,
    offset_ms: i64,
}
fn snapshot(docs: &Documents) -> Snapshot {
    serde_json::from_value(serde_json::to_value(docs.apply(Action::Status, 0, 0).unwrap()).unwrap())
        .unwrap()
}
fn open_target(docs: &Documents, target: &Path) -> Snapshot {
    let before = snapshot(docs);
    docs.apply(
        Action::Open {
            path: target.to_string_lossy().into(),
            discard: true,
        },
        before.generation,
        before.revision,
    )
    .unwrap();
    snapshot(docs)
}
fn attach(projects: &Projects, docs: &Documents, token: u64) -> Result<Attachment> {
    let before = snapshot(docs);
    docs.attach_quality_project(
        projects,
        token,
        before.generation,
        before.revision,
        None,
        before.translation.map_or(0, |context| context.epoch),
    )
}

#[test]
fn subtitle_only_translation_projects_roundtrip_all_formats_and_keep_target_history() {
    for (extension, text) in [
        ("srt", SRT),
        (
            "ass",
            include_str!("../../../tests/fixtures/subtitles/styles.ass"),
        ),
        (
            "ssa",
            include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
        ),
        (
            "vtt",
            include_str!("../../../tests/fixtures/subtitles/styles.vtt"),
        ),
    ] {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let (project, target, reference) = fixture(&root, extension, text);
        let path = root.join("translation.vsfproject");
        write(&path, &project).unwrap();
        let projects = Projects::default();
        let opened = projects.open(&path).unwrap();
        assert!(opened.token > 0);
        let docs = Documents::default();
        let before = open_target(&docs, &target);
        attach(&projects, &docs, opened.token).unwrap();
        let after = snapshot(&docs);
        assert_eq!(
            (after.revision, after.can_undo, after.can_redo, after.dirty),
            (
                before.revision,
                before.can_undo,
                before.can_redo,
                before.dirty
            )
        );
        let summary = after.translation.unwrap();
        assert!(!summary.dirty);
        assert!(summary.languages.is_empty());
        let info = summary.reference.unwrap();
        assert_eq!(info.format, extension);
        assert_eq!(info.offset_ms, -1500);
        docs.with_project_subtitle(Some(&target), |_, format, context, _, _| {
            assert_eq!(format.unwrap().extension(), extension);
            let description = context.project_description(&root)?.unwrap();
            assert_eq!(
                serde_json::to_value(description).unwrap(),
                serde_json::to_value(project.translation.as_ref().unwrap()).unwrap()
            );
            assert!(context.protect(&reference).is_err());
            Ok(())
        })
        .unwrap();
        assert_eq!(fs::read(&reference).unwrap(), text.as_bytes());
        docs.shutdown_quality().unwrap();
    }
}

#[test]
fn language_metadata_is_versioned_and_only_valid_for_translation() {
    let dir = tempfile::tempdir().unwrap();
    let (original, _, _) = fixture(dir.path(), "srt", SRT);
    let mut value = serde_json::to_value(&original).unwrap();
    let direction = json!({"source": "en-US", "target": "fr-CA"});
    value["translation"]["languages"] = direction.clone();
    let mut project: Project = serde_json::from_value(value.clone()).unwrap();
    assert!(project.validate().is_err());
    project.version = project.version_for_save();
    assert_eq!(project.version, 10);
    project.validate().unwrap();
    project.translation = original.translation;
    assert_eq!(project.version_for_save(), 2);
    value["version"] = 10.into();
    let mut invalid = value.clone();
    invalid["translation"]["languages"]["target"] = json!("en_UK");
    assert!(serde_json::from_value::<Project>(invalid).is_err());
    let mut invalid = value.clone();
    invalid["translation"]["reference"] = json!(null);
    assert!(
        serde_json::from_value::<Project>(invalid)
            .unwrap()
            .validate()
            .is_err()
    );
    value["review"] = json!({
        "reference": value["translation"],
        "options": {"tolerance_ms": 42, "ignore_tags": true,
            "ignore_line_breaks": true, "ignore_whitespace": false}
    });
    assert!(
        serde_json::from_value::<Project>(value)
            .unwrap()
            .validate()
            .unwrap_err()
            .contains("Review originals")
    );
}

#[test]
fn missing_changed_and_relocated_references_require_explicit_choices_before_attachment() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, reference) = fixture(&root, "srt", SRT);
    let mut translation = serde_json::to_value(&project.translation).unwrap();
    translation["languages"] = json!({"source":"es-419", "target":"fr-CA"});
    project.translation = Some(serde_json::from_value(translation).unwrap());
    project.version = project.version_for_save();
    let path = root.join("translation.vsfproject");
    write(&path, &project).unwrap();
    let projects = Projects::default();
    let original = projects.open(&path).unwrap();
    projects.attach(original.token).unwrap();
    fs::write(&reference, SRT.replace("Été", "Hiver")).unwrap();
    let changed = projects.open(&path).unwrap();
    assert_eq!(changed.token, 0);
    let changed = serde_json::to_value(changed).unwrap();
    assert_eq!(changed["translation"]["languages"]["source"], "es-419");
    let issue = &changed["referenceIssue"];
    assert_eq!(issue["reason"], "referenceChanged");
    assert_eq!(issue["canReload"], true);
    assert!(projects.attach(0).is_err());
    let replacement = root.join("relocated.srt");
    fs::write(&replacement, SRT).unwrap();
    fs::remove_file(&reference).unwrap();
    let missing = projects.open(&path).unwrap();
    assert_eq!(missing.token, 0);
    let issue = &serde_json::to_value(missing).unwrap()["referenceIssue"];
    assert_eq!(issue["reason"], "referenceUnavailable");
    assert_eq!(issue["canReload"], false);
    // A failed preflight does not invalidate the active save identity.
    projects
        .save(&path, Some(original.token), &project)
        .unwrap();
    let relocated: ReferenceOverride =
        serde_json::from_value(json!({"path": replacement})).unwrap();
    let opened = projects.open_with(&path, &relocated).unwrap();
    let docs = Documents::default();
    open_target(&docs, &target);
    attach(&projects, &docs, opened.token).unwrap();
    let summary = snapshot(&docs).translation.unwrap();
    assert!(summary.dirty);
    assert_eq!(summary.languages.source.unwrap().as_str(), "es-419");
    assert_eq!(summary.languages.target.unwrap().as_str(), "fr-CA");
    assert_eq!(
        summary.reference.unwrap().path,
        replacement.to_string_lossy()
    );
    // Original copy provenance remains protected even after deletion/relocation.
    docs.with_project_subtitle(Some(&target), |_, _, context, _, _| {
        assert!(context.protect(&reference).is_err());
        Ok(())
    })
    .unwrap();
    fs::write(&replacement, SRT.replace("Été", "Hiver")).unwrap();
    assert!(!serde_json::to_value(projects.open_with(&path, &relocated).unwrap()).unwrap()["referenceIssue"].is_null());
    let reload: ReferenceOverride = serde_json::from_value(json!({
        "path": replacement, "reload": true
    }))
    .unwrap();
    let opened = projects.open_with(&path, &reload).unwrap();
    attach(&projects, &docs, opened.token).unwrap();
    let changed = snapshot(&docs).translation.unwrap();
    assert!(changed.dirty);
    assert!(changed.languages.source.is_none());
    assert_eq!(changed.languages.target.unwrap().as_str(), "fr-CA");
    docs.shutdown_quality().unwrap();
}

#[test]
fn staged_reference_is_captured_once_and_attach_checks_media_target_revision_and_epoch() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (project, target, reference) = fixture(&root, "srt", SRT);
    let path = root.join("translation.vsfproject");
    write(&path, &project).unwrap();
    let projects = Projects::default();
    let opened = projects.open(&path).unwrap();
    let docs = Documents::default();
    let other = root.join("other.srt");
    fs::write(&other, SRT).unwrap();
    open_target(&docs, &other);
    assert!(attach(&projects, &docs, opened.token).is_err());
    let before = open_target(&docs, &target);
    let epoch = before.translation.map_or(0, |context| context.epoch);
    assert!(
        docs.attach_quality_project(
            &projects,
            opened.token,
            before.generation,
            before.revision,
            Some(&root.join("clip.mkv")),
            epoch
        )
        .is_err()
    );
    assert!(
        docs.attach_quality_project(
            &projects,
            opened.token,
            before.generation,
            before.revision + 1,
            None,
            epoch
        )
        .is_err()
    );
    assert!(
        docs.attach_quality_project(
            &projects,
            opened.token,
            before.generation,
            before.revision,
            None,
            epoch + 1
        )
        .is_err()
    );
    fs::write(&reference, SRT.replace("Été", "Changed after preflight")).unwrap();
    attach(&projects, &docs, opened.token).unwrap();
    docs.with_project_subtitle(Some(&target), |_, _, context, _, _| {
        assert_eq!(
            context
                .reference
                .as_ref()
                .unwrap()
                .reference
                .original_bytes(),
            SRT.as_bytes()
        );
        assert!(context.verify_project_reference().is_err());
        Ok(())
    })
    .unwrap();
    docs.shutdown_quality().unwrap();
}

#[test]
fn failed_project_publication_keeps_context_dirty_and_success_cleans_only_context() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (project, target, reference) = fixture(&root, "srt", SRT);
    let path = root.join("translation.vsfproject");
    write(&path, &project).unwrap();
    fs::write(&reference, SRT.replace("Été", "Hiver")).unwrap();
    let projects = Projects::default();
    let reload: ReferenceOverride = serde_json::from_value(json!({"reload": true})).unwrap();
    let opened = projects.open_with(&path, &reload).unwrap();
    let docs = Documents::default();
    let before = open_target(&docs, &target);
    attach(&projects, &docs, opened.token).unwrap();
    let failed: SaveResult<()> =
        docs.with_project_subtitle(Some(&target), |_, _, _, _, _| Err("write failed".into()));
    assert!(failed.is_err());
    assert!(snapshot(&docs).translation.unwrap().dirty);
    let output = root.join("saved.vsfproject");
    docs.with_project_subtitle(Some(&target), |_, _, context, _, _| {
        context.verify_project_reference()?;
        let mut saved = project.clone();
        saved.translation = context.project_description(&root)?;
        projects.save(&output, Some(opened.token), &saved)
    })
    .unwrap();
    let after = snapshot(&docs);
    assert!(!after.translation.unwrap().dirty);
    assert_eq!(
        (after.revision, after.can_undo, after.can_redo),
        (before.revision, before.can_undo, before.can_redo)
    );
    assert!(read(&output).is_ok());
    docs.shutdown_quality().unwrap();
}

#[test]
fn inconsistent_project_versions_and_reference_metadata_are_rejected() {
    let root = tempfile::tempdir().unwrap();
    let (project, _, reference) = fixture(root.path(), "srt", SRT);
    for (key, value) in [
        ("version", json!(1)),
        ("positionSeconds", json!(2)),
        ("subtitlePath", json!(null)),
        (
            "mediaIdentity",
            json!({"size": 0, "modified": "0", "sampleHash": "0"}),
        ),
    ] {
        let mut invalid = serde_json::to_value(&project).unwrap();
        invalid[key] = value;
        assert!(
            serde_json::from_value::<Project>(invalid)
                .unwrap()
                .validate()
                .is_err()
        );
    }
    for (key, value) in [
        ("sha256", json!("invalid")),
        ("format", json!("unknown")),
        ("path", json!("")),
    ] {
        let mut invalid = serde_json::to_value(&project).unwrap();
        invalid["translation"]["reference"][key] = value;
        assert!(
            serde_json::from_value::<Project>(invalid)
                .unwrap()
                .validate()
                .is_err()
        );
    }
    assert!(serialize(&reference, &project).is_err());
    fs::remove_file(&reference).unwrap();
    assert!(serialize(&reference, &project).is_err());
    assert!(!reference.exists());
}

#[test]
fn translation_layout_add_remove_saves_v3_only_while_needed() {
    for has_media in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let (mut project, _, _) = fixture(dir.path(), "srt", SRT);
        if has_media {
            let media = tests::fixture(dir.path());
            project.media_path = media.media_path;
            project.media_identity = media.media_identity;
        }
        let path = dir.path().join("translation.vsfproject");
        for (layout, expected) in [(None, 2), (Some(Default::default()), 3), (None, 2)] {
            project.options.layout = layout;
            project.version = project.version_for_save();
            write(&path, &project).unwrap();
            project = read(&path).unwrap();
            assert_eq!(project.version, expected);
            assert!(project.translation.is_some());
            assert_eq!(project.options.layout.is_some(), expected == 3);
        }
    }
}

#[test]
fn review_project_roundtrip_options_independent_translation_and_missing_original() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (mut project, target, original) = fixture(&root, "srt", SRT);
    project.version = 4;
    project.review = Some(
        serde_json::from_value(json!({
            "reference": project.translation,
            "options": {"tolerance_ms": 42, "ignore_tags": true,
                "ignore_line_breaks": true, "ignore_whitespace": false}
        }))
        .unwrap(),
    );
    let path = root.join("review.vsfproject");
    write(&path, &project).unwrap();
    let projects = Projects::default();
    let opened = projects.open(&path).unwrap();
    let docs = Documents::default();
    open_target(&docs, &target);
    attach(&projects, &docs, opened.token).unwrap();
    docs.with_project_subtitle(Some(&target), |_, _, translation, review, _| {
        assert!(translation.project_description(&root)?.is_some());
        assert_eq!(
            serde_json::to_value(review.project_description(&root)?).unwrap(),
            serde_json::to_value(&project.review).unwrap()
        );
        Ok(())
    })
    .unwrap();
    // Resolve translation independently, so the review issue is independently visible.
    project.translation = None;
    write(&path, &project).unwrap();
    fs::write(&original, SRT.replace("Été", "Changed")).unwrap();
    let changed = projects.open(&path).unwrap();
    assert_eq!(
        serde_json::to_value(changed).unwrap()["reviewIssue"]["reason"],
        "originalChanged"
    );
    fs::remove_file(&original).unwrap();
    let missing = projects.open(&path).unwrap();
    assert_eq!(
        serde_json::to_value(missing).unwrap()["reviewIssue"]["reason"],
        "originalUnavailable"
    );
}

#[test]
fn v4_review_saves_as_v4_until_discussion_and_missing_package_preserves_v5() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    let path = root.join("review.vsfproject");
    let reference = project.translation.take().unwrap();
    let options = vsf_application::comparison::Options::default();
    project.review =
        Some(serde_json::from_value(json!({"reference":reference,"options":options})).unwrap());
    project.version = 4;
    write(&path, &project).unwrap();
    let mut loaded = read(&path).unwrap();
    assert_eq!(loaded.version_for_save(), 4);
    let pack = vsf_application::review_package::read(include_bytes!(
        "../../../crates/vsf-application/tests/fixtures/review-v1.vsfreview"
    ))
    .unwrap();
    let mut review = serde_json::to_value(&loaded.review).unwrap();
    review["discussion"] = json!({"threads":pack.threads,"round":0,"exported":[]});
    loaded.review = Some(serde_json::from_value(review.clone()).unwrap());
    assert_eq!(loaded.version_for_save(), 5);
    loaded.version = loaded.version_for_save();
    write(&path, &loaded).unwrap();
    assert_eq!(read(&path).unwrap().version, 5);

    let source = root.join("round.vsfreview");
    fs::write(&source, pack.write().unwrap()).unwrap();
    review["reference"] = json!({"reference":{"path":"round.vsfreview","sha256":pack.original.sha256,"offsetMs":0,"format":"srt"}});
    review["package"] = json!({"path":"round.vsfreview","sha256":pack.original.sha256,"original_name":pack.original.name,"revised_name":pack.revised.name,"utf16_le":null});
    loaded.review = Some(serde_json::from_value(review).unwrap());
    write(&path, &loaded).unwrap();
    let projects = Projects::default();
    let opened = projects.open(&path).unwrap();
    assert!(serde_json::to_value(&opened).unwrap()["reviewIssue"].is_null());
    let docs = Documents::default();
    open_target(&docs, &target);
    let token = attach(&projects, &docs, opened.token).unwrap().token;
    let previous = fs::read(&path).unwrap();
    fs::rename(&source, root.join("moved.vsfreview")).unwrap();
    let missing = projects.open(&path).unwrap();
    assert_eq!(
        serde_json::to_value(missing).unwrap()["reviewIssue"]["reason"],
        "packageUnavailable"
    );
    loaded.options.follow_playback = !loaded.options.follow_playback;
    assert!(
        projects
            .save_document(
                &docs,
                Some(&target),
                &path,
                Some(token),
                loaded.clone(),
                false
            )
            .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), previous);
    fs::rename(root.join("moved.vsfreview"), &source).unwrap();
    projects
        .save_document(&docs, Some(&target), &path, Some(token), loaded, false)
        .unwrap();
    assert_ne!(fs::read(&path).unwrap(), previous);
}

#[test]
fn changed_subtitle_save_requires_consent_and_preserves_project_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    let path = root.join("episode.vsfproject");
    write(&path, &project).unwrap();
    let previous = fs::read(&path).unwrap();
    let projects = Projects::default();
    let token = projects.open(&path).unwrap().token;
    projects.attach(token).unwrap();
    let captions = root.join("subs");
    fs::create_dir(&captions).unwrap();
    let replacement = captions.join("other.srt");
    fs::copy(&target, &replacement).unwrap();
    let docs = Documents::default();
    open_target(&docs, &replacement);
    let relative = portable(&root, &replacement);
    assert_eq!(relative, "subs/other.srt");
    project.subtitle_path = Some(relative);
    let outcome = projects
        .save_document(
            &docs,
            Some(&replacement),
            &path,
            Some(token),
            project.clone(),
            false,
        )
        .unwrap();
    assert!(
        matches!(outcome, SaveOutcome::SubtitleReferenceChanged {from, to} if from.as_deref()==target.to_str() && to.as_deref()==replacement.to_str())
    );
    assert_eq!(fs::read(&path).unwrap(), previous);
    let copy = root.join("copy.vsfproject");
    assert!(matches!(
        projects
            .save_document(
                &docs,
                Some(&replacement),
                &copy,
                Some(token),
                project.clone(),
                false
            )
            .unwrap(),
        SaveOutcome::SubtitleReferenceChanged { .. }
    ));
    assert!(!copy.exists());
    assert!(matches!(
        projects
            .save_document(&docs, Some(&replacement), &path, Some(token), project, true)
            .unwrap(),
        SaveOutcome::Saved { .. }
    ));
    assert_eq!(
        read(&path).unwrap().subtitle_path.as_deref(),
        replacement.to_str()
    );
}

#[test]
fn failed_open_classifies_the_project_and_its_subtitles_before_attachment() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let (project, target, _) = fixture(&root, "srt", SRT);
    let path = root.join("example.vsfproject");
    let projects = Projects::default();
    assert!(matches!(
        projects.open(&path),
        Err(ProjectOpenFailure::Read { .. })
    ));
    fs::write(&path, "{").unwrap();
    assert!(matches!(
        projects.open(&path),
        Err(ProjectOpenFailure::Invalid { .. })
    ));
    write(&path, &project).unwrap();
    fs::write(&target, b"\xff\x00").unwrap();
    assert!(matches!(
        projects.open(&path),
        Err(ProjectOpenFailure::InvalidSubtitles { .. })
    ));
    fs::remove_file(&target).unwrap();
    assert!(matches!(
        projects.open(&path),
        Err(ProjectOpenFailure::ReadSubtitles { .. })
    ));
}

#[test]
fn timing_groups_survive_project_save_but_never_follow_changed_file_indices() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    project.translation = None;
    let path = root.join("groups.vsfproject");
    let status =
        |docs: &Documents| serde_json::to_value(docs.apply(Action::Status, 0, 0).unwrap()).unwrap();
    let assign = |group: u16| {
        serde_json::from_value::<Action>(json!({"kind":"assignGroups","replaceStale":false,"rows":[{"group":group,"role":"sign","locked":true}]})).unwrap()
    };
    let original = Documents::default();
    let start = open_target(&original, &target);
    assert!(
        original
            .apply(assign(0), start.generation, start.revision)
            .is_err()
    );
    original
        .apply(assign(2), start.generation, start.revision)
        .unwrap();
    assert!(
        original
            .apply(assign(1), start.generation, start.revision)
            .is_err()
    );
    let saved = status(&original);
    assert_eq!(saved["groupsDirty"], true);
    assert_eq!(saved["dirty"], false);
    assert!(
        original
            .with_project_subtitle::<()>(Some(&target), |_, _, _, _, _| Err("failed".into()))
            .is_err()
    );
    assert_eq!(status(&original), saved);
    let projects = Projects::default();
    projects
        .save_document(
            &original,
            Some(&target),
            &path,
            None,
            project.clone(),
            false,
        )
        .unwrap();
    assert!(status(&original).get("groupsDirty").is_none());
    let bytes = fs::read(&path).unwrap();
    let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(json["version"], 7);
    assert_eq!(fs::read(&target).unwrap(), SRT.as_bytes());
    for stale in [false, true] {
        if stale {
            fs::write(&target, SRT.replace("Été", "Hiver")).unwrap();
        }
        let projects = Projects::default();
        let docs = Documents::default();
        let token = projects.open(&path).unwrap().token;
        open_target(&docs, &target);
        attach(&projects, &docs, token).unwrap();
        let restored = status(&docs);
        assert_eq!(restored["canUndo"], false);
        if stale {
            assert_eq!(restored["groupsConflict"], true);
            assert!(restored["cues"][0].get("assignment").is_none());
            assert!(
                projects
                    .save_document(
                        &docs,
                        Some(&target),
                        &path,
                        Some(token),
                        project.clone(),
                        false
                    )
                    .is_err()
            );
            assert_eq!(fs::read(&path).unwrap(), bytes);
        } else {
            assert_eq!(restored["cues"], saved["cues"]);
            assert!(restored.get("groupsDirty").is_none());
        }
        docs.shutdown_quality().unwrap();
    }
    original.shutdown_quality().unwrap();
}

#[test]
fn confirmed_encoding_is_bound_to_the_saved_project_subtitle_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    project.translation = None;
    let path = root.join("episode.vsfproject");
    let source = SRT.replace("Été 世界", "Příští vlak");
    let bytes = vsf_application::encoding::Codec::Central
        .encode(&source)
        .unwrap();
    fs::write(&target, &bytes).unwrap();
    let docs = Documents::default();
    let start = open_target(&docs, &target);
    docs.apply(serde_json::from_value(json!({"kind":"changeEncoding","change":{"kind":"reopen","codec":"windows-1250","backup":null}})).unwrap(),start.generation,start.revision).unwrap();
    Projects::default()
        .save_document(&docs, Some(&target), &path, None, project, false)
        .unwrap();
    let opened = || serde_json::to_value(Projects::default().open(&path).unwrap()).unwrap();
    let saved = opened();
    assert_eq!(saved["version"], 8);
    assert_eq!(saved["subtitleEncoding"]["codec"], "windows-1250");
    assert_eq!(fs::read(&target).unwrap(), bytes);
    fs::write(&target, source).unwrap();
    assert!(opened().get("subtitleEncoding").is_none());
    docs.shutdown_quality().unwrap();
}

#[test]
fn release_recipe_round_trips_without_folder_or_write_authority() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    project.translation = None;
    let path = root.join("episode.vsfproject");
    let docs = Documents::default();
    open_target(&docs, &target);
    let recipe = json!({"precision":"nearest","scope":"signsAndSongs","files":[
        {"pattern":"{episode}.srt","enabled":false,"codec":"cp932","srt":"extended"},
        {"pattern":"{episode}.no-tags.srt","enabled":true,"codec":"windows-1252","srt":"plain"}
    ]});
    project.options.release = Some(serde_json::from_value(recipe.clone()).unwrap());
    Projects::default()
        .save_document(&docs, Some(&target), &path, None, project, false)
        .unwrap();
    let saved = serde_json::to_value(Projects::default().open(&path).unwrap()).unwrap();
    assert_eq!(saved["version"], 9);
    assert_eq!(saved["options"]["release"], recipe);
    assert_eq!(fs::read(&target).unwrap(), SRT.as_bytes());
    docs.shutdown_quality().unwrap();
}

#[test]
fn patch_view_and_saved_codec_without_publishing_other_pending_changes() {
    use store::ProjectPatch;
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path().canonicalize().unwrap();
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    project.translation = None;
    let path = root.join("partial.vsfproject");
    let source = SRT.replace("Été 世界", "Příští vlak");
    let bytes = vsf_application::encoding::Codec::Central
        .encode(&source)
        .unwrap();
    fs::write(&target, &bytes).unwrap();
    let docs = Documents::default();
    let start = open_target(&docs, &target);
    let command = |action| {
        let s = snapshot(&docs);
        docs.apply(
            serde_json::from_value(action).unwrap(),
            s.generation,
            s.revision,
        )
        .unwrap();
    };
    assert_eq!(start.revision, 0);
    command(
        json!({"kind":"changeEncoding","change":{"kind":"reopen","codec":"windows-1250","backup":null}}),
    );
    command(
        json!({"kind":"assignGroups","replaceStale":false,"rows":[{"group":2,"role":"sign","locked":false}]}),
    );
    let projects = Projects::default();
    let SaveOutcome::Saved { attachment } = projects
        .save_document(&docs, Some(&target), &path, None, project, false)
        .unwrap()
    else {
        panic!("expected attached project")
    };
    let saved = || serde_json::from_slice::<serde_json::Value>(&fs::read(&path).unwrap()).unwrap();
    let before = saved();
    command(json!({"kind":"edit","cueId":1,"startMs":1000,"endMs":3000,"text":"Příští vlak 2"}));
    let view = projects
        .patch(
            &path,
            attachment.token,
            ProjectPatch::Layout(Some(Default::default())),
        )
        .unwrap();
    assert!(snapshot(&docs).dirty);
    assert_eq!(fs::read(&target).unwrap(), bytes);
    assert!(saved()["options"]["layout"].is_object());
    assert_eq!(saved()["timingGroups"], before["timingGroups"]);
    assert_eq!(saved()["subtitleEncoding"], before["subtitleEncoding"]);
    command(json!({"kind":"save","path":null}));
    let patch = || ProjectPatch::Encoding(target.clone(), docs.confirmed_source(&target).unwrap());
    assert!(projects.patch(&path, attachment.token, patch()).is_err());
    let updated = projects.patch(&path, view.token, patch()).unwrap();
    assert_ne!(saved()["subtitleEncoding"], before["subtitleEncoding"]);
    assert_eq!(saved()["timingGroups"], before["timingGroups"]);
    let reopened = serde_json::to_value(Projects::default().open(&path).unwrap()).unwrap();
    assert_eq!(reopened["subtitleEncoding"]["codec"], "windows-1250");
    fs::write(&target, source).unwrap();
    assert!(projects.patch(&path, updated.token, patch()).is_err());
    fs::write(&path, "external changes").unwrap();
    assert!(
        projects
            .patch(&path, updated.token, ProjectPatch::Layout(None))
            .is_err()
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "external changes");
    docs.shutdown_quality().unwrap();
}

#[test]
fn memory_link_survives_two_episode_restart_folder_move_and_offline_save() {
    use vsf_application::translation_memory_file::Memory;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let original = root.join("season");
    let moved = root.join("déplacé");
    fs::create_dir(&original).unwrap();
    let file = "série.vsftm";
    let memory = Memory::create(&original.join(file), &[], || Ok(())).unwrap();
    let id = memory.publication().memory_id.clone();
    let link = json!({"path":file, "memoryId":id});
    let direction = json!({"source":"en-GB","target":"fr-CA"});
    let (mut project, _, _) = fixture(&original, "srt", SRT);
    let mut translation = serde_json::to_value(&project.translation).unwrap();
    translation["memory"] = link.clone();
    translation["languages"] = direction.clone();
    project.translation = Some(serde_json::from_value(translation).unwrap());
    assert!(project.validate().is_err());
    project.version = project.version_for_save();
    assert_eq!(project.version, 11);
    for episode in ["one", "two"] {
        let target = format!("{episode}.srt");
        fs::write(original.join(&target), SRT.replace("Été", episode)).unwrap();
        project.subtitle_path = Some(target);
        write(&original.join(format!("{episode}.vsfproject")), &project).unwrap();
    }
    let newer = memory
        .version()
        .replace(std::iter::empty(), &[], || Ok(()))
        .unwrap();
    assert_ne!(memory.publication(), newer.publication());
    assert_eq!(newer.publication().memory_id, id);
    drop((memory, newer));
    fs::rename(&original, &moved).unwrap();
    let saved_memory = fs::read(moved.join(file)).unwrap();
    for episode in ["one", "two"] {
        let path = moved.join(format!("{episode}.vsfproject"));
        let target = moved.join(format!("{episode}.srt"));
        let original = fs::read(&path).unwrap();
        let projects = Projects::default();
        let docs = Documents::default();
        if episode == "two" {
            fs::rename(moved.join(file), moved.join("backup")).unwrap();
        }
        let opened = projects.open(&path).unwrap();
        open_target(&docs, &target);
        attach(&projects, &docs, opened.token).unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        docs.with_project_subtitle(Some(&target), |policy, format, context, review, _| {
            assert!(context.protect(&moved.join(file)).is_err());
            let saved = read(&path)?.with_document(&path, policy, format, context, review)?;
            assert!(serialize(&moved.join(file), &saved).is_err());
            let value = serde_json::to_value(&saved).unwrap();
            assert_eq!(value["translation"]["memory"], link);
            assert_eq!(value["translation"]["languages"], direction);
            assert_eq!(value["translation"]["reference"]["offsetMs"], -1500);
            projects.save(&path, Some(opened.token), &saved)
        })
        .unwrap();
        assert_eq!(read(&path).unwrap().version, 11);
        docs.shutdown_quality().unwrap();
    }
    assert!(!moved.join(file).exists());
    assert_eq!(fs::read(moved.join("backup")).unwrap(), saved_memory);
}

#[test]
fn only_translation_can_store_a_valid_versioned_memory_link() {
    let dir = tempfile::tempdir().unwrap();
    let (project, _, _) = fixture(dir.path(), "srt", SRT);
    let mut value = serde_json::to_value(&project).unwrap();
    value["translation"] = json!({"memory":{"path":"series.vsftm","memoryId":"1".repeat(32)}});
    value["version"] = 10.into();
    assert!(
        serde_json::from_value::<Project>(value.clone())
            .unwrap()
            .validate()
            .is_err()
    );
    value["version"] = 11.into();
    let mut linked = serde_json::from_value::<Project>(value.clone()).unwrap();
    linked.validate().unwrap();
    linked.translation = None;
    assert_eq!(linked.version_for_save(), 2);
    for (field, invalid) in [
        ("path", ""),
        ("path", "a\0b"),
        ("memoryId", "00000000000000000000000000000000"),
        ("memoryId", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
        ("memoryId", "abc"),
    ] {
        let mut bad = value.clone();
        bad["translation"]["memory"][field] = invalid.into();
        assert!(
            serde_json::from_value::<Project>(bad)
                .unwrap()
                .validate()
                .is_err()
        );
    }
    value["review"] = json!({"reference":value["translation"],"options":vsf_application::comparison::Options::default()});
    assert!(
        serde_json::from_value::<Project>(value)
            .unwrap()
            .validate()
            .unwrap_err()
            .contains("Review originals")
    );
}

#[cfg(unix)]
#[test]
fn cyclic_offline_memory_does_not_prevent_reopen_or_subtitle_save() {
    use std::os::unix::fs::symlink;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let path = root.join("episode.vsfproject");
    let (mut project, target, _) = fixture(&root, "srt", SRT);
    project.version = 11;
    project.translation = Some(
        serde_json::from_value(json!({
            "memory":{"path":"first.vsftm", "memoryId":"a".repeat(32)}
        }))
        .unwrap(),
    );
    write(&path, &project).unwrap();
    symlink("second.vsftm", root.join("first.vsftm")).unwrap();
    symlink("./first.vsftm", root.join("second.vsftm")).unwrap();
    let projects = Projects::default();
    let docs = Documents::default();
    let opened = projects.open(&path).unwrap();
    open_target(&docs, &target);
    attach(&projects, &docs, opened.token).unwrap();
    let s = snapshot(&docs);
    docs.apply(Action::Save { path: None }, s.generation, s.revision)
        .unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), SRT);
    for name in ["first.vsftm", "second.vsftm"] {
        assert!(serialize(&root.join(name), &project).is_err());
        assert!(root.join(name).is_symlink());
    }
    docs.shutdown_quality().unwrap();
}
