use super::*;
use engine::{ConversionFormat, ConversionOptions, ConversionPrecision};
use std::{fs, sync::mpsc};

#[test]
fn studio_checks_the_reviewed_bytes_and_refuses_failed_delivery() {
    let (root, docs, _) = fixture("srt");
    let cue = snapshot(&docs).cues[0].id;
    action(
        &docs,
        Action::Edit {
            cue_id: cue,
            start_ms: 1000,
            end_ms: 2000,
            text: "Café".into(),
        },
    );
    let before = snapshot(&docs);
    let review = |last: &str| {
        let studio = crate::conversion_review::StlRequest {
            settings: engine::StlSettings { language:"0F".into(), original_title:"Essai".into(), ..Default::default() },
            profile:r#"{"schema_version":1,"fps":25,"language":"0F","min_tail_frames":25,"require_programme_title":true}"#.into(),
            last_picture:last.into(),
            normalize_open_attributes:false,
        };
        let id = docs
            .conversion_start(
                before.generation,
                before.revision,
                ConversionOptions {
                    target: ConversionFormat::Stl25,
                    precision: ConversionPrecision::Exact,
                },
                Some(studio),
            )
            .unwrap();
        assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
        id
    };
    let path = root.path().join("output.stl");
    for last in ["", "00:00:02:24"] {
        let id = review(last);
        assert!(!docs.stl_proof(id).unwrap().passed);
        assert!(docs.conversion_publish(id, path.to_str().unwrap()).is_err());
        assert!(!path.exists());
        let report = root.path().join(if last.is_empty() {
            "missing.json"
        } else {
            "short.json"
        });
        docs.stl_save(id, &report).unwrap();
        let json: serde_json::Value = serde_json::from_slice(&fs::read(&report).unwrap()).unwrap();
        assert_eq!(json["proof"]["passed"], false);
        assert!(docs.stl_save(id, &report).is_err());
        assert!(docs.stl_save(id, &path).is_err());
        docs.conversion_cancel(id).unwrap();
        assert!(docs.stl_proof(id).is_err());
    }
    let id = review("00:00:03:00");
    let proof = docs.stl_proof(id).unwrap();
    assert!(proof.passed, "{:?}", proof.quality);
    assert_eq!(proof.frames[0].rows[0].text, "Café");
    docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
    assert_eq!(&fs::read(path).unwrap()[14..21], b"0FEssai");
}

#[test]
fn reopen_binary_stl_edit_undo_and_reexport_without_binding_the_master() {
    let (root, docs, _) = fixture("srt");
    let cue = snapshot(&docs).cues[0].id;
    action(
        &docs,
        Action::Edit {
            cue_id: cue,
            start_ms: 1000,
            end_ms: 2000,
            text: "Café".into(),
        },
    );
    let publish = |file: &str| {
        let id = start(&docs, ConversionFormat::Stl25);
        assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
        assert!(docs.stl_proof(id).unwrap().passed);
        let path = root.path().join(file);
        docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
        assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
        fs::read(&path).unwrap()
    };
    let mut bytes = publish("master.STL");
    bytes[16..20].copy_from_slice(b"TEST");
    let master = root.path().join("master.STL");
    fs::write(&master, &bytes).unwrap();
    let opened = action(
        &docs,
        Action::Open {
            path: master.to_string_lossy().into_owned(),
            discard: true,
        },
    );
    assert!(opened.dirty && opened.requires_save_as && opened.path.is_none());
    let first = opened.cues[0].id;
    action(
        &docs,
        Action::Edit {
            cue_id: first,
            start_ms: 1000,
            end_ms: 2000,
            text: "Autre".into(),
        },
    );
    let changed = publish("changed.stl");
    assert_ne!(changed, bytes);
    assert_eq!(&changed[16..20], b"TEST");
    action(&docs, Action::Undo);
    assert_eq!(publish("restored.stl"), bytes);
    assert_eq!(fs::read(master).unwrap(), bytes);
}

