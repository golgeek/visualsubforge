use super::*;
const ORIGINAL: &str = "1\n00:00:01,000 --> 00:00:03,000\nOriginal\n\n";
fn snapshot(d: &Documents) -> Snapshot {
    d.apply(super::super::Action::Status, 0, 0).unwrap()
}
fn action(d: &Documents, a: super::super::Action) -> Snapshot {
    let s = snapshot(d);
    d.apply(a, s.generation, s.revision).unwrap()
}
fn key(d: &Documents) -> ReviewKey {
    d.review_action(ReviewAction::Status).unwrap().key
}
fn fixture() -> (tempfile::TempDir, Documents, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let original = dir.path().join("original.srt");
    let working = dir.path().join("working.srt");
    fs::write(&original, ORIGINAL).unwrap();
    fs::write(&working, ORIGINAL.replace("Original", "Revised")).unwrap();
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: false,
        },
    );
    (dir, d, original, working)
}
fn attach(d: &Documents, p: &Path) {
    d.review_action(ReviewAction::Attach {
        encoding: None,
        discard: false,
        key: key(d),
        path: p.to_string_lossy().into(),
    })
    .unwrap();
}
fn ready(d: &Documents) -> ReviewReply {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        let r = d
            .review_action(ReviewAction::Query {
                presentation: false,
                expanded: vec![],
                key: key(d),
                offset: 0,
                limit: 100,
                filter: None,
            })
            .unwrap();
        if !r.working {
            assert!(r.error.is_none(), "{:?}", r.error);
            return r;
        }
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}
#[test]
fn independent_reference_context_worker_protection_and_history() {
    let (_dir, d, original, _) = fixture();
    let before = snapshot(&d);
    attach(&d, &original);
    let after = snapshot(&d);
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.dirty, before.dirty);
    assert_eq!(after.can_undo, before.can_undo);
    assert_eq!(ready(&d).statistics.unwrap().changes, 1);
    let protected = d.apply(
        super::super::Action::Save {
            path: Some(original.to_string_lossy().into()),
        },
        after.generation,
        after.revision,
    );
    assert!(protected.is_err());
    assert_eq!(fs::read_to_string(&original).unwrap(), ORIGINAL);
    let stale = key(&d);
    d.review_action(ReviewAction::Options {
        key: stale,
        options: engine::Options {
            ignore_tags: true,
            ..engine::Options::default()
        },
    })
    .unwrap();
    assert!(
        d.review_action(ReviewAction::Detach {
            key: stale,
            discard: true
        })
        .is_err()
    );
    d.review_action(ReviewAction::Detach {
        key: key(&d),
        discard: true,
    })
    .unwrap();
    assert_eq!(snapshot(&d).revision, before.revision);
}
#[test]
fn start_review_rejects_incompatible_copy_before_adoption() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let before = snapshot(&d);
    let identity = key(&d);
    let copy = dir.path().join("working.reviewed.ass");
    let result = d.review_action(ReviewAction::Start {
        key: identity,
        path: copy.to_string_lossy().into(),
        discard: false,
    });
    assert!(matches!(
        result,
        Err(ReviewFailure::File(
            ReviewFileFailure::WrongExtension { .. }
        ))
    ));
    assert!(!copy.exists());
    assert_eq!(snapshot(&d).path, before.path);
    assert_eq!(key(&d), identity);
    assert_eq!(
        snapshot(&d).review.unwrap().path,
        before.review.unwrap().path
    );
}

#[test]
fn start_copy_and_recovery_keep_original_without_disk() {
    let (dir, d, original, working) = fixture();
    attach(&d, &original);
    let video = dir.path().join("source.mkv");
    fs::write(&video, b"synthetic").unwrap();
    d.0.lock().unwrap().loaded_mut().unwrap().extracted_from = Some(extraction::ExtractedSource {
        media_path: video.clone(),
        stream_index: 1,
        codec: "subrip".into(),
        language: None,
        title: None,
        suggested_name: "source.srt".into(),
    });
    let copy = dir.path().join("working.reviewed.srt");
    d.review_action(ReviewAction::Start {
        key: key(&d),
        path: copy.to_string_lossy().into(),
        discard: false,
    })
    .unwrap();
    assert_eq!(fs::read(&copy).unwrap(), fs::read(&working).unwrap());
    assert_eq!(
        snapshot(&d).path,
        Some(copy.canonicalize().unwrap().to_string_lossy().into())
    );
    assert!(snapshot(&d).extracted_from.is_none());
    assert!(
        d.0.lock()
            .unwrap()
            .loaded_mut()
            .unwrap()
            .extracted_from
            .is_some()
    );
    for protected in [&original, &video] {
        let current = snapshot(&d);
        assert!(
            d.apply(
                super::super::Action::Save {
                    path: Some(protected.to_string_lossy().into())
                },
                current.generation,
                current.revision
            )
            .is_err()
        );
    }
    // Reattaching a base must not erase the source of the reviewed copy.
    attach(&d, &original);
    let current = snapshot(&d);
    assert!(
        d.apply(
            super::super::Action::Save {
                path: Some(working.to_string_lossy().into())
            },
            current.generation,
            current.revision
        )
        .is_err()
    );
    let store = d.0.lock().unwrap();
    let loaded = store.loaded.as_ref().unwrap();
    let stored = loaded.review.stored().unwrap().unwrap();
    drop(store);
    fs::remove_file(&original).unwrap();
    let restored = stored.restore().unwrap();
    assert_eq!(
        restored
            .reference
            .reference
            .unwrap()
            .reference
            .original_bytes(),
        ORIGINAL.as_bytes()
    );
}
#[test]
fn review_project_description_checks_expected_fingerprint() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let description =
        d.0.lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .review
            .project_description(dir.path())
            .unwrap()
            .unwrap();
    let bytes = serde_json::to_vec(&description).unwrap();
    let description: ReviewProjectContext = serde_json::from_slice(&bytes).unwrap();
    assert!(
        description
            .load(dir.path(), &translation::ReferenceOverride::default())
            .is_ok()
    );
    fs::write(&original, ORIGINAL.replace("Original", "Changed")).unwrap();
    assert!(
        description
            .load(dir.path(), &translation::ReferenceOverride::default())
            .is_err()
    );
    fs::remove_file(&original).unwrap();
    assert!(
        description
            .load(dir.path(), &translation::ReferenceOverride::default())
            .is_err()
    );
}

#[test]
fn every_revert_kind_and_filtered_batch_are_one_undo_step() {
    let variants = [
        (
            "1\n00:00:01,000 --> 00:00:04,000\none two three\n\n",
            "1\n00:00:01,000 --> 00:00:04,000\none new three\n\n",
        ),
        (
            "1\n00:00:01,000 --> 00:00:04,000\none two three\n\n",
            "1\n00:00:01,100 --> 00:00:04,100\none two three\n\n",
        ),
        (
            "1\n00:00:01,000 --> 00:00:04,000\none two three\n\n",
            "1\n00:00:01,100 --> 00:00:04,100\none new three\n\n",
        ),
        (
            "1\n00:00:01,000 --> 00:00:04,000\none two three\n\n",
            "1\n00:00:01,000 --> 00:00:02,500\none\n\n2\n00:00:02,500 --> 00:00:04,000\ntwo three\n\n",
        ),
        (
            "1\n00:00:01,000 --> 00:00:04,000\none two three\n\n",
            "1\n00:00:01,000 --> 00:00:02,000\none\n\n2\n00:00:02,000 --> 00:00:03,000\ntwo\n\n3\n00:00:03,000 --> 00:00:04,000\nthree\n\n",
        ),
        ("1\n00:00:01,000 --> 00:00:03,000\nremoved\n\n", ""),
    ];
    for (original, revised) in variants.into_iter().flat_map(|(a, b)| [(a, b), (b, a)]) {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("original.srt");
        let b = dir.path().join("working.srt");
        fs::write(&a, original).unwrap();
        fs::write(&b, revised).unwrap();
        let d = Documents::default();
        action(
            &d,
            super::super::Action::Open {
                path: b.to_string_lossy().into(),
                discard: false,
            },
        );
        attach(&d, &a);
        let before = snapshot(&d);
        let compared = ready(&d);
        assert!(compared.total > 0);
        d.review_action(ReviewAction::Revert {
            key: key(&d),
            change_key: None,
            source_index: None,
            filter: None,
        })
        .unwrap();
        let restored = ready(&d);
        assert_eq!(
            restored.statistics.unwrap().changes,
            0,
            "{original:?} / {revised:?}"
        );
        let after = snapshot(&d);
        assert_eq!(after.revision, before.revision + 1);
        assert!(after.can_undo);
        let undone = action(&d, super::super::Action::Undo);
        assert_eq!(
            undone
                .cues
                .iter()
                .map(|c| (&c.text, c.start_ms, c.end_ms))
                .collect::<Vec<_>>(),
            before
                .cues
                .iter()
                .map(|c| (&c.text, c.start_ms, c.end_ms))
                .collect::<Vec<_>>()
        );
        assert_eq!(ready(&d).total, compared.total);
    }
}

#[test]
fn export_refuses_stale_keys_and_escapes_current_content() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let compared = ready(&d);
    let output = dir.path().join("report.html");
    d.review_action(ReviewAction::Export {
        reference_epoch: None,
        author: String::new(),
        output: None,
        utc_offset_minutes: 0,
        key: key(&d),
        path: output.to_string_lossy().into(),
        include_unchanged: true,
    })
    .unwrap();
    assert!(
        fs::read_to_string(&output)
            .unwrap()
            .contains(&compared.rows[0].key)
    );
    let old = key(&d);
    d.review_action(ReviewAction::Detach {
        key: old,
        discard: true,
    })
    .unwrap();
    assert!(
        d.review_action(ReviewAction::Export {
            reference_epoch: None,
            author: String::new(),
            output: None,
            utc_offset_minutes: 0,
            key: old,
            path: dir.path().join("stale.html").to_string_lossy().into(),
            include_unchanged: false
        })
        .is_err()
    );
    assert!(!dir.path().join("stale.html").exists());
}

