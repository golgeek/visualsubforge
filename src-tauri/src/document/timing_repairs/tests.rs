use super::*;
use crate::{quality_profile::Policy, scenes::Scenes};
use std::sync::mpsc;

pub(super) fn fixture() -> (tempfile::TempDir, Documents, Scenes) {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("source.srt");
    fs::write(&path, "\u{feff}1\r\n00:00:01,000 --> 00:00:03,000\r\n{\\i1}First é 😀\r\n\r\n2\r\n00:00:04,050 --> 00:00:06,050\r\nSecond\r\n\r\n3\r\n00:00:08,000 --> 00:00:10,000\r\n{\\k20}Timed\r\n\r\n").unwrap();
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
    let mut profile =
        Profile::default().custom("scene-owner-test".into(), "Scene owner test".into());
    profile.rules.speed.enabled = false;
    docs.initialize_quality(Policy::new(profile, Default::default()).unwrap())
        .unwrap();
    let scenes = Scenes::default();
    scenes.test_completed(7, vec![1., 4., 6., 8.], false);
    (directory, docs, scenes)
}
pub(super) fn start(docs: &Documents, scenes: &Scenes) -> u64 {
    let doc = docs.apply(Action::Status, 0, 0).unwrap();
    docs.timing_fix_start(
        doc.generation,
        doc.revision,
        scenes.capture_quality(7, true).unwrap(),
        Input::preset(false, false, true),
    )
    .unwrap()
}
pub(super) fn ready(docs: &Documents, id: u64) -> FixView {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let view = docs.timing_fix_view(id, 0, 100).unwrap();
        if view.phase == Phase::Reviewing {
            return view;
        }
        assert_eq!(view.phase, Phase::Preparing, "{:?}", view.error);
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(1));
    }
}
fn value(docs: &Documents) -> serde_json::Value {
    serde_json::to_value(docs.apply(Action::Status, 0, 0).unwrap()).unwrap()
}
#[test]
fn bounded_preview_acceptance_history_and_exact_save_preserve_all_source_data() {
    let (dir, docs, scenes) = fixture();
    let source = fs::read(dir.path().join("source.srt")).unwrap();
    let before = value(&docs);
    let id = start(&docs, &scenes);
    let view = ready(&docs, id);
    assert_eq!((view.total, view.changed, view.manual_count), (2, 2, 1));
    assert_eq!(view.coverage, Some(engine::scene::SceneCoverage::Checked));
    assert_eq!((view.before.total, view.after.total), (4, 1));
    assert_eq!(value(&docs), before);
    let page = docs.timing_fix_view(id, 1, 1).unwrap();
    assert_eq!(page.rows.len(), 1);
    assert_eq!(page.rows[0].cue_index, 1);
    assert!(docs.timing_fix_view(id, 0, 201).is_err());
    let accepted = docs.timing_repair_accept(id, Purpose::Fix).unwrap();
    assert_eq!(accepted.revision, 1);
    assert_eq!(
        accepted
            .cues
            .iter()
            .map(|c| (c.start_ms, c.end_ms))
            .collect::<Vec<_>>(),
        [(1130, 3000), (4130, 5870), (8000, 10000)]
    );
    for (i, cue) in accepted.cues.iter().enumerate() {
        assert_eq!(cue.text, before["cues"][i]["text"]);
        assert_eq!(cue.id, before["cues"][i]["id"]);
    }
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    assert_eq!(
        docs.timing_fix_view(id, 0, 100).unwrap().phase,
        Phase::Accepted
    );
    let undone = docs.apply(Action::Undo, 1, 1).unwrap();
    assert_eq!(serde_json::to_value(&undone.cues).unwrap(), before["cues"]);
    assert!(!undone.can_undo && !undone.dirty);
    let redone = docs.apply(Action::Redo, 1, 2).unwrap();
    assert_eq!(
        serde_json::to_value(&redone.cues).unwrap(),
        serde_json::to_value(&accepted.cues).unwrap()
    );
    let output = dir.path().join("copy.srt");
    docs.apply(
        Action::Save {
            path: Some(output.to_string_lossy().into_owned()),
        },
        1,
        3,
    )
    .unwrap();
    let expected = String::from_utf8(source.clone())
        .unwrap()
        .replace("00:00:01,000", "00:00:01,130")
        .replace("00:00:04,050", "00:00:04,130")
        .replace("00:00:06,050", "00:00:05,870");
    assert_eq!(fs::read(&output).unwrap(), expected.as_bytes());
    assert_eq!(fs::read(dir.path().join("source.srt")).unwrap(), source);
    let reopened = Documents::default()
        .apply(
            Action::Open {
                path: output.to_string_lossy().into_owned(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
    assert_eq!(
        serde_json::to_value(reopened.cues).unwrap(),
        serde_json::to_value(accepted.cues).unwrap()
    );
}
#[test]
fn profile_history_document_and_scene_replacement_prevent_stale_acceptance() {
    let (_dir, docs, scenes) = fixture();
    let id = start(&docs, &scenes);
    ready(&docs, id);
    let (key, _) = docs.timing_repair_context(id, Purpose::Fix).unwrap();
    scenes.test_completed(7, vec![2.], true);
    assert!(
        scenes
            .with_quality_current(key, crate::timing_review::SCENE_CHANGED, || docs
                .timing_repair_accept(id, Purpose::Fix))
            .is_err()
    );
    assert_eq!(value(&docs)["revision"], 0);
    docs.timing_repair_cancel(id, Purpose::Fix).unwrap();
    let id = start(&docs, &scenes);
    ready(&docs, id);
    docs.reset_quality().unwrap();
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    assert_eq!(
        docs.timing_fix_view(id, 0, 100).unwrap().phase,
        Phase::Stale
    );
    let id = start(&docs, &scenes);
    ready(&docs, id);
    docs.apply(
        Action::Edit {
            cue_id: 1,
            start_ms: 1000,
            end_ms: 3000,
            text: "Changed".into(),
        },
        1,
        0,
    )
    .unwrap();
    docs.apply(Action::Undo, 1, 1).unwrap();
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    let id = start(&docs, &scenes);
    ready(&docs, id);
    docs.apply(Action::Close { discard: true }, 1, 2).unwrap();
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
}
#[test]
fn failed_saves_and_recovery_resync_protection_survive_acceptance_and_undo() {
    let (dir, docs, scenes) = fixture();
    {
        let mut store = docs.0.lock().unwrap();
        let loaded = store.loaded_mut().unwrap();
        loaded.resynced = true;
        loaded.recovered = true;
    }
    let id = start(&docs, &scenes);
    ready(&docs, id);
    let accepted = docs.timing_repair_accept(id, Purpose::Fix).unwrap();
    assert!(accepted.requires_save_as);
    let before = value(&docs);
    assert!(
        docs.apply(
            Action::Save {
                path: Some(dir.path().to_string_lossy().into_owned())
            },
            1,
            1
        )
        .is_err()
    );
    assert_eq!(value(&docs), before);
    assert!(docs.apply(Action::Undo, 1, 1).unwrap().requires_save_as);
}
#[tokio::test]
async fn timing_start_reports_worker_busy_until_the_cancelled_worker_finishes() {
    let (_dir, docs, scenes) = fixture();
    let (entered, started) = mpsc::channel();
    let (release, wait) = mpsc::channel();
    let id = {
        let mut store = docs.0.lock().unwrap();
        let key = store.quality_key().unwrap();
        let profile = store.quality.context().profile;
        store
            .timing_repairs
            .launch(
                key,
                scenes.capture_quality(7, true).unwrap(),
                Operation::Fix(Input::preset(false, false, true)),
                profile,
                move |cancel, _| {
                    entered.send(cancel).unwrap();
                    wait.recv_timeout(Duration::from_secs(5)).unwrap();
                    Err(engine::Error::Invalid("Injected failure".into()))
                },
            )
            .unwrap()
    };
    let cancel = started.recv_timeout(Duration::from_secs(5)).unwrap();
    docs.timing_repair_cancel(id, Purpose::Fix).unwrap();
    assert!(cancel.load(Ordering::Relaxed));
    let refusal = docs
        .timing_fix_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            Input::preset(false, false, true),
        )
        .unwrap_err();
    assert_eq!(refusal.kind, TimingStartKind::WorkerBusy);
    assert_eq!(
        refusal.message,
        "Wait for the current timing proposal to finish cancelling"
    );
    let automatic = docs
        .cue_fixes_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        )
        .unwrap_err();
    assert_eq!(automatic.kind, TimingStartKind::WorkerBusy);
    let mut wait = Box::pin(docs.timing_slot_wait(automatic.wait_id.unwrap().get()));
    tokio::select! {
        biased;
        result = &mut wait => panic!("Worker is still cancelling: {result:?}"),
        () = std::future::ready(()) => {}
    }
    let owner_ticket = docs
        .timing_proposal_watch(id, Purpose::Fix, TimingSignal::Finished)
        .unwrap()
        .unwrap();
    let mut owner = Box::pin(docs.timing_slot_wait(owner_ticket.get()));
    tokio::select! {
        biased;
        result = &mut owner => panic!("Owner woke before worker finish: {result:?}"),
        () = std::future::ready(()) => {}
    }
    release.send(()).unwrap();
    tokio::time::timeout(Duration::from_secs(1), owner)
        .await
        .unwrap()
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), wait)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        docs.timing_fix_view(id, 0, 100).unwrap().phase,
        Phase::Cancelled
    );
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    let next = start(&docs, &scenes);
    ready(&docs, next);
    docs.timing_repair_cancel(id, Purpose::Fix).unwrap();
    assert_eq!(
        docs.timing_fix_view(next, 0, 100).unwrap().phase,
        Phase::Reviewing
    );
}
#[test]
fn shutdown_joins_the_timing_worker_outside_the_lock() {
    let (_dir, docs, scenes) = fixture();
    let clone = docs.clone();
    let (entered, started) = mpsc::channel();
    {
        let mut store = docs.0.lock().unwrap();
        let key = store.quality_key().unwrap();
        let profile = store.quality.context().profile;
        store
            .timing_repairs
            .launch(
                key,
                scenes.capture_quality(7, true).unwrap(),
                Operation::Fix(Input::preset(false, false, true)),
                profile,
                move |cancel, _| {
                    entered.send(()).unwrap();
                    let end = Instant::now() + Duration::from_secs(5);
                    while !cancel.load(Ordering::Relaxed) && Instant::now() < end {
                        std::thread::yield_now();
                    }
                    assert!(cancel.load(Ordering::Relaxed));
                    clone.0.lock().unwrap().snapshot(); // shutdown cannot hold the document mutex while joining
                    Err(engine::Error::Invalid("Shutdown".into()))
                },
            )
            .unwrap();
    }
    started.recv_timeout(Duration::from_secs(5)).unwrap();
    docs.shutdown_quality().unwrap();
    assert!(docs.0.lock().unwrap().timing_repairs.job.is_none());
    assert!(
        docs.timing_fix_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            Input::preset(false, false, true)
        )
        .is_err()
    );
}