// Optional private acceptance test. Copy the reference before opening it so
// that even a regression in the save path cannot write into the corpus.
#[test]
#[ignore = "requires VSF_STL_SAMPLE and VSF_STL_EXPECTED (new export reference)"]
fn private_stl_delivery_through_editor() {
    let (root, docs, _) = fixture("srt");
    let master = root.path().join("master.stl");
    let original = fs::read(std::env::var_os("VSF_STL_SAMPLE").unwrap()).unwrap();
    let expected = fs::read(std::env::var_os("VSF_STL_EXPECTED").unwrap()).unwrap();
    fs::write(&master, &original).unwrap();
    let opened = action(
        &docs,
        Action::Open {
            path: master.to_string_lossy().into_owned(),
            discard: true,
        },
    );
    let wire = serde_json::to_value(&opened).unwrap();
    let source = &wire["stlSource"];
    assert_eq!(source["name"], "master.stl");
    let attributes = source["openAttributes"].as_u64().unwrap();
    assert_eq!(opened.cues.len(), (original.len() - 1024) / 128);
    let destination = root.path().join("new.stl");
    for normalize in [false, true] {
        let request = serde_json::from_value(serde_json::json!({
          "settings":source["settings"],"profile":r#"{"schema_version":1,"fps":25}"#,
          "lastPicture":"", "normalizeOpenAttributes":normalize
        }))
        .unwrap();
        let id = docs
            .conversion_start(
                opened.generation,
                opened.revision,
                ConversionOptions {
                    target: ConversionFormat::Stl25,
                    precision: ConversionPrecision::Exact,
                },
                Some(request),
            )
            .unwrap();
        assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
        let proof = docs.stl_proof(id).unwrap();
        assert_eq!(proof.frames.len(), opened.cues.len());
        assert_eq!(proof.passed, attributes == 0 || normalize);
        let result = docs.conversion_publish(id, destination.to_str().unwrap());
        if proof.passed {
            result.unwrap();
            assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
            assert!(fs::read(&destination).unwrap() == expected);
            break;
        }
        assert!(result.is_err() && !destination.exists());
        docs.conversion_cancel(id).unwrap();
    }
    assert!(destination.exists() && fs::read(master).unwrap() == original);
}

#[test]
fn extended_srt_uses_the_same_placement_in_controls_preview_and_file() {
    let (root, docs, _) = fixture("srt");
    let cue = snapshot(&docs).cues[0].id;
    let doc = action(
        &docs,
        Action::Edit {
            cue_id: cue,
            start_ms: 1000,
            end_ms: 2000,
            text: "{\\pos(78,100)}{\\1c&H00FFFF&}Été à Paris{\\1c}\nBonjour !".into(),
        },
    );
    let (source, current) = docs
        .authoring_cue(doc.generation, doc.revision, cue)
        .unwrap();
    let (count, placement) = engine::stl_cue_layout(&current, &source);
    let placement = placement.unwrap();
    assert_eq!((count, placement.row, placement.align), (2, Some(5), 0));
    assert_eq!(placement.offsets, [0, 2]);
    let id = docs
        .conversion_start(
            doc.generation,
            doc.revision,
            ConversionOptions {
                target: ConversionFormat::Stl25,
                precision: ConversionPrecision::Exact,
            },
            Some(StlRequest {
                settings: engine::StlSettings::default(),
                profile: r#"{"schema_version":1,"fps":25}"#.into(),
                last_picture: String::new(),
                normalize_open_attributes: false,
            }),
        )
        .unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
    let proof = docs.stl_proof(id).unwrap();
    assert!(proof.passed);
    let frame = &proof.frames[0];
    assert_eq!(frame.inferred.as_ref().unwrap().offsets, placement.offsets);
    assert_eq!((frame.rows[0].row, frame.rows[1].row), (5, 7));
    let path = root.path().join("position.stl");
    docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
    assert_eq!(&fs::read(path).unwrap()[1037..1039], &[5, 0]);
}