#[test]
fn recovery_record_reopens_review_after_original_is_deleted() {
    let (dir, d, original, working) = fixture();
    attach(&d, &original);
    let mut record = crate::recovery_store::Record::new_document(
        subtitle_formats::Format::Srt,
        Some(working.to_string_lossy().into()),
        fs::read_to_string(&working).unwrap(),
        fs::read_to_string(&working).unwrap(),
        1,
        0,
    )
    .unwrap();
    record.set_review(
        d.0.lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .review
            .stored()
            .unwrap(),
    );
    assert_eq!(serde_json::to_value(&record).unwrap()["version"], 7);
    let recovery = dir.path().join("recovery");
    let session = crate::recovery_store::Session::create(&recovery).unwrap();
    session.prepare(&record).unwrap().commit().unwrap();
    drop(session);
    fs::remove_file(original).unwrap();
    let entries = crate::recovery_store::list(&recovery).unwrap();
    let mut restored = Store {
        recovery_root: Some(recovery),
        ..Store::default()
    };
    restored
        .apply(
            super::super::Action::Recover {
                id: entries[0].id.clone(),
                discard: true,
            },
            0,
            0,
        )
        .unwrap();
    let context = &restored.loaded.as_ref().unwrap().review;
    assert_eq!(
        context
            .reference
            .reference
            .as_ref()
            .unwrap()
            .reference
            .original_bytes(),
        ORIGINAL.as_bytes()
    );
    assert!(restored.snapshot().review.unwrap().path.is_some());
    let d = Documents::default();
    *d.0.lock().unwrap() = restored;
    let capture = || {
        d.0.lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .review
            .stored()
            .unwrap()
    };
    record.set_review(capture());
    assert_eq!(serde_json::to_value(&record).unwrap()["version"], 7);
    let row = ready(&d).rows.remove(0);
    d.review_action(ReviewAction::Comment {
        key: key(&d),
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: row.key,
            source_index: row.original[0].source_index,
            text: "Recovered draft".into(),
        },
    })
    .unwrap();
    record.set_review(capture());
    assert_eq!(serde_json::to_value(&record).unwrap()["version"], 8);
    let session = crate::recovery_store::Session::create(dir.path()).unwrap();
    session.prepare(&record).unwrap().commit().unwrap();
}

#[test]
fn style_and_actor_revert_restore_metadata_and_undo() {
    for name in ["style", "actor"] {
        let dir = tempfile::tempdir().unwrap();
        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/comparison")
            .join(name);
        let original = dir.path().join("original.ass");
        let revised = dir.path().join("revised.ass");
        fs::copy(base.join("original.ass"), &original).unwrap();
        fs::copy(base.join("revised.ass"), &revised).unwrap();
        let d = Documents::default();
        action(
            &d,
            super::super::Action::Open {
                path: revised.to_string_lossy().into(),
                discard: false,
            },
        );
        attach(&d, &original);
        let before = ready(&d);
        assert_eq!(before.rows[0].kind, engine::Kind::Style);
        d.review_action(ReviewAction::Revert {
            key: key(&d),
            change_key: Some(before.rows[0].key.clone()),
            source_index: Some(0),
            filter: None,
        })
        .unwrap();
        assert_eq!(ready(&d).total, 0);
        action(&d, super::super::Action::Undo);
        assert_eq!(ready(&d).rows, before.rows);
    }
}

#[test]
fn filtered_batch_and_duplicate_single_revert_are_atomic() {
    let dir = tempfile::tempdir().unwrap();
    let a = dir.path().join("original.srt");
    let b = dir.path().join("revised.srt");
    let original = "1\n00:00:01,000 --> 00:00:03,000\nold\n\n2\n00:00:01,000 --> 00:00:03,000\nold\n\n3\n00:00:05,000 --> 00:00:07,000\ntiming\n\n";
    fs::write(&a, original).unwrap();
    fs::write(
        &b,
        original
            .replace("old", "new")
            .replace("00:00:05,000", "00:00:05,100"),
    )
    .unwrap();
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: b.to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &a);
    let before = ready(&d);
    assert_eq!(before.total, 3);
    assert_eq!(before.rows[0].key, before.rows[1].key);
    let next = d
        .review_action(ReviewAction::Navigate {
            expanded: vec![],
            key: key(&d),
            from: None,
            cue_id: Some(before.rows[1].revised[0].cue_id.try_into().unwrap()),
            forward: true,
            filter: None,
        })
        .unwrap();
    assert_eq!(next.position, Some(3));
    assert_eq!(next.rows[0].kind, engine::Kind::Timing);
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: Some(before.rows[1].key.clone()),
        source_index: Some(1),
        filter: None,
    })
    .unwrap();
    assert_eq!(snapshot(&d).cues[0].text, "new");
    assert_eq!(snapshot(&d).cues[1].text, "old");
    action(&d, super::super::Action::Undo);
    ready(&d);
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: None,
        source_index: None,
        filter: Some(ReviewFilter::Kind(engine::Kind::Text)),
    })
    .unwrap();
    assert_eq!(ready(&d).total, 1);
    action(&d, super::super::Action::Undo);
    assert_eq!(ready(&d).total, 3);
}

#[test]
fn timing_and_text_batches_only_revert_matching_kinds() {
    use engine::Kind::*;
    let cases = [
        ("text", Text),
        ("over-tolerance", Timing),
        ("text-timing", TextAndTiming),
        ("insert", Added),
        ("delete", Removed),
        ("split-2", Split),
        ("merge-2", Merged),
        ("style", Style),
    ];
    for (name, kind) in cases {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/comparison")
            .join(name);
        let ext = if kind == Style { "ass" } else { "srt" };
        let d = Documents::default();
        action(
            &d,
            super::super::Action::Open {
                path: dir.join(format!("revised.{ext}")).to_string_lossy().into(),
                discard: false,
            },
        );
        attach(&d, &dir.join(format!("original.{ext}")));
        for filter in [Timing, Text] {
            let before = ready(&d);
            assert!(before.rows.iter().any(|r| r.kind == kind));
            let applied = d.review_action(ReviewAction::Revert {
                key: key(&d),
                change_key: None,
                source_index: None,
                filter: Some(ReviewFilter::Kind(filter)),
            });
            if kind == filter || kind == TextAndTiming {
                applied.unwrap();
                assert_eq!(ready(&d).matched, 0);
                action(&d, super::super::Action::Undo);
            } else {
                assert!(applied.is_err());
            }
            assert_eq!(ready(&d).rows, before.rows);
        }
    }
}

#[test]
fn shift_block_is_one_stop_and_one_undo_step() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/comparison/block");
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: dir.join("revised.srt").to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &dir.join("original.srt"));
    let before = ready(&d);
    assert_eq!((before.total, before.matched), (1, 5));
    let expanded = d
        .review_action(ReviewAction::Query {
            presentation: false,
            key: key(&d),
            expanded: vec![0],
            offset: 2,
            limit: 2,
            filter: Some(ReviewFilter::Kind(engine::Kind::Timing)),
        })
        .unwrap();
    assert_eq!(expanded.total, 5);
    assert_eq!(expanded.rows[0].revised[0].source_index, 2);
    let cues = serde_json::to_value(snapshot(&d).cues).unwrap();
    d.review_action(ReviewAction::RevertBlock {
        key: key(&d),
        first: 0,
    })
    .unwrap();
    assert_eq!(ready(&d).matched, 0);
    let undone = action(&d, super::super::Action::Undo);
    assert_eq!(serde_json::to_value(undone.cues).unwrap(), cues);
}
#[test]
fn discussion_is_independent_of_editor_and_survives_project_and_recovery() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let row = ready(&d).rows.remove(0);
    let allocation = || {
        d.0.lock()
            .unwrap()
            .review
            .job
            .as_ref()
            .unwrap()
            .result
            .as_ref()
            .unwrap()
            .changes
            .as_ptr() as usize
    };
    let initial_comparison = allocation();
    let started = now_ms().unwrap();
    let before = snapshot(&d);
    let post = |edit| {
        d.review_action(ReviewAction::Comment {
            key: key(&d),
            author: "Ana".into(),
            edit,
        })
    };
    let before_key = key(&d);
    for (index, text, kind) in [
        (u32::MAX, "Check".into(), "changed"),
        (row.original[0].source_index, "  ".into(), "invalid"),
        (row.original[0].source_index, "é".repeat(10_001), "tooLong"),
    ] {
        let error = post(CommentEdit::Post {
            change_key: row.key.clone(),
            source_index: index,
            text,
        })
        .err()
        .expect("rejected comment");
        let wire = serde_json::to_value(error).unwrap();
        assert_eq!(wire["kind"], kind);
        if kind == "tooLong" {
            assert_eq!(wire["limit"], 10_000);
        } else {
            assert!(wire["detail"].is_string());
        }
        assert_eq!(key(&d), before_key);
        assert!(ready(&d).discussion.unwrap().rows.is_empty());
    }
    post(CommentEdit::Post {
        change_key: row.key,
        source_index: row.original[0].source_index,
        text: "Check".into(),
    })
    .unwrap();
    let after = snapshot(&d);
    assert_eq!(
        (after.revision, after.dirty, after.can_undo),
        (before.revision, before.dirty, before.can_undo)
    );
    assert_eq!(after.cues[0].text, before.cues[0].text);
    assert!(after.review.unwrap().dirty);
    let t = ready(&d)
        .discussion
        .unwrap()
        .rows
        .into_values()
        .next()
        .unwrap()
        .remove(0);
    assert!((started..=now_ms().unwrap()).contains(&t.messages[0].at_ms));
    assert_eq!(allocation(), initial_comparison);
    post(CommentEdit::Reply {
        thread_id: t.id.clone(),
        event: review_package::Event::Resolve,
        text: None,
    })
    .unwrap();
    assert_eq!(allocation(), initial_comparison);
    assert!(
        d.0.lock()
            .unwrap()
            .review
            .job
            .as_ref()
            .unwrap()
            .threads
            .is_some()
    );
    assert!(matches!(
        post(CommentEdit::Delete {
            thread_id: t.id.clone(),
            message_id: t.first_message_id.clone()
        }),
        Err(ReviewFailure::Comment(CommentFailure::HasReplies))
    ));
    let restored = {
        let mut s = d.0.lock().unwrap();
        let c = &mut s.loaded_mut().unwrap().review;
        c.discussion.exported.insert(t.first_message_id.clone());
        let recovery = c.stored().unwrap().unwrap().restore().unwrap();
        let project = c.project_description(dir.path()).unwrap().unwrap();
        let r: ReviewProjectContext =
            serde_json::from_slice(&serde_json::to_vec(&project).unwrap()).unwrap();
        let reopened = r.load(dir.path(), &Default::default()).ok().unwrap();
        assert!(reopened.discussion == c.discussion && recovery.discussion == c.discussion);
        reopened.discussion
    };
    assert!(matches!(
        post(CommentEdit::Delete {
            thread_id: t.id.clone(),
            message_id: t.first_message_id
        }),
        Err(ReviewFailure::Comment(CommentFailure::Exported))
    ));
    let event = restored.threads[0]
        .messages
        .iter()
        .find(|m| m.event == review_package::Event::Resolve)
        .unwrap();
    post(CommentEdit::Delete {
        thread_id: t.id,
        message_id: event.id.clone(),
    })
    .unwrap();
    assert_eq!(ready(&d).discussion.unwrap().open, 1);
}