#[test]
fn worker_failure_is_visible_and_a_new_preview_can_recover() {
    let (_dir, docs, scenes) = fixture();
    let id = {
        let mut store = docs.0.lock().unwrap();
        let key = store.quality_key().unwrap();
        let profile = store.quality.context().profile;
        store
            .timing_repairs
            .launch(
                key,
                scenes.capture_quality(7, true).unwrap(),
                Operation::Fix(Input::preset(false, false, true)),
                profile,
                |_, _| Err(engine::Error::Invalid("Injected failure".into())),
            )
            .unwrap()
    };
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let view = docs.timing_fix_view(id, 0, 100).unwrap();
        if view.phase == Phase::Failed {
            assert_eq!(view.error.as_deref(), Some("Injected failure"));
            break;
        }
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    let next = start(&docs, &scenes);
    assert_eq!(ready(&docs, next).changed, 2);
}

fn ready_cue_fixes(docs: &Documents, id: u64) -> crate::cue_fixes::CueFixesView {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let view = docs.cue_fixes_view(id).unwrap();
        if view.phase == Phase::Reviewing {
            return view;
        }
        assert_eq!(view.phase, Phase::Preparing, "{:?}", view.error);
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(1));
    }
}
#[test]
fn cue_fixes_use_one_history_entry_selected_scope_and_purpose_guard() {
    let (_dir, docs, scenes) = fixture();
    let before = docs.apply(Action::Status, 0, 0).unwrap();
    let id = docs
        .cue_fixes_start(
            before.generation,
            before.revision,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        )
        .unwrap();
    let view = ready_cue_fixes(&docs, id);
    assert_eq!(view.cue_id.as_deref(), Some("1"));
    assert!(view.fixed > 0);
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    assert!(docs.timing_fix_view(id, 0, 100).is_err());
    let after = docs.cue_fixes_accept(id).unwrap();
    assert_eq!(after.revision, before.revision + 1);
    assert_ne!(after.cues[0].start_ms, before.cues[0].start_ms);
    assert_eq!(
        view.start_delta_ms.get(),
        after.cues[0].start_ms as i64 - before.cues[0].start_ms as i64
    );
    assert_eq!(view.end_delta_ms.get(), 0);
    assert!(!view.reflowed);
    assert_eq!(view.language_corrections, 0);
    assert_eq!(
        serde_json::to_value(&after.cues[1..]).unwrap(),
        serde_json::to_value(&before.cues[1..]).unwrap()
    );
    assert!(docs.cue_fixes_accept(id).is_err());
    let undone = docs
        .apply(Action::Undo, after.generation, after.revision)
        .unwrap();
    assert_eq!(
        serde_json::to_value(&undone.cues).unwrap(),
        serde_json::to_value(&before.cues).unwrap()
    );
    assert!(!undone.can_undo);
    let redone = docs
        .apply(Action::Redo, undone.generation, undone.revision)
        .unwrap();
    assert_eq!(
        serde_json::to_value(&redone.cues).unwrap(),
        serde_json::to_value(&after.cues).unwrap()
    );
}
#[test]
fn changed_document_and_cancelled_cue_fix_cannot_commit() {
    let (_dir, docs, scenes) = fixture();
    let before = docs.apply(Action::Status, 0, 0).unwrap();
    let start = || {
        docs.cue_fixes_start(
            before.generation,
            before.revision,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        )
        .unwrap()
    };
    let id = start();
    ready_cue_fixes(&docs, id);
    docs.timing_repair_cancel(id, Purpose::CueFixes).unwrap();
    assert!(docs.cue_fixes_accept(id).is_err());
    let id = start();
    ready_cue_fixes(&docs, id);
    docs.apply(
        Action::Edit {
            cue_id: 1,
            start_ms: 1000,
            end_ms: 3000,
            text: "Changed".into(),
        },
        before.generation,
        before.revision,
    )
    .unwrap();
    assert!(docs.cue_fixes_accept(id).is_err());
    let expired = docs.cue_fixes_view(id).unwrap();
    assert_eq!(expired.phase, Phase::Stale);
    assert_eq!(expired.cue_id, None);
    assert_eq!(expired.fixed, 0);
    assert_eq!(expired.start_delta_ms.get(), 0);
}