fn fixture(extension: &str) -> (tempfile::TempDir, Documents, String) {
    let root = tempfile::tempdir().unwrap();
    let original = match extension {
        "ass" => crate::document::ass_tests::ASS,
        "ssa" => crate::document::ass_tests::SSA,
        _ => "1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<i>世界</i>\n\n",
    }
    .to_owned();
    let path = root.path().join(format!("source.{extension}"));
    fs::write(&path, &original).unwrap();
    let docs = Documents::default();
    docs.apply(
        Action::Open {
            path: path.to_string_lossy().into_owned(),
            discard: false,
        },
        0,
        0,
    )
    .unwrap();
    (root, docs, original)
}
fn snapshot(docs: &Documents) -> Snapshot {
    docs.apply(Action::Status, 0, 0).unwrap()
}
fn action(docs: &Documents, action: Action) -> Snapshot {
    let before = snapshot(docs);
    docs.apply(action, before.generation, before.revision)
        .unwrap()
}
fn start(docs: &Documents, target: ConversionFormat) -> u64 {
    let before = snapshot(docs);
    docs.conversion_start(
        before.generation,
        before.revision,
        ConversionOptions {
            target,
            precision: ConversionPrecision::Exact,
        },
        None,
    )
    .unwrap()
}
fn ready(docs: &Documents, id: u64) -> ConversionReview {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let view = docs.conversion_view(id).unwrap();
        if !matches!(
            view.phase,
            ConversionPhase::Preparing | ConversionPhase::Publishing | ConversionPhase::Cancelling
        ) && docs
            .0
            .lock()
            .unwrap()
            .texts
            .job
            .as_ref()
            .is_some_and(|job| job.worker.is_none())
        {
            // Stale blocks publication immediately, but cleanup can still be
            // draining. Filesystem assertions below require the worker reaped.
            return view;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(1));
    }
}
fn expected(docs: &Documents, id: u64) -> String {
    let store = docs.0.lock().unwrap();
    let job = store.texts.job.as_ref().unwrap();
    assert_eq!(job.id, id);
    let Some(Prepared::Conversion(prepared)) = &job.proposal else {
        panic!("Missing proposal")
    };
    prepared.proposal.output().unwrap().to_owned()
}
#[test]
fn reviewed_stl_is_binary_new_only_and_preserves_the_accepted_document() {
    let (root, docs, original) = fixture("srt");
    let id = start(&docs, ConversionFormat::Stl25);
    let output = root.path().join("output.STL");
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
    assert!(
        docs.conversion_publish(id, output.to_str().unwrap())
            .is_err()
    );
    assert!(!output.exists());
    let cue = &snapshot(&docs).cues[0];
    action(
        &docs,
        Action::Edit {
            cue_id: cue.id,
            start_ms: 1000,
            end_ms: 2000,
            text: "Accepted".into(),
        },
    );
    let before = serde_json::to_value(snapshot(&docs)).unwrap();
    let recovery = recovery_image(&docs);
    let id = start(&docs, ConversionFormat::Stl25);
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
    let reviewed = {
        let store = docs.0.lock().unwrap();
        let job = store.texts.job.as_ref().unwrap();
        let Some(Prepared::Conversion(prepared)) = &job.proposal else {
            panic!("No review")
        };
        prepared.proposal.bytes().unwrap().to_owned()
    };
    assert_eq!(&reviewed[1043..1051], b"Accepted");
    let other = root.path().join("other.bin");
    docs.conversion_publish(id, other.to_str().unwrap())
        .unwrap();
    assert_eq!(
        ready(&docs, id).export_failure,
        Some(ExportFailure::Extension)
    );
    assert!(!other.exists());
    let taken = root.path().join("taken.stl");
    fs::write(&taken, b"Keep").unwrap();
    docs.conversion_publish(id, taken.to_str().unwrap())
        .unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Failed);
    assert_eq!(fs::read(taken).unwrap(), b"Keep");
    docs.conversion_publish(id, output.to_str().unwrap())
        .unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
    assert_eq!(fs::read(output).unwrap(), reviewed);
    assert_eq!(
        fs::read_to_string(root.path().join("source.srt")).unwrap(),
        original
    );
    assert_eq!(serde_json::to_value(snapshot(&docs)).unwrap(), before);
    assert!(recovery_image(&docs) == recovery);
    assert_eq!(action(&docs, Action::Undo).cues[0].text, cue.text);
    docs.shutdown_quality().unwrap();
}
fn recovery_image(docs: &Documents) -> (CheckpointKey, Vec<u8>, String, bool) {
    let store = docs.0.lock().unwrap();
    let loaded = store.loaded.as_ref().unwrap();
    (
        store.checkpoint_key(),
        loaded.saved_bytes.clone(),
        loaded.source().serialize(loaded.editor.document()).unwrap(),
        loaded.recovered,
    )
}
fn blocked_publication(
    docs: &Documents,
    id: u64,
    path: &Path,
) -> (mpsc::Receiver<()>, mpsc::Sender<()>) {
    let (reached, wait) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    docs.publish_conversion(id, path.to_str().unwrap(), move || {
        reached.send(()).unwrap();
        resume
            .recv_timeout(Duration::from_secs(10))
            .map_err(|e| e.to_string())
    })
    .unwrap();
    (wait, release)
}

