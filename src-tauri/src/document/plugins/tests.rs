use super::*;
use crate::{
    plugin_review::{Input, Mode, Phase},
    scenes::Scenes as SceneOwner,
};
use std::time::Instant;

pub(super) fn samples() -> Vec<(&'static str, &'static str, serde_json::Value)> {
    let f = Fixture::new("srt", false);
    let id = f.start(input());
    let mut review = ready(&f.docs, id);
    // Generated type fixtures must not depend on a random temporary directory.
    review.path = "/fixtures/plugin/manifest.json".into();
    let chunk = f.docs.plugin_text(id, 0, true, 0, 4096).unwrap();
    let mut invocation = input();
    invocation
        .settings
        .insert("flag".into(), view::Scalar::Boolean(true));
    invocation
        .settings
        .insert("name".into(), view::Scalar::Text("Été".into()));
    invocation.settings.insert(
        "number".into(),
        view::Scalar::Number(3.5.try_into().unwrap()),
    );
    vec![
        (
            "pluginInput",
            "PluginInput",
            serde_json::to_value(invocation).unwrap(),
        ),
        (
            "pluginReview",
            "PluginReview",
            serde_json::to_value(review).unwrap(),
        ),
        (
            "pluginTextChunk",
            "PluginTextChunk",
            serde_json::to_value(chunk).unwrap(),
        ),
    ]
}