#[test]
fn changing_saved_policy_retires_ready_fix() {
    let (_dir, docs, scenes) = fixture();
    let id = start(&docs, &scenes);
    assert_eq!(ready(&docs, id).phase, Phase::Reviewing);
    docs.set_timing_options(timing_fix::Options {
        start_tolerance_ms: 120,
        ..Default::default()
    })
    .unwrap();
    assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
    assert_eq!(docs.apply(Action::Status, 0, 0).unwrap().revision, 0);
}

#[test]
fn timing_start_reports_policy_changed_when_the_request_uses_old_options() {
    let (_dir, docs, scenes) = fixture();
    docs.set_timing_options(timing_fix::Options {
        start_tolerance_ms: 120,
        ..Default::default()
    })
    .unwrap();
    let doc = docs.apply(Action::Status, 0, 0).unwrap();
    let refusal = docs
        .timing_fix_start(
            doc.generation,
            doc.revision,
            scenes.capture_quality(7, true).unwrap(),
            Input::preset(false, false, true),
        )
        .unwrap_err();
    assert_eq!(refusal.kind, TimingStartKind::PolicyChanged);
    assert_eq!(
        refusal.message,
        "Timing policy changed before preview; try again"
    );
}

#[test]
fn headless_review_matches_real_desktop_owner_pages() {
    use vsf_application::timing_files;
    let (dir, docs, scenes) = fixture();
    let id = start(&docs, &scenes);
    let desktop = ready(&docs, id);
    let manual = docs
        .timing_fix_view_for_cues(id, 0, 100, Section::Manual, None)
        .unwrap();
    let profile = docs.0.lock().unwrap().quality.context().profile;
    let preset = dir.path().join("profile.vsfpreset");
    let cuts = dir.path().join("scenes.json");
    fs::write(&preset, serde_json::to_vec(&profile).unwrap()).unwrap();
    fs::write(&cuts, br#"{"version":1,"cutsMs":[1000,4000,6000,8000]}"#).unwrap();
    let source = dir.path().join("source.srt");
    let headless = timing_files::preview(
        timing_files::Request {
            subtitles: &source,
            profile: preset.to_str().unwrap(),
            scenes: Some(&cuts),
            without_scenes: false,
            families: timing_fix::Families {
                gaps: false,
                speed: false,
                shots: true,
            },
            options: Default::default(),
            cues: vec![],
        },
        &AtomicBool::new(false),
    )
    .unwrap();
    let r = headless.report();
    assert_eq!(desktop.withheld_all, r.withheld_all);
    for (desktop_row, file_row) in desktop.rows.iter().zip(&r.changes) {
        assert_eq!(desktop_row.unit.depends_on, file_row.unit.depends_on);
        assert_eq!(
            desktop_row.unit.conflicts_with,
            file_row.unit.conflicts_with
        );
        assert_eq!(desktop_row.unit.effects.len(), file_row.unit.effects.len());
    }
    let published = dir.path().join("published.srt");
    headless
        .publish(&published, &r.review_id, &AtomicBool::new(false))
        .unwrap();
    let accepted = docs.timing_repair_accept(id, Purpose::Fix).unwrap();
    let saved = dir.path().join("saved.srt");
    docs.apply(
        Action::Save {
            path: Some(saved.to_string_lossy().into_owned()),
        },
        accepted.generation,
        accepted.revision,
    )
    .unwrap();
    assert_eq!(fs::read(saved).unwrap(), fs::read(published).unwrap());
    assert_eq!(
        serde_json::to_value((
            desktop
                .rows
                .into_iter()
                .map(timing_files::ChangeRow::from)
                .collect::<Vec<_>>(),
            &manual.manual,
            desktop.before,
            desktop.after
        ))
        .unwrap(),
        serde_json::to_value((&r.changes, &r.manual, r.before, r.after)).unwrap()
    );
}
#[test]
fn automatic_cue_preview_leaves_the_open_timing_review_readable_and_acceptable() {
    for purpose in [Purpose::Fix, Purpose::Batch] {
        let (_dir, docs, scenes) = fixture();
        let id = if purpose == Purpose::Fix {
            let id = start(&docs, &scenes);
            ready(&docs, id);
            id
        } else {
            let id = batch_tests::start(&docs, &scenes, 125);
            assert_eq!(batch_tests::ready(&docs, id).phase, Phase::Reviewing);
            id
        };
        let automatic = docs.cue_fixes_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        );
        assert_eq!(automatic.unwrap_err().kind, TimingStartKind::ReviewOpen);
        assert!(docs.timing_repair_context(id, purpose).is_ok());
        let accepted = docs.timing_repair_accept(id, purpose).unwrap();
        assert_eq!(accepted.revision, 1);
        let next = docs
            .cue_fixes_start(
                1,
                1,
                scenes.capture_quality(7, true).unwrap(),
                CueId(1),
                Origin::Automatic,
            )
            .unwrap();
        assert_eq!(ready_cue_fixes(&docs, next).phase, Phase::Reviewing);
    }
}