#[test]
fn newly_attached_translation_reference_is_protected_at_final_export_commit() {
    let (root, docs, original) = fixture("srt");
    let id = start(&docs, ConversionFormat::Ass);
    ready(&docs, id);
    let output = root.path().join("later-reference.ass");
    let (wait, release) = blocked_publication(&docs, id, &output);
    wait.recv_timeout(Duration::from_secs(10)).unwrap();
    fs::write(&output, crate::document::ass_tests::ASS).unwrap();
    let request = |value| {
        serde_json::to_value(
            docs.translation_action(serde_json::from_value(value).unwrap())
                .unwrap(),
        )
        .unwrap()
    };
    let current = request(serde_json::json!({"kind":"status"}));
    let load =
        request(serde_json::json!({"kind":"load","key":current["key"],"path":output,"copy":false}));
    let reference_id = load["job"]["id"].as_u64().unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let view = request(serde_json::json!({"kind":"view","id":reference_id}));
        if view["job"]["phase"] == "ready" {
            break;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(1));
    }
    request(serde_json::json!({"kind":"accept","id":reference_id,"discard":false}));
    // Delete the reference after capture. The destination is absent again, but
    // its accepted provenance must still block the already-prepared conversion.
    fs::remove_file(&output).unwrap();
    release.send(()).unwrap();
    let failed = ready(&docs, id);
    assert!(matches!(failed.phase, ConversionPhase::Failed));
    assert_eq!(failed.export_failure, Some(ExportFailure::Protected));
    assert!(failed.error.unwrap().contains("preserve the original"));
    assert!(!output.exists());
    assert_eq!(
        fs::read_to_string(root.path().join("source.srt")).unwrap(),
        original
    );
    assert!(!snapshot(&docs).dirty);
    docs.shutdown_quality().unwrap();
}