#[test]
fn package_exchange_is_guarded_and_one_edit_restores_previous_cues() {
    use exchange::{ImportCase, ImportChoice, OutputKind};
    let (dir, reviewer, original, working) = fixture();
    attach(&reviewer, &original);
    let row = ready(&reviewer).rows.remove(0);
    reviewer
        .review_action(ReviewAction::Comment {
            key: key(&reviewer),
            author: "Ana".into(),
            edit: CommentEdit::Post {
                change_key: row.key,
                source_index: 0,
                text: "Review".into(),
            },
        })
        .unwrap();
    let path = dir.path().join("round1.vsfreview");
    let publish = |d: &Documents, path: &Path, kind, author| {
        d.publish_review(key(d), path, kind, author, 0, Default::default())
            .unwrap()
    };
    ready(&reviewer);
    let original_key = key(&reviewer);
    let readable = dir.path().join("readable.html");
    publish(&reviewer, &readable, OutputKind::Readable, "");
    assert_eq!(key(&reviewer), original_key);
    assert!(vsf_application::review_file::read(&readable).is_err());
    let page = ready(&reviewer).discussion.unwrap();
    assert!(page.exported.is_empty() && !page.rows.is_empty());
    assert!(snapshot(&reviewer).review.unwrap().round.is_none());
    publish(&reviewer, &path, OutputKind::Package, "Ana");
    let import = |d: &Documents, path: &Path, case, choice| {
        let info = d
            .import_review(key(d), path, None)
            .unwrap()
            .inspection
            .unwrap();
        assert_eq!(info.case, case);
        d.import_review(key(d), path, Some((&info.digest, choice, true)))
            .unwrap()
    };
    let author = Documents::default();
    assert_eq!(
        import(&author, &path, ImportCase::New, ImportChoice::Open).notice,
        Some(ReviewImportCounts {
            added: 1,
            resolved: 0
        })
    );
    let imported_key = key(&author);
    attach(&author, &path);
    assert_eq!(key(&author), imported_key);
    let store = author.0.lock().unwrap();
    let context = &store.loaded.as_ref().unwrap().review;
    assert_eq!(
        context.package.as_ref().unwrap().path,
        path.canonicalize().unwrap().to_string_lossy()
    );
    assert_eq!(context.discussion.round, 1);
    assert_eq!(context.discussion.exported.len(), 1);
    assert_eq!(
        context.discussion.threads[0].messages[0].text.as_deref(),
        Some("Review")
    );
    drop(store);
    let s = snapshot(&author);
    assert!(s.path.is_none() && s.dirty && !s.can_undo);
    assert_eq!(
        s.suggested_save_path.unwrap().file_name().unwrap(),
        "working.srt"
    );
    assert_eq!(
        import(&author, &path, ImportCase::Same, ImportChoice::Merge).notice,
        Some(ReviewImportCounts {
            added: 0,
            resolved: 0
        })
    );
    let t = ready(&author)
        .discussion
        .unwrap()
        .rows
        .into_values()
        .next()
        .unwrap()
        .remove(0);
    assert!(
        author
            .review_action(ReviewAction::Comment {
                key: key(&author),
                author: "Ana".into(),
                edit: CommentEdit::Delete {
                    thread_id: t.id.clone(),
                    message_id: t.first_message_id.clone()
                }
            })
            .is_err()
    );
    author
        .review_action(ReviewAction::Comment {
            key: key(&author),
            author: "Sam".into(),
            edit: CommentEdit::Reply {
                thread_id: t.id,
                event: review_package::Event::Resolve,
                text: None,
            },
        })
        .unwrap();
    ready(&author);
    author
        .review_action(ReviewAction::Revert {
            key: key(&author),
            change_key: None,
            source_index: None,
            filter: None,
        })
        .unwrap();
    let detached = ready(&author).discussion.unwrap().detached;
    assert!(detached.len() == 1 && detached[0].resolved());
    let out = dir.path().join("round2.html");
    publish(&author, &out, OutputKind::Report, "Sam");
    let content = vsf_application::review_file::read(&out).unwrap();
    assert_eq!((content.round, content.exported_by.as_str()), (2, "Sam"));
    let before = snapshot(&reviewer);
    assert_eq!(
        import(&reviewer, &out, ImportCase::Different, ImportChoice::Keep).notice,
        Some(ReviewImportCounts {
            added: 1,
            resolved: 1
        })
    );
    assert_eq!(snapshot(&reviewer).revision, before.revision);
    let r = import(
        &reviewer,
        &out,
        ImportCase::Different,
        ImportChoice::UseTheirs,
    );
    assert_eq!(r.document.unwrap().cues[0].text, "Original");
    let u = action(&reviewer, super::super::Action::Undo);
    assert_eq!(
        (u.cues[0].text.as_str(), u.path.as_deref()),
        ("Revised", working.canonicalize().unwrap().to_str())
    );
    assert!(!u.can_undo);
    let (stored, project) = {
        let mut s = author.0.lock().unwrap();
        let c = &s.loaded_mut().unwrap().review;
        (
            c.stored().unwrap().unwrap(),
            c.project_description(dir.path()).unwrap().unwrap(),
        )
    };
    let moved = dir.path().join("moved.vsfreview");
    fs::rename(&path, &moved).unwrap();
    assert!(project.load(dir.path(), &Default::default()).is_err());
    let relocated = serde_json::from_value(serde_json::json!({"path":moved})).unwrap();
    let restored = project.load(dir.path(), &relocated).ok().unwrap();
    assert!(restored.discussion == stored.restore().unwrap().discussion);
    assert_eq!(
        restored.package.unwrap().path,
        moved.canonicalize().unwrap().to_string_lossy()
    );
    assert!(
        author
            .import_review(
                key(&author),
                &moved,
                Some(("changed", ImportChoice::Keep, true))
            )
            .is_err()
    );
}
#[test]
fn untouched_package_bytes_survive_untitled_import_with_bom_and_noncanonical_spacing() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("external.vsfreview");
    let raw = ORIGINAL.replace(" --> ", "  -->  ");
    let mut bytes = vec![255, 254];
    bytes.extend(raw.encode_utf16().flat_map(u16::to_le_bytes));
    let subtitle =
        review_package::Subtitle::capture("sample.srt", subtitle_formats::Format::Srt, &bytes);
    let p = review_package::Package {
        format: "visualsubforge-review".into(),
        version: 1,
        round: 1,
        exported_by: "Ana".into(),
        exported_at_ms: 10,
        original: subtitle.clone(),
        revised: subtitle,
        options: Default::default(),
        threads: vec![],
    };
    fs::write(&source, p.write().unwrap()).unwrap();
    let d = Documents::default();
    let inspect = || {
        d.import_review(key(&d), &source, None)
            .unwrap()
            .inspection
            .unwrap()
    };
    let first = inspect();
    d.import_review(
        key(&d),
        &source,
        Some((&first.digest, exchange::ImportChoice::Open, true)),
    )
    .unwrap();
    assert_eq!(inspect().case, exchange::ImportCase::Same);
    let copy = dir.path().join("round2.vsfreview");
    d.publish_review(
        key(&d),
        &copy,
        exchange::OutputKind::Package,
        "Sam",
        0,
        Default::default(),
    )
    .unwrap();
    let exported = vsf_application::review_file::read(&copy).unwrap();
    assert_eq!(exported.revised.decode().unwrap(), bytes);
    let restored =
        d.0.lock()
            .unwrap()
            .loaded_mut()
            .unwrap()
            .review
            .stored()
            .unwrap()
            .unwrap()
            .restore()
            .unwrap();
    assert_eq!(
        restored
            .reference
            .reference
            .unwrap()
            .reference
            .original_bytes(),
        bytes
    );
}

#[test]
fn unchanged_projection_does_not_crowd_out_later_removed_cues() {
    let (_dir, d, original, working) = fixture();
    let cue = |i: u32| {
        format!(
            "{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},500\nLine {i}\n\n",
            i + 1,
            i / 60,
            i % 60,
            i / 60,
            i % 60
        )
    };
    let identical: String = (0..200).map(cue).collect();
    fs::write(&working, &identical).unwrap();
    fs::write(&original, identical + &cue(200)).unwrap();
    let doc = action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    attach(&d, &original);
    ready(&d);
    let page = d
        .review_action(ReviewAction::Projection {
            key: key(&d),
            ids: doc.cues.iter().map(|c| c.id.try_into().unwrap()).collect(),
            start_ms: 0u64.try_into().unwrap(),
            end_ms: 201000u64.try_into().unwrap(),
        })
        .unwrap();
    assert_eq!(page.rows.len(), 201);
    assert_eq!(page.rows.last().unwrap().kind, engine::Kind::Removed);
}

#[test]
fn projections_fetch_consecutive_removals_by_identity_and_number_survivors_from_revised() {
    let (_dir, d, original, working) = fixture();
    fs::write(&original, "1\n00:00:00,000 --> 00:00:01,000\nGone one\n\n2\n00:00:02,000 --> 00:00:03,000\nGone two\n\n3\n00:01:00,000 --> 00:01:02,000\nThe survivor\n").unwrap();
    fs::write(
        &working,
        "1\n00:01:00,000 --> 00:01:02,000\nThe survivor!\n",
    )
    .unwrap();
    let doc = action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    attach(&d, &original);
    ready(&d);
    let key = key(&d);
    let result = d
        .review_action(ReviewAction::Query {
            key,
            presentation: true,
            expanded: vec![],
            offset: 0,
            limit: 1,
            filter: None,
        })
        .unwrap();
    let summary = serde_json::to_value(result.presentation.unwrap()).unwrap();
    let rows = summary["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for (i, row) in rows[..2].iter().enumerate() {
        assert_eq!(row["nextCue"], doc.cues[0].id);
        assert_eq!(row["sourceIndex"], i);
        assert!(row.get("original").is_none());
    }
    assert_eq!(rows[2]["sourceIndex"], 0);
    let project = |indices| d.review_action(ReviewAction::ProjectRemovals { key, indices });
    let result = project(vec![0, 1]).unwrap();
    assert_eq!(result.rows[0].original[0].text, "Gone one");
    assert_eq!(result.rows[1].original[0].text, "Gone two");
    assert!(project(vec![2]).is_err());
    assert!(project(vec![0; 201]).is_err());
}