#[test]
fn automatic_cue_preview_resumes_after_cancel_on_the_same_revision() {
    let (_dir, docs, scenes) = fixture();
    let id = start(&docs, &scenes);
    let revision = ready(&docs, id).key.revision.get();
    let automatic = || {
        docs.cue_fixes_start(
            1,
            revision,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        )
    };
    assert_eq!(automatic().unwrap_err().kind, TimingStartKind::ReviewOpen);
    docs.timing_repair_cancel(id, Purpose::Fix).unwrap();
    let resumed = ready_cue_fixes(&docs, automatic().unwrap());
    assert_eq!(resumed.phase, Phase::Reviewing);
    assert_eq!(resumed.key.revision.get(), revision);
}

#[test]
fn explicit_timing_preview_replaces_the_previous_review() {
    let (_dir, docs, scenes) = fixture();
    let old = start(&docs, &scenes);
    ready(&docs, old);
    let next = batch_tests::start(&docs, &scenes, 125);
    assert_eq!(batch_tests::ready(&docs, next).phase, Phase::Reviewing);
    assert!(docs.timing_fix_view(old, 0, 100).is_err());
    assert_eq!(docs.batch_timing_accept(next).unwrap().revision, 1);
}

#[test]
fn user_requested_cue_preview_can_replace_a_timing_review() {
    let (_dir, docs, scenes) = fixture();
    let old = start(&docs, &scenes);
    ready(&docs, old);
    let next = docs
        .cue_fixes_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::User,
        )
        .unwrap();
    assert_eq!(ready_cue_fixes(&docs, next).phase, Phase::Reviewing);
    assert!(docs.timing_fix_view(old, 0, 100).is_err());
    assert_eq!(docs.cue_fixes_accept(next).unwrap().revision, 1);
}