#[test]
fn reviewed_export_uses_exact_bytes_and_preserves_dirty_history_path_and_recovery() {
    for extension in ["srt", "ass", "ssa"] {
        let (root, docs, original) = fixture(extension);
        let first = &snapshot(&docs).cues[0];
        action(
            &docs,
            Action::Edit {
                cue_id: first.id,
                start_ms: first.start_ms,
                end_ms: first.end_ms,
                text: "accepted change".into(),
            },
        );
        action(
            &docs,
            Action::Edit {
                cue_id: first.id,
                start_ms: first.start_ms,
                end_ms: first.end_ms,
                text: "second change".into(),
            },
        );
        // Retain dirty accepted state and a redo branch while exporting.
        action(&docs, Action::Undo);
        let before = serde_json::to_value(snapshot(&docs)).unwrap();
        let recovery = recovery_image(&docs);
        for target in [
            ConversionFormat::Srt,
            ConversionFormat::Ass,
            ConversionFormat::Ssa,
        ] {
            if target.extension() == extension {
                continue;
            }
            let id = start(&docs, target);
            assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
            let bytes = expected(&docs, id);
            let path = root
                .path()
                .join(format!("converted.{}", target.extension()));
            docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
            let view = ready(&docs, id);
            assert_eq!(view.phase, ConversionPhase::Published, "{:?}", view.error);
            assert_eq!(fs::read_to_string(&path).unwrap(), bytes);
            let reopened = vsf_application::subtitle_file::parse_document(
                bytes.as_bytes(),
                Some(target.extension()),
            )
            .unwrap();
            assert_eq!(reopened.document.cues().len(), snapshot(&docs).cues.len());
            assert!(
                docs.conversion_publish(id, root.path().join("again.ass").to_str().unwrap())
                    .is_err()
            );
            docs.conversion_cancel(id).unwrap();
            assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
            assert_eq!(serde_json::to_value(snapshot(&docs)).unwrap(), before);
        }
        assert_eq!(
            fs::read_to_string(root.path().join(format!("source.{extension}"))).unwrap(),
            original
        );
        assert!(recovery == recovery_image(&docs));
        let record = crate::recovery_store::Record::new_document(
            subtitle_formats::Format::from_extension(extension).unwrap(),
            recovery
                .0
                .path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            String::from_utf8(recovery.1).unwrap(),
            recovery.2.clone(),
            recovery.0.generation,
            recovery.0.revision,
        )
        .unwrap();
        let recovery_root = root.path().join("recovery");
        let session = crate::recovery_store::Session::create(&recovery_root).unwrap();
        session.prepare(&record).unwrap().commit().unwrap();
        drop(session);
        let entries = crate::recovery_store::list(&recovery_root).unwrap();
        assert_eq!(
            crate::recovery_store::recover(&recovery_root, &entries[0].id)
                .unwrap()
                .record
                .accepted_srt,
            recovery.2
        );
        assert!(action(&docs, Action::Redo).dirty);
    }
}

#[test]
fn failures_preserve_review_for_retry_and_competing_outputs_are_never_replaced() {
    let (root, docs, original) = fixture("srt");
    let id = start(&docs, ConversionFormat::Ass);
    ready(&docs, id);
    let bytes = expected(&docs, id);
    for (path, code) in [
        (
            root.path().join("missing/out.ass"),
            ExportFailure::Directory,
        ),
        (root.path().join("bad.ssa"), ExportFailure::Extension),
        (root.path().join("source.srt"), ExportFailure::Destination),
    ] {
        docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
        let view = ready(&docs, id);
        assert_eq!(view.phase, ConversionPhase::Failed);
        assert_eq!(view.export_failure, Some(code));
        assert!(view.report.is_some() && view.error.is_some());
        assert_eq!(expected(&docs, id), bytes);
    }
    let path = root.path().join("competitor.ass");
    let (wait, release) = blocked_publication(&docs, id, &path);
    wait.recv_timeout(Duration::from_secs(5)).unwrap();
    assert_eq!(
        docs.conversion_view(id).unwrap().phase,
        ConversionPhase::Publishing
    );
    assert!(docs.conversion_publish(id, path.to_str().unwrap()).is_err());
    assert!(
        docs.conversion_start(
            snapshot(&docs).generation,
            snapshot(&docs).revision,
            ConversionOptions {
                target: ConversionFormat::Ssa,
                precision: ConversionPrecision::Exact
            },
            None
        )
        .is_err()
    );
    fs::write(&path, b"competitor").unwrap();
    release.send(()).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Failed);
    assert_eq!(fs::read(&path).unwrap(), b"competitor");
    let retry = root.path().join("retry.ass");
    docs.conversion_publish(id, retry.to_str().unwrap())
        .unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
    assert_eq!(fs::read_to_string(retry).unwrap(), bytes);
    assert_eq!(
        fs::read_to_string(root.path().join("source.srt")).unwrap(),
        original
    );
}