#[test]
fn dense_table_filter_uses_identities_and_fetches_only_visible_diffs() {
    let (_dir, d, original, working) = fixture();
    let make = |edit: &str| {
        let mut text = String::new();
        use std::fmt::Write;
        for i in 0..10_000u64 {
            let start = Milliseconds::new(i * 250).unwrap();
            let end = Milliseconds::new(i * 250 + 500).unwrap();
            let suffix = if i % 10 == 0 { edit } else { "" };
            writeln!(
                text,
                "{}\n{} --> {}\nLine {i}{suffix}\n",
                i + 1,
                srt::format_time(start),
                srt::format_time(end)
            )
            .unwrap();
        }
        text
    };
    fs::write(&original, make(" original")).unwrap();
    fs::write(&working, make(" revised")).unwrap();
    action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    attach(&d, &original);
    ready(&d);
    let key = key(&d);
    let page = d
        .review_action(ReviewAction::Query {
            key,
            presentation: true,
            expanded: vec![],
            offset: 0,
            limit: 1,
            filter: None,
        })
        .unwrap();
    assert_eq!(page.rows.len(), 1);
    let index = serde_json::to_value(page.presentation.unwrap()).unwrap();
    let rows = index["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 1000);
    assert!(
        rows.iter()
            .all(|r| r.get("words").is_none() && r.get("text").is_none())
    );
    let ids = rows
        .iter()
        .skip(500)
        .take(25)
        .map(|r| r["revised"][0].as_u64().unwrap().try_into().unwrap())
        .collect();
    let window = d
        .review_action(ReviewAction::Projection {
            key,
            ids,
            start_ms: 0u64.try_into().unwrap(),
            end_ms: 0u64.try_into().unwrap(),
        })
        .unwrap();
    assert_eq!(window.rows.len(), 25);
    assert!(window.presentation.is_none());
}

#[test]
fn reattach_preserves_comment_options_and_exported_round() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    d.review_action(ReviewAction::Options {
        key: key(&d),
        options: engine::Options {
            ignore_tags: true,
            ..engine::Options::default()
        },
    })
    .unwrap();
    let row = ready(&d).rows.remove(0);
    d.review_action(ReviewAction::Comment {
        key: key(&d),
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: row.key,
            source_index: row.original[0].source_index,
            text: "Check timing".into(),
        },
    })
    .unwrap();
    ready(&d);
    d.publish_review(
        key(&d),
        &dir.path().join("round.vsfreview"),
        OutputKind::Package,
        "Ana",
        0,
        Default::default(),
    )
    .unwrap();
    let before = key(&d);
    let exported = ready(&d).discussion.unwrap().exported;
    assert_eq!(exported.len(), 1);
    attach(&d, &dir.path().join(".").join("original.srt"));
    let page = ready(&d);
    let discussion = page.discussion.unwrap();
    assert_eq!(discussion.open, 1);
    let threads: Vec<_> = discussion.rows.values().flatten().collect();
    assert_eq!(threads.len(), 1);
    assert_eq!(threads[0].messages[0].text.as_deref(), Some("Check timing"));
    assert_eq!(discussion.exported, exported);
    let summary = page.context.unwrap();
    assert_eq!(summary.round, Some(1));
    assert!(summary.options.ignore_tags);
    assert_eq!(page.key, before);
}

#[test]
fn replacing_or_ending_review_requires_current_discard_consent() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let before_post = key(&d);
    let row = ready(&d).rows.remove(0);
    d.review_action(ReviewAction::Comment {
        key: before_post,
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: row.key,
            source_index: 0,
            text: "Keep me".into(),
        },
    })
    .unwrap();
    // A saved project still holds discussion even after its dirty flag clears.
    d.0.lock()
        .unwrap()
        .loaded_mut()
        .unwrap()
        .review
        .reference
        .dirty = false;
    let current = key(&d);
    let other = dir.path().join("other.srt");
    fs::write(&other, ORIGINAL).unwrap();
    let replace = |path: &Path, key, discard| {
        d.review_action(ReviewAction::Attach {
            encoding: None,
            key,
            discard,
            path: path.to_string_lossy().into(),
        })
    };
    assert!(replace(&other, current, false).is_err());
    fs::write(&original, ORIGINAL.replace("Original", "Updated")).unwrap();
    assert!(replace(&original, current, false).is_err());
    assert!(replace(&other, before_post, true).is_err());
    assert!(
        d.review_action(ReviewAction::Detach {
            key: current,
            discard: false
        })
        .is_err()
    );
    assert_eq!(key(&d), current);
    assert_eq!(ready(&d).discussion.unwrap().open, 1);
    replace(&other, current, true).unwrap();
    assert_eq!(ready(&d).discussion.unwrap().open, 0);
    assert_eq!(
        snapshot(&d).review.unwrap().path.as_deref(),
        other.canonicalize().unwrap().to_str()
    );
    d.review_action(ReviewAction::Detach {
        key: key(&d),
        discard: true,
    })
    .unwrap();
    assert!(snapshot(&d).review.unwrap().path.is_none());
}

#[test]
fn cross_format_reverts_preserve_history_and_review_context() {
    for (working_ext, working, original_ext, original) in [
        ("ass", ass_tests::ASS, "srt", ORIGINAL),
        ("ssa", ass_tests::SSA, "ass", ass_tests::ASS),
        (
            "srt",
            ORIGINAL,
            "vtt",
            "WEBVTT\n\n00:01.000 --> 00:03.000\nOther\n",
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join(format!("working.{working_ext}"));
        let base = dir.path().join(format!("base.{original_ext}"));
        fs::write(&source, working).unwrap();
        fs::write(&base, original).unwrap();
        let d = Documents::default();
        action(
            &d,
            super::super::Action::Open {
                path: source.to_string_lossy().into(),
                discard: false,
            },
        );
        attach(&d, &base);
        ready(&d);
        let before = serde_json::to_value(snapshot(&d)).unwrap();
        let key = key(&d);
        for command in [
            ReviewAction::Revert {
                key,
                change_key: None,
                source_index: None,
                filter: None,
            },
            ReviewAction::RevertBlock { key, first: 0 },
        ] {
            let Err(ReviewFailure::Detail(reason)) = d.review_action(command) else {
                panic!("mixed formats must be rejected");
            };
            assert!(reason.contains("same format"), "{reason}");
            assert_eq!(reason.contains("Export Subtitles"), original_ext != "vtt");
            let mismatch = &before["review"]["revertMismatch"];
            assert_eq!(mismatch["working"], working_ext.to_ascii_uppercase());
            assert_eq!(
                mismatch["other"],
                if original_ext == "vtt" {
                    "WebVTT".to_owned()
                } else {
                    original_ext.to_ascii_uppercase()
                }
            );
            assert_eq!(mismatch["canConvert"], original_ext != "vtt");
            assert_eq!(serde_json::to_value(snapshot(&d)).unwrap(), before);
        }
    }
}

#[test]
fn review_mismatch_does_not_recommend_webvtt_conversion() {
    use subtitle_formats::Format::{Srt, WebVtt};
    assert!(ReviewFormatMismatch::between(Srt, Srt).is_none());
    for (working, other) in [(WebVtt, Srt), (Srt, WebVtt)] {
        let mismatch = ReviewFormatMismatch::between(working, other).unwrap();
        assert!(!mismatch.can_convert);
        assert!(
            !ReviewSource::Package
                .reason(&mismatch)
                .contains("Export Subtitles")
        );
    }
}

#[test]
fn package_format_mismatch_prevents_use_theirs_before_mutation() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let path = dir.path().join("package.vsfreview");
    let package = review_package::Package {
        format: "visualsubforge-review".into(),
        version: 1,
        round: 1,
        exported_by: "Ana".into(),
        exported_at_ms: 10,
        threads: vec![],
        options: Default::default(),
        original: review_package::Subtitle::capture(
            "original.srt",
            subtitle_formats::Format::Srt,
            ORIGINAL.as_bytes(),
        ),
        revised: review_package::Subtitle::capture(
            "working.ass",
            subtitle_formats::Format::Ass,
            ass_tests::ASS.as_bytes(),
        ),
    };
    fs::write(&path, package.write().unwrap()).unwrap();
    let info = d
        .import_review(key(&d), &path, None)
        .unwrap()
        .inspection
        .unwrap();
    assert_eq!(info.case, exchange::ImportCase::Different);
    let before = serde_json::to_value(snapshot(&d)).unwrap();
    let error = d
        .import_review(
            key(&d),
            &path,
            Some((&info.digest, exchange::ImportChoice::UseTheirs, true)),
        )
        .err()
        .expect("mixed formats must be rejected");
    assert!(
        error.contains("same format") && error.contains("Export Subtitles"),
        "{error}"
    );
    assert_eq!(
        serde_json::to_value(&info).unwrap()["formatMismatch"],
        serde_json::json!({"working":"SRT","other":"ASS","canConvert":true})
    );
    assert_eq!(serde_json::to_value(snapshot(&d)).unwrap(), before);
    assert!(
        d.import_review(
            key(&d),
            &path,
            Some((&info.digest, exchange::ImportChoice::Open, false))
        )
        .is_err()
    );
    let opened = d
        .import_review(
            key(&d),
            &path,
            Some((&info.digest, exchange::ImportChoice::Open, true)),
        )
        .unwrap()
        .document
        .unwrap();
    assert!(opened.path.is_none() && !opened.can_undo);
    assert_eq!(opened.cues[0].text, "Red title");
    assert_eq!(
        d.0.lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .source()
            .format(),
        subtitle_formats::Format::Ass
    );
}

