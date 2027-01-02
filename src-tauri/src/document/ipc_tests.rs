//! Real Serde samples and boundary tests, independent of generated declarations.
use super::*;
use crate::ipc_number::MAX_SAFE_INTEGER;
use serde_json::{Value, json};

pub(crate) fn samples() -> Vec<(&'static str, &'static str, Value)> {
    let actions = json!([
        {"kind":"status"},
        {"kind":"create","afterId":null,"startMs":1000,"endMs":2000,"text":"A\nB"},
        {"kind":"create","startMs":2100,"endMs":3000,"text":"Missing optional ID"},
        {"kind":"edit","cueId":1,"startMs":1100,"endMs":2200,"text":"Edited"},
        {"kind":"editStyled","cueId":1,"startMs":1100,"endMs":2200,"text":"Styled","style":"Default"},
        {"kind":"delete","cueId":1},
        {"kind":"split","cueId":1,"atMs":1500},
        {"kind":"merge","firstId":1,"secondId":2},
        {"kind":"save","path":null},
        {"kind":"save","path":"copy.srt"},
        {"kind":"open","path":"source.srt","discard":false},
        {"kind":"recover","id":"session-example","discard":true},
        {"kind":"close","discard":false},
        {"kind":"undo"},
        {"kind":"redo"}
    ]);
    for value in actions.as_array().unwrap() {
        serde_json::from_value::<Action>(value.clone()).unwrap();
    }
    let mut store = Store::default();
    let empty = serde_json::to_value(store.snapshot()).unwrap();
    let created = store
        .apply(serde_json::from_value(actions[1].clone()).unwrap(), 0, 0)
        .unwrap();
    let recovery = RecoveryStatus {
        entries: vec![
            crate::recovery_store::Entry {
                suggested_name: Some("example.fr.srt".into()),
                video_filename: Some("example.mkv".into()),
                id: "session-example".into(),
                source_path: None,
                captured_ms: Some(MAX_SAFE_INTEGER),
                revision: Some(42),
                error: None,
            },
            crate::recovery_store::Entry {
                suggested_name: None,
                video_filename: None,
                id: "session-corrupt".into(),
                source_path: None,
                captured_ms: None,
                revision: None,
                error: Some(RecoveryFailure::Unreadable {
                    detail: "Corrupt record".into(),
                }),
            },
        ],
        error: None,
    };
    let parsed =
        subtitle_formats::parse(super::ass_tests::ASS, Some(subtitle_formats::Format::Ass))
            .unwrap();
    store.loaded = Some(Loaded {
        decoding: None,
        groups: Default::default(),
        stl: None,
        extracted_from: None,
        editor: Editor::with_properties(parsed.document, parsed.source),
        path: None,
        saved_bytes: super::ass_tests::ASS.as_bytes().to_vec(),
        recovered: true,
        resynced: false,
        translation: translation::Context::default(),
        review: review::Context::default(),
    });
    vec![
        ("documentActions", "DocumentAction[]", actions),
        (
            "documentCommandErrors",
            "DocumentCommandError[]",
            serde_json::to_value([
                CommandError::StaleRevision {
                    message: "Refresh".into(),
                },
                CommandError::DocumentReplaced {
                    message: "Replaced".into(),
                },
                CommandError::rejected("Invalid edit".into()),
                CommandError::refusal(super::Rejection::ClipboardBusy, "Clipboard is busy"),
                CommandError::refusal(
                    super::Rejection::CueTooLarge(17),
                    "Cue 17: cue text exceeds 64 KiB",
                ),
                CommandError::OutcomeUnknown {
                    message: "Worker failed".into(),
                },
            ])
            .unwrap(),
        ),
        ("emptyDocument", "DocumentSnapshot", empty),
        (
            "styledDocument",
            "DocumentSnapshot",
            serde_json::to_value(store.snapshot()).unwrap(),
        ),
        (
            "createdDocument",
            "DocumentSnapshot",
            serde_json::to_value(created).unwrap(),
        ),
        (
            "recovery",
            "RecoveryStatus",
            serde_json::to_value(recovery).unwrap(),
        ),
    ]
}

