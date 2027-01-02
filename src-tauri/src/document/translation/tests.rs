use super::*;
use crate::document::Action as DocumentAction;
use std::sync::mpsc;
const SRT: &str = "1\n00:00:01,000 --> 00:00:03,000\n{\\an8}<i>Été 世界</i>\n\n";

fn key(docs: &Documents) -> Key {
    docs.translation_action(Action::Status).unwrap().key
}
fn snapshot(docs: &Documents) -> Snapshot {
    docs.apply(DocumentAction::Status, 0, 0).unwrap()
}
fn doc_action(docs: &Documents, action: DocumentAction) -> Snapshot {
    let before = snapshot(docs);
    docs.apply(action, before.generation, before.revision)
        .unwrap()
}
fn fixture() -> (tempfile::TempDir, Documents, PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let target = root.path().join("target.srt");
    fs::write(&target, SRT).unwrap();
    let reference = root.path().join("reference.srt");
    fs::write(&reference, SRT).unwrap();
    let docs = Documents::default();
    doc_action(
        &docs,
        DocumentAction::Open {
            path: target.to_string_lossy().into(),
            discard: false,
        },
    );
    (root, docs, reference)
}
fn ready(docs: &Documents, id: u64) -> Reply {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let reply = docs
            .translation_action(Action::View {
                id: id.try_into().unwrap(),
            })
            .unwrap();
        if docs
            .0
            .lock()
            .unwrap()
            .translation
            .job
            .as_ref()
            .unwrap()
            .worker
            .is_none()
        {
            return reply;
        }
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(1));
    }
}
fn load(docs: &Documents, path: &Path, copy: bool) -> u64 {
    let reply = docs
        .translation_action(Action::Load {
            key: key(docs),
            path: path.to_string_lossy().into(),
            copy,
        })
        .unwrap();
    let id = reply.job.unwrap().id.get();
    assert!(matches!(ready(docs, id).job.unwrap().phase, Phase::Ready));
    id
}
fn attach(docs: &Documents, path: &Path) {
    let id = load(docs, path, false);
    docs.accept_load(id, false).unwrap();
}
fn text(docs: &Documents, text: &str) {
    let cue = &snapshot(docs).cues[0];
    doc_action(
        docs,
        DocumentAction::Edit {
            cue_id: cue.id,
            start_ms: cue.start_ms,
            end_ms: cue.end_ms,
            text: text.into(),
        },
    );
}

fn languages(source: Option<&str>, target: Option<&str>) -> engine::TranslationLanguages {
    engine::TranslationLanguages {
        source: source.map(|tag| tag.parse().unwrap()),
        target: target.map(|tag| tag.parse().unwrap()),
    }
}

#[test]
fn explicit_direction_invalidates_captures_but_preserves_history_and_target_language() {
    let (root, docs, reference) = fixture();
    let set = |key, source, target| {
        docs.translation_action(Action::SetLanguages {
            key,
            languages: languages(source, target),
        })
    };
    let pair = languages(Some("en-US"), Some("fr-CA"));
    let target = languages(None, Some("fr-CA"));
    let current = || snapshot(&docs).translation.unwrap().languages;
    let initial = key(&docs);
    assert!(set(initial, Some("en"), None).is_err());
    assert_eq!(key(&docs), initial);
    let accepted = set(initial, None, Some("FR-ca")).unwrap();
    assert_eq!(current(), target);
    assert!(accepted.context.unwrap().dirty);
    assert_eq!(
        set(accepted.key, None, Some("fr-CA")).unwrap().key,
        accepted.key
    );
    assert!(set(initial, None, None).is_err());
    let project = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .translation
        .project_description(root.path())
        .unwrap()
        .unwrap();
    let reopened = project
        .load(root.path(), &ReferenceOverride::default())
        .map_err(|e| e.message)
        .unwrap();
    assert_eq!(reopened.languages, target);
    assert!(!reopened.is_empty() && !reopened.dirty);

    attach(&docs, &reference);
    assert_eq!(current(), target);
    text(&docs, "Accepted translation");
    let before = doc_action(&docs, DocumentAction::Undo);
    let pending = load(&docs, &reference, false);
    let previous = key(&docs);
    let result = set(previous, Some("en-US"), Some("fr-CA")).unwrap();
    assert_eq!(result.key.epoch.get(), previous.epoch.get() + 1);
    assert!(matches!(result.job.unwrap().phase, Phase::Stale));
    assert!(docs.accept_load(pending, false).is_err());
    let after = snapshot(&docs);
    assert_eq!(after.revision, before.revision);
    assert!(after.can_redo && !after.dirty);
    assert_eq!(current(), pair);
    doc_action(&docs, DocumentAction::Redo);
    assert!(set(result.key, None, None).is_err());
    assert_eq!(current(), pair);
    docs.translation_action(Action::SetOffset {
        key: key(&docs),
        offset_ms: 125.try_into().unwrap(),
    })
    .unwrap();
    assert_eq!(current(), pair);
    let other = root.path().join("other.srt");
    fs::copy(&reference, &other).unwrap();
    attach(&docs, &other);
    assert_eq!(current(), target);
    set(key(&docs), Some("fr-CA"), Some("en-US")).unwrap();
    assert_eq!(current(), languages(Some("fr-CA"), Some("en-US")));
    docs.translation_action(Action::Detach { key: key(&docs) })
        .unwrap();
    assert_eq!(current(), languages(None, Some("en-US")));
    set(key(&docs), None, None).unwrap();
    assert!(current().is_empty());
    assert!(
        docs.0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .translation
            .project_description(root.path())
            .unwrap()
            .is_none()
    );
    set(key(&docs), None, Some("fr")).unwrap();
    let id = load(&docs, &reference, true);
    docs.accept_load(id, true).unwrap();
    assert!(current().is_empty());
    assert_eq!(fs::read_to_string(&reference).unwrap(), SRT);
    docs.shutdown_quality().unwrap();
}