fn refused_ticket(docs: &Documents, scenes: &Scenes) -> u64 {
    let error = docs
        .cue_fixes_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            CueId(1),
            Origin::Automatic,
        )
        .unwrap_err();
    assert_eq!(error.kind, TimingStartKind::ReviewOpen);
    error.wait_id.unwrap().get()
}

#[tokio::test]
async fn slot_wait_observes_every_review_exit_before_or_after_registration() {
    enum Exit {
        Accept,
        Cancel,
        Replace,
        Edit,
        Close,
        Policy,
        TimingOptions,
        Shutdown,
    }
    for exit in [
        Exit::Accept,
        Exit::Cancel,
        Exit::Replace,
        Exit::Edit,
        Exit::Close,
        Exit::Policy,
        Exit::TimingOptions,
        Exit::Shutdown,
    ] {
        let (_dir, docs, scenes) = fixture();
        let id = start(&docs, &scenes);
        ready(&docs, id);
        let early = refused_ticket(&docs, &scenes);
        let late = refused_ticket(&docs, &scenes);
        let owner = docs
            .timing_proposal_watch(id, Purpose::Fix, TimingSignal::Released)
            .unwrap()
            .unwrap()
            .get();
        assert!(
            docs.timing_proposal_watch(id, Purpose::Batch, TimingSignal::Released)
                .unwrap()
                .is_none()
        );
        let mut owning_wait = Box::pin(docs.timing_slot_wait(owner));
        tokio::select! {
            biased;
            result = &mut owning_wait => panic!("Owner released while still reviewing: {result:?}"),
            () = std::future::ready(()) => {}
        }
        let mut waiting = Box::pin(docs.timing_slot_wait(early));
        // Poll once so the command has subscribed. It must yield with the
        // document unlocked, allowing the operation that releases the slot.
        tokio::select! {
            biased;
            result = &mut waiting => panic!("Review still open: {result:?}"),
            () = std::future::ready(()) => {}
        }
        assert!(docs.0.try_lock().is_ok());
        match exit {
            Exit::Accept => {
                docs.timing_repair_accept(id, Purpose::Fix).unwrap();
            }
            Exit::Cancel => docs.timing_repair_cancel(id, Purpose::Fix).unwrap(),
            Exit::Replace => {
                batch_tests::start(&docs, &scenes, 125);
            }
            Exit::Edit => {
                docs.apply(
                    Action::Edit {
                        cue_id: 1,
                        start_ms: 1000,
                        end_ms: 3000,
                        text: "Changed".into(),
                    },
                    1,
                    0,
                )
                .unwrap();
            }
            Exit::Close => {
                docs.apply(Action::Close { discard: true }, 1, 0).unwrap();
            }
            Exit::Policy => {
                docs.reset_quality().unwrap();
            }
            Exit::TimingOptions => docs
                .set_timing_options(timing_fix::Options {
                    start_tolerance_ms: 120,
                    ..Default::default()
                })
                .unwrap(),
            Exit::Shutdown => docs.shutdown_timing_repairs().unwrap(),
        }
        tokio::time::timeout(Duration::from_secs(1), async {
            owning_wait.await.unwrap();
            if let Some(late_owner) = docs
                .timing_proposal_watch(id, Purpose::Fix, TimingSignal::Released)
                .unwrap()
            {
                docs.timing_slot_wait(late_owner.get()).await.unwrap();
            }
            assert!(docs.timing_repair_accept(id, Purpose::Fix).is_err());
            waiting.await.unwrap();
            docs.timing_slot_wait(late).await.unwrap();
        })
        .await
        .expect("Review release was missed");
    }
}