#[test]
fn input_codecs_reject_lossy_numbers_and_keep_optional_ids_optional() {
    for mut action in samples()[0].2.as_array().unwrap().clone() {
        for field in [
            "cueId", "afterId", "startMs", "endMs", "firstId", "secondId", "atMs",
        ] {
            if action.get(field).is_none() {
                continue;
            }
            let original = action[field].clone();
            for invalid in [json!(MAX_SAFE_INTEGER + 1), json!(-1), json!(1.5)] {
                action[field] = invalid;
                assert!(
                    serde_json::from_value::<Action>(action.clone()).is_err(),
                    "{action}"
                );
            }
            action[field] = json!(MAX_SAFE_INTEGER);
            assert!(serde_json::from_value::<Action>(action.clone()).is_ok());
            action[field] = original;
        }
    }
}

#[test]
fn response_codecs_reject_lossy_ids_times_revisions_and_optional_metadata() {
    let valid = CueView {
        id: MAX_SAFE_INTEGER,
        start_ms: 1,
        end_ms: 2,
        text: "A".into(),
        style: None,
        actor: None,
        assignment: None,
    };
    assert_eq!(
        serde_json::to_value(&valid).unwrap()["id"],
        MAX_SAFE_INTEGER
    );
    for cue in [
        CueView {
            id: MAX_SAFE_INTEGER + 1,
            ..valid
        },
        CueView {
            id: 1,
            start_ms: MAX_SAFE_INTEGER + 1,
            end_ms: 2,
            text: "A".into(),
            style: None,
            actor: None,
            assignment: None,
        },
        CueView {
            id: 1,
            start_ms: 1,
            end_ms: MAX_SAFE_INTEGER + 1,
            text: "A".into(),
            style: None,
            actor: None,
            assignment: None,
        },
    ] {
        assert!(serde_json::to_value(cue).is_err());
    }
    let mut snapshot = Store::default().snapshot();
    snapshot.generation = MAX_SAFE_INTEGER + 1;
    assert!(serde_json::to_value(&snapshot).is_err());
    snapshot.generation = 1;
    snapshot.revision = MAX_SAFE_INTEGER + 1;
    assert!(serde_json::to_value(snapshot).is_err());
    let mut entry = crate::recovery_store::Entry {
        suggested_name: None,
        video_filename: None,
        id: "session-example".into(),
        source_path: None,
        captured_ms: Some(MAX_SAFE_INTEGER + 1),
        revision: None,
        error: None,
    };
    assert!(serde_json::to_value(&entry).is_err());
    entry.captured_ms = None;
    entry.revision = Some(MAX_SAFE_INTEGER + 1);
    assert!(serde_json::to_value(entry).is_err());
}

#[test]
fn open_errors_leave_the_active_document_and_undo_history_intact() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("épisode-東京.srt");
    let docs = Documents::default();
    let original = docs
        .apply_command(
            Action::Create {
                after_id: None,
                start_ms: 1000,
                end_ms: 2000,
                text: "Keep me".into(),
            },
            0,
            0,
        )
        .unwrap();
    for (bytes, reason) in [
        (None, "openMissing"),
        (
            Some(&b"1\n00:00:00,000 --> bad\nCaf\xe9\n"[..]),
            "openTimestamp",
        ),
        (Some(&b"\xff\xfe\x80"[..]), "openEncoding"),
        (Some(&b"1\nnot a timing line\ntext\n"[..]), "openInput"),
    ] {
        if let Some(bytes) = bytes {
            fs::write(&path, bytes).unwrap();
        }
        let result = docs.apply_command(
            Action::Open {
                path: path.to_string_lossy().into_owned(),
                discard: true,
            },
            original.generation,
            original.revision,
        );
        let Err(err) = result else {
            panic!("unexpectedly opened {reason}")
        };
        let wire = serde_json::to_value(&err).unwrap();
        assert_eq!(wire["kind"], "rejected");
        assert_eq!(wire["reason"]["kind"], reason);
        if reason == "openTimestamp" {
            assert_eq!(wire["reason"]["value"], 1);
        }
        assert!(!err.message().is_empty());
        let after = docs.apply_command(Action::Status, 0, 0).unwrap();
        assert_eq!(
            (after.generation, after.revision),
            (original.generation, original.revision)
        );
        assert_eq!(after.cues[0].text, "Keep me");
        assert!(after.can_undo && after.dirty);
    }
}