#[test]
fn attach_offset_query_and_detach_preserve_target_history_and_reference_bytes() {
    let (_root, docs, reference) = fixture();
    text(&docs, "Translated");
    doc_action(&docs, DocumentAction::Undo);
    let before = snapshot(&docs);
    attach(&docs, &reference);
    let attached = snapshot(&docs);
    assert_eq!(
        (
            attached.revision,
            attached.can_undo,
            attached.can_redo,
            attached.dirty
        ),
        (
            before.revision,
            before.can_undo,
            before.can_redo,
            before.dirty
        )
    );
    assert!(attached.translation.unwrap().dirty);
    let old_key = key(&docs);
    docs.translation_action(Action::SetOffset {
        key: old_key,
        offset_ms: (-1500).try_into().unwrap(),
    })
    .unwrap();
    assert!(
        docs.translation_action(Action::Detach { key: old_key })
            .is_err()
    );
    let reply = docs
        .translation_action(Action::Query {
            key: key(&docs),
            target_cue_id: Some(1.try_into().unwrap()),
            offset: 0,
            limit: 200,
            selected: Some(0),
        })
        .unwrap();
    let page = ready(&docs, reply.job.unwrap().id.get())
        .job
        .unwrap()
        .page
        .unwrap();
    assert_eq!(page.total, 1);
    assert_eq!(page.rows[0].start_ms.get(), -500);
    assert_eq!(page.rows[0].overlap_ms.unwrap().get(), 500);
    assert_eq!(page.selected.unwrap().reading.as_deref(), Some("Été 世界"));
    docs.translation_action(Action::Detach { key: key(&docs) })
        .unwrap();
    assert!(snapshot(&docs).translation.unwrap().reference.is_none());
    assert!(
        docs.apply(
            DocumentAction::Close { discard: false },
            before.generation,
            before.revision
        )
        .is_err()
    );
    assert_eq!(
        doc_action(&docs, DocumentAction::Redo).cues[0].text,
        "Translated"
    );
    assert_eq!(fs::read_to_string(reference).unwrap(), SRT);
    docs.shutdown_quality().unwrap();
}

#[test]
fn all_formats_copy_into_independent_target_and_protect_original_after_detach_and_undo() {
    for (extension, original) in [
        ("srt", SRT),
        ("ass", crate::document::ass_tests::ASS),
        ("ssa", crate::document::ass_tests::SSA),
        (
            "vtt",
            include_str!("../../../../tests/fixtures/subtitles/styles.vtt"),
        ),
    ] {
        let root = tempfile::tempdir().unwrap();
        let reference = root.path().join(format!("reference.{extension}"));
        fs::write(&reference, original).unwrap();
        let docs = Documents::default();
        let id = load(&docs, &reference, true);
        let accepted = docs.accept_load(id, false).unwrap();
        assert!(matches!(accepted.job.unwrap().phase, Phase::Accepted));
        let target = accepted.document.unwrap();
        assert!(target.dirty && target.requires_save_as && target.path.is_none());
        text(&docs, "Translated");
        doc_action(&docs, DocumentAction::Undo);
        docs.translation_action(Action::Detach { key: key(&docs) })
            .unwrap();
        let before = snapshot(&docs);
        assert!(
            docs.apply(
                DocumentAction::Save {
                    path: Some(reference.to_string_lossy().into())
                },
                before.generation,
                before.revision
            )
            .is_err()
        );
        let output = root.path().join(format!("target.{extension}"));
        doc_action(
            &docs,
            DocumentAction::Save {
                path: Some(output.to_string_lossy().into()),
            },
        );
        assert_eq!(fs::read(&output).unwrap(), original.as_bytes());
        assert_eq!(fs::read(&reference).unwrap(), original.as_bytes());
        // Copy provenance remains after a successful Save As and detachment.
        let before = snapshot(&docs);
        assert!(
            docs.apply(
                DocumentAction::Save {
                    path: Some(reference.to_string_lossy().into())
                },
                before.generation,
                before.revision
            )
            .is_err()
        );
        doc_action(&docs, DocumentAction::Redo);
        assert_eq!(snapshot(&docs).cues[0].text, "Translated");
        docs.shutdown_quality().unwrap();
    }
}

#[test]
fn failed_and_stale_loads_preserve_current_target_context_and_originals() {
    let (root, docs, reference) = fixture();
    attach(&docs, &reference);
    let before = serde_json::to_value(snapshot(&docs)).unwrap();
    let bad = root.path().join("bad.srt");
    fs::write(&bad, [0xff]).unwrap();
    let start = docs
        .translation_action(Action::Load {
            key: key(&docs),
            path: bad.to_string_lossy().into(),
            copy: true,
        })
        .unwrap();
    let id = start.job.unwrap().id.get();
    assert!(matches!(ready(&docs, id).job.unwrap().phase, Phase::Failed));
    assert!(docs.accept_load(id, true).is_err());
    assert_eq!(serde_json::to_value(snapshot(&docs)).unwrap(), before);
    let id = load(&docs, &reference, false);
    fs::write(&reference, SRT.replace("Été", "Changed")).unwrap();
    assert!(docs.accept_load(id, false).is_err());
    assert_eq!(serde_json::to_value(snapshot(&docs)).unwrap(), before);
    fs::write(&reference, SRT).unwrap();
    let id = load(&docs, &reference, true);
    assert!(docs.accept_load(id, false).is_err()); // context discard required
    text(&docs, "New accepted edit");
    assert!(docs.accept_load(id, true).is_err());
    assert_eq!(snapshot(&docs).cues[0].text, "New accepted edit");
    assert!(matches!(ready(&docs, id).job.unwrap().phase, Phase::Stale));
    docs.shutdown_quality().unwrap();
}

#[test]
fn acceptance_rechecks_target_and_cancellation_after_off_lock_preparation() {
    for cancel in [false, true] {
        let (_root, docs, reference) = fixture();
        let id = load(&docs, &reference, true);
        let copy = docs.clone();
        let (reached, wait) = mpsc::channel();
        let (release, resume) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            copy.accept_load_with(id, true, || {
                reached.send(()).unwrap();
                resume.recv_timeout(Duration::from_secs(10)).unwrap();
                Ok(())
            })
        });
        wait.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(docs.accept_load(id, true).is_err());
        assert!(
            docs.translation_action(Action::Load {
                key: key(&docs),
                path: reference.to_string_lossy().into(),
                copy: false
            })
            .is_err()
        );
        if cancel {
            docs.translation_action(Action::Cancel {
                id: id.try_into().unwrap(),
            })
            .unwrap();
        } else {
            text(&docs, "New edit during acceptance");
        }
        release.send(()).unwrap();
        assert!(worker.join().unwrap().is_err());
        let current = snapshot(&docs);
        assert_eq!(current.generation, 1);
        assert!(current.translation.is_none());
        assert_eq!(
            current.cues[0].text,
            if cancel {
                "{\\an8}<i>Été 世界</i>"
            } else {
                "New edit during acceptance"
            }
        );
        docs.shutdown_quality().unwrap();
    }
}