#[tokio::test]
async fn withdrawing_one_slot_wait_preserves_the_review_and_other_waiters() {
    let (_dir, docs, scenes) = fixture();
    let id = start(&docs, &scenes);
    ready(&docs, id);
    let first = docs
        .timing_proposal_watch(id, Purpose::Fix, TimingSignal::Released)
        .unwrap()
        .unwrap()
        .get();
    let second = refused_ticket(&docs, &scenes);
    docs.timing_slot_cancel_wait(first).unwrap();
    tokio::time::timeout(Duration::from_secs(1), docs.timing_slot_wait(first))
        .await
        .unwrap()
        .unwrap();
    let mut remaining = Box::pin(docs.timing_slot_wait(second));
    tokio::select! {
        biased;
        result = &mut remaining => panic!("Withdrawing another wait released this one: {result:?}"),
        () = std::future::ready(()) => {}
    }
    docs.timing_repair_accept(id, Purpose::Fix).unwrap();
    tokio::time::timeout(Duration::from_secs(1), remaining)
        .await
        .unwrap()
        .unwrap();
}

fn apply_capture(
    docs: &Documents,
    scenes: &Scenes,
    id: u64,
    purpose: Purpose,
) -> std::result::Result<Snapshot, TimingApplyError> {
    let current = scenes.capture_quality(7, true)?;
    docs.revalidate_timing_scene(id, purpose, &current)?;
    crate::timing_review::commit_review(docs, scenes, &current, id, purpose)
}

#[test]
fn promotion_revalidates_exact_checked_units_and_the_document_commits_once() {
    let (_dir, docs, _) = fixture();
    let scenes = Scenes::default();
    scenes.test_quick(7, vec![1., 4., 6.]);
    let start = |toggled| {
        docs.timing_fix_start(
            1,
            0,
            scenes.capture_quality(7, true).unwrap(),
            Input {
                toggled_against: Some(scenes.capture_quality(7, true).unwrap().snapshot),
                toggled,
                ..Input::preset(false, false, true)
            },
        )
        .unwrap()
    };
    let id = start(vec![]);
    let empty = ready(&docs, id);
    assert_eq!((empty.total, empty.changed), (2, 0));
    assert!(matches!(
        apply_capture(&docs, &scenes, id, Purpose::Fix),
        Err(TimingApplyError::Other(_))
    ));
    let id = start(vec![0]);
    let view = ready(&docs, id);
    assert_eq!(view.changed, 1);
    assert_eq!(view.rows[0].unit.cut_timecodes, ["00:00:01,000"]);
    let (quick, _) = docs.timing_repair_context(id, Purpose::Fix).unwrap();
    scenes.test_progress(7, 0.6);
    assert_eq!(quick, scenes.capture_quality(7, true).unwrap().key);
    assert_eq!(ready(&docs, id).scene_snapshot, view.scene_snapshot);
    scenes.test_completed(7, vec![1., 4., 6., 80.], false);
    let accepted = apply_capture(&docs, &scenes, id, Purpose::Fix).unwrap();
    assert_eq!(
        (
            accepted.revision,
            accepted.cues[0].start_ms,
            accepted.cues[1].start_ms
        ),
        (1, 1130, 4050)
    );
    assert!(matches!(
        apply_capture(&docs, &scenes, id, Purpose::Fix),
        Err(TimingApplyError::Other(_))
    ));
    let undone = docs.apply(Action::Undo, 1, 1).unwrap();
    assert!(!undone.can_undo);
    assert_eq!(undone.cues[0].start_ms, 1000);
}