#[test]
fn open_reader_releases_store_and_checks_generation_and_revision_before_adopting() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("replacement.srt");
    std::fs::write(&path, "1\n00:00:00,000 --> 00:00:02,000\nNew\n").unwrap();
    for replace in [false, true] {
        let docs = Documents::default();
        let opened = docs
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        let result = docs.open_with(opened.generation, opened.revision, true, || {
            let available = docs.0.try_lock().is_ok();
            assert!(available, "document lock held while opening the file");
            let action = if replace {
                Action::Close { discard: true }
            } else {
                Action::Edit {
                    cue_id: 1,
                    start_ms: 0,
                    end_ms: 2000,
                    text: "Keep this edit".into(),
                }
            };
            docs.apply(action, opened.generation, opened.revision)
                .map_err(CommandError::rejected)?;
            Loaded::read(&path)
        });
        let snapshot = docs.apply(Action::Status, 0, 0).unwrap();
        if replace {
            assert!(matches!(result, Err(CommandError::DocumentReplaced { .. })));
            assert!(snapshot.cues.is_empty());
        } else {
            assert!(matches!(result, Err(CommandError::StaleRevision { .. })));
            assert_eq!(snapshot.cues[0].text, "Keep this edit");
            assert!(snapshot.can_undo && snapshot.dirty);
        }
    }
}