#[test]
fn rendering_notice_tracks_current_style_properties_and_survives_reanchoring() {
    use vsf_application::authoring::styles::{StyleFieldValue, StyleOperation};
    let root = tempfile::tempdir().unwrap();
    let original = root.path().join("original.ass");
    let working = root.path().join("working.ass");
    let source = super::super::ass_tests::ASS;
    for path in [&original, &working] {
        fs::write(path, source).unwrap();
    }
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &original);
    assert!(ready(&d).rendering_notice.is_none());

    let before = snapshot(&d);
    let id = d
        .style_start(
            before.generation,
            before.revision,
            StyleOperation::Edit {
                name: "Title".into(),
                fields: vec![StyleFieldValue {
                    name: "Fontsize".into(),
                    value: "42".into(),
                }],
            },
        )
        .unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while d.style_view(id).unwrap().phase == crate::text_review::Phase::Preparing {
        assert!(std::time::Instant::now() < deadline);
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    d.style_accept(id).unwrap();
    let style_page = ready(&d);
    assert_eq!(style_page.statistics.unwrap().changes, 0);
    assert_eq!(
        style_page.rendering_notice,
        Some(engine::RenderingNotice::Changed {
            categories: [engine::RenderingCategory::StyleDefinitions].into(),
        })
    );
    assert_eq!(fs::read_to_string(working).unwrap(), source);

    let change =
        d.0.lock()
            .unwrap()
            .comparison(style_page.key)
            .unwrap()
            .changes[0]
            .clone();
    d.review_action(ReviewAction::Comment {
        key: style_page.key,
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: change.key,
            source_index: change.original[0].source_index,
            text: "Check rendering".into(),
        },
    })
    .unwrap();
    assert!(
        d.0.lock()
            .unwrap()
            .review
            .job
            .as_ref()
            .unwrap()
            .needs_reanchor
    );
    assert_eq!(ready(&d).rendering_notice, style_page.rendering_notice);
    action(&d, super::super::Action::Undo);
    assert!(ready(&d).rendering_notice.is_none());
}

#[test]
fn repeated_removals_navigate_in_both_directions_on_their_own_capture() {
    let dir = tempfile::tempdir().unwrap();
    let original = dir.path().join("original.srt");
    let revised = dir.path().join("revised.srt");
    let line = |n, text| format!("{n}\n00:00:0{n},000 --> 00:00:0{n},800\n{text}\n\n");
    fs::write(
        &original,
        [
            line(1, "first old"),
            line(2, "removed"),
            line(2, "removed"),
            line(4, "last old"),
        ]
        .concat(),
    )
    .unwrap();
    fs::write(
        &revised,
        [line(1, "first new"), line(4, "last new")].concat(),
    )
    .unwrap();
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: revised.to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &original);
    let page = ready(&d);
    assert_eq!(page.rows.len(), 4);
    assert_eq!(page.rows[1].key, page.rows[2].key);
    let navigate = |index: usize, cue: usize, forward, capture| {
        let row = &page.rows[index];
        d.review_action(ReviewAction::Navigate {
            key: key(&d),
            expanded: vec![],
            from: Some(NavigationStop {
                capture,
                change_key: row.key.clone(),
                source_index: row.original[0].source_index,
            }),
            cue_id: Some(page.rows[cue].revised[0].cue_id.try_into().unwrap()),
            forward,
            filter: None,
        })
        .unwrap()
        .position
    };
    let capture = key(&d);
    for index in 0..3 {
        assert_eq!(navigate(index, 0, true, capture), Some(index as u32 + 2));
    }
    for index in (1..=3).rev() {
        assert_eq!(navigate(index, 3, false, capture), Some(index as u32));
    }
    let stale = ReviewKey {
        epoch: (capture.epoch.get() + 1).try_into().unwrap(),
        ..capture
    };
    assert_eq!(navigate(2, 0, true, stale), Some(2));
}

#[test]
fn adopt_utf16_rebinds_ass_and_webvtt_records_and_restores_style_through_history() {
    use super::super::Action as A;
    use exchange::{ImportCase, ImportChoice};
    let vtt = "WEBVTT\n\nSTYLE\n::cue { color: red }\n\nfirst\n00:01.000 --> 00:02.000 align:start\none\n\nsecond\n00:04.000 --> 00:05.000\ntwo\n";
    let ass = concat!(
        include_str!("../../../../tests/fixtures/comparison/style/original.ass"),
        "Dialogue: 0,0:00:05.00,0:00:06.00,Title,Other,0,0,0,,two\n"
    );
    for (format, before, incoming) in [
        (
            subtitle_formats::Format::Ass,
            ass,
            ass.replace("Arial", "Courier"),
        ),
        (
            subtitle_formats::Format::WebVtt,
            vtt,
            vtt.replace("red", "blue"),
        ),
    ] {
        let extension = format.extension();
        for structural in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let original = dir.path().join(format!("original.{extension}"));
            let local = dir.path().join(format!("working.{extension}"));
            let output = dir.path().join(format!("saved.{extension}"));
            let package = dir.path().join("round.vsfreview");
            fs::write(&original, before).unwrap();
            fs::write(&local, before).unwrap();
            let mut bytes = vec![255, 254];
            bytes.extend(incoming.encode_utf16().flat_map(u16::to_le_bytes));
            let capture = |bytes: &[u8]| {
                review_package::Subtitle::capture(&format!("review.{extension}"), format, bytes)
            };
            let p = review_package::Package {
                format: "visualsubforge-review".into(),
                version: 1,
                round: 1,
                exported_by: "Reviewer".into(),
                exported_at_ms: 1,
                original: capture(before.as_bytes()),
                revised: capture(&bytes),
                options: Default::default(),
                threads: vec![],
            };
            fs::write(&package, p.write().unwrap()).unwrap();
            let d = Documents::default();
            action(
                &d,
                A::Open {
                    path: local.to_string_lossy().into(),
                    discard: false,
                },
            );
            attach(&d, &original);
            if structural {
                action(&d, A::Delete { cue_id: 1 });
            }
            let inspect = || {
                d.import_review(key(&d), &package, None)
                    .unwrap()
                    .inspection
                    .unwrap()
            };
            let first = inspect();
            assert_eq!(first.case, ImportCase::Different);
            d.import_review(
                key(&d),
                &package,
                Some((&first.digest, ImportChoice::UseTheirs, true)),
            )
            .unwrap();
            let accepted = snapshot(&d);
            assert_eq!(accepted.cues[0].id, if structural { 3 } else { 1 });
            assert_eq!(accepted.cues[1].id, 2);
            assert_eq!(inspect().case, ImportCase::Same);
            action(&d, A::Undo);
            assert_eq!(inspect().case, ImportCase::Different);
            action(&d, A::Redo);
            action(
                &d,
                A::Save {
                    path: Some(output.to_string_lossy().into()),
                },
            );
            assert_eq!(fs::read_to_string(output).unwrap(), incoming);
            assert_eq!(fs::read_to_string(local).unwrap(), before);
            assert_eq!(inspect().case, ImportCase::Same);
        }
    }
}

#[test]
fn revert_simultaneous_removals_preserves_source_neighbors_and_undo() {
    let (_dir, d, original, working) = fixture();
    let texts = ["English", "Français", "Español", "Italiano"];
    let cue = |index, text| format!("{index}\n00:00:01,000 --> 00:00:03,000\n{text}\n\n");
    fs::write(
        &original,
        texts
            .iter()
            .enumerate()
            .map(|(i, text)| cue(i + 1, *text))
            .collect::<String>(),
    )
    .unwrap();
    fs::write(&working, cue(1, texts[0]) + &cue(4, texts[3])).unwrap();
    action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    attach(&d, &original);
    assert_eq!(ready(&d).statistics.unwrap().changes, 2);
    let before = snapshot(&d);
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: None,
        source_index: None,
        filter: Some(ReviewFilter::Kind(engine::Kind::Removed)),
    })
    .unwrap();
    let restored = snapshot(&d);
    assert_eq!(
        restored
            .cues
            .iter()
            .map(|c| c.text.as_str())
            .collect::<Vec<_>>(),
        texts
    );
    assert_eq!(ready(&d).statistics.unwrap().changes, 0);
    let undone = action(&d, super::super::Action::Undo);
    assert_eq!(
        undone
            .cues
            .iter()
            .map(|c| (c.id, &c.text))
            .collect::<Vec<_>>(),
        before
            .cues
            .iter()
            .map(|c| (c.id, &c.text))
            .collect::<Vec<_>>()
    );
}

#[test]
fn inspect_rejects_identical_and_aliased_files_before_replace() {
    let (dir, d, original, _) = fixture();
    let alias = dir.path().join("same-original.srt");
    fs::hard_link(&original, &alias).unwrap();
    let edited = action(
        &d,
        super::super::Action::Edit {
            cue_id: snapshot(&d).cues[0].id,
            start_ms: 1000,
            end_ms: 3000,
            text: "Working draft".into(),
        },
    );
    for revised in [&original, &alias] {
        let result = d.review_action(ReviewAction::Inspect {
            original: original.to_string_lossy().into(),
            revised: Some(revised.to_string_lossy().into()),
        });
        assert!(matches!(
            result,
            Err(ReviewFailure::File(ReviewFileFailure::SameFile))
        ));
        let current = snapshot(&d);
        assert_eq!(current.path, edited.path);
        assert_eq!(current.generation, edited.generation);
        assert_eq!(current.revision, edited.revision);
        assert_eq!(current.cues[0].id, edited.cues[0].id);
        assert!(current.can_undo);
    }
    assert_eq!(
        action(&d, super::super::Action::Undo).cues[0].text,
        "Revised"
    );
}
#[test]
fn projection_keeps_requested_revised_cue_after_removals() {
    let (_dir, d, original, working) = fixture();
    let removed = (0..201).map(|i| {
        let minute = i / 60;
        let second = i % 60;
        format!("{}\n00:{minute:02}:{second:02},000 --> 00:{minute:02}:{second:02},500\nRemoved {i}\n\n", i + 1)
    }).collect::<String>();
    fs::write(
        &original,
        removed + "202\n00:03:30,000 --> 00:03:31,000\nSurvivor line\n",
    )
    .unwrap();
    fs::write(
        &working,
        "1\n00:03:30,000 --> 00:03:31,000\nSurvivor line!\n",
    )
    .unwrap();
    let doc = action(
        &d,
        super::super::Action::Open {
            path: working.to_string_lossy().into(),
            discard: true,
        },
    );
    attach(&d, &original);
    assert_eq!(ready(&d).total, 202);
    let id = doc.cues[0].id;
    for (start, markers) in [(209000_u64, 0), (0, 200)] {
        let projection = d
            .review_action(ReviewAction::Projection {
                key: key(&d),
                ids: vec![id.try_into().unwrap()],
                start_ms: start.try_into().unwrap(),
                end_ms: 211000_u64.try_into().unwrap(),
            })
            .unwrap();
        assert!(
            projection
                .rows
                .iter()
                .any(|c| c.revised.iter().any(|cue| cue.cue_id == id))
        );
        assert_eq!(
            projection
                .rows
                .iter()
                .filter(|r| r.kind == engine::Kind::Removed)
                .count(),
            markers
        );
    }
}