#[test]
fn cancellation_document_policy_path_changes_and_shutdown_prevent_late_publication() {
    for change in ["cancel", "edit", "policy", "path", "close", "shutdown"] {
        let (root, docs, original) = fixture("srt");
        let id = start(&docs, ConversionFormat::Ass);
        ready(&docs, id);
        let path = root.path().join("late.ass");
        let (wait, release) = blocked_publication(&docs, id, &path);
        wait.recv_timeout(Duration::from_secs(5)).unwrap();
        let mut shutdown = None;
        match change {
            "cancel" => docs.conversion_cancel(id).unwrap(),
            "edit" => {
                let first = &snapshot(&docs).cues[0];
                action(
                    &docs,
                    Action::Edit {
                        cue_id: first.id,
                        start_ms: first.start_ms,
                        end_ms: first.end_ms,
                        text: "new text".into(),
                    },
                );
            }
            "policy" => {
                let context = docs.quality_context().unwrap();
                let mut timing = context.timing;
                timing.cue_gap_ms = 190;
                docs.apply_quality_defaults(
                    context.epoch,
                    crate::quality_profile::Policy::legacy(timing, "conversion-test").unwrap(),
                    || Ok(()),
                )
                .unwrap();
            }
            "path" => {
                action(
                    &docs,
                    Action::Save {
                        path: Some(root.path().join("copy.srt").to_string_lossy().into_owned()),
                    },
                );
            }
            "close" => {
                action(&docs, Action::Close { discard: true });
            }
            _ => {
                let clone = docs.clone();
                shutdown = Some(std::thread::spawn(move || clone.shutdown_texts().unwrap()));
                let deadline = Instant::now() + Duration::from_secs(5);
                while !docs.0.lock().unwrap().texts.closed {
                    assert!(Instant::now() < deadline);
                    std::thread::yield_now();
                }
            }
        }
        if change != "shutdown" {
            let held = docs.conversion_view(id).unwrap();
            assert!(matches!(
                held.phase,
                ConversionPhase::Stale | ConversionPhase::Cancelling
            ));
            assert!(
                docs.0
                    .lock()
                    .unwrap()
                    .texts
                    .job
                    .as_ref()
                    .unwrap()
                    .worker
                    .is_some()
            );
        }
        release.send(()).unwrap();
        if let Some(handle) = shutdown {
            handle.join().unwrap();
        } else {
            let view = ready(&docs, id);
            assert!(matches!(
                view.phase,
                ConversionPhase::Cancelled | ConversionPhase::Stale | ConversionPhase::Failed
            ));
        }
        assert!(!path.exists(), "{change}");
        assert_eq!(
            fs::read_to_string(root.path().join("source.srt")).unwrap(),
            original
        );
        assert!(
            !fs::read_dir(root.path()).unwrap().any(|entry| {
                entry
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".tmp")
            }),
            "Temporary remained after {change} worker completion"
        );
    }
}

#[test]
fn blocked_and_wrong_family_reviews_cannot_publish_or_cancel_other_work() {
    let (root, docs, _) = fixture("srt");
    let first = &snapshot(&docs).cues[0];
    action(
        &docs,
        Action::Edit {
            cue_id: first.id,
            start_ms: 1001,
            end_ms: 2000,
            text: first.text.clone(),
        },
    );
    let id = start(&docs, ConversionFormat::Ass);
    assert!(ready(&docs, id).report.unwrap().blocked());
    assert!(
        docs.conversion_publish(id, root.path().join("blocked.ass").to_str().unwrap())
            .is_err()
    );
    assert!(docs.font_view(id).is_err());
    docs.font_cancel(id).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
    docs.conversion_cancel(id).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Cancelled);
    let (root2, other, _) = fixture("ass");
    let snap = snapshot(&other);
    let font = other
        .font_start(
            snap.generation,
            snap.revision,
            crate::font_review::FontOperation::Inspect,
        )
        .unwrap();
    assert!(other.conversion_view(font).is_err());
    other.conversion_cancel(font).unwrap();
    assert!(
        other
            .conversion_publish(font, root2.path().join("wrong.srt").to_str().unwrap())
            .is_err()
    );
    other.shutdown_texts().unwrap();
}