#[test]
fn open_rechecks_discard_context_and_refuses_dirty_state_before_reading() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("working.srt");
    std::fs::write(&path, "1\n00:00:00,000 --> 00:00:02,000\nOriginal\n").unwrap();
    let docs = Documents::default();
    let opened = docs
        .apply(
            Action::Open {
                path: path.to_string_lossy().into_owned(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
    let result = docs.open_with(opened.generation, opened.revision, true, || {
        let mut store = docs.0.try_lock().expect("Open released the document lock");
        store
            .loaded_mut()
            .map_err(CommandError::rejected)?
            .review
            .reference
            .dirty = true;
        store.review.epoch += 1;
        drop(store);
        Loaded::read(&path)
    });
    assert!(matches!(
        result,
        Err(CommandError::Rejected {
            reason: Some(Rejection::OpenWorkspaceChanged),
            ..
        })
    ));
    assert!(
        docs.0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .review
            .reference
            .dirty
    );
    let result = docs.open_with(opened.generation, opened.revision, false, || {
        panic!("read before discard consent")
    });
    assert!(matches!(result, Err(CommandError::Rejected { .. })));
}

#[test]
fn typed_command_refusals_preserve_state_and_explicit_edit_commits_one_history_entry() {
    let documents = Documents::default();
    let created = documents
        .apply_command(
            Action::Create {
                after_id: None,
                start_ms: 1000,
                end_ms: 2000,
                text: "base".into(),
            },
            0,
            0,
        )
        .unwrap();
    let cue_id = created.cues[0].id;
    let edit = |text: &str| Action::Edit {
        cue_id,
        start_ms: 1000,
        end_ms: 2000,
        text: text.into(),
    };
    let concurrent = documents
        .apply_command(edit("concurrent"), created.generation, created.revision)
        .unwrap();
    let before = serde_json::to_value(&concurrent).unwrap();
    let stale = documents
        .apply_command(edit("draft"), created.generation, created.revision)
        .unwrap_err();
    assert!(matches!(stale, CommandError::StaleRevision { .. }));
    assert_eq!(
        serde_json::to_value(&stale).unwrap()["kind"],
        "staleRevision"
    );
    let replaced = documents
        .apply_command(edit("draft"), 0, concurrent.revision)
        .unwrap_err();
    assert!(matches!(replaced, CommandError::DocumentReplaced { .. }));
    assert_eq!(
        serde_json::to_value(documents.apply_command(Action::Status, 0, 0).unwrap()).unwrap(),
        before
    );
    let accepted = documents
        .apply_command(edit("draft"), concurrent.generation, concurrent.revision)
        .unwrap();
    assert_eq!(accepted.revision, concurrent.revision + 1);
    let undone = documents
        .apply_command(Action::Undo, accepted.generation, accepted.revision)
        .unwrap();
    assert_eq!(undone.cues[0].text, "concurrent");
    let redone = documents
        .apply_command(Action::Redo, undone.generation, undone.revision)
        .unwrap();
    assert_eq!(redone.cues[0].text, "draft");
    let invalid = documents
        .apply_command(
            Action::Edit {
                cue_id,
                start_ms: 2000,
                end_ms: 1000,
                text: "invalid".into(),
            },
            redone.generation,
            redone.revision,
        )
        .unwrap_err();
    assert!(matches!(invalid, CommandError::Rejected { .. }));
    assert!(!invalid.message().is_empty());
    assert_eq!(
        serde_json::to_value(documents.apply_command(Action::Status, 0, 0).unwrap()).unwrap(),
        serde_json::to_value(redone).unwrap()
    );
}

#[test]
fn text_session_commits_keep_version_guards_and_saved_history_boundaries() {
    let documents = Documents::default();
    let created = documents
        .apply_command(
            Action::Create {
                after_id: None,
                start_ms: 1000,
                end_ms: 2000,
                text: "Original".into(),
            },
            0,
            0,
        )
        .unwrap();
    let id = created.cues[0].id;
    let action = |text: &str| Action::Edit {
        cue_id: id,
        start_ms: 1000,
        end_ms: 2000,
        text: text.into(),
    };
    let first = documents
        .apply_command_with_session(
            action("First"),
            created.generation,
            created.revision,
            Some("focus-a".into()),
        )
        .unwrap();
    let second = documents
        .apply_command_with_session(
            action("Second"),
            first.generation,
            first.revision,
            Some("focus-a".into()),
        )
        .unwrap();
    assert!(matches!(
        documents.apply_command_with_session(
            action("Stale"),
            first.generation,
            first.revision,
            Some("focus-a".into())
        ),
        Err(CommandError::StaleRevision { .. })
    ));
    assert!(
        documents
            .apply_command_with_session(
                action("Invalid session"),
                second.generation,
                second.revision,
                Some(" ".into())
            )
            .is_err()
    );
    let undone = documents
        .apply_command(Action::Undo, second.generation, second.revision)
        .unwrap();
    assert_eq!(undone.cues[0].text, "Original");
    assert_eq!(undone.revision, second.revision + 1);
    let redone = documents
        .apply_command(Action::Redo, undone.generation, undone.revision)
        .unwrap();
    assert_eq!(redone.cues[0].text, "Second");
    let directory = tempfile::tempdir().unwrap();
    let saved = documents
        .apply_command(
            Action::Save {
                path: Some(
                    directory
                        .path()
                        .join("saved.srt")
                        .to_string_lossy()
                        .into_owned(),
                ),
            },
            redone.generation,
            redone.revision,
        )
        .unwrap();
    assert!(!saved.dirty);
    let later = documents
        .apply_command_with_session(
            action("After save"),
            saved.generation,
            saved.revision,
            Some("focus-a".into()),
        )
        .unwrap();
    let restored = documents
        .apply_command(Action::Undo, later.generation, later.revision)
        .unwrap();
    assert_eq!(restored.cues[0].text, "Second");
    assert!(!restored.dirty);
}

#[test]
fn compact_edit_plus_base_matches_status_and_undo_restores_both_cues() {
    let mut store = Store::default();
    for start_ms in [0, 2000] {
        store
            .apply(
                Action::Create {
                    after_id: None,
                    start_ms,
                    end_ms: start_ms + 1000,
                    text: format!("Cue {start_ms}"),
                },
                store.generation,
                store.revision(),
            )
            .unwrap();
    }
    let before = store.snapshot();
    let id = before.cues[1].id;
    let edit = || Action::Edit {
        cue_id: id,
        start_ms: 2200,
        end_ms: 3100,
        text: "Revised".into(),
    };
    let edited = store
        .apply_projected(
            edit(),
            before.generation,
            before.revision,
            None,
            Some(CueId(id)),
        )
        .unwrap();
    assert_eq!(edited.cues.len(), 1);
    let mut wire = serde_json::to_value(DocumentReply::Edited {
        edited,
        quality: None,
    })
    .unwrap();
    let mut cues = serde_json::to_value(&before.cues).unwrap();
    cues[1] = wire["edited"]["cues"][0].take();
    wire["edited"]["cues"] = cues;
    assert_eq!(
        wire["edited"],
        serde_json::to_value(store.snapshot()).unwrap()
    );
    assert!(matches!(
        store.apply_projected(
            edit(),
            before.generation,
            before.revision,
            None,
            Some(CueId(id))
        ),
        Err(CommandError::StaleRevision { .. })
    ));
    let restored = store
        .apply(Action::Undo, before.generation, store.revision())
        .unwrap();
    assert_eq!(
        serde_json::to_value(restored.cues).unwrap(),
        serde_json::to_value(before.cues).unwrap()
    );
}