const SRT: &str = "7\n00:00:01,000 --> 00:00:02,000\n{\\i1}Été 😀{\\i0}\n\n9\n00:00:03,000 --> 00:00:04,000\n<i>世界</i>\n\n";
struct Fixture {
    root: tempfile::TempDir,
    docs: Documents,
    scenes: SceneOwner,
    path: String,
    original: String,
    source: PathBuf,
}
impl Fixture {
    fn new(extension: &str, legacy: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join(format!("source 世界.{extension}"));
        let original = match extension {
            "srt" => SRT,
            "ass" => include_str!("../../../../tests/fixtures/subtitles/resync.ass"),
            "ssa" => include_str!("../../../../tests/fixtures/subtitles/resync.ssa"),
            "vtt" => include_str!("../../../../tests/fixtures/subtitles/styles.vtt"),
            _ => unreachable!(),
        }
        .to_owned();
        fs::write(&source, &original).unwrap();
        let docs = Documents::default();
        docs.apply(
            Action::Open {
                path: source.to_string_lossy().into(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
        let package = root.path().join("package 字幕");
        fs::create_dir(&package).unwrap();
        let manifest = package.join("manifest.json");
        fs::write(&manifest,serde_json::json!({"version":1,"id":"test.append","name":"Append marker","api":if legacy {"vss-1"} else {"vsf-1"},"entry":"main.js","requires":["rules","fixes"]}).to_string()).unwrap();
        fs::write(package.join("main.js"),if legacy {"VSSPlugin={Name:'Append marker',HasError(){return 'append'},FixError(c){c.Text+='!'}}"} else {"VSFPlugin={check(){return 'append'},fix(c,h){h.update(c.id,{text:c.text+'!'})}}"}).unwrap();
        let scenes = SceneOwner::default();
        scenes.test_completed(7, vec![1.5, 3.5], false);
        Self {
            root,
            docs,
            scenes,
            path: manifest.to_string_lossy().into(),
            original,
            source,
        }
    }
    fn start(&self, input: Input) -> u64 {
        let snapshot = self.docs.apply(Action::Status, 0, 0).unwrap();
        self.docs
            .plugin_start_with(
                snapshot.generation,
                snapshot.revision,
                self.scenes.capture_quality(7, true).unwrap(),
                self.path.clone(),
                input,
                local_engine,
            )
            .unwrap()
    }
    fn script(&self, text: &str) {
        fs::write(
            Path::new(&self.path).parent().unwrap().join("main.js"),
            text,
        )
        .unwrap();
    }
}
fn input() -> Input {
    Input {
        mode: Mode::Fix,
        previous_check: None,
        text_selection: None,
        feedback: None,
        trust: None,
        expected_fingerprint: None,
        gesture: None,
        retry_preview: None,
        scope: vec![],
        selection: vec![],
        cursor_ms: Some(1234.try_into().unwrap()),
        settings: BTreeMap::new(),
        cps_target: None,
        rs_target_index: None,
        scene_filter_offset_ms: 0,
    }
}
// Run the same engine/protocol without a child so admission/lifetime races can be
// controlled independently of OS scheduling. A separate opt-in test uses the
// installed CLI beside the desktop executable, including relocated packages.
pub(super) fn local_engine(
    execution: engine::Execution,
    _: &AtomicBool,
    _: Duration,
) -> ExecutionResult {
    let request = vsf_plugin_host::Request::new(execution.script, execution.input);
    let mut bytes = vec![];
    vsf_plugin_host::serve(
        std::io::Cursor::new(serde_json::to_vec(&request).unwrap()),
        &mut bytes,
    )?;
    #[derive(Deserialize)]
    struct Reply {
        result: std::result::Result<serde_json::Value, vsf_plugin_host::Failure>,
    }
    serde_json::from_slice::<Reply>(&bytes).unwrap().result
}
fn finished(docs: &Documents, id: u64) -> view::View {
    let until = Instant::now() + Duration::from_secs(5);
    loop {
        let v = docs.plugin_view(id, 0, 0, 200).unwrap().page;
        if v.phase != Phase::Preparing && v.phase != Phase::Cancelling {
            return v;
        }
        assert!(Instant::now() < until, "Plugin owner did not finish");
        std::thread::sleep(Duration::from_millis(1));
    }
}
fn ready(docs: &Documents, id: u64) -> view::View {
    let v = finished(docs, id);
    assert_eq!(v.phase, Phase::Reviewing, "{:?}", v.error);
    v
}
fn value(docs: &Documents) -> serde_json::Value {
    serde_json::to_value(docs.apply(Action::Status, 0, 0).unwrap()).unwrap()
}
fn accepted(f: &Fixture, id: u64, request: &Input) -> Snapshot {
    let verified = f
        .docs
        .plugin_begin_accept(id, request)
        .unwrap()
        .verify()
        .unwrap();
    f.scenes
        .with_quality_current(
            verified.scene_key(),
            crate::plugin_review::SCENE_CHANGED,
            || f.docs.plugin_commit(&verified),
        )
        .unwrap()
}

#[test]
fn action_registration_pins_code_before_execution() {
    let f = Fixture::new("srt", true);
    let mut request = input();
    request.expected_fingerprint = ready(&f.docs, f.start(request.clone())).fingerprint;
    ready(&f.docs, f.start(request.clone()));
    f.script("throw new Error('must never run')");
    let view = finished(&f.docs, f.start(request));
    assert_eq!(view.phase, Phase::Failed);
    assert_eq!(view.problem, Some(view::PluginProblem::PackageChanged));
    assert!(view.error.unwrap().starts_with("Plugin changed"));
}

#[test]
fn modern_vss_four_format_fixes_use_one_history_entry_and_existing_save_recovery() {
    for legacy in [false, true] {
        for extension in ["srt", "ass", "ssa", "vtt"] {
            let f = Fixture::new(extension, legacy);
            let before = value(&f.docs);
            let (source_properties, original_document) = {
                let store = f.docs.0.lock().unwrap();
                let loaded = store.loaded.as_ref().unwrap();
                (loaded.source().clone(), loaded.editor.document().clone())
            };
            let id = f.start(input());
            let preview = ready(&f.docs, id);
            assert_eq!(preview.changes_total, 2);
            assert_eq!(preview.findings_total, 2);
            assert_eq!(value(&f.docs), before);
            let snapshot = accepted(&f, id, &input());
            assert_eq!(snapshot.revision, 1);
            assert!(snapshot.dirty && snapshot.can_undo);
            {
                let store = f.docs.0.lock().unwrap();
                let loaded = store.loaded.as_ref().unwrap();
                assert!(loaded.source() == &source_properties);
                for (before, after) in original_document
                    .cues()
                    .iter()
                    .zip(loaded.editor.document().cues())
                {
                    assert_eq!(before.metadata(), after.metadata());
                }
            }
            for (a, b) in snapshot.cues.iter().zip(before["cues"].as_array().unwrap()) {
                assert_eq!(a.text, format!("{}!", b["text"].as_str().unwrap()));
                assert_eq!(a.start_ms, b["startMs"].as_u64().unwrap());
                assert_eq!(a.end_ms, b["endMs"].as_u64().unwrap());
            }
            assert_eq!(
                f.docs.plugin_view(id, 0, 0, 20).unwrap().page.phase,
                Phase::Accepted
            );
            assert!(f.docs.plugin_begin_accept(id, &input()).is_err());
            let fixed = {
                let store = f.docs.0.lock().unwrap();
                let l = store.loaded.as_ref().unwrap();
                l.source().serialize(l.editor.document()).unwrap()
            };
            let undone = f.docs.apply(Action::Undo, 1, 1).unwrap();
            assert_eq!(
                serde_json::to_value(&undone).unwrap()["cues"],
                before["cues"]
            );
            assert!(!undone.can_undo && undone.can_redo);
            let redone = f.docs.apply(Action::Redo, 1, 2).unwrap();
            assert_eq!(redone.cues[0].text, snapshot.cues[0].text);
            let bad = f
                .root
                .path()
                .join("missing")
                .join(format!("out.{extension}"));
            let before_failure = value(&f.docs);
            assert!(
                f.docs
                    .apply(
                        Action::Save {
                            path: Some(bad.to_string_lossy().into())
                        },
                        1,
                        3
                    )
                    .is_err()
            );
            assert_eq!(value(&f.docs), before_failure);
            let recovery = f.root.path().join("recovery");
            let session = crate::recovery_store::Session::create(&recovery).unwrap();
            let format = subtitle_formats::Format::from_extension(extension).unwrap();
            let record = crate::recovery_store::Record::new_document(
                format,
                Some(f.source.to_string_lossy().into()),
                f.original.clone(),
                fixed.clone(),
                1,
                3,
            )
            .unwrap();
            session.prepare(&record).unwrap().commit().unwrap();
            drop(session);
            let entries = crate::recovery_store::list(&recovery).unwrap();
            let mut restored = Store {
                recovery_root: Some(recovery),
                ..Store::default()
            };
            restored
                .apply(
                    Action::Recover {
                        id: entries[0].id.clone(),
                        discard: true,
                    },
                    0,
                    0,
                )
                .unwrap();
            let l = restored.loaded.as_ref().unwrap();
            assert_eq!(l.source().serialize(l.editor.document()).unwrap(), fixed);
            assert!(restored.snapshot().requires_save_as);
            let output = f.root.path().join(format!("fixed.{extension}"));
            f.docs
                .apply(
                    Action::Save {
                        path: Some(output.to_string_lossy().into()),
                    },
                    1,
                    3,
                )
                .unwrap();
            assert_eq!(fs::read_to_string(&output).unwrap(), fixed);
            assert_eq!(fs::read_to_string(&f.source).unwrap(), f.original);
            let reopened = Documents::default();
            reopened
                .apply(
                    Action::Open {
                        path: output.to_string_lossy().into(),
                        discard: false,
                    },
                    0,
                    0,
                )
                .unwrap();
            assert_eq!(value(&reopened)["cues"], value(&f.docs)["cues"]);
        }
    }
}

#[test]
fn adapter_identifies_missing_context_without_matching_script_diagnostics() {
    for (script, expected) in [
        (
            "VSSCore.GetAudioCursorPosition()",
            Some(view::PluginProblem::CursorUnavailable),
        ),
        (
            "try { VSSCore.GetAudioCursorPosition() } catch (_) {}",
            Some(view::PluginProblem::CursorUnavailable),
        ),
        (
            "VSSCore.RsTargetIndex",
            Some(view::PluginProblem::RsTargetUnavailable),
        ),
        (
            "SceneChange.GetCount()",
            Some(view::PluginProblem::ScenesUnavailable),
        ),
        ("throw Error('Audio cursor is unavailable')", None),
    ] {
        let mut f = Fixture::new("srt", true);
        f.scenes = SceneOwner::default();
        f.script(&format!("VSSPlugin={{Name:'Probe',HasError(){{{script};return 'fix'}},FixError(c){{c.Text='changed'}}}}"));
        let before = value(&f.docs);
        let mut request = input();
        request.cursor_ms = None;
        let id = f.start(request);
        let reply = finished(&f.docs, id);
        assert_eq!(reply.phase, Phase::Failed, "{script}");
        assert_eq!(reply.problem, expected, "{script}: {:?}", reply.error);
        assert!(reply.error.unwrap().contains("unavailable"));
        assert!(!reply.can_retry_preview);
        assert_eq!(value(&f.docs), before);
    }
}

#[test]
fn explicit_scene_selection_preferences_and_neighbor_review_are_captured() {
    let f = Fixture::new("srt", true);
    f.script("VSSPlugin={Name:'Neighbor',ParamMode:{Value:1},HasError(c){if(VSSCore.GetFirstSelected().Index!==2||VSSCore.GetSelectedCount()!==1||VSSCore.GetAudioCursorPosition()!==1234||VSSCore.MinimumBlank!==80||VSSCore.CpsTarget!==18||VSSCore.RsTargetIndex!==2||SceneChange.StartOffset!==130||SceneChange.StopOffset!==130||SceneChange.FilterOffset!==25||SceneChange.GetNext(1000)!==1500||this.ParamMode.Value!==3)throw Error('bad context');return 'neighbor'},FixError(c,p,n){n.Text+='!';ScriptLog('neighbor changed')}}");
    let mut i = input();
    i.scope = vec!["1".into()];
    i.selection = vec!["2".into()];
    i.cps_target = Some(18.0.try_into().unwrap());
    i.rs_target_index = Some(2);
    i.scene_filter_offset_ms = 25;
    i.settings.insert(
        "ParamMode".into(),
        view::Scalar::Number(3.0.try_into().unwrap()),
    );
    let id = f.start(i.clone());
    let v = ready(&f.docs, id);
    assert_eq!(v.scope_count, 1);
    assert_eq!(v.selection_count, 1);
    assert_eq!(v.scene_coverage, SceneCoverage::Checked);
    assert_eq!(v.rows[0].cue_id, "2");
    assert!(v.rows[0].outside_scope);
    assert_eq!(v.logs, ["neighbor changed"]);
    accepted(&f, id, &i);
    let mut check = input();
    check.mode = Mode::Check;
    f.script("VSSPlugin={Name:'Check',HasError(){return 'finding'}}");
    let before = value(&f.docs);
    let id = f.start(check.clone());
    let v = ready(&f.docs, id);
    assert_eq!(v.findings_total, 2);
    assert_eq!(v.changes_total, 0);
    assert!(f.docs.plugin_begin_accept(id, &check).is_err());
    assert_eq!(value(&f.docs), before);
}

#[test]
fn long_unicode_changes_are_paged_with_exact_full_text_chunks() {
    let f = Fixture::new("srt", false);
    let text = "Été😀".repeat(1500);
    f.docs
        .apply(
            Action::Edit {
                cue_id: 1,
                start_ms: 1000,
                end_ms: 2000,
                text: text.clone(),
            },
            1,
            0,
        )
        .unwrap();
    let id = f.start(input());
    let v = ready(&f.docs, id);
    assert!(v.rows[0].before.text.truncated);
    assert!(v.rows[0].before.text.text.len() <= PREVIEW_BYTES);
    let page = f.docs.plugin_view(id, 1, 1, 1).unwrap().page;
    assert_eq!(page.findings.len(), 1);
    assert_eq!(page.rows.len(), 1);
    assert_eq!(page.rows[0].cue_id, "2");
    for limit in [0, 201] {
        assert!(f.docs.plugin_view(id, 0, 0, limit).is_err());
    }
    let mut full = String::new();
    let mut offset = 0;
    loop {
        let part = f.docs.plugin_text(id, 0, true, offset, 4096).unwrap();
        full.push_str(&part.text);
        assert!(part.next_offset > offset);
        offset = part.next_offset;
        if offset == part.total_bytes {
            break;
        }
    }
    assert_eq!(full, text + "!");
    assert!(f.docs.plugin_text(id, 0, true, 1, 4096).is_err());
    assert!(f.docs.plugin_text(id, 0, true, 0, 65537).is_err());
    f.docs.plugin_cancel(id).unwrap();
    assert!(f.docs.plugin_text(id, 0, true, 0, 4096).is_err());
}

#[test]
fn consecutive_checks_require_one_unchanged_context_even_after_a_failed_checker() {
    let a = Fixture::new("srt", true);
    let b = Fixture::new("srt", true);
    let c = Fixture::new("srt", false);
    let broken = Fixture::new("srt", false);
    broken.script("throw new Error('test failure')");
    let before = value(&a.docs);
    let mut check = Input {
        mode: Mode::Check,
        ..input()
    };
    let run = |package: &Fixture, check: Input| {
        a.docs.plugin_start_with(
            1,
            0,
            a.scenes.capture_quality(7, true).unwrap(),
            package.path.clone(),
            check,
            local_engine,
        )
    };
    for package in [&a, &broken, &b, &c] {
        let id = run(package, check.clone()).unwrap();
        let result = finished(&a.docs, id);
        if package.path == broken.path {
            assert_eq!(result.phase, Phase::Failed);
        } else {
            assert_eq!(result.phase, Phase::Reviewing);
            assert_eq!(result.findings_total, 2);
            assert_eq!(result.changes_total, 0);
        }
        check.previous_check = Some(id.try_into().unwrap());
    }
    assert_eq!(before, value(&a.docs));
    for changed in [
        Input {
            mode: Mode::Fix,
            ..check.clone()
        },
        Input {
            scope: vec!["1".into()],
            ..check.clone()
        },
        Input {
            cursor_ms: None,
            ..check.clone()
        },
        Input {
            previous_check: Some(1.try_into().unwrap()),
            ..check.clone()
        },
    ] {
        assert!(run(&a, changed).is_err());
    }
    a.scenes.test_completed(7, vec![2.0], false);
    assert!(run(&a, check).is_err());
}

#[test]
fn stale_document_profile_scene_or_transient_context_cannot_accept() {
    for change in [
        "edit-undo",
        "profile",
        "replace",
        "close",
        "scene",
        "selection",
        "cursor",
        "settings",
    ] {
        let f = Fixture::new("srt", false);
        let id = f.start(input());
        ready(&f.docs, id);
        let mut invocation = input();
        match change {
            "edit-undo" => {
                f.docs
                    .apply(
                        Action::Edit {
                            cue_id: 1,
                            start_ms: 1000,
                            end_ms: 2000,
                            text: "changed".into(),
                        },
                        1,
                        0,
                    )
                    .unwrap();
                f.docs.apply(Action::Undo, 1, 1).unwrap();
            }
            "profile" => {
                let mut profile = vsf_application::quality::Profile::default()
                    .custom("custom".into(), "Custom".into());
                profile.rules.duration.minimum_ms += 1;
                f.docs
                    .initialize_quality(
                        crate::quality_profile::Policy::new(profile, Default::default()).unwrap(),
                    )
                    .unwrap();
            }
            "replace" => {
                f.docs
                    .apply(
                        Action::Open {
                            path: f.source.to_string_lossy().into(),
                            discard: true,
                        },
                        1,
                        0,
                    )
                    .unwrap();
            }
            "close" => {
                f.docs.apply(Action::Close { discard: true }, 1, 0).unwrap();
            }
            "scene" => f.scenes.test_completed(7, vec![2.0], false),
            "selection" => invocation.selection = vec!["1".into()],
            "cursor" => invocation.cursor_ms = Some(1235.try_into().unwrap()),
            "settings" => {
                invocation
                    .settings
                    .insert("new".into(), view::Scalar::Boolean(true));
            }
            _ => unreachable!(),
        }
        let before = value(&f.docs);
        if change == "scene" {
            let pending = f
                .docs
                .plugin_begin_accept(id, &invocation)
                .unwrap()
                .verify()
                .unwrap();
            assert!(
                f.scenes
                    .with_quality_current(
                        pending.scene_key(),
                        crate::plugin_review::SCENE_CHANGED,
                        || f.docs.plugin_commit(&pending)
                    )
                    .is_err()
            );
            f.docs.plugin_invalidate(id).unwrap();
        } else {
            assert!(
                f.docs.plugin_begin_accept(id, &invocation).is_err(),
                "{change}"
            );
        }
        assert_eq!(value(&f.docs), before);
        assert_eq!(fs::read_to_string(&f.source).unwrap(), f.original);
    }
}

#[test]
fn reserved_acceptance_rechecks_package_document_cancel_and_shutdown_off_lock() {
    for change in ["package", "edit", "cancel", "shutdown", "expired"] {
        let f = Fixture::new("srt", false);
        let id = f.start(input());
        ready(&f.docs, id);
        let reservation = f.docs.plugin_begin_accept(id, &input()).unwrap();
        assert_eq!(
            f.docs.plugin_view(id, 0, 0, 10).unwrap().page.phase,
            Phase::Accepting
        );
        assert!(
            f.docs
                .plugin_start(
                    1,
                    0,
                    f.scenes.capture_quality(7, true).unwrap(),
                    f.path.clone(),
                    input()
                )
                .is_err()
        );
        if change == "package" {
            f.script("// changed");
            assert!(reservation.verify().is_err());
            assert!(!value(&f.docs)["dirty"].as_bool().unwrap());
            continue;
        }
        let mut verified = reservation.verify().unwrap();
        let mut shutdown = None;
        match change {
            "edit" => {
                f.docs
                    .apply(
                        Action::Edit {
                            cue_id: 1,
                            start_ms: 1000,
                            end_ms: 2000,
                            text: "external".into(),
                        },
                        1,
                        0,
                    )
                    .unwrap();
            }
            "cancel" => f.docs.plugin_cancel(id).unwrap(),
            "expired" => verified.deadline = Instant::now(),
            "shutdown" => {
                let closed = f.docs.clone();
                let (done, wait) = mpsc::channel();
                let handle = std::thread::spawn(move || {
                    closed.shutdown_plugins().unwrap();
                    done.send(()).unwrap();
                });
                let until = Instant::now() + Duration::from_secs(3);
                loop {
                    if f.docs.0.lock().unwrap().plugins.closed {
                        break;
                    }
                    assert!(Instant::now() < until);
                    std::thread::sleep(Duration::from_millis(1));
                }
                assert!(wait.try_recv().is_err());
                assert!(f.docs.0.try_lock().is_ok());
                shutdown = Some((handle, wait));
            }
            _ => unreachable!(),
        }
        let before = value(&f.docs);
        assert!(f.docs.plugin_commit(&verified).is_err());
        assert_eq!(value(&f.docs), before);
        drop(verified);
        if let Some((handle, wait)) = shutdown {
            wait.recv_timeout(Duration::from_secs(3)).unwrap();
            handle.join().unwrap();
        }
        assert_eq!(fs::read_to_string(&f.source).unwrap(), f.original);
    }
}

#[test]
fn production_media_scene_document_guard_refuses_replacement_and_stopping() {
    for stopping in [false, true] {
        let f = Fixture::new("srt", false);
        f.scenes.test_completed(1, vec![1.5], false);
        let media = crate::media::Media::test_selection(&f.source);
        let id = f
            .docs
            .plugin_start_with(
                1,
                0,
                f.scenes.capture_quality(1, true).unwrap(),
                f.path.clone(),
                input(),
                local_engine,
            )
            .unwrap();
        ready(&f.docs, id);
        let key = f.docs.plugin_context(id).unwrap();
        crate::plugin_review::with_current_owners(&media, &f.scenes, &f.docs, id, key, |docs| {
            docs.plugin_view(id, 0, 0, 10)
        })
        .unwrap();
        let pending = f
            .docs
            .plugin_begin_accept(id, &input())
            .unwrap()
            .verify()
            .unwrap();
        let current = if stopping {
            assert!(media.begin_shutdown());
            media
        } else {
            crate::media::Media::default()
        };
        let before = value(&f.docs);
        assert!(
            crate::plugin_review::with_current_owners(
                &current,
                &f.scenes,
                &f.docs,
                id,
                pending.scene_key(),
                |docs| docs.plugin_commit(&pending)
            )
            .is_err()
        );
        assert_eq!(value(&f.docs), before);
        assert_eq!(
            f.docs.plugin_view(id, 0, 0, 10).unwrap().page.phase,
            Phase::Stale
        );
    }
}

#[test]
fn running_admission_cancellation_and_shutdown_never_hold_document_mutex() {
    for shutdown in [false, true] {
        let f = Fixture::new("srt", false);
        let (entered, wait) = mpsc::channel();
        let id = f
            .docs
            .plugin_start_with(
                1,
                0,
                f.scenes.capture_quality(7, true).unwrap(),
                f.path.clone(),
                input(),
                move |_, cancel, _| {
                    entered.send(()).unwrap();
                    let until = Instant::now() + Duration::from_secs(3);
                    while !cancel.load(Ordering::Acquire) {
                        assert!(Instant::now() < until);
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    Err(vsf_plugin_host::Failure::Cancelled)
                },
            )
            .unwrap();
        wait.recv_timeout(Duration::from_secs(3)).unwrap();
        let before = value(&f.docs);
        assert!(
            f.docs
                .plugin_start(
                    1,
                    0,
                    f.scenes.capture_quality(7, true).unwrap(),
                    f.path.clone(),
                    input()
                )
                .is_err()
        );
        if shutdown {
            f.docs.shutdown_plugins().unwrap();
            assert!(
                f.docs
                    .plugin_start(
                        1,
                        0,
                        f.scenes.capture_quality(7, true).unwrap(),
                        f.path.clone(),
                        input()
                    )
                    .is_err()
            );
        } else {
            f.docs.plugin_cancel(id).unwrap();
            assert_eq!(finished(&f.docs, id).phase, Phase::Cancelled);
            let next = f.start(input());
            assert_ne!(id, next);
            ready(&f.docs, next);
            f.docs.plugin_cancel(id).unwrap();
            assert_eq!(
                f.docs.plugin_view(next, 0, 0, 20).unwrap().page.phase,
                Phase::Reviewing
            );
        }
        assert_eq!(value(&f.docs), before);
    }
}

#[test]
fn failed_engine_invalid_proposal_or_worker_panic_preserves_redo_and_all_state() {
    for failure in ["throw", "invalid", "panic", "changed"] {
        let f = Fixture::new("srt", false);
        f.docs
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1000,
                    end_ms: 2000,
                    text: "change".into(),
                },
                1,
                0,
            )
            .unwrap();
        f.docs.apply(Action::Undo, 1, 1).unwrap();
        let before = value(&f.docs);
        assert_eq!(before["canRedo"], true);
        match failure {
            "throw"=>f.script("VSFPlugin={check(){return 'x'},fix(c,h){h.update(c.id,{text:'partial'});throw Error('abort')}}"),
            "invalid"=>f.script("VSFPlugin={check(){return 'x'},fix(c,h){h.update(c.id,{endMs:c.startMs})}}"),_=>{},
        }
        let path = f.path.clone();
        let id = f
            .docs
            .plugin_start_with(
                1,
                2,
                f.scenes.capture_quality(7, true).unwrap(),
                f.path.clone(),
                input(),
                move |e, c, t| {
                    if failure == "panic" {
                        panic!("controlled owner test");
                    }
                    let value = local_engine(e, c, t)?;
                    if failure == "changed" {
                        fs::write(path, "{}").unwrap();
                    }
                    Ok(value)
                },
            )
            .unwrap();
        let v = finished(&f.docs, id);
        assert_eq!(v.phase, Phase::Failed);
        assert!(v.error.is_some());
        assert!(f.docs.plugin_begin_accept(id, &input()).is_err());
        assert_eq!(value(&f.docs), before);
    }
}

#[test]
#[ignore = "Requires a freshly built desktop/CLI pair in VSF_PLUGIN_DESKTOP_EXECUTABLE"]
fn installed_cli_helper_checks_ten_thousand_cues_in_sequence() {
    let executable = std::env::var_os("VSF_PLUGIN_DESKTOP_EXECUTABLE").unwrap();
    let a = Fixture::new("srt", true);
    let b = Fixture::new("srt", true);
    let c = Fixture::new("srt", false);
    let path = a.root.path().join("large.srt");
    let source = (1..=10_000)
        .map(|id| format!("{id}\n00:00:01,000 --> 00:00:02,000\nLine {id}\n\n"))
        .collect::<String>();
    fs::write(&path, source).unwrap();
    let doc = a
        .docs
        .apply(
            Action::Open {
                path: path.to_string_lossy().into(),
                discard: false,
            },
            1,
            0,
        )
        .unwrap();
    let mut check = Input {
        mode: Mode::Check,
        ..input()
    };
    for package in [&a, &b, &c] {
        let desktop = PathBuf::from(&executable);
        let id = a
            .docs
            .plugin_start_with(
                doc.generation,
                doc.revision,
                a.scenes.capture_quality(7, true).unwrap(),
                package.path.clone(),
                check.clone(),
                move |e, c, t| execute_from(&desktop, e, c, t),
            )
            .unwrap();
        let view = ready(&a.docs, id);
        assert_eq!(view.findings_total, 10_000);
        assert_eq!(view.changes_total, 0);
        for offset in (0..10_000).step_by(200) {
            let page = a.docs.plugin_view(id, offset, 0, 200).unwrap().page;
            assert_eq!(page.findings.len(), 200);
            assert_eq!(
                page.findings[0].cue_id,
                doc.cues[offset as usize].id.to_string()
            );
        }
        check.previous_check = Some(id.try_into().unwrap());
    }
    assert_eq!(value(&a.docs), serde_json::to_value(doc).unwrap());
}

#[test]
#[ignore = "Requires a freshly built desktop/CLI pair in VSF_PLUGIN_DESKTOP_EXECUTABLE"]
fn installed_cli_helper_runs_from_desktop_directory_and_relocated_packages() {
    let executable = std::env::var_os("VSF_PLUGIN_DESKTOP_EXECUTABLE")
        .expect("Set a freshly built desktop binary");
    let desktop = Path::new(&executable);
    let runner = runner_path(desktop).unwrap();
    for copy in 0..3 {
        let f = Fixture::new("srt", true);
        let package = f.root.path().join(format!("App copy {copy} 世界"));
        fs::create_dir(&package).unwrap();
        let installed = package.join(desktop.file_name().unwrap());
        fs::write(&installed, "desktop path fixture; it is never executed").unwrap();
        fs::copy(&runner, package.join(runner.file_name().unwrap())).unwrap();
        let id = f
            .docs
            .plugin_start_with(
                1,
                0,
                f.scenes.capture_quality(7, true).unwrap(),
                f.path.clone(),
                input(),
                move |e, c, t| execute_from(&installed, e, c, t),
            )
            .unwrap();
        ready(&f.docs, id);
        accepted(&f, id, &input());
        assert_eq!(value(&f.docs)["revision"], 1);
    }
}

#[test]
fn missing_runner_is_distinct_from_an_identical_plugin_message() {
    for legacy in [true, false] {
        let f = Fixture::new("srt", legacy);
        let before = value(&f.docs);
        let desktop = f.root.path().join("App 世界").join("visualsubforge");
        let run = |fail: Option<vsf_plugin_host::Failure>| {
            let path = desktop.clone();
            let id = f
                .docs
                .plugin_start_with(
                    1,
                    0,
                    f.scenes.capture_quality(7, true).unwrap(),
                    f.path.clone(),
                    input(),
                    move |execution, cancel, timeout| match fail {
                        None => execute_from(&path, execution, cancel, timeout),
                        Some(failure) => Err(failure),
                    },
                )
                .unwrap();
            let page = finished(&f.docs, id);
            assert_eq!(page.phase, Phase::Failed);
            assert!(!page.can_retry_preview);
            assert_eq!(value(&f.docs), before);
            page
        };
        let missing = run(None);
        assert_eq!(missing.problem, Some(view::PluginProblem::RunnerFailed));
        let diagnostic = missing.error.unwrap();
        assert!(diagnostic.contains("App 世界"));
        let invalid = run(Some(vsf_plugin_host::Failure::Protocol(diagnostic.clone())));
        assert_eq!(invalid.problem, Some(view::PluginProblem::InvalidReply));
        assert_eq!(invalid.error.as_deref(), Some(diagnostic.as_str()));
        let external = run(Some(vsf_plugin_host::Failure::Script(diagnostic.clone())));
        assert_eq!(external.problem, None);
        assert_eq!(external.error, Some(diagnostic));
    }
}

#[test]
fn plugin_runner_uses_only_the_installation_sibling_and_rejects_missing_or_aliases() {
    let root = tempfile::tempdir().unwrap();
    let desktop = root.path().join("visualsubforge");
    assert!(runner_path(&desktop).is_err());
    let runner = root
        .path()
        .join(format!("vsf{}", std::env::consts::EXE_SUFFIX));
    fs::create_dir(&runner).unwrap();
    assert!(runner_path(&desktop).is_err());
    fs::remove_dir(&runner).unwrap();
    fs::write(&runner, "regular fixture").unwrap();
    assert_eq!(runner_path(&desktop).unwrap(), runner);
    #[cfg(unix)]
    {
        fs::remove_file(&runner).unwrap();
        fs::write(&desktop, "fixture").unwrap();
        std::os::unix::fs::symlink(&desktop, &runner).unwrap();
        assert!(runner_path(&desktop).is_err());
    }
}

#[test]
fn legacy_plugin_reads_only_completed_cuts_including_during_a_rescan() {
    let f = Fixture::new("srt", true);
    let store = f.docs.0.lock().unwrap();
    let key = store.quality_key().unwrap();
    let cuts = |owner: &SceneOwner| {
        request(
            &store,
            key,
            &input(),
            &owner.capture_quality(7, true).unwrap().data,
        )
        .unwrap()
        .context
        .scenes
        .map(|scenes| scenes.cuts_ms)
    };
    let first = SceneOwner::default();
    first.test_quick(7, vec![1.]);
    assert!(cuts(&first).is_none());
    assert_eq!(cuts(&f.scenes), Some(vec![1500, 3500]));
    f.scenes.test_quick(7, vec![2.]);
    assert_eq!(cuts(&f.scenes), Some(vec![1500, 3500]));
}

#[test]
fn imported_live_feedback_requires_current_permission_before_display() {
    let f = Fixture::new("srt", true);
    let root = f.root.path().join("jsplugin");
    fs::create_dir_all(root.join("general")).unwrap();
    fs::write(
        root.join("general/general_plugin.js"),
        "VSSPlugin={OnSelectedSubtitle(c){SetStatusBarText('Cue '+c.Index)}}",
    )
    .unwrap();
    let cancel = AtomicBool::new(false);
    let budget = Budget::new(&cancel, Duration::from_secs(10));
    let entry = vsf_application::plugin_files::inspect_vss(&root, &budget)
        .unwrap()
        .entries
        .remove(0);
    let mut run = Input {
        mode: Mode::Check,
        selection: vec!["1".into()],
        trust: Some(crate::plugin_choices::PluginTrust {
            root: root.to_string_lossy().into_owned(),
            entry: entry.entry,
            fingerprint: entry.fingerprint.clone(),
        }),
        ..input()
    };
    let manual = f.start(run.clone());
    ready(&f.docs, manual);
    f.docs
        .plugin_view(manual, 0, 0, 1)
        .unwrap()
        .checked(|_| panic!("Manual review polls must not read preferences"))
        .unwrap();
    run.feedback = Some(view::LiveFeedback {
        fingerprint: entry.fingerprint,
        modified: false,
        columns: false,
    });
    let (release, wait) = mpsc::channel();
    let id = f
        .docs
        .plugin_start_with(
            1,
            0,
            f.scenes.capture_quality(7, true).unwrap(),
            f.path.clone(),
            run.clone(),
            move |execution, cancel, timeout| {
                wait.recv_timeout(Duration::from_secs(5)).unwrap();
                local_engine(execution, cancel, timeout)
            },
        )
        .unwrap();
    let page = f
        .docs
        .plugin_view(id, 0, 0, 1)
        .unwrap()
        .checked(|_| panic!("Pending polls must not read preferences"))
        .unwrap();
    assert_eq!(page.phase, Phase::Preparing);
    release.send(()).unwrap();
    ready(&f.docs, id);
    let result = f
        .docs
        .plugin_view(id, 0, 0, 1)
        .unwrap()
        .checked(|captured| {
            assert!(f.docs.0.try_lock().is_ok());
            assert_eq!(captured, &run);
            Err("Disabled in another window".into())
        });
    assert_eq!(result.err().as_deref(), Some("Disabled in another window"));
}

#[test]
fn cancelling_stale_feedback_releases_the_worker_before_admission() {
    let f = Fixture::new("srt", true);
    fs::write(&f.path,r#"{"version":1,"id":"test.general","name":"Selection","api":"vss-1","entry":"main.js","requires":["vss-general"]}"#).unwrap();
    f.script("VSSPlugin={OnSelectedSubtitle(c){SetStatusBarText('Cue '+c.Index)}}");
    let manual = Input {
        mode: Mode::Check,
        selection: vec!["1".into()],
        ..input()
    };
    let fingerprint = ready(&f.docs, f.start(manual.clone())).fingerprint.unwrap();
    let live = Input {
        feedback: Some(view::LiveFeedback {
            fingerprint,
            modified: false,
            columns: false,
        }),
        ..manual.clone()
    };
    let (entered, wait) = mpsc::channel();
    let id = f
        .docs
        .plugin_start_with(
            1,
            0,
            f.scenes.capture_quality(7, true).unwrap(),
            f.path.clone(),
            live,
            move |_, cancel, _| {
                entered.send(()).unwrap();
                let deadline = Instant::now() + Duration::from_secs(3);
                while !cancel.load(Ordering::Acquire) {
                    assert!(Instant::now() < deadline);
                    std::thread::sleep(Duration::from_millis(1));
                }
                Err(vsf_plugin_host::Failure::Cancelled)
            },
        )
        .unwrap();
    wait.recv_timeout(Duration::from_secs(3)).unwrap();
    f.docs.plugin_invalidate(id).unwrap();
    // A changed media context can prevent any further plugin_view calls.
    f.docs.plugin_cancel(id).unwrap();
    {
        let store = f.docs.0.lock().unwrap();
        let job = store.plugins.job.as_ref().unwrap();
        assert_eq!(job.phase(false), Phase::Stale);
        assert!(job.worker.is_none());
    }
    let next = f.start(manual);
    f.docs.plugin_cancel(id).unwrap();
    assert_eq!(ready(&f.docs, next).general.unwrap().status, "Cue 1");
}

#[test]
fn general_action_ids_survive_transport_and_require_a_matching_preview() {
    let f = Fixture::new("srt", true);
    fs::write(&f.path,r#"{"version":1,"id":"test.general","name":"Selection","api":"vss-1","entry":"main.js","requires":["vss-general"]}"#).unwrap();
    f.script(
        r#"
        VSSPlugin={OnSelectedSubtitle(c){SetStatusBarText('Cue '+c.Index)}};
        Mark={onExecute(){VSSCore.GetFirstSelected().Text+='!'}};
        VSSCore.RegisterJavascriptAction('Mark','Mark cue','');
    "#,
    );
    let mut run = input();
    run.mode = Mode::Check;
    run.selection = vec!["2".into()];
    let before = value(&f.docs);
    let info = ready(&f.docs, f.start(run.clone())).general.unwrap();
    assert_eq!(info.status, "Cue 2");
    assert_eq!(info.actions["Mark"], "Mark cue");
    run.mode = Mode::Fix;
    run.settings
        .insert("Action".into(), view::Scalar::Text("Mark".into()));
    let id = f.start(run.clone());
    let preview = ready(&f.docs, id);
    assert_eq!(preview.changes_total, 1);
    assert_eq!(preview.rows[0].cue_id, "2");
    assert_eq!(value(&f.docs), before);
    let mut changed = run.clone();
    changed.settings.clear();
    assert!(f.docs.plugin_begin_accept(id, &changed).is_err());
    let id = f.start(run.clone());
    ready(&f.docs, id);
    assert!(accepted(&f, id, &run).can_undo);
    let undone = f.docs.apply(Action::Undo, 1, 1).unwrap();
    assert_eq!(
        serde_json::to_value(&undone).unwrap()["cues"],
        before["cues"]
    );
    assert!(!undone.can_undo);
}

#[test]
fn imported_dependency_changes_prevent_acceptance_and_repeat_execution() {
    let f = Fixture::new("srt", true);
    let root = Path::new(&f.path).parent().unwrap();
    let shared = root.join("shared.js");
    fs::write(&shared, "// original").unwrap();
    let cancel = AtomicBool::new(false);
    let budget = Budget::new(&cancel, Duration::from_secs(10));
    let entry = vsf_application::plugin_files::inspect_vss(root, &budget)
        .unwrap()
        .entries
        .remove(0);
    let mut request = input();
    request.trust = Some(crate::plugin_choices::PluginTrust {
        root: root.to_string_lossy().into_owned(),
        entry: entry.entry,
        fingerprint: entry.fingerprint,
    });
    let before = value(&f.docs);
    let id = f.start(request.clone());
    let preview = ready(&f.docs, id);
    assert_eq!(preview.changes_total, 2);
    assert!(preview.approximate_text_width);
    fs::write(&shared, "// replaced").unwrap();
    let pending = f.docs.plugin_begin_accept(id, &request).unwrap();
    let refusal = view::PluginAcceptanceFailure::from(pending.verify().err().unwrap());
    let wire = serde_json::to_value(refusal).unwrap();
    assert_eq!(wire["kind"], "packageChanged");
    assert!(wire["detail"].as_str().is_some_and(|s| !s.is_empty()));
    let again = f.start(request);
    assert_eq!(finished(&f.docs, again).phase, Phase::Failed);
    assert_eq!(before, value(&f.docs));
}

#[test]
fn only_the_same_timed_out_preview_can_request_one_longer_run() {
    for changed in [false, true] {
        let f = Fixture::new("srt", true);
        let before = value(&f.docs);
        let start = |input: Input, expected: u64| {
            f.docs.plugin_start_with(
                1,
                0,
                f.scenes.capture_quality(7, true).unwrap(),
                f.path.clone(),
                input,
                move |_, _, duration| {
                    assert_eq!(duration, Duration::from_secs(expected));
                    Err(vsf_plugin_host::Failure::Timeout)
                },
            )
        };
        let check = Input {
            mode: Mode::Check,
            ..input()
        };
        let expired = finished(&f.docs, start(check, 1).unwrap());
        assert!(!expired.can_retry_preview);
        assert!(
            matches!(expired.problem, Some(view::PluginProblem::Timeout { name, seconds: 1 }) if !name.is_empty())
        );
        let id = start(input(), 1).unwrap();
        let expired = finished(&f.docs, id);
        assert!(expired.can_retry_preview);
        assert!(matches!(
            expired.problem,
            Some(view::PluginProblem::Timeout { seconds: 1, .. })
        ));
        assert!(expired.error.unwrap().contains("preview execution"));
        assert!(f.docs.plugin_begin_accept(id, &input()).is_err());
        let retry = Input {
            retry_preview: Some(id.try_into().unwrap()),
            ..input()
        };
        assert!(
            start(
                Input {
                    cursor_ms: None,
                    ..retry.clone()
                },
                3
            )
            .is_err()
        );
        if changed {
            f.script("throw Error('must not run')");
        }
        let next = start(retry.clone(), 3).unwrap();
        let failed = finished(&f.docs, next);
        assert_eq!(failed.phase, Phase::Failed);
        assert!(!failed.can_retry_preview);
        assert!(matches!(
            (changed, failed.problem),
            (true, Some(view::PluginProblem::RetryChanged))
                | (false, Some(view::PluginProblem::Timeout { seconds: 3, .. }))
        ));
        assert!(failed.error.unwrap().contains(if changed {
            "files changed"
        } else {
            "up to 3 s"
        }));
        assert!(start(retry, 3).is_err());
        assert_eq!(value(&f.docs), before);
        if !changed {
            ready(&f.docs, f.start(input()));
        }
    }
}

#[test]
fn direct_edges_match_previews_and_undo_both_cues_together() {
    use crate::plugin_choices::{GestureMode, PluginTrust};
    for hook in ["OnRangeStartDblClick", "OnRangeStopDblClick"] {
        let f = Fixture::new("srt", true);
        let root = f.root.path().join("pack");
        fs::create_dir_all(root.join("general")).unwrap();
        let file = root.join("general/general_plugin.js");
        let invocation = |body: &str| {
            fs::write(&file, format!("VSSPlugin={{{hook}(c,p,n){{{body}}}}}")).unwrap();
            let cancel = AtomicBool::new(false);
            let budget = Budget::new(&cancel, Duration::from_secs(10));
            let entry = vsf_application::plugin_files::inspect_vss(&root, &budget)
                .unwrap()
                .entries
                .remove(0);
            Input {
                trust: Some(PluginTrust {
                    root: root.to_string_lossy().into_owned(),
                    entry: entry.entry,
                    fingerprint: entry.fingerprint.clone(),
                }),
                expected_fingerprint: Some(entry.fingerprint),
                settings: BTreeMap::from([("Action".into(), view::Scalar::Text(hook.into()))]),
                selection: vec!["2".into()],
                gesture: Some(GestureMode::Direct),
                ..input()
            }
        };
        let before = value(&f.docs);
        let invalid = invocation("c.Text+='!';p.Stop+=10;");
        assert_eq!(finished(&f.docs, f.start(invalid)).phase, Phase::Failed);
        assert_eq!(value(&f.docs), before);
        let request = invocation(if hook == "OnRangeStartDblClick" {
            "c.Start+=20;p.Stop+=10;"
        } else {
            "c.Stop+=20;p.Stop+=10;"
        });
        let preview = Input {
            gesture: Some(GestureMode::Preview),
            ..request.clone()
        };
        let expected = ready(&f.docs, f.start(preview.clone()));
        let id = f.start(request.clone());
        let direct = ready(&f.docs, id);
        assert_eq!(direct.changes_total, 2);
        assert_eq!(
            serde_json::to_value(&direct.rows).unwrap(),
            serde_json::to_value(&expected.rows).unwrap()
        );
        assert!(f.docs.plugin_begin_accept(id, &preview).is_err());
        let accepted = accepted(&f, id, &request);
        assert!(accepted.can_undo);
        let undone = f.docs.apply(Action::Undo, 1, 1).unwrap();
        assert_eq!(
            serde_json::to_value(&undone).unwrap()["cues"],
            before["cues"]
        );
        assert!(!undone.can_undo);
        let redone = f.docs.apply(Action::Redo, 1, 2).unwrap();
        assert_eq!(
            serde_json::to_value(&redone).unwrap()["cues"],
            serde_json::to_value(&accepted).unwrap()["cues"]
        );
    }
}

#[test]
fn catalog_messages_follow_real_findings_and_never_own_acceptance_or_undo() {
    let f = Fixture::new("srt", false);
    let before = value(&f.docs);
    let locales = Path::new(&f.path).parent().unwrap().join("locales");
    fs::create_dir(&locales).unwrap();
    let file = locales.join("fr.json");
    fs::write(&file, r#"{"finding.append":"Ajouter {{number}}"}"#).unwrap();
    f.script("VSFPlugin={check(c,h){h.findingMessage('append',{number:c.index});return 'append'},fix(c,h){h.update(c.id,{text:c.text+'!'})}}");
    let id = f.start(input());
    let review = ready(&f.docs, id);
    assert_eq!(review.findings[0].message, "append");
    let page = f.docs.plugin_view(id, 1, 0, 1).unwrap().page;
    let summary = serde_json::to_value(page.localization).unwrap();
    let findings = &summary["messages"]["findings"];
    assert_eq!(findings.as_object().unwrap().len(), 1);
    assert_eq!(findings[&page.findings[0].cue_id]["args"]["number"], 2.0);
    assert_eq!(
        summary["catalogs"]["fr"]["finding.append"],
        "Ajouter {{number}}"
    );

    // A data-only update cannot change an approved edit or mutate a page.
    fs::write(file, r#"{"finding.append":"Autre {{number}}"}"#).unwrap();
    let previous = f.docs.plugin_view(id, 1, 0, 1).unwrap().page;
    assert_eq!(
        serde_json::to_value(previous.localization).unwrap(),
        summary
    );
    let fixed = accepted(&f, id, &input());
    assert_eq!(
        fixed.cues[0].text,
        format!("{}!", before["cues"][0]["text"].as_str().unwrap())
    );
    let undone = f.docs.apply(Action::Undo, 1, 1).unwrap();
    assert_eq!(
        serde_json::to_value(undone).unwrap()["cues"],
        before["cues"]
    );
    let next = ready(&f.docs, f.start(input()));
    assert_eq!(next.fingerprint, review.fingerprint);
    assert_eq!(
        serde_json::to_value(next.localization).unwrap()["catalogs"]["fr"]["finding.append"],
        "Autre {{number}}"
    );
}

#[test]
fn general_catalogs_are_optional_and_duplicate_ids_cannot_rename_columns() {
    let f = Fixture::new("srt", true);
    let locales = Path::new(&f.path).parent().unwrap().join("locales");
    fs::create_dir(&locales).unwrap();
    fs::write(&f.path,r#"{"version":1,"id":"test.general","name":"General","api":"vss-1","entry":"main.js","requires":["vss-general"]}"#).unwrap();
    f.script(r#"
        VSSPlugin={
          OnSelectedSubtitle(){ SetStatusBarText('Selected: 1'); VSF.statusMessage('selected',{count:1}) },
          GetExtraColumnsCount(){ return 2 },
          GetColumnTitle(i){ VSF.columnId('duplicate'); return 'Title '+i },
          GetColumnText(){ return 'Value' }
        };
        var Trim={onExecute(){}};
        VSSCore.RegisterJavascriptAction('Trim','Trim lines','');
    "#);
    let mut request = input();
    request.mode = Mode::Check;
    request.selection = vec!["1".into()];
    let file = locales.join("fr.json");
    fs::write(
        &file,
        r#"{"action.Trim":"Couper","column.duplicate":"Titre"}"#,
    )
    .unwrap();
    let review = ready(&f.docs, f.start(request.clone()));
    let data = serde_json::to_value(&review.localization).unwrap();
    assert_eq!(data["messages"]["columns"], serde_json::json!([]));
    assert_eq!(data["messages"]["status"]["key"], "selected");
    assert_eq!(review.general.unwrap().actions["Trim"], "Trim lines");
    for invalid in [
        r#"{"action.Trim":"a","action.Trim":"b"}"#.to_owned(),
        "x".repeat(65537),
        "{".into(),
    ] {
        fs::write(&file, invalid).unwrap();
        let other = ready(&f.docs, f.start(request.clone()));
        assert!(other.localization.is_none());
        assert_eq!(other.general.unwrap().status, "Selected: 1");
        assert_eq!(review.fingerprint, other.fingerprint);
    }
}

#[test]
fn imported_catalogs_belong_to_one_entry_and_do_not_change_trust() {
    let f = Fixture::new("srt", true);
    let root = f.root.path().join("jsplugin");
    fs::create_dir_all(root.join("general")).unwrap();
    fs::write(root.join("general/general_plugin.js"), "VSSPlugin={};").unwrap();
    fs::write(root.join("other.js"), "VSSPlugin={HasError(){return ''}}").unwrap();
    let cancel = AtomicBool::new(false);
    let budget = Budget::new(&cancel, Duration::from_secs(10));
    let entries = vsf_application::plugin_files::inspect_vss(&root, &budget)
        .unwrap()
        .entries;
    assert_eq!(entries.len(), 2);
    let dir = root.join("locales/general/general_plugin");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("fr.json"), r#"{"action.TrimLines":"Rogner"}"#).unwrap();
    for entry in entries {
        let captured =
            LoadedPackage::read_vss(&root, &entry.entry, &entry.fingerprint, &budget).unwrap();
        let catalogs = captured.display_catalogs(&budget);
        if entry.entry == "general/general_plugin.js" {
            assert_eq!(catalogs["fr"]["action.TrimLines"], "Rogner");
        } else {
            assert!(catalogs.is_empty());
        }
    }
}

#[test]
fn replacing_catalogs_during_execution_discards_only_the_labels() {
    let f = Fixture::new("srt", false);
    let locales = Path::new(&f.path).parent().unwrap().join("locales");
    fs::create_dir(&locales).unwrap();
    let file = locales.join("fr.json");
    fs::write(&file, r#"{"finding.test":"Avant"}"#).unwrap();
    f.script("VSFPlugin={check(c,h){h.findingMessage('test');return 'Original'}}");
    let id = f
        .docs
        .plugin_start_with(
            1,
            0,
            f.scenes.capture_quality(7, true).unwrap(),
            f.path.clone(),
            Input {
                mode: Mode::Check,
                ..input()
            },
            move |execution, cancel, timeout| {
                fs::write(&file, r#"{"finding.test":"Après"}"#).unwrap();
                local_engine(execution, cancel, timeout)
            },
        )
        .unwrap();
    let review = ready(&f.docs, id);
    assert!(review.localization.is_none());
    assert_eq!(review.findings[0].message, "Original");
}