#[test]
#[ignore = "measures trailing removal restoration"]
fn measure_trailing_removal_revert() {
    fn stamp(seconds: usize) -> String {
        format!(
            "{:02}:{:02}:{:02},000",
            seconds / 3600,
            seconds / 60 % 60,
            seconds % 60
        )
    }
    for n in [5_000, 10_000, 20_000, 50_000] {
        let dir = tempfile::tempdir().unwrap();
        let original = dir.path().join("o.srt");
        let working = dir.path().join("w.srt");
        let make = |count: usize| {
            (0..count)
                .map(|i| {
                    format!(
                        "{}\n{} --> {}\nline {i}\n\n",
                        i + 1,
                        stamp(2 * i),
                        stamp(2 * i + 1)
                    )
                })
                .collect::<String>()
        };
        fs::write(&original, make(n)).unwrap();
        fs::write(&working, make(n / 2)).unwrap();
        let d = Documents::default();
        action(
            &d,
            super::super::Action::Open {
                path: working.to_string_lossy().into(),
                discard: true,
            },
        );
        attach(&d, &original);
        let _ = ready(&d);
        let at = std::time::Instant::now();
        d.review_action(ReviewAction::Revert {
            key: key(&d),
            change_key: None,
            source_index: None,
            filter: Some(ReviewFilter::Kind(engine::Kind::Removed)),
        })
        .unwrap();
        println!(
            "Original {n}; working {}; removed {}; Revert Removed {:?}",
            n / 2,
            n / 2,
            at.elapsed()
        );
        assert_eq!(snapshot(&d).cues.len(), n);
    }
}

fn inspect_peer_revision(format: subtitle_formats::Format, local_text: &str, peer_text: &str) {
    use super::super::Action;
    use exchange::{ImportCase, ImportChoice, OutputKind};
    let dir = tempfile::tempdir().unwrap();
    let ext = format.extension();
    let original = dir.path().join(format!("original.{ext}"));
    let working = dir.path().join(format!("working.{ext}"));
    fs::write(&original, local_text).unwrap();
    fs::write(&working, local_text).unwrap();
    let d = Documents::default();
    action(
        &d,
        Action::Open {
            path: working.to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &original);

    let path = dir.path().join("incoming.vsfreview");
    d.publish_review(
        key(&d),
        &path,
        OutputKind::Package,
        "Local",
        0,
        Default::default(),
    )
    .unwrap();
    let mut p = vsf_application::review_file::read(&path).unwrap();
    let write_peer = |p: &mut review_package::Package, bytes| {
        p.revised = review_package::Subtitle::capture(&p.revised.name, format, bytes);
        fs::write(&path, p.write().unwrap()).unwrap();
    };
    let inspect = || {
        d.import_review(key(&d), &path, None)
            .unwrap()
            .inspection
            .unwrap()
    };

    // The working document is UTF-8/LF. Neither encoding nor EOL affects the case.
    let mut utf16 = vec![255, 254];
    utf16.extend(
        local_text
            .replace('\n', "\r\n")
            .encode_utf16()
            .flat_map(u16::to_le_bytes),
    );
    write_peer(&mut p, &utf16);
    assert_eq!(inspect().case, ImportCase::Same);
    write_peer(&mut p, peer_text.as_bytes());
    let info = inspect();
    assert_eq!(info.case, ImportCase::Different);
    d.import_review(
        key(&d),
        &path,
        Some((&info.digest, ImportChoice::UseTheirs, false)),
    )
    .unwrap();
    assert_eq!(inspect().case, ImportCase::Same);

    let exported_text = |name| {
        let out = dir.path().join(name);
        d.publish_review(
            key(&d),
            &out,
            OutputKind::Package,
            "Local",
            0,
            Default::default(),
        )
        .unwrap();
        vsf_application::review_file::read(&out)
            .unwrap()
            .revised
            .decode()
            .unwrap()
    };
    assert_eq!(exported_text("adopted.vsfreview"), peer_text.as_bytes());
    let restored = action(&d, Action::Undo);
    assert!(!restored.can_undo);
    assert_eq!(exported_text("undone.vsfreview"), local_text.as_bytes());
}

#[test]
fn import_preserves_vtt_identifiers_referenced_in_css() {
    let vtt = "WEBVTT\n\nSTYLE\n::cue(#speaker) { color: red }\n\nspeaker\n00:01.000 --> 00:02.000 align:start\nOne\n";
    inspect_peer_revision(
        subtitle_formats::Format::WebVtt,
        vtt,
        &vtt.replace("\nspeaker\n", "\nnarrator\n"),
    );
}

#[test]
fn import_preserves_srt_record_order() {
    let a = "1\n00:00:01,000 --> 00:00:02,000\nOne\n";
    let b = "2\n00:00:03,000 --> 00:00:04,000\nTwo\n";
    inspect_peer_revision(
        subtitle_formats::Format::Srt,
        &format!("{a}\n{b}\n"),
        &format!("{b}\n{a}\n"),
    );
}

#[test]
fn review_presentation_exposes_rating_codes_in_cue_order() {
    let (_dir, d, original, _) = fixture();
    fs::write(&original, ORIGINAL.replace("Original", &"x".repeat(100))).unwrap();
    attach(&d, &original);
    let page = ready(&d);
    let change = &page.rows[0];
    assert_ne!(
        change.original[0].duration_rating(),
        change.revised[0].duration_rating()
    );
    let result = d
        .review_action(ReviewAction::Query {
            presentation: true,
            expanded: vec![],
            key: key(&d),
            offset: 0,
            limit: 100,
            filter: None,
        })
        .unwrap();
    let rows = serde_json::to_value(result.presentation.unwrap()).unwrap();
    assert_eq!(
        rows["rows"][0]["bandChange"],
        serde_json::json!({
            "original": [change.original[0].duration_rating()],
            "revised": [change.revised[0].duration_rating()]
        })
    );
}

#[test]
fn confirmed_legacy_copy_and_package_keep_bytes_and_reading() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.srt");
    let copy = dir.path().join("copy.srt");
    let output = dir.path().join("review.vsfreview");
    let bytes = vsf_application::encoding::Codec::Central
        .encode(&ORIGINAL.replace("Original", "Příští vlak"))
        .unwrap();
    fs::write(&source, &bytes).unwrap();
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: source.to_string_lossy().into(),
            discard: false,
        },
    );
    action(&d, serde_json::from_value(serde_json::json!({"kind":"changeEncoding","change":{"kind":"reopen","codec":"windows-1250","backup":null}})).unwrap());
    d.review_action(ReviewAction::Start {
        key: key(&d),
        path: copy.to_string_lossy().into(),
        discard: false,
    })
    .unwrap();
    assert_eq!(snapshot(&d).cues[0].text, "Příští vlak");
    assert_eq!(fs::read(&copy).unwrap(), bytes);
    ready(&d);
    d.publish_review(
        key(&d),
        &output,
        OutputKind::Package,
        "Ana",
        0,
        Default::default(),
    )
    .unwrap();
    let package = vsf_application::review_file::read(&output).unwrap();
    let peer = Documents::default();
    let info = peer
        .import_review(key(&peer), &output, None)
        .unwrap()
        .inspection
        .unwrap();
    peer.import_review(
        key(&peer),
        &output,
        Some((&info.digest, exchange::ImportChoice::Open, true)),
    )
    .unwrap();
    assert_eq!(snapshot(&peer).cues[0].text, "Příští vlak");
    peer.shutdown_quality().unwrap();
    let cue = &snapshot(&d).cues[0];
    action(
        &d,
        super::super::Action::Edit {
            cue_id: cue.id,
            start_ms: cue.start_ms,
            end_ms: cue.end_ms,
            text: "東京".into(),
        },
    );
    ready(&d);
    let revised = dir.path().join("edited.vsfreview");
    d.publish_review(
        key(&d),
        &revised,
        OutputKind::Package,
        "Ana",
        0,
        Default::default(),
    )
    .unwrap();
    let edited = vsf_application::review_file::read(&revised).unwrap();
    assert_eq!(edited.original.decode().unwrap(), bytes);
    assert_eq!(edited.revised.codec, None);
    assert_eq!(
        edited.revised.parsed().unwrap().document.cues()[0].text(),
        "東京"
    );
    assert_eq!(fs::read(&copy).unwrap(), bytes);
    for file in [package.original, package.revised] {
        assert_eq!(file.decode().unwrap(), bytes);
        assert_eq!(
            file.parsed().unwrap().document.cues()[0].text(),
            "Příští vlak"
        );
    }
    assert_eq!(fs::read(source).unwrap(), bytes);
    d.shutdown_quality().unwrap();
}

fn reopen_latin9(d: &Documents) -> Snapshot {
    action(
        d,
        super::super::Action::ChangeEncoding {
            change: codecs::EncodingChange::Reopen {
                codec: Codec::Latin9,
                backup: None,
            },
        },
    )
}

#[test]
fn corrected_encoding_survives_replacing_the_open_original() {
    let (_dir, d, original, working) = fixture();
    let line = ORIGINAL.replace("Original", "Café 10€");
    let bytes = Codec::Latin9.encode(&line).unwrap();
    fs::write(&original, &bytes).unwrap();
    fs::write(&working, &line).unwrap();
    let open = |path: &Path| super::super::Action::Open {
        path: path.display().to_string(),
        discard: true,
    };
    action(&d, open(&original));
    assert_eq!(reopen_latin9(&d).cues[0].text, "Café 10€");
    let inspect = d
        .review_action(ReviewAction::Inspect {
            original: original.display().to_string(),
            revised: Some(working.display().to_string()),
        })
        .unwrap();
    assert!(inspect.revised_encoding.is_none());
    let preview = inspect.original_encoding.unwrap();
    assert!(preview.confirmed && preview.samples.is_empty());
    assert_eq!(preview.codec, Codec::Latin9);
    let encoding = serde_json::from_value::<codecs::SourceEncoding>(
        serde_json::json!({"sha256": preview.sha256, "codec": preview.codec}),
    )
    .unwrap();
    action(&d, open(&working));
    let attach = || ReviewAction::Attach {
        encoding: Some(encoding.clone()),
        path: original.display().to_string(),
        discard: false,
        key: key(&d),
    };
    fs::write(&original, &line).unwrap();
    assert!(matches!(
        d.review_action(attach()),
        Err(ReviewFailure::File(ReviewFileFailure::OriginalChanged))
    ));
    fs::write(&original, &bytes).unwrap();
    d.review_action(attach()).unwrap();
    assert_eq!(ready(&d).statistics.unwrap().changes, 0);
    assert_eq!(fs::read(original).unwrap(), bytes);
    assert_eq!(fs::read_to_string(working).unwrap(), line);
}

