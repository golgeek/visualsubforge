use super::*;
use crate::{
    document::Action,
    quality_check::{Draft, DraftChange, Request},
};
use vsf_application::quality::{Profile, scene::Scenes as Evidence};

#[test]
fn stale_draft_cancel_and_policy_guards_leave_the_editor_untouched() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("one.srt");
    std::fs::write(&path, "1\n00:00:01,000 --> 00:00:01,300\nOne\n").unwrap();
    let docs = Documents::default();
    let before = docs
        .apply(
            Action::Open {
                path: path.to_string_lossy().into(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
    let mut store = docs.0.lock().unwrap();
    let key = store.quality_key().unwrap();
    let doc = store.loaded_mut().unwrap().editor.document().clone();
    drop(store);
    let plan = issue_plan::prepare(
        doc,
        (&Profile::default()).into(),
        &Evidence::NoMedia,
        Default::default(),
        &[],
        || Ok(()),
    )
    .unwrap();
    let ids = vec![plan.proposals[0].id.clone()];
    let old = begin(&docs, key.generation, key.revision).unwrap();
    let cancel = docs
        .0
        .lock()
        .unwrap()
        .issues
        .job(old)
        .unwrap()
        .cancel
        .clone();
    let id = begin(&docs, key.generation, key.revision).unwrap();
    assert!(cancel.load(Ordering::Relaxed));
    {
        let mut s = docs.0.lock().unwrap();
        assert!(verify(&mut s, old, key, Options::default()).is_err());
        verify(&mut s, id, key, Options::default()).unwrap();
        assert!(verify_commit(&s, &[], &plan).is_err());
        verify_commit(&s, &ids, &plan).unwrap();
        s.timing_options = Some(Options {
            start_tolerance_ms: 100,
            ..Default::default()
        });
        assert!(verify(&mut s, id, key, Options::default()).is_err());
        s.timing_options = None;
    }
    docs.quality_read(Request {
        generation: key.generation,
        revision: key.revision,
        session: 0.try_into().unwrap(),
        offset: 0,
        limit: 1,
        metrics_offset: 0,
        metrics_limit: 1,
        selected: None,
        selected_offset: 0,
        run: false,
        restart: false,
        rule: None,
        severity: None,
        index_since: None,
        after_worker: None,
        draft: Some(DraftChange::Update {
            value: Draft {
                cue_id: 1.try_into().unwrap(),
                start_ms: 1000.try_into().unwrap(),
                end_ms: 1300.try_into().unwrap(),
                text: "Unsaved".into(),
            },
        }),
    })
    .unwrap();
    assert!(verify_commit(&docs.0.lock().unwrap(), &ids, &plan).is_err());
    let now = docs.apply(Action::Status, 0, 0).unwrap();
    assert_eq!(now.revision, before.revision);
    assert!(!now.dirty && !now.can_undo);
    docs.apply(
        Action::Edit {
            cue_id: 1,
            start_ms: 1000,
            end_ms: 1300,
            text: "Edited".into(),
        },
        before.generation,
        before.revision,
    )
    .unwrap();
    let mut s = docs.0.lock().unwrap();
    assert!(verify(&mut s, id, key, Options::default()).is_err());
    assert!(verify_commit(&s, &ids, &plan).is_err());
}