#[test]
fn changed_scene_before_apply_requires_new_review_and_late_promotion_only_reports_a_finding() {
    for purpose in [Purpose::Fix, Purpose::CueFixes] {
        let (_dir, docs, _) = fixture();
        let scenes = Scenes::default();
        scenes.test_quick(7, vec![1.]);
        let capture = scenes.capture_quality(7, true).unwrap();
        let id = match purpose {
            Purpose::Fix => {
                let id = docs
                    .timing_fix_start(
                        1,
                        0,
                        capture,
                        Input {
                            toggled_against: Some(
                                scenes.capture_quality(7, true).unwrap().snapshot,
                            ),
                            toggled: vec![0],
                            ..Input::preset(false, false, true)
                        },
                    )
                    .unwrap();
                ready(&docs, id);
                id
            }
            Purpose::CueFixes => {
                let id = docs
                    .cue_fixes_start(1, 0, capture, CueId(1), Origin::User)
                    .unwrap();
                assert!(ready_cue_fixes(&docs, id).provisional);
                id
            }
            _ => unreachable!(),
        };
        // A second publication in the gap between revalidation and commit must
        // fail the final scene-key guard even if the first check succeeded.
        let quick = scenes.capture_quality(7, true).unwrap();
        docs.revalidate_timing_scene(id, purpose, &quick).unwrap();
        scenes.test_completed(7, vec![1., 1.2], false);
        assert!(matches!(
            crate::timing_review::commit_review(&docs, &scenes, &quick, id, purpose),
            Err(TimingApplyError::PublicationRace(_))
        ));
        assert!(matches!(
            apply_capture(&docs, &scenes, id, purpose),
            Err(TimingApplyError::SceneChanged(_))
        ));
        assert_eq!(value(&docs)["revision"], 0);

        // A stream switch during the same final guard needs a fresh review.
        scenes
            .bind_source(7, quick.snapshot.identity.as_ref().unwrap(), Some(1), false)
            .unwrap();
        assert!(matches!(
            crate::timing_review::commit_review(&docs, &scenes, &quick, id, purpose),
            Err(TimingApplyError::SceneChanged(_))
        ));
        assert!(matches!(
            apply_capture(&docs, &scenes, id, purpose),
            Err(TimingApplyError::SceneChanged(_))
        ));

        // Restoring the reviewed evidence allows the same checked outcome.
        scenes.test_completed(7, vec![1.], false);
        let edited = apply_capture(&docs, &scenes, id, purpose).unwrap();
        assert_eq!(edited.cues[0].start_ms, 1130);
        scenes.test_completed(7, vec![1., 1.2], false);
        let current = scenes.capture_quality(7, true).unwrap();
        let store = docs.0.lock().unwrap();
        let document = store.loaded.as_ref().unwrap().editor.document();
        let profile = store.quality.context().profile;
        let report =
            engine::evaluate_with_scenes(document, &profile, &current.data, |_, _| Ok(())).unwrap();
        assert!(
            report
                .findings
                .iter()
                .any(|f| f.cue_index == 0 && f.rule == engine::Rule::SceneStart)
        );
        drop(store);
        let after = docs.apply(Action::Status, 0, 0).unwrap();
        assert_eq!((after.revision, after.cues[0].start_ms), (1, 1130));
        assert!(!docs.apply(Action::Undo, 1, 1).unwrap().can_undo);
    }
}

#[test]
fn checkbox_admission_requires_the_exact_reviewed_snapshot() {
    let (_dir, docs, scenes) = fixture();
    scenes.test_quick(7, vec![1., 4., 6.]);
    let capture = || scenes.capture_quality(7, true).unwrap();
    let start = |toggled, toggled_against| {
        docs.timing_fix_start(
            1,
            0,
            capture(),
            Input {
                toggled,
                toggled_against,
                ..Input::preset(false, false, true)
            },
        )
    };
    let quick = capture().snapshot;
    let id = start(vec![0], Some(quick.clone())).unwrap();
    assert_eq!(ready(&docs, id).changed, 1);
    scenes.test_completed(7, vec![1., 4., 6.], false);
    for base in [Some(quick), None] {
        assert_eq!(
            start(vec![0], base).unwrap_err().kind,
            TimingStartKind::SelectionEvidenceChanged
        );
        assert_eq!(ready(&docs, id).changed, 1);
    }
    ready(&docs, start(vec![0], Some(capture().snapshot)).unwrap());
    ready(&docs, start(vec![], None).unwrap());
}