#[test]
fn corrected_encoding_stays_with_the_open_file_even_when_both_inputs_have_identical_bytes() {
    let (_dir, d, original, working) = fixture();
    let bytes = Codec::Latin9
        .encode(&ORIGINAL.replace("Original", "Café 10€"))
        .unwrap();
    fs::write(&original, &bytes).unwrap();
    fs::write(&working, &bytes).unwrap();
    action(
        &d,
        super::super::Action::Open {
            path: working.display().to_string(),
            discard: true,
        },
    );
    reopen_latin9(&d);
    let inspect = d
        .review_action(ReviewAction::Inspect {
            original: original.display().to_string(),
            revised: Some(working.display().to_string()),
        })
        .unwrap();
    let other = inspect.original_encoding.unwrap();
    let current = inspect.revised_encoding.unwrap();
    assert_eq!(other.sha256, current.sha256);
    assert!(!other.confirmed && !other.samples.is_empty());
    assert!(current.confirmed && current.samples.is_empty());
    assert_eq!(current.codec, Codec::Latin9);
}

#[test]
fn corrected_encoding_resets_local_pins_without_hiding_later_edits() {
    let (_dir, d, original, working) = fixture();
    let line = ORIGINAL.replace("Original", "Café 10€");
    fs::write(&working, Codec::Latin9.encode(&line).unwrap()).unwrap();
    action(
        &d,
        super::super::Action::Open {
            path: working.display().to_string(),
            discard: true,
        },
    );
    attach(&d, &original);
    ready(&d);
    let local = || {
        filtered(
            &d,
            0,
            scope(vec![engine::Kind::Added], 0, 3000, false, true),
        )
    };
    assert_eq!(local().total, 0);
    let reopened = reopen_latin9(&d);
    assert_eq!(reopened.cues[0].text, "Café 10€");
    assert_eq!(ready(&d).statistics.unwrap().changes, 1);
    assert_eq!(local().total, 0);
    action(
        &d,
        super::super::Action::Edit {
            cue_id: reopened.cues[0].id,
            start_ms: 1000,
            end_ms: 3000,
            text: "edited".into(),
        },
    );
    ready(&d);
    assert_eq!(local().context_rows, vec![0]);
    action(&d, super::super::Action::Undo);
    ready(&d);
    assert_eq!(local().total, 0);
}

#[test]
fn legacy_review_preview_binds_each_choice_to_its_file() {
    let (dir, docs, original, working) = fixture();
    let line = ORIGINAL.replace("Original", "Café 10€");
    let left = Codec::Latin9.encode(&line).unwrap();
    let right = Codec::Western.encode(&line).unwrap();
    fs::write(&original, &left).unwrap();
    fs::write(&working, &right).unwrap();
    let preview = docs
        .review_action(ReviewAction::Inspect {
            original: original.display().to_string(),
            revised: Some(working.display().to_string()),
        })
        .unwrap();
    let choose =
        |preview: EncodingPreview, codec| {
            assert!(preview.samples.iter().any(|sample| sample.codec == codec
                && sample.lines.iter().any(|line| line == "Café 10€")));
            serde_json::from_value::<codecs::SourceEncoding>(
                serde_json::json!({"sha256":preview.sha256, "codec":codec}),
            )
            .unwrap()
        };
    let a = choose(preview.original_encoding.unwrap(), Codec::Latin9);
    let b = choose(preview.revised_encoding.unwrap(), Codec::Western);
    let open = |encoding| super::super::Action::ChangeEncoding {
        change: codecs::EncodingChange::Review {
            path: working.display().to_string(),
            discard: true,
            encoding,
        },
    };
    let before = snapshot(&docs);
    assert!(
        docs.apply(open(a.clone()), before.generation, before.revision)
            .is_err()
    );
    assert_eq!(snapshot(&docs).generation, before.generation);
    let loaded = action(&docs, open(b));
    assert_eq!(loaded.cues[0].text, "Café 10€");
    let attach = || ReviewAction::Attach {
        encoding: Some(a.clone()),
        path: original.display().to_string(),
        discard: false,
        key: key(&docs),
    };
    fs::write(&original, &right).unwrap();
    assert!(docs.review_action(attach()).is_err());
    fs::write(&original, &left).unwrap();
    docs.review_action(attach()).unwrap();
    assert_eq!(ready(&docs).statistics.unwrap().changes, 0);
    let review = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .review
        .clone();
    let description = review.project_description(dir.path()).unwrap().unwrap();
    let project = description
        .load(dir.path(), &translation::ReferenceOverride::default())
        .ok()
        .unwrap();
    let stored = review.stored().unwrap().unwrap();
    let recovered = serde_json::from_slice::<Stored>(&serde_json::to_vec(&stored).unwrap())
        .unwrap()
        .restore()
        .unwrap();
    for context in [project, recovered] {
        let file = context.reference.reference.unwrap();
        assert_eq!(file.reference.legacy_codec(), Some(Codec::Latin9));
        assert_eq!(file.reference.original_bytes(), left);
        assert_eq!(file.reference.cues()[0].text(), "Café 10€");
    }
    assert_eq!(fs::read(original).unwrap(), left);
    assert_eq!(fs::read(working).unwrap(), right);
}

#[test]
fn translation_reference_is_guarded_and_only_visible_in_opted_in_html() {
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let row = ready(&d).rows.remove(0);
    d.review_action(ReviewAction::Comment {
        key: key(&d),
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: row.key.clone(),
            source_index: 0,
            text: "Check this line".into(),
        },
    })
    .unwrap();
    let threads = || {
        d.0.lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .review
            .discussion
            .threads
            .clone()
    };
    let saved_threads = threads();
    assert_eq!(saved_threads.len(), 1);
    let before = ready(&d);
    let path = dir.path().join("third.srt");
    fs::write(
        &path,
        ORIGINAL.replace("Original", "Secret <script>bad()</script> & text"),
    )
    .unwrap();
    let file = ReferenceFile::load(&path, || Ok(())).unwrap();
    let epoch = {
        let mut store = d.0.lock().unwrap();
        store.translation.epoch += 1;
        store.loaded.as_mut().unwrap().translation.reference = Some(file);
        SafeU64::try_from(store.translation.epoch).unwrap()
    };
    let rows = |epoch| {
        d.review_action(ReviewAction::ReferenceRows {
            key: before.key,
            epoch,
            indices: vec![0],
        })
    };
    let stale = SafeU64::try_from(epoch.get() + 1).unwrap();
    assert!(rows(stale).is_err());
    let lines = rows(epoch).unwrap().reference_rows.unwrap();
    assert!(lines[0][0].text.contains("Secret <script>"));
    let after = ready(&d);
    assert_eq!(after.rows, before.rows);
    assert_eq!(after.statistics, before.statistics);
    let export = |name: &str, reference_epoch, kind| {
        d.review_action(ReviewAction::Export {
            reference_epoch,
            output: Some(kind),
            author: "Reviewer".into(),
            key: key(&d),
            path: dir.path().join(name).display().to_string(),
            include_unchanged: false,
            utc_offset_minutes: 0,
        })
    };
    assert!(export("late.html", Some(stale), OutputKind::Readable).is_err());
    assert!(!dir.path().join("late.html").exists());
    assert!(export("private.vsfreview", Some(epoch), OutputKind::Package).is_err());
    for (name, choice) in [("default.html", None), ("context.html", Some(epoch))] {
        export(name, choice, OutputKind::Report).unwrap();
        let report = dir.path().join(name);
        let html = fs::read_to_string(&report).unwrap();
        assert_eq!(html.contains("Secret"), choice.is_some());
        assert_eq!(
            html.contains("Secret &lt;script&gt;bad()&lt;/script&gt; &amp; text"),
            choice.is_some()
        );
        assert!(!html.contains("<script>bad()"));
        let embedded = vsf_application::review_file::read(&report).unwrap();
        for attachment in [embedded.original, embedded.revised] {
            assert!(
                !String::from_utf8(attachment.decode().unwrap())
                    .unwrap()
                    .contains("Secret")
            );
        }
    }

    assert_eq!(threads(), saved_threads);
    ready(&d);
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: Some(row.key),
        source_index: Some(0),
        filter: None,
    })
    .unwrap();
    assert_eq!(snapshot(&d).cues[0].text, "Original");
    action(&d, super::super::Action::Undo);
    assert_eq!(snapshot(&d).cues[0].text, "Revised");
}

#[test]
fn review_scene_changes_are_guarded_transient_and_non_destructive() {
    let (dir, docs, original, working) = fixture();
    fs::write(
        &working,
        ORIGINAL
            .replace("01,000", "01,150")
            .replace("03,000", "03,150"),
    )
    .unwrap();
    action(
        &docs,
        super::super::Action::Open {
            path: working.display().to_string(),
            discard: true,
        },
    );
    attach(&docs, &original);
    let initial = ready(&docs);
    let saved = snapshot(&docs);
    let input = dir.path().join("cuts.scenechange");
    let load = |key, attach: bool| {
        docs.review_action(ReviewAction::SceneChanges {
            key,
            path: attach.then(|| input.display().to_string()),
        })
    };
    fs::write(&input, "00:00:01.100").unwrap();
    let first = load(initial.key, true).unwrap();
    assert_eq!(first.context.unwrap().scene_count, Some(1));
    let now = ready(&docs);
    let cut = &now.scene_windows[0].markers[0];
    assert!(cut.original && !cut.revised);
    fs::write(&input, "bad").unwrap();
    assert!(load(now.key, true).is_err());
    assert_eq!(ready(&docs).scene_windows[0].markers[0].ms, 1100);
    fs::write(&input, "00:00:03.050").unwrap();
    assert!(load(initial.key, true).is_err());
    assert_eq!(key(&docs), now.key);
    load(now.key, true).unwrap();
    let updated = ready(&docs);
    let cut = &updated.scene_windows[0].markers[0];
    assert!(!cut.original && cut.revised);
    let review = docs
        .0
        .lock()
        .unwrap()
        .loaded
        .as_ref()
        .unwrap()
        .review
        .clone();
    assert!(
        review
            .stored()
            .unwrap()
            .unwrap()
            .restore()
            .unwrap()
            .scenes
            .times()
            .is_empty()
    );
    let report = dir.path().join("review.html");
    docs.publish_review(
        updated.key,
        &report,
        OutputKind::Readable,
        "",
        0,
        Default::default(),
    )
    .unwrap();
    assert!(
        fs::read_to_string(report)
            .unwrap()
            .contains("Cut 00:00:03.050 · revised only")
    );
    load(updated.key, false).unwrap();
    assert!(load(updated.key, true).is_err());
    let end = ready(&docs);
    assert!(end.scene_windows.is_empty());
    assert_eq!(initial.rows, end.rows);
    assert_eq!(initial.statistics, end.statistics);
    let after = snapshot(&docs);
    assert_eq!(
        (after.revision, after.dirty, after.can_undo),
        (saved.revision, saved.dirty, saved.can_undo)
    );
}