#[test]
fn dropping_the_last_document_owner_cancels_and_reaps_an_export() {
    let (root, docs, _) = fixture("srt");
    let id = start(&docs, ConversionFormat::Ass);
    ready(&docs, id);
    let token = docs
        .0
        .lock()
        .unwrap()
        .texts
        .job
        .as_ref()
        .unwrap()
        .cancel
        .clone();
    let weak = Arc::downgrade(&docs.0);
    let path = root.path().join("abandoned.ass");
    let (wait, release) = blocked_publication(&docs, id, &path);
    wait.recv_timeout(Duration::from_secs(5)).unwrap();
    let dropped = std::thread::spawn(move || drop(docs));
    let deadline = Instant::now() + Duration::from_secs(5);
    while !token.load(Ordering::Relaxed) {
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    release.send(()).unwrap();
    dropped.join().unwrap();
    assert!(weak.upgrade().is_none());
    assert!(!path.exists());
}

#[test]
fn source_disk_changes_never_replace_captured_output_and_writer_leases_allow_retry() {
    let (root, docs, _) = fixture("srt");
    let id = start(&docs, ConversionFormat::Ass);
    ready(&docs, id);
    let bytes = expected(&docs, id);
    fs::write(root.path().join("source.srt"), b"external change").unwrap();
    let path = root.path().join("leased.ass");
    let lease = vsf_application::save_lease::acquire(&path).unwrap();
    docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
    let view = ready(&docs, id);
    assert_eq!(view.phase, ConversionPhase::Failed);
    assert_eq!(view.export_failure, Some(ExportFailure::Busy));
    assert!(view.error.unwrap().contains("another instance"));
    assert!(!path.exists());
    drop(lease);
    docs.conversion_publish(id, path.to_str().unwrap()).unwrap();
    assert_eq!(ready(&docs, id).phase, ConversionPhase::Published);
    assert_eq!(fs::read_to_string(path).unwrap(), bytes);
    assert_eq!(
        fs::read(root.path().join("source.srt")).unwrap(),
        b"external change"
    );

    // Recovery provenance can name an absent original independently of the
    // accepted format. Protect that path without relying on extension mismatch.
    let original = root.path().join("deleted.ass");
    docs.0.lock().unwrap().loaded.as_mut().unwrap().path = Some(original.clone());
    let id = start(&docs, ConversionFormat::Ass);
    ready(&docs, id);
    docs.conversion_publish(id, original.to_str().unwrap())
        .unwrap();
    let view = ready(&docs, id);
    assert_eq!(view.phase, ConversionPhase::Failed);
    assert_eq!(view.export_failure, Some(ExportFailure::Protected));
    assert!(view.error.unwrap().contains("preserve the original"));
    assert!(!original.exists());
}

pub(crate) fn ipc_samples() -> Vec<(&'static str, &'static str, serde_json::Value)> {
    let (_root, docs, _) = fixture("srt");
    let id = start(&docs, ConversionFormat::Ass);
    let reviewing = serde_json::to_value(ready(&docs, id)).unwrap();
    let first = &snapshot(&docs).cues[0];
    action(
        &docs,
        Action::Edit {
            cue_id: first.id,
            start_ms: 1001,
            end_ms: 2000,
            text: first.text.clone(),
        },
    );
    let id = start(&docs, ConversionFormat::Ssa);
    let blocked = serde_json::to_value(ready(&docs, id)).unwrap();
    action(
        &docs,
        Action::Edit {
            cue_id: first.id,
            start_ms: 1000,
            end_ms: 2000,
            text: "Café".into(),
        },
    );
    let mut samples = vec![];
    for (name, limit) in [("stlPassed", 37), ("stlFailed", 2)] {
        let before = snapshot(&docs);
        let id = docs
            .conversion_start(
                before.generation,
                before.revision,
                ConversionOptions {
                    target: ConversionFormat::Stl25,
                    precision: ConversionPrecision::Exact,
                },
                Some(crate::conversion_review::StlRequest {
                    settings: Default::default(),
                    profile:
                        serde_json::json!({"schema_version":1,"fps":25,"max_characters":limit})
                            .to_string(),
                    last_picture: String::new(),
                    normalize_open_attributes: false,
                }),
            )
            .unwrap();
        assert_eq!(ready(&docs, id).phase, ConversionPhase::Reviewing);
        let proof = docs.stl_proof(id).unwrap();
        assert_eq!(proof.passed, limit == 37);
        samples.push((name, "StlProof", serde_json::to_value(proof).unwrap()));
    }
    samples.extend([
        ("conversionReview", "ConversionReview", reviewing),
        ("conversionBlocked", "ConversionReview", blocked),
    ]);
    samples
}