#[test]
fn serialized_review_snapshot_round_trips_through_checkbox_admission() {
    for attached in [true, false] {
        let (_dir, docs) = if attached {
            let (dir, docs, _) = fixture();
            (dir, docs)
        } else {
            super::gap_tests::fixture()
        };
        let scenes = Scenes::default();
        if attached {
            scenes.test_quick(7, vec![1., 4., 6.]);
        }
        let capture = || {
            scenes
                .capture_quality(if attached { 7 } else { 0 }, attached)
                .unwrap()
        };
        let input = Input::preset(!attached, false, attached);
        let start = |input| docs.timing_fix_start(1, 0, capture(), input);
        let first = ready(&docs, start(input.clone()).unwrap());
        let view = serde_json::to_value(&first).unwrap();
        let snapshot = &view["sceneSnapshot"];
        assert_eq!(snapshot["identity"].is_object(), attached);
        if !attached {
            assert!(snapshot.get("identity").unwrap().is_null());
        }
        assert_eq!(
            snapshot["coverage"],
            if attached { "quick" } else { "noMedia" }
        );
        let mut request = serde_json::json!({
            "families": input.families, "options": input.options, "scope": null,
            "toggled": [first.rows[0].cue_index], "omitTrades": false, "toggledAgainst": snapshot
        });
        let admitted = ready(
            &docs,
            start(serde_json::from_value::<Input>(request.clone()).unwrap()).unwrap(),
        );
        assert_ne!(first.rows[0].selected, admitted.rows[0].selected);
        request["toggledAgainst"]["revision"] = (snapshot["revision"].as_u64().unwrap() + 1).into();
        assert_eq!(
            start(serde_json::from_value::<Input>(request).unwrap())
                .unwrap_err()
                .kind,
            TimingStartKind::SelectionEvidenceChanged
        );
    }
}

#[test]
fn unknown_unit_is_a_typed_fix_view_failure() {
    let (_dir, docs, scenes) = fixture();
    let capture = scenes.capture_quality(7, true).unwrap();
    let input = Input {
        toggled: vec![999],
        toggled_against: Some(capture.snapshot.clone()),
        ..Input::preset(false, false, true)
    };
    let id = docs.timing_fix_start(1, 0, capture, input).unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let view = docs.timing_fix_view(id, 0, 100).unwrap();
        if view.phase == Phase::Failed {
            assert_eq!(
                view.failure,
                Some(crate::timing_review::FixFailure::UnknownTimingUnit)
            );
            break;
        }
        assert!(view.phase == Phase::Preparing && Instant::now() < deadline);
        std::thread::yield_now();
    }
}

#[test]
fn applying_review_rechecks_manual_changes_against_the_whole_selected_plan() {
    use crate::scenes::{MarkerDelta, markers::ManualMarker};
    for (delta, unchanged) in [
        (
            MarkerDelta::Add(ManualMarker {
                at_us: 82_000_000,
                measured: false,
                tolerance_us: 0,
            }),
            true,
        ),
        (MarkerDelta::Suppress(1_000_000), false),
    ] {
        let (_dir, docs, scenes) = fixture();
        scenes
            .restore_marker_sets(7, 0.into(), Default::default(), None, || Ok(()))
            .unwrap();
        let id = start(&docs, &scenes);
        let reviewed = ready(&docs, id);
        assert_eq!(reviewed.changed, 2);
        scenes
            .with_marker_replay(7, |apply| {
                docs.record_marker(7, delta, 1, 0)?;
                apply(delta, true)
            })
            .unwrap();
        let current = scenes.capture_quality(7, true).unwrap();
        assert!(current.snapshot.revision > reviewed.scene_snapshot.revision);
        let stale = Input {
            toggled: vec![0],
            toggled_against: Some(reviewed.scene_snapshot.clone()),
            ..Input::preset(false, false, true)
        };
        assert_eq!(
            docs.timing_fix_start(1, 1, current, stale)
                .unwrap_err()
                .kind,
            TimingStartKind::SelectionEvidenceChanged
        );
        let applied = apply_capture(&docs, &scenes, id, Purpose::Fix);
        if unchanged {
            assert_eq!(applied.unwrap().revision, 2);
            assert!(apply_capture(&docs, &scenes, id, Purpose::Fix).is_err());
        } else {
            assert!(applied.is_err());
            assert_eq!(value(&docs)["revision"], 1);
            assert_eq!(value(&docs)["cues"][0]["startMs"], 1000);
        }
    }
}