#[test]
fn one_worker_admission_cancellation_and_shutdown_drain_without_document_lock() {
    let (_root, docs, reference) = fixture();
    let (reached, wait) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    {
        let mut store = docs.0.lock().unwrap();
        let key = store.translation_key().unwrap();
        store
            .translation
            .launch(key, false, move |cancel| {
                reached.send(()).unwrap();
                resume.recv_timeout(Duration::from_secs(10)).unwrap();
                checkpoint(&cancel, Instant::now())?;
                Err("should have cancelled".into())
            })
            .unwrap();
    }
    wait.recv_timeout(Duration::from_secs(10)).unwrap();
    assert!(
        docs.translation_action(Action::Load {
            key: key(&docs),
            path: reference.to_string_lossy().into(),
            copy: false
        })
        .is_err()
    );
    let cloned = docs.clone();
    let worker = std::thread::spawn(move || cloned.shutdown_quality());
    let deadline = Instant::now() + Duration::from_secs(10);
    while !docs.0.lock().unwrap().translation.closed {
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    // Shutdown is joining the worker, but the accepted document remains readable.
    assert_eq!(snapshot(&docs).cues.len(), 1);
    release.send(()).unwrap();
    worker.join().unwrap().unwrap();
    assert!(
        docs.translation_action(Action::Load {
            key: key(&docs),
            path: reference.to_string_lossy().into(),
            copy: true
        })
        .is_err()
    );
}

#[test]
fn shutdown_also_waits_for_acceptance_io_without_holding_the_document_lock() {
    let (_root, docs, reference) = fixture();
    let id = load(&docs, &reference, true);
    let accepting = docs.clone();
    let (reached, wait) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    let accept = std::thread::spawn(move || {
        accepting.accept_load_with(id, true, || {
            reached.send(()).unwrap();
            resume.recv_timeout(Duration::from_secs(10)).unwrap();
            Ok(())
        })
    });
    wait.recv_timeout(Duration::from_secs(10)).unwrap();
    let closing = docs.clone();
    let (finished, observed) = mpsc::channel();
    let close = std::thread::spawn(move || {
        let result = closing.shutdown_quality();
        finished.send(()).unwrap();
        result
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    while !docs.0.lock().unwrap().translation.closed {
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    assert_eq!(snapshot(&docs).generation, 1);
    assert!(matches!(
        observed.try_recv(),
        Err(mpsc::TryRecvError::Empty)
    ));
    release.send(()).unwrap();
    assert!(accept.join().unwrap().is_err());
    close.join().unwrap().unwrap();
    observed.recv_timeout(Duration::from_secs(1)).unwrap();
    assert!(snapshot(&docs).translation.is_none());
}

#[test]
fn mixed_formats_bounded_previews_invalid_pages_and_deadlines_are_explicit() {
    let (root, docs, _) = fixture();
    let original = format!(
        "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Alice><b>{}</b></v>\n",
        "世".repeat(30_000)
    );
    let reference = root.path().join("long.vtt");
    fs::write(&reference, &original).unwrap();
    attach(&docs, &reference);
    for limit in [0, 201] {
        assert!(
            docs.translation_action(Action::Query {
                key: key(&docs),
                target_cue_id: None,
                offset: 0,
                limit,
                selected: None
            })
            .is_err()
        );
    }
    let start = docs
        .translation_action(Action::Query {
            key: key(&docs),
            target_cue_id: None,
            offset: 0,
            limit: 1,
            selected: Some(0),
        })
        .unwrap();
    let page = ready(&docs, start.job.unwrap().id.get())
        .job
        .unwrap()
        .page
        .unwrap();
    assert!(page.rows[0].truncated && page.rows[0].raw.len() <= 1024);
    assert!(matches!(
        page.rows[0].warning,
        Some(ReadingWarning::TooLong(64))
    ));
    let selected = page.selected.unwrap();
    assert!(selected.truncated && selected.raw.len() <= 65_536);
    assert_eq!(fs::read_to_string(&reference).unwrap(), original);
    assert!(
        docs.translation_action(Action::SetOffset {
            key: key(&docs),
            offset_ms: (Milliseconds::MAX as i64 + 1).try_into().unwrap()
        })
        .is_err()
    );
    assert!(
        checkpoint(
            &AtomicBool::new(false),
            Instant::now() - Duration::from_secs(11)
        )
        .is_err()
    );
    docs.shutdown_quality().unwrap();
}

#[test]
fn reference_save_protection_survives_deleted_names_and_symlink_choices() {
    let (root, docs, reference) = fixture();
    attach(&docs, &reference);
    let before = snapshot(&docs);
    assert!(
        docs.apply(
            DocumentAction::Save {
                path: Some(reference.to_string_lossy().into())
            },
            before.generation,
            before.revision
        )
        .is_err()
    );
    #[cfg(unix)]
    {
        let alias = root.path().join("alias.srt");
        std::os::unix::fs::symlink(&reference, &alias).unwrap();
        assert!(
            docs.apply(
                DocumentAction::Save {
                    path: Some(alias.to_string_lossy().into())
                },
                before.generation,
                before.revision
            )
            .is_err()
        );
        let id = load(&docs, &alias, true);
        fs::remove_file(&alias).unwrap();
        std::os::unix::fs::symlink(root.path().join("target.srt"), &alias).unwrap();
        assert!(docs.accept_load(id, true).is_err());
    }
    fs::remove_file(&reference).unwrap();
    let alternate = root.path().join("REFERENCE.SRT");
    assert!(
        docs.apply(
            DocumentAction::Save {
                path: Some(alternate.to_string_lossy().into())
            },
            before.generation,
            before.revision
        )
        .is_err()
    );
    assert!(!alternate.exists());
    docs.shutdown_quality().unwrap();
}

#[test]
fn recovery_keeps_exact_missing_reference_and_rejects_corrupt_context_before_replacing_checkpoint()
{
    for extension in ["srt", "ass", "ssa", "vtt"] {
        let (root, docs, _) = fixture();
        let original = match extension {
            "ass" => crate::document::ass_tests::ASS,
            "ssa" => crate::document::ass_tests::SSA,
            "vtt" => include_str!("../../../../tests/fixtures/subtitles/styles.vtt"),
            _ => SRT,
        };
        let reference = root.path().join(format!("original.{extension}"));
        fs::write(&reference, original).unwrap();
        let id = load(&docs, &reference, true);
        docs.accept_load(id, true).unwrap();
        let direction = languages(Some("zh-Hant-TW"), Some("fr-CA"));
        docs.translation_action(Action::SetLanguages {
            key: key(&docs),
            languages: direction.clone(),
        })
        .unwrap();
        docs.translation_action(Action::SetOffset {
            key: key(&docs),
            offset_ms: (-1500).try_into().unwrap(),
        })
        .unwrap();
        let context = docs
            .0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .translation
            .clone();
        let mut record = crate::recovery_store::Record::new_document(
            subtitle_formats::Format::from_extension(extension).unwrap(),
            None,
            original.into(),
            original.into(),
            2,
            0,
        )
        .unwrap();
        record.set_translation(context.stored().unwrap());
        let recovery = root.path().join("recovery");
        fs::create_dir(&recovery).unwrap();
        let session = crate::recovery_store::Session::create(&recovery).unwrap();
        session.write(Some(&record)).unwrap();
        for (pointer, value) in [
            (
                "/translation/reference/sha256",
                serde_json::json!("changed"),
            ),
            (
                "/translation/reference/format",
                serde_json::json!("unknown"),
            ),
            (
                "/translation/reference/offset_ms",
                serde_json::json!(i64::MIN),
            ),
            (
                "/translation/reference/origin/path",
                serde_json::json!("relative.srt"),
            ),
            ("/version", serde_json::json!(4)),
        ] {
            let mut invalid = serde_json::to_value(&record).unwrap();
            *invalid.pointer_mut(pointer).unwrap() = value;
            let invalid = serde_json::from_value(invalid).unwrap();
            assert!(session.write(Some(&invalid)).is_err(), "{pointer}");
        }
        drop(session);
        fs::remove_file(&reference).unwrap();
        let entry = crate::recovery_store::list(&recovery).unwrap().remove(0);
        assert!(entry.error.is_none());
        let recovered = Documents::default();
        recovered.0.lock().unwrap().recovery_root = Some(recovery);
        let snapshot = doc_action(
            &recovered,
            DocumentAction::Recover {
                id: entry.id,
                discard: false,
            },
        );
        assert!(snapshot.dirty && snapshot.requires_save_as);
        let stored = recovered
            .0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .translation
            .clone();
        assert_eq!(stored.languages, direction);
        let file = stored.reference.unwrap();
        assert_eq!(file.reference.original_bytes(), original.as_bytes());
        assert_eq!(file.offset.get(), -1500);
        let before = snapshot;
        assert!(
            recovered
                .apply(
                    DocumentAction::Save {
                        path: Some(reference.to_string_lossy().into())
                    },
                    before.generation,
                    before.revision
                )
                .is_err()
        );
        let output = root.path().join(format!("recovered.{extension}"));
        doc_action(
            &recovered,
            DocumentAction::Save {
                path: Some(output.to_string_lossy().into()),
            },
        );
        assert_eq!(fs::read(output).unwrap(), original.as_bytes());
        assert!(!reference.exists());
        docs.shutdown_quality().unwrap();
        recovered.shutdown_quality().unwrap();
    }
}

#[test]
fn context_only_change_invalidates_prepared_recovery_and_failed_save_preserves_it() {
    let (root, docs, reference) = fixture();
    attach(&docs, &reference);
    let session = crate::recovery_store::Session::create(&root.path().join("recovery")).unwrap();
    let (old_key, context) = {
        let store = docs.0.lock().unwrap();
        (
            store.checkpoint_key(),
            store.loaded.as_ref().unwrap().translation.clone(),
        )
    };
    let mut record = crate::recovery_store::Record::new(
        None,
        SRT.into(),
        SRT.into(),
        old_key.generation,
        old_key.revision,
    )
    .unwrap();
    record.set_translation(context.stored().unwrap());
    let prepared = session.prepare(&record).unwrap();
    docs.translation_action(Action::SetOffset {
        key: key(&docs),
        offset_ms: 20.try_into().unwrap(),
    })
    .unwrap();
    assert!(
        !docs
            .0
            .lock()
            .unwrap()
            .publish_checkpoint(&old_key, Some(prepared), &session)
            .unwrap()
    );
    let before = serde_json::to_value(snapshot(&docs)).unwrap();
    let snap = snapshot(&docs);
    assert!(
        docs.apply(
            DocumentAction::Save {
                path: Some(
                    root.path()
                        .join("missing")
                        .join("target.srt")
                        .to_string_lossy()
                        .into()
                )
            },
            snap.generation,
            snap.revision
        )
        .is_err()
    );
    assert_eq!(serde_json::to_value(snapshot(&docs)).unwrap(), before);
    assert!(
        docs.with_project_subtitle(
            snap.path.as_deref().map(Path::new),
            |_, _, context, _, _| -> crate::project::SaveResult<()> {
                assert!(context.project_description(root.path())?.is_some());
                Err("injected project write failure".into())
            }
        )
        .is_err()
    );
    docs.shutdown_quality().unwrap();
}

#[test]
fn background_recovery_captures_context_only_changes_and_normal_quit_clears_it() {
    let (root, docs, reference) = fixture();
    let recovery = root.path().join("recovery");
    docs.start_recovery(recovery.clone()).unwrap();
    attach(&docs, &reference);
    for offset in [0, -1500] {
        if offset != 0 {
            docs.translation_action(Action::SetOffset {
                key: key(&docs),
                offset_ms: offset.try_into().unwrap(),
            })
            .unwrap();
        }
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let captured = fs::read_dir(&recovery)
                .ok()
                .into_iter()
                .flatten()
                .filter_map(|e| e.ok())
                .filter_map(|e| fs::read(e.path().join("snapshot.json")).ok())
                .filter_map(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
                .any(|record| {
                    record["version"] == 5
                        && record["translation"]["reference"]["text"] == SRT
                        && record["translation"]["reference"]["offset_ms"] == offset
                });
            if captured {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "checkpoint did not capture reference-only change"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    let before = snapshot(&docs);
    assert!(!before.dirty && before.translation.unwrap().dirty);
    assert!(
        docs.approve_exit(before.generation, before.revision, false)
            .is_err()
    );
    docs.approve_exit(before.generation, before.revision, true)
        .unwrap();
    assert!(crate::recovery_store::list(&recovery).unwrap().is_empty());
    assert_eq!(fs::read_to_string(reference).unwrap(), SRT);
    docs.shutdown_quality().unwrap();
}

#[test]
fn legacy_reference_uses_matching_confirmation_and_survives_recovery() {
    use vsf_application::encoding::Codec;
    let (dir, docs, reference) = fixture();
    let bytes = Codec::Central
        .encode(&SRT.replace("Été 世界", "Příští vlak"))
        .unwrap();
    let working = dir.path().join("czech.srt");
    fs::write(&reference, &bytes).unwrap();
    fs::write(&working, &bytes).unwrap();
    doc_action(
        &docs,
        DocumentAction::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    doc_action(&docs,serde_json::from_value(serde_json::json!({"kind":"changeEncoding","change":{"kind":"reopen","codec":"windows-1250","backup":null}})).unwrap());
    attach(&docs, &reference);
    let state = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .translation
        .stored()
        .unwrap()
        .unwrap();
    fs::remove_file(reference).unwrap();
    let context = state.restore().unwrap();
    let original = context.reference.unwrap().reference;
    assert_eq!(original.original_bytes(), bytes);
    assert_eq!(original.legacy_codec(), Some(Codec::Central));
    assert!(original.cues()[0].text().contains("Příští vlak"));
    docs.shutdown_quality().unwrap();
}

fn choose_reading(docs: &Documents, id: u64, codec: Codec) -> u64 {
    let reply = docs
        .translation_action(Action::Recode {
            key: key(docs),
            id: id.try_into().unwrap(),
            codec,
        })
        .unwrap();
    let next = reply.job.unwrap().id.get();
    let job = ready(docs, next).job.unwrap();
    assert!(matches!(job.phase, Phase::Ready));
    assert_eq!(job.reference.unwrap().decoding, Decoding::confirmed(codec));
    next
}

#[test]
fn a_changed_encoding_guess_requires_source_reconfirmation() {
    let (dir, docs, path) = fixture();
    let bytes = Codec::Central
        .encode(&SRT.replace("Été 世界", "Příští vlak"))
        .unwrap();
    fs::write(&path, &bytes).unwrap();
    let file = ReferenceFile::load(&path, || Ok(())).unwrap();
    let codec = file.reference.decoding().codec;
    let context = Context {
        languages: languages(Some("cs"), Some("en")),
        reference: Some(file),
        ..Default::default()
    };
    let project = context.project_description(dir.path()).unwrap().unwrap();
    let stored = serde_json::to_value(context.stored().unwrap().unwrap()).unwrap();
    let recovered = serde_json::from_value::<Stored>(stored.clone())
        .unwrap()
        .restore()
        .unwrap();
    assert_eq!(
        recovered.reference.as_ref().unwrap().reference.decoding(),
        context.reference.as_ref().unwrap().reference.decoding()
    );
    assert_eq!(
        serde_json::to_value(recovered.project_description(dir.path()).unwrap()).unwrap(),
        serde_json::to_value(&project).unwrap()
    );
    for invalid in [serde_json::Value::Null, serde_json::json!("ascii")] {
        let mut wrong = stored.clone();
        wrong["reference"]["legacy_evidence"] = invalid;
        assert!(
            serde_json::from_value::<Stored>(wrong)
                .unwrap()
                .restore()
                .is_err()
        );
    }
    let mut json = serde_json::to_value(&project).unwrap();
    assert_eq!(json["reference"]["guessedCodec"], serde_json::json!(codec));
    assert!(json["reference"].get("codec").is_none());
    let reopen = |project: ProjectContext| {
        project
            .load(dir.path(), &ReferenceOverride::default())
            .map_err(|issue| issue.message)
            .unwrap()
    };
    assert_eq!(reopen(project).languages, context.languages);
    json["reference"]["guessedCodec"] = serde_json::json!(if codec == Codec::Western {
        Codec::Central
    } else {
        Codec::Western
    });
    let drifted: ProjectContext = serde_json::from_value(json).unwrap();
    let issue = drifted
        .load(dir.path(), &ReferenceOverride::default())
        .unwrap_err();
    assert_eq!(
        issue.reason,
        crate::project::FileIssueReason::ReferenceChanged
    );
    assert!(issue.can_reload);
    let reload = serde_json::from_value(serde_json::json!({"reload": true})).unwrap();
    let changed = drifted
        .load(dir.path(), &reload)
        .map_err(|issue| issue.message)
        .unwrap();
    assert!(changed.dirty);
    assert_eq!(changed.languages, languages(None, Some("en")));
    // Confirming the very same reading in the encoding dialog retains
    // direction. Loading the same file through Replace still clears it.
    docs.0.lock().unwrap().loaded_mut().unwrap().translation = recovered;
    let options = docs
        .translation_action(Action::Encodings { key: key(&docs) })
        .unwrap()
        .job
        .unwrap()
        .id
        .get();
    ready(&docs, options);
    let confirmed = choose_reading(&docs, options, codec);
    docs.accept_load(confirmed, false).unwrap();
    assert_eq!(
        snapshot(&docs).translation.unwrap().languages,
        context.languages
    );
    let replacement = load(&docs, &path, false);
    let selected = choose_reading(&docs, replacement, codec);
    docs.accept_load(selected, false).unwrap();
    assert_eq!(
        snapshot(&docs).translation.unwrap().languages,
        languages(None, Some("en"))
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
    docs.shutdown_quality().unwrap();
}

#[test]
fn hungarian_reference_confirmation_survives_project_and_offset_and_rejects_late_disk_changes() {
    let (dir, docs, path) = fixture();
    let text: String = (0..400)
        .map(|i| {
            format!(
                "{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},900\nŐrült ősz\n\n",
                i + 1,
                i / 60,
                i % 60,
                i / 60,
                i % 60
            )
        })
        .collect();
    let bytes = Codec::Central.encode(&text).unwrap();
    fs::write(&path, &bytes).unwrap();
    let before = snapshot(&docs);
    let id = load(&docs, &path, false);
    let job = ready(&docs, id).job.unwrap();
    assert!(job.reference.unwrap().decoding.guessed());
    let samples = job.samples.unwrap();
    assert!(
        samples
            .iter()
            .any(|s| s.codec == Codec::Central && s.lines[0] == "Őrült ősz")
    );
    assert!(
        samples
            .iter()
            .any(|s| s.codec == Codec::Western && s.lines[0] == "Õrült õsz")
    );
    assert!(docs.accept_load(id, false).is_err());
    let selected = choose_reading(&docs, id, Codec::Western);
    docs.accept_load(selected, false).unwrap();
    docs.translation_action(Action::SetLanguages {
        key: key(&docs),
        languages: languages(Some("hu"), Some("en")),
    })
    .unwrap();
    docs.translation_action(Action::SetOffset {
        key: key(&docs),
        offset_ms: 425.try_into().unwrap(),
    })
    .unwrap();
    let options = docs
        .translation_action(Action::Encodings { key: key(&docs) })
        .unwrap()
        .job
        .unwrap()
        .id
        .get();
    ready(&docs, options);
    let corrected = choose_reading(&docs, options, Codec::Central);
    docs.accept_load(corrected, false).unwrap();
    assert_eq!(
        snapshot(&docs).translation.unwrap().languages,
        languages(None, Some("en"))
    );
    let after = snapshot(&docs);
    assert_eq!(
        (after.generation, after.revision, after.dirty),
        (before.generation, before.revision, before.dirty)
    );
    assert_eq!(after.cues[0].text, before.cues[0].text);
    let context = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .translation
        .clone();
    let project = context.project_description(dir.path()).unwrap().unwrap();
    let reopened = project
        .load(dir.path(), &ReferenceOverride::default())
        .map_err(|issue| issue.message)
        .unwrap();
    for state in [
        context.stored().unwrap().unwrap().restore().unwrap(),
        reopened,
    ] {
        let file = state.reference.unwrap();
        assert_eq!(file.reference.cues()[399].text(), "Őrült ősz");
        assert_eq!(
            file.reference.decoding(),
            Decoding::confirmed(Codec::Central)
        );
        assert_eq!(file.offset.get(), 425);
        assert_eq!(file.reference.original_bytes(), bytes);
    }
    let copy = load(&docs, &path, true);
    let copy = choose_reading(&docs, copy, Codec::Central);
    fs::write(&path, SRT).unwrap();
    assert!(docs.accept_load(copy, true).is_err());
    assert_eq!(snapshot(&docs).generation, before.generation);
    fs::write(&path, &bytes).unwrap();
    let copy = load(&docs, &path, true);
    let copy = choose_reading(&docs, copy, Codec::Central);
    docs.accept_load(copy, true).unwrap();
    assert_eq!(snapshot(&docs).cues[0].text, "Őrült ősz");
    assert_eq!(fs::read(path).unwrap(), bytes);
    docs.shutdown_quality().unwrap();
}

fn memory_job(docs: &Documents, path: &Path, relocate: bool) -> JobView {
    let reply = docs
        .translation_action(Action::LoadMemory {
            key: key(docs),
            path: path.to_str().unwrap().into(),
            relocate,
        })
        .unwrap();
    ready(docs, reply.job.unwrap().id.get()).job.unwrap()
}

#[test]
fn memory_attachment_relocation_and_detachment_preserve_edits_and_reference() {
    use vsf_application::translation_memory_file::Memory;
    let (root, docs, reference) = fixture();
    let path = root.path().join("épisode.vsftm");
    let moved = root.path().join("moved.vsftm");
    let unrelated = root.path().join("other.vsftm");
    Memory::create(&path, &[], || Ok(())).unwrap();
    Memory::create(&unrelated, &[], || Ok(())).unwrap();
    attach(&docs, &reference);
    let direction = languages(Some("en-GB"), Some("fr-CA"));
    docs.translation_action(Action::SetLanguages {
        key: key(&docs),
        languages: direction.clone(),
    })
    .unwrap();
    text(&docs, "unsaved");
    text(&docs, "later");
    let before = doc_action(&docs, DocumentAction::Undo);
    let initial = key(&docs);
    let job = memory_job(&docs, &path, false);
    assert!(matches!(job.phase, Phase::Ready));
    assert_eq!(key(&docs), initial);
    let accepted = docs.accept_load(job.id.get(), false).unwrap();
    assert!(accepted.document.is_none());
    assert_ne!(accepted.key.epoch, initial.epoch);
    let summary = accepted.context.unwrap();
    assert_eq!(summary.memory_path.as_deref(), path.to_str());
    assert_eq!(summary.languages, direction);
    assert!(summary.reference.is_some() && summary.dirty);
    assert!(
        docs.translation_action(Action::DetachMemory { key: initial })
            .is_err()
    );
    fs::rename(&path, &moved).unwrap();
    let wrong = memory_job(&docs, &unrelated, true);
    assert!(
        wrong
            .error
            .unwrap()
            .contains("Different translation memory")
    );
    assert!(docs.accept_load(wrong.id.get(), false).is_err());
    assert_eq!(key(&docs), accepted.key);
    assert_eq!(
        snapshot(&docs).translation.unwrap().memory_path.as_deref(),
        path.to_str()
    );
    let job = memory_job(&docs, &moved, true);
    docs.accept_load(job.id.get(), false).unwrap();
    let after = snapshot(&docs);
    assert_eq!(
        after.translation.unwrap().memory_path.as_deref(),
        moved.to_str()
    );
    assert_eq!(after.cues[0].text, "unsaved");
    assert_eq!(
        (
            after.generation,
            after.revision,
            after.can_undo,
            after.can_redo,
            after.dirty
        ),
        (
            before.generation,
            before.revision,
            before.can_undo,
            before.can_redo,
            before.dirty
        )
    );
    docs.translation_action(Action::DetachMemory { key: key(&docs) })
        .unwrap();
    let summary = snapshot(&docs).translation.unwrap();
    assert!(summary.memory_path.is_none() && summary.reference.is_some());
    assert_eq!(summary.languages, direction);
    assert_eq!(
        doc_action(&docs, DocumentAction::Redo).cues[0].text,
        "later"
    );
    docs.shutdown_translation().unwrap();
}

#[test]
fn memory_load_rechecks_identity_cancellation_and_stale_target() {
    use vsf_application::translation_memory_file::Memory;
    let (root, docs, _) = fixture();
    let path = root.path().join("series.vsftm");
    Memory::create(&path, &[], || Ok(())).unwrap();
    let initial = key(&docs);
    let id = memory_job(&docs, &path, false).id;
    fs::rename(&path, root.path().join("old")).unwrap();
    Memory::create(&path, &[], || Ok(())).unwrap();
    assert!(
        docs.accept_load(id.get(), false)
            .err()
            .unwrap()
            .contains("Different translation memory")
    );
    let id = memory_job(&docs, &path, false).id;
    docs.translation_action(Action::Cancel { id }).unwrap();
    assert!(docs.accept_load(id.get(), false).is_err());
    assert_eq!(key(&docs), initial);
    let id = memory_job(&docs, &path, false).id;
    assert!(
        docs.accept_load_with(id.get(), false, || {
            text(&docs, "changed during verification");
            Ok(())
        })
        .is_err()
    );
    assert_eq!(key(&docs).epoch, initial.epoch);
    assert!(snapshot(&docs).translation.is_none());
    let job = memory_job(&docs, &path, false);
    fs::write(
        &path,
        r#"{"format":"vsfTranslationMemory","version":2,"future":true}
"#,
    )
    .unwrap();
    assert!(
        docs.accept_load(job.id.get(), false)
            .err()
            .unwrap()
            .contains("Unsupported translation memory version")
    );
    assert_eq!(snapshot(&docs).cues[0].text, "changed during verification");
    docs.shutdown_translation().unwrap();
}

#[test]
fn memory_path_stays_protected_after_disappearance_and_reference_detach() {
    let (root, docs, reference) = fixture();
    let path = root.path().join("memory.srt");
    vsf_application::translation_memory_file::Memory::create(&path, &[], || Ok(())).unwrap();
    attach(&docs, &reference);
    let id = memory_job(&docs, &path, false).id;
    docs.accept_load(id.get(), false).unwrap();
    docs.translation_action(Action::Detach { key: key(&docs) })
        .unwrap();
    fs::remove_file(&path).unwrap();
    text(&docs, "still editable");
    let before = snapshot(&docs);
    assert!(
        docs.apply(
            DocumentAction::Save {
                path: Some(path.to_str().unwrap().into())
            },
            before.generation,
            before.revision
        )
        .is_err()
    );
    assert!(!path.exists());
    assert_eq!(
        snapshot(&docs).translation.unwrap().memory_path.as_deref(),
        path.to_str()
    );
    doc_action(&docs, DocumentAction::Save { path: None });
    assert!(
        fs::read_to_string(root.path().join("target.srt"))
            .unwrap()
            .contains("still editable")
    );
    docs.shutdown_translation().unwrap();
}

#[cfg(unix)]
#[test]
fn memory_protects_both_the_original_and_redirected_symlink_targets() {
    use std::os::unix::fs::symlink;
    let (root, docs, _) = fixture();
    let selected = root.path().join("series.srt");
    let original = root.path().join("first.srt");
    let moved = root.path().join("second.srt");
    vsf_application::translation_memory_file::Memory::create(&original, &[], || Ok(())).unwrap();
    let bytes = fs::read(&original).unwrap();
    symlink(&original, &selected).unwrap();
    let id = memory_job(&docs, &selected, false).id;
    docs.accept_load(id.get(), false).unwrap();
    fs::rename(&original, &moved).unwrap();
    fs::remove_file(&selected).unwrap();
    symlink(&moved, &selected).unwrap();
    text(&docs, "unsaved");
    let before = snapshot(&docs);
    for output in [&original, &selected, &moved] {
        let result = docs.apply(
            DocumentAction::Save {
                path: Some(output.to_str().unwrap().into()),
            },
            before.generation,
            before.revision,
        );
        assert_eq!(
            fs::read(&moved).unwrap(),
            bytes,
            "overwritten via {output:?}"
        );
        assert!(result.is_err());
    }
    assert!(!original.exists());
    assert!(snapshot(&docs).dirty);
    docs.shutdown_translation().unwrap();
}

#[test]
fn memory_selected_through_a_directory_alias_stays_portable_on_save() {
    let (root, docs, _) = fixture();
    let parent = root.path().canonicalize().unwrap();
    let dir = parent.join("season");
    fs::create_dir(&dir).unwrap();
    let file = dir.join("series.vsftm");
    vsf_application::translation_memory_file::Memory::create(&file, &[], || Ok(())).unwrap();
    #[cfg(unix)]
    let selected = {
        let alias = parent.join("alias");
        std::os::unix::fs::symlink(&dir, &alias).unwrap();
        std::os::unix::fs::symlink("series.vsftm", dir.join("chosen.vsftm")).unwrap();
        alias.join("chosen.vsftm")
    };
    #[cfg(not(unix))]
    let selected = root.path().join("season/series.vsftm");
    let id = memory_job(&docs, &selected, false).id;
    docs.accept_load(id.get(), false).unwrap();
    let project = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .translation
        .project_description(&dir)
        .unwrap()
        .unwrap();
    let encoded = serde_json::to_value(&project).unwrap();
    assert_eq!(
        encoded["memory"]["path"],
        selected.file_name().unwrap().to_str().unwrap()
    );
    let moved = parent.join("moved");
    fs::rename(&dir, &moved).unwrap();
    let reopened: ProjectContext = serde_json::from_value(encoded).unwrap();
    let link = reopened
        .load(&moved, &ReferenceOverride::default())
        .ok()
        .unwrap()
        .memory
        .unwrap();
    link.verify(|| Ok(())).unwrap();
    docs.shutdown_translation().unwrap();
}

#[cfg(unix)]
#[test]
fn memory_missing_after_attach_cannot_be_created_by_a_redirected_save_lock() {
    let (root, docs, _) = fixture();
    let path = root.path().join("series.vsftm");
    vsf_application::translation_memory_file::Memory::create(&path, &[], || Ok(())).unwrap();
    let id = memory_job(&docs, &path, false).id;
    docs.accept_load(id.get(), false).unwrap();
    fs::remove_file(&path).unwrap();
    std::os::unix::fs::symlink(&path, root.path().join(".target.srt.vsf-lock")).unwrap();
    text(&docs, "unsaved");
    let before = snapshot(&docs);
    let result = docs.apply(
        DocumentAction::Save { path: None },
        before.generation,
        before.revision,
    );
    assert!(!path.exists());
    assert!(result.is_err());
    assert_eq!(
        fs::read_to_string(root.path().join("target.srt")).unwrap(),
        SRT
    );
    assert!(snapshot(&docs).dirty);
    docs.shutdown_translation().unwrap();
}

#[test]
fn ordinary_save_splits_a_hard_link_without_touching_the_attached_reference() {
    let (root, docs, _) = fixture();
    let working = root.path().join("target.srt");
    let other = root.path().join("linked.srt");
    fs::hard_link(&working, &other).unwrap();
    attach(&docs, &other);
    text(&docs, "target only");
    let saved = doc_action(&docs, DocumentAction::Save { path: None });
    assert!(!saved.dirty);
    assert!(
        fs::read_to_string(&working)
            .unwrap()
            .contains("target only")
    );
    assert_eq!(fs::read_to_string(&other).unwrap(), SRT);
    assert!(saved.translation.unwrap().reference.is_some());
    docs.shutdown_translation().unwrap();
}

#[cfg(unix)]
#[test]
fn save_as_protects_the_missing_destination_of_a_redirected_memory() {
    use std::os::unix::fs::symlink;
    let (root, docs, _) = fixture();
    let original = root.path().join("memory.vsftm");
    vsf_application::translation_memory_file::Memory::create(&original, &[], || Ok(())).unwrap();
    let selected = root.path().join("selected.vsftm");
    symlink(&original, &selected).unwrap();
    let id = memory_job(&docs, &selected, false).id;
    docs.accept_load(id.get(), false).unwrap();
    fs::remove_file(&selected).unwrap();
    symlink("missing.srt", &selected).unwrap();
    let output = root.path().join("missing.srt");
    text(&docs, "still editing");
    let s = snapshot(&docs);
    let result = docs.apply(
        DocumentAction::Save {
            path: Some(output.to_str().unwrap().into()),
        },
        s.generation,
        s.revision,
    );
    assert!(!output.exists());
    assert!(result.is_err());
    assert!(snapshot(&docs).dirty);
    doc_action(&docs, DocumentAction::Save { path: None });
    assert!(!output.exists());
    docs.shutdown_translation().unwrap();
}

fn create_job(docs: &Documents, path: &Path) -> JobView {
    let reply = docs
        .translation_action(Action::CreateMemory {
            key: key(docs),
            path: path.to_str().unwrap().into(),
        })
        .unwrap();
    ready(docs, reply.job.unwrap().id.get()).job.unwrap()
}

#[test]
fn memory_creation_marks_only_the_project_dirty_without_a_reference() {
    let (root, docs, _) = fixture();
    let job = create_job(&docs, &root.path().join("series.vsftm"));
    let before = snapshot(&docs);
    assert!(!before.dirty && before.translation.is_none());
    docs.accept_load(job.id.get(), false).unwrap();
    let after = snapshot(&docs);
    assert!(after.translation.unwrap().dirty);
    assert!(!after.dirty);
    assert_eq!(after.revision, before.revision);
    assert!(!after.can_undo);
    docs.shutdown_quality().unwrap();
}

#[test]
fn memory_creation_requires_acceptance_and_publishes_only_once() {
    use vsf_application::translation_memory_file::Memory;
    let (root, docs, reference) = fixture();
    attach(&docs, &reference);
    let original = snapshot(&docs).cues[0].text.clone();
    text(&docs, "draft");
    let path = root.path().join("Série.vsftm");
    let before = key(&docs);
    let job = create_job(&docs, &path);
    assert!(matches!(job.phase, Phase::Ready));
    assert!(!path.exists());
    assert_eq!(key(&docs), before);
    let reply = docs.accept_load(job.id.get(), false).unwrap();
    let summary = reply.context.unwrap();
    assert_eq!(summary.memory_path.as_deref(), path.to_str());
    assert!(summary.dirty && summary.reference.is_some());
    assert_eq!(before.revision, reply.key.revision);
    assert_ne!(before.epoch, reply.key.epoch);
    assert!(docs.accept_load(job.id.get(), false).is_err());
    let memory = Memory::open(&path, || Ok(())).unwrap();
    assert_eq!(memory.record_count(), 0);
    assert_eq!(
        docs.0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .translation
            .memory
            .as_ref()
            .unwrap()
            .memory_id,
        memory.publication().memory_id
    );
    assert!(matches!(create_job(&docs, &path).phase, Phase::Failed));
    assert!(matches!(
        create_job(&docs, &root.path().join("wrong.srt")).phase,
        Phase::Failed
    ));
    assert!(!root.path().join("wrong.srt").exists());
    assert_eq!(
        doc_action(&docs, DocumentAction::Undo).cues[0].text,
        original
    );
    docs.shutdown_quality().unwrap();
}

#[test]
fn memory_creation_rechecks_cancellation_project_and_destination_at_publication() {
    for case in ["cancel", "edit", "save_as", "collision", "epoch"] {
        let (root, docs, _) = fixture();
        let path = root.path().join("series.vsftm");
        let job = create_job(&docs, &path);
        let mut reached = false;
        let result = docs.accept_load_with(job.id.get(), false, || {
            reached = true;
            assert!(!path.exists());
            match case {
                "cancel" => {
                    docs.translation_action(Action::Cancel { id: job.id })?;
                }
                "edit" => text(&docs, "newer"),
                "save_as" => {
                    let before = key(&docs);
                    doc_action(
                        &docs,
                        DocumentAction::Save {
                            path: Some(root.path().join("other.srt").to_str().unwrap().into()),
                        },
                    );
                    assert_eq!(key(&docs), before);
                }
                "epoch" => {
                    docs.translation_action(Action::SetLanguages {
                        key: key(&docs),
                        languages: languages(None, Some("fr")),
                    })?;
                }
                _ => fs::write(&path, b"other writer").unwrap(),
            }
            Ok(())
        });
        assert!(reached && result.is_err(), "{case}");
        if case == "collision" {
            assert_eq!(fs::read(&path).unwrap(), b"other writer");
        } else {
            assert!(!path.exists(), "{case}");
        }
        assert!(
            snapshot(&docs)
                .translation
                .and_then(|t| t.memory_path)
                .is_none()
        );
        let next = create_job(&docs, &root.path().join("new.vsftm"));
        docs.accept_load(next.id.get(), false).unwrap();
        docs.shutdown_quality().unwrap();
    }
}

#[test]
fn memory_creation_protects_a_missing_attachment() {
    let (root, docs, _) = fixture();
    let path = root.path().join("series.vsftm");
    let job = create_job(&docs, &path);
    docs.accept_load(job.id.get(), false).unwrap();
    fs::remove_file(&path).unwrap();
    let before = key(&docs);
    let second = create_job(&docs, &path);
    assert!(docs.accept_load(second.id.get(), false).is_err());
    assert_eq!(key(&docs), before);
    assert!(!path.exists());
    docs.shutdown_quality().unwrap();
}

#[test]
fn memory_creation_rejects_non_file_spellings() {
    let (root, docs, _) = fixture();
    let path = root.path().join("new.vsftm");
    for suffix in ["/", "/."] {
        let input = format!("{}{suffix}", path.to_str().unwrap());
        assert!(matches!(
            create_job(&docs, Path::new(&input)).phase,
            Phase::Failed
        ));
    }
    assert!(!path.exists());
    docs.shutdown_quality().unwrap();
}

#[cfg(unix)]
#[test]
fn memory_creation_rechecks_the_selected_folder_before_leasing_and_after_admission() {
    use std::os::unix::fs::symlink;
    for late in [false, true] {
        let (root, docs, _) = fixture();
        let old = root.path().join("old.vsftm");
        let job = create_job(&docs, &old);
        docs.accept_load(job.id.get(), false).unwrap();
        let before = key(&docs);
        let first = root.path().join("first");
        let second = root.path().join("second");
        let selected = root.path().join("selected");
        fs::create_dir(&first).unwrap();
        fs::create_dir(&second).unwrap();
        symlink(&first, &selected).unwrap();
        let job = create_job(&docs, &selected.join("new.vsftm"));
        let redirect = || {
            fs::remove_file(&selected).unwrap();
            symlink(&second, &selected).unwrap();
        };
        if !late {
            redirect();
        }
        let mut reached = false;
        assert!(
            docs.accept_load_with(job.id.get(), false, || {
                reached = true;
                redirect();
                Ok(())
            })
            .is_err()
        );
        assert_eq!(late, reached);
        assert!(fs::read_dir(&second).unwrap().next().is_none());
        assert!(!first.join("new.vsftm").exists());
        assert_eq!(key(&docs), before);
        assert_eq!(
            snapshot(&docs).translation.unwrap().memory_path.as_deref(),
            old.to_str()
        );
        docs.shutdown_quality().unwrap();
    }
}