fn scope(
    kinds: Vec<engine::Kind>,
    start: u64,
    end: u64,
    keep_discussed: bool,
    keep_local: bool,
) -> Option<ReviewFilter> {
    Some(ReviewFilter::Selection(operations::Selection {
        kinds,
        start_ms: Some(start.try_into().unwrap()),
        end_ms: Some(end.try_into().unwrap()),
        keep_discussed,
        keep_local,
    }))
}
fn filtered(d: &Documents, offset: u32, filter: Option<ReviewFilter>) -> ReviewReply {
    d.review_action(ReviewAction::Query {
        key: key(d),
        offset,
        limit: 100,
        presentation: true,
        expanded: vec![],
        filter,
    })
    .unwrap()
}
#[test]
fn scoped_partial_block_reverts_only_overlapping_members_and_undo_restores_all() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/comparison/block");
    let d = Documents::default();
    action(
        &d,
        super::super::Action::Open {
            path: dir.join("revised.srt").to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &dir.join("original.srt"));
    assert_eq!(ready(&d).total, 1);
    let range = || {
        scope(
            vec![engine::Kind::Timing, engine::Kind::Added],
            1200,
            3400,
            false,
            false,
        )
    };
    let page = filtered(&d, 0, range());
    assert_eq!(page.visible_indices, Some(vec![1, 2]));
    assert_eq!((page.total, page.matched), (2, 2));
    assert!(page.blocks.is_empty());
    let before = serde_json::to_value(snapshot(&d).cues).unwrap();
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: None,
        source_index: None,
        filter: range(),
    })
    .unwrap();
    assert_eq!(ready(&d).matched, 3);
    let after = serde_json::to_value(snapshot(&d).cues).unwrap();
    for i in 0..5 {
        assert_eq!(before[i] != after[i], i == 1 || i == 2);
    }
    let undone = action(&d, super::super::Action::Undo);
    assert_eq!(serde_json::to_value(undone.cues).unwrap(), before);
    assert_eq!(ready(&d).total, 1);
    assert_eq!(filtered(&d, 0, range()).rows, page.rows);
}
#[test]
fn scoped_local_and_resolved_pins_are_independent_and_never_expand_bulk_revert() {
    let (_dir, d, original, _) = fixture();
    attach(&d, &original);
    ready(&d);
    let pins = |talk, local| scope(vec![engine::Kind::Added], 0, 3000, talk, local);
    assert_eq!(filtered(&d, 0, pins(true, true)).total, 0);
    action(
        &d,
        super::super::Action::Edit {
            cue_id: snapshot(&d).cues[0].id,
            start_ms: 1000,
            end_ms: 3000,
            text: "local wording".into(),
        },
    );
    let row = ready(&d).rows.remove(0);
    assert_eq!(filtered(&d, 0, pins(false, true)).context_rows, vec![0]);
    assert_eq!(filtered(&d, 0, pins(true, false)).total, 0);
    let post = |edit| {
        d.review_action(ReviewAction::Comment {
            key: key(&d),
            author: "Ana".into(),
            edit,
        })
        .unwrap()
    };
    post(CommentEdit::Post {
        change_key: row.key,
        source_index: 0,
        text: "Check".into(),
    });
    let thread = ready(&d)
        .discussion
        .unwrap()
        .rows
        .into_values()
        .next()
        .unwrap()
        .remove(0);
    post(CommentEdit::Reply {
        thread_id: thread.id,
        event: review_package::Event::Resolve,
        text: None,
    });
    assert_eq!(ready(&d).discussion.unwrap().open, 0);
    let page = filtered(&d, 0, pins(true, false));
    assert_eq!((page.total, page.matched), (1, 0));
    assert_eq!(filtered(&d, 0, pins(true, true)).context_rows, vec![0]);
    assert_eq!(
        filtered(&d, 0, scope(vec![], 3000, 4000, true, true)).total,
        0
    );
    assert!(
        d.review_action(ReviewAction::Revert {
            key: key(&d),
            change_key: None,
            source_index: None,
            filter: pins(true, true)
        })
        .is_err()
    );
    assert_eq!(snapshot(&d).cues[0].text, "local wording");
    action(&d, super::super::Action::Undo);
    ready(&d);
    assert_eq!(filtered(&d, 0, pins(false, true)).total, 0);
}
#[test]
fn scoped_navigation_pages_duplicate_removals_in_both_directions() {
    let (_dir, d, original, _) = fixture();
    let mut text = String::new();
    for i in 0..205 {
        let t = i + 5;
        let q = format!(
            "{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},500\nLine {i}\n\n",
            i + 2,
            t / 60,
            t % 60,
            t / 60,
            t % 60
        );
        text.push_str(&q);
        if i == 99 {
            text.push_str(&q);
        }
    }
    fs::write(&original, format!("{ORIGINAL}{text}")).unwrap();
    attach(&d, &original);
    ready(&d);
    let range = || scope(vec![engine::Kind::Removed], 5000, 210000, false, false);
    let pages: Vec<_> = [0, 100, 200]
        .map(|offset| filtered(&d, offset, range()))
        .into_iter()
        .flat_map(|p| p.rows)
        .collect();
    assert_eq!(pages.len(), 206);
    assert_eq!(pages[99].key, pages[100].key);
    let capture = key(&d);
    for (i, j) in [(99, 100), (100, 99), (199, 200), (200, 199)] {
        let r = d
            .review_action(ReviewAction::Navigate {
                key: capture,
                expanded: vec![],
                filter: range(),
                cue_id: None,
                forward: j > i,
                from: Some(NavigationStop {
                    capture,
                    change_key: pages[i].key.clone(),
                    source_index: pages[i].original[0].source_index,
                }),
            })
            .unwrap();
        assert_eq!(r.position, Some(j as u32 + 1));
        assert_eq!(r.rows[0], pages[j]);
    }
    assert_eq!(
        filtered(
            &d,
            0,
            scope(vec![engine::Kind::Removed], 0, 5000, false, false)
        )
        .total,
        0
    );
}

#[test]
fn scoped_combined_revert_leaves_visible_local_timing_context_intact() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/comparison/block");
    let d = Documents::default();
    let opened = action(
        &d,
        super::super::Action::Open {
            path: dir.join("revised.srt").to_string_lossy().into(),
            discard: false,
        },
    );
    attach(&d, &dir.join("original.srt"));
    for (i, start_ms, end_ms, text) in [
        (0, 400, 1200, "Edited line 0"),
        (1, 1450, 2200, "Scene line 1"),
    ] {
        action(
            &d,
            super::super::Action::Edit {
                cue_id: opened.cues[i].id,
                start_ms,
                end_ms,
                text: text.into(),
            },
        );
    }
    ready(&d);
    let combined = || scope(vec![engine::Kind::TextAndTiming], 0, 6000, false, true);
    let page = filtered(&d, 0, combined());
    assert_eq!((page.total, page.matched), (2, 1));
    assert_eq!(page.context_rows, vec![1]);
    let before = serde_json::to_value(snapshot(&d).cues).unwrap();
    d.review_action(ReviewAction::Revert {
        key: key(&d),
        change_key: None,
        source_index: None,
        filter: combined(),
    })
    .unwrap();
    let after = serde_json::to_value(snapshot(&d).cues).unwrap();
    assert_ne!(before[0], after[0]);
    assert_eq!(
        before.as_array().unwrap()[1..],
        after.as_array().unwrap()[1..]
    );
    let undone = action(&d, super::super::Action::Undo);
    assert_eq!(serde_json::to_value(undone.cues).unwrap(), before);
}

#[test]
fn copy_review_requires_current_keys_and_separate_consent_for_private_context() {
    use crate::clipboard::{Error, TextClipboard};
    use std::cell::RefCell;
    struct Capture(RefCell<String>);
    impl TextClipboard for Capture {
        fn read(&self) -> std::result::Result<String, Error> {
            Ok(self.0.borrow().clone())
        }
        fn write(&self, text: String) -> std::result::Result<(), Error> {
            self.0.replace(text);
            Ok(())
        }
    }
    let clipboard = Capture(RefCell::new("Untouched".into()));
    let (dir, d, original, _) = fixture();
    attach(&d, &original);
    let initial = ready(&d);
    d.review_action(ReviewAction::Comment {
        key: initial.key,
        author: "Ana".into(),
        edit: CommentEdit::Post {
            change_key: initial.rows[0].key.clone(),
            source_index: 0,
            text: "Private note".into(),
        },
    })
    .unwrap();
    let page = ready(&d);
    let path = dir.path().join("third.srt");
    fs::write(&path, ORIGINAL.replace("Original", "Secret context")).unwrap();
    let file = ReferenceFile::load(&path, || Ok(())).unwrap();
    let epoch = {
        let mut store = d.0.lock().unwrap();
        store.translation.epoch += 1;
        store.loaded.as_mut().unwrap().translation.reference = Some(file);
        SafeU64::try_from(store.translation.epoch).unwrap()
    };
    assert!(
        d.copy_review_to(&clipboard, initial.key, 0, true, None)
            .is_err()
    );
    assert!(
        d.copy_review_to(&clipboard, page.key, 1, false, None)
            .is_err()
    );
    assert!(
        d.copy_review_to(
            &clipboard,
            page.key,
            0,
            false,
            Some((epoch.get() + 1).try_into().unwrap())
        )
        .is_err()
    );
    assert_eq!(clipboard.read().unwrap(), "Untouched");
    let plain = "Original\n#1  00:00:01.000 → 00:00:03.000\nOriginal\n\nRevised\n#1  00:00:01.000 → 00:00:03.000\nRevised\n\nIn +0 ms · Out +0 ms";
    for (discussion, reference, suffix) in [
        (true, None, "\n\nDiscussion\nAna — Private note"),
        (false, Some(epoch), "\n\nReference #1\nSecret context"),
        (false, None, ""),
    ] {
        d.copy_review_to(&clipboard, page.key, 0, discussion, reference)
            .unwrap();
        assert_eq!(clipboard.read().unwrap(), format!("{plain}{suffix}"));
    }
    assert_eq!(ready(&d).rows, page.rows);
}
