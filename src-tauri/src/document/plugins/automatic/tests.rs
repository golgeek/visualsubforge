use super::*;
use serde_json::{Value, json};

const QUOTES: &str = r#"VSFPlugin={
 check(c){return /[“”]/.test(c.text)?'<b>Quotes</b>':''},
 fix(c,h){h.update(c.id,{text:c.text.replace(/[“”]/g,'"')})}
}"#;
const REVERSE: &str = r#"VSFPlugin={
 check(c){return /"/.test(c.text)?'Straight quotes':''},
 fix(c,h){h.update(c.id,{text:c.text.replace(/^"/,'“').replace(/"$/,'”')})}
}"#;
fn grant(root: &Path, name: &str, script: &str) -> Value {
    let folder = root.join(name);
    fs::create_dir(&folder).unwrap();
    let file = folder.join("manifest.json");
    fs::write(&file,json!({"version":1,"id":format!("example.{name}"),"name":name,"api":"vsf-1","entry":"main.js","requires":["rules","fixes"]}).to_string()).unwrap();
    fs::write(folder.join("main.js"), script).unwrap();
    let package = LoadedPackage::read(
        &file,
        &Budget::new(&AtomicBool::new(false), OPERATION_TIMEOUT),
    )
    .unwrap();
    json!({"name":name,"path":file,"fingerprint":package.fingerprint(),"trust":null,"suggest":true,"include":true,"settings":[],"cps":"","rs":"","filter":"0"})
}

fn quote_fixture(count: usize) -> String {
    fn timestamp(s: usize) -> String {
        format!("{:02}:{:02}:{:02},000", s / 3600, s / 60 % 60, s % 60)
    }
    let mut srt = String::new();
    for index in 1..=count {
        let text = if index % 2 == 1 {
            "“Ready?”"
        } else {
            "“Go”"
        };
        srt.push_str(&format!(
            "{index}\n{} --> {}\n{text}\n\n",
            timestamp(3 * index - 1),
            timestamp(3 * index)
        ));
    }
    srt
}

fn prepare_with(
    path: &Path,
    count: usize,
    helper: fn(engine::Execution, &AtomicBool, Duration) -> ExecutionResult,
) -> Prepared {
    let parsed = subtitle_formats::parse(&quote_fixture(count), None).unwrap();
    let cancel = AtomicBool::new(false);
    let prepared = Run {
        path,
        source: &parsed.source,
        profile: &Profile::default(),
        key: Key {
            generation: 1.try_into().unwrap(),
            revision: 1.try_into().unwrap(),
            epoch: 1.try_into().unwrap(),
            loaded: true,
        },
        scenes: &Scenes::NoMedia,
        cancel: &cancel,
        budget: Budget::new(&cancel, OPERATION_TIMEOUT),
        helper,
    }
    .prepare(&parsed.document)
    .unwrap();
    assert_eq!(parsed.document.cues()[0].text(), "“Ready?”");
    prepared
}
fn prepare(path: &Path, count: usize) -> Prepared {
    prepare_with(path, count, super::super::tests::local_engine)
}

#[test]
fn checker_filter_follows_the_approved_installation_across_reordering_and_removal() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let first = grant(dir.path(), "quotes", QUOTES);
    let copy = dir.path().join("copy");
    fs::create_dir(&copy).unwrap();
    let second = grant(&copy, "quotes", QUOTES);
    assert_eq!(first["fingerprint"], second["fingerprint"]);
    let sources = |choices: Value| {
        fs::write(&file, choices.to_string()).unwrap();
        let ready = prepare(&file, 2);
        assert!(ready.failures.is_empty());
        ready
            .groups
            .into_iter()
            .map(|g| {
                let key = &g.findings[0].source_key;
                assert!(g.findings.iter().all(|f| &f.source_key == key));
                key.clone()
            })
            .collect::<Vec<_>>()
    };
    let before = sources(json!([first, second]));
    assert_ne!(before[0], before[1]);
    assert_eq!(
        sources(json!([second, first])),
        [before[1].clone(), before[0].clone()]
    );
    assert_eq!(sources(json!([second])), before[1..]);
}

#[test]
fn one_group_spans_multiple_pages_without_applying_and_rechecks_permissions() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let choice = grant(dir.path(), "quotes", QUOTES);
    let original = prepare(&file, 2);
    assert!(original.groups.is_empty());
    original.with_current(|| Ok(())).unwrap();
    fs::write(&file, json!([choice]).to_string()).unwrap();
    assert!(
        original
            .with_current::<()>(|| panic!("new checker ignored"))
            .is_err()
    );
    let ready = prepare(&file, 201);
    assert!(
        ready.failures.is_empty(),
        "{:?}",
        ready.failures.first().map(|f| &f.message)
    );
    assert_eq!(ready.groups.len(), 1);
    let group = &ready.groups[0];
    assert!(group.include && !group.conflict);
    assert_eq!(group.findings.len(), 201);
    assert_eq!(group.findings[0].message, "<b>Quotes</b>");
    assert_eq!(group.changes.len(), 201);
    assert_eq!(group.changes[0].text(), r#""Ready?""#);
    assert_eq!(group.changes[1].text(), r#""Go""#);
    ready.with_current(|| Ok(())).unwrap();
    fs::write(&file, "[]").unwrap();
    assert!(
        ready
            .with_current::<()>(|| panic!("revoked permission reached commit"))
            .is_err()
    );
    fs::write(&file, json!([choice]).to_string()).unwrap();
    fs::write(dir.path().join("quotes/main.js"), REVERSE).unwrap();
    assert!(
        ready
            .with_current::<()>(|| panic!("changed script reached commit"))
            .is_err()
    );
    let changed = prepare_with(&file, 2, |_, _, _| panic!("changed code executed"));
    assert_eq!(changed.failures.len(), 1);
    assert!(changed.groups.is_empty());
}

#[test]
fn opposing_rule_is_detected_even_when_the_initial_document_passes_it() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let quotes = grant(dir.path(), "quotes", QUOTES);
    let reverse = grant(dir.path(), "reverse", REVERSE);
    for choices in [json!([quotes, reverse]), json!([reverse, quotes])] {
        fs::write(&file, choices.to_string()).unwrap();
        let mut ready = prepare(&file, 2);
        assert!(ready.failures.is_empty());
        assert_eq!(ready.groups.len(), 2);
        let parsed = subtitle_formats::parse(&quote_fixture(2), None).unwrap();
        let mut plan = vsf_application::quality::issue_plan::prepare(
            parsed.document,
            (&Profile::default()).into(),
            &Scenes::NoMedia,
            Default::default(),
            &ready.groups,
            || Ok(()),
        )
        .unwrap();
        ready
            .validate_defaults(&mut plan, &AtomicBool::new(false))
            .unwrap();
        assert!(
            plan.proposals
                .iter()
                .any(|p| p.reason == vsf_application::quality::issue_plan::Reason::Conflict)
        );
    }
}

#[test]
fn read_only_suggestions_failures_and_timeouts_remain_independent() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let mut quotes = grant(dir.path(), "quotes", QUOTES);
    let broken = grant(
        dir.path(),
        "broken",
        "VSFPlugin={check(){throw Error('exception')}}",
    );
    quotes["include"] = json!(false);
    quotes["suggest"] = json!(false);
    fs::write(&file, json!([broken, quotes]).to_string()).unwrap();
    let read = prepare(&file, 2);
    assert_eq!(read.failures.len(), 1);
    assert_eq!(read.groups.len(), 1);
    assert_eq!(read.groups[0].findings.len(), 2);
    assert!(read.groups[0].changes.is_empty());
    quotes["suggest"] = json!(true);
    fs::write(&file, json!([broken, quotes]).to_string()).unwrap();
    let preview = prepare(&file, 2);
    assert_eq!(preview.failures.len(), 1);
    assert!(!preview.groups[0].include);
    assert_eq!(preview.groups[0].changes.len(), 2);
    let timed_out = prepare_with(&file, 2, |_, _, limit| {
        assert!(limit <= Duration::from_secs(1));
        Err(vsf_plugin_host::Failure::Timeout)
    });
    assert_eq!(timed_out.failures.len(), 2);
    assert!(
        timed_out
            .failures
            .iter()
            .all(|f| f.advice == Advice::Timeout)
    );
    assert!(timed_out.groups.is_empty());
}

#[test]
fn imported_checker_requires_saved_enablement_and_exact_parameters() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path().join("vss");
    fs::create_dir(&folder).unwrap();
    fs::write(
        folder.join("quote.js"),
        "VSSPlugin={Name:'Quotes',HasError(){return 'Review'}}",
    )
    .unwrap();
    let file = dir.path().join("automatic.json");
    let saved = dir.path().join("vss-plugins-v1.json");
    let cancel = AtomicBool::new(false);
    let pack = vsf_application::plugin_files::inspect_vss(
        &folder,
        &Budget::new(&cancel, OPERATION_TIMEOUT),
    )
    .unwrap();
    let trust = json!({"root":folder,"entry":"quote.js","fingerprint":pack.entries[0].fingerprint});
    let path = folder.join("quote.js");
    let grant = json!({"trust":trust,"name":"Quotes","path":path,"fingerprint":trust["fingerprint"],"suggest":true,"include":true,"settings":[],"cps":"","rs":"","filter":"0"});
    fs::write(&file, json!([grant]).to_string()).unwrap();
    let mut imported = json!({"trust":trust,"name":"Quotes","path":path,"enabled":false,"description":"","parameters":[],"shortcuts":{},"settings":[],"cps":"","rs":"","filter":"0"});
    fs::write(&saved, json!([imported]).to_string()).unwrap();
    let disabled = prepare_with(&file, 2, |_, _, _| panic!("disabled checker executed"));
    assert_eq!(disabled.failures.len(), 1);
    imported["enabled"] = json!(true);
    fs::write(&saved, json!([imported]).to_string()).unwrap();
    let ready = prepare(&file, 2);
    assert!(
        ready.failures.is_empty(),
        "{:?}",
        ready.failures.first().map(|f| &f.message)
    );
    assert_eq!(ready.groups[0].findings.len(), 2);
    assert!(ready.groups[0].changes.is_empty());
    imported["cps"] = json!("16");
    fs::write(&saved, json!([imported]).to_string()).unwrap();
    assert!(
        ready
            .with_current::<()>(|| panic!("stale invocation committed"))
            .is_err()
    );
}

#[test]
fn invalid_configuration_leaves_native_review_available() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    fs::write(&file, "{broken").unwrap();
    let result = prepare_with(&file, 2, |_, _, _| panic!("invalid configuration executed"));
    assert!(result.groups.is_empty());
    assert_eq!(result.failures.len(), 1);
    assert_eq!(result.with_current(|| Ok(42)).unwrap(), 42);
}

#[test]
fn real_checker_shares_a_single_undo_with_native_fixes() {
    use vsf_application::quality::{issue_plan, timing_fix::Request};
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("automatic.json");
    let quotes = grant(dir.path(), "quotes", QUOTES);
    fs::write(&path, json!([quotes]).to_string()).unwrap();
    let fixture = "1\n00:00:00,000 --> 00:00:02,000\nOne\n\n2\n00:00:03,000 --> 00:00:03,300\nTwo\n\n3\n00:00:05,000 --> 00:00:08,500\nThis line is too long to fit on a single line of text.\n\n4\n00:00:09,000 --> 00:00:10,500\n“Ready?”\n\n5\n00:00:11,000 --> 00:00:12,500\n“Go”\n\n6\n00:00:13,000 --> 00:00:15,000\nZzyyxx\n\n7\n00:00:16,000 --> 00:00:18,100\nSeven\n\n8\n00:00:18,000 --> 00:00:20,000\nEight\n";
    let parsed = subtitle_formats::parse(fixture, None).unwrap();
    let mut profile = Profile::default().custom("mixed".into(), "Mixed".into());
    profile.rules.speed.enabled = false;
    profile.timing.scene_before_ms = 0;
    profile.timing.scene_after_ms = 0;
    profile.language_tools.spelling = true;
    let cancel = AtomicBool::new(false);
    let run = Run {
        path: &path,
        source: &parsed.source,
        profile: &profile,
        key: Key {
            generation: 1.try_into().unwrap(),
            revision: 0.try_into().unwrap(),
            epoch: 1.try_into().unwrap(),
            loaded: true,
        },
        scenes: &Scenes::NoMedia,
        cancel: &cancel,
        budget: Budget::new(&cancel, OPERATION_TIMEOUT),
        helper: super::super::tests::local_engine,
    };
    let prepared = run.prepare(&parsed.document).unwrap();
    assert!(prepared.failures.is_empty());
    let plan = issue_plan::prepare(
        parsed.document.clone(),
        (&profile).into(),
        run.scenes,
        Request::default(),
        &prepared.groups,
        || Ok(()),
    )
    .unwrap();
    let ids = plan
        .proposals
        .iter()
        .filter(|p| p.reason == issue_plan::Reason::Eligible)
        .map(|p| p.id.clone())
        .collect::<Vec<_>>();
    assert_eq!(ids.len(), 4);
    let mut accepted = plan.select(&ids, || Ok(())).unwrap();
    prepared.validate_selection(&mut accepted, &cancel).unwrap();
    assert_eq!((accepted.before, accepted.after), (6, 1));
    let mut editor = Editor::new(parsed.document.clone());
    prepared
        .with_current(|| {
            editor.apply_edit(0, accepted.edit, |doc| {
                vsf_application::subtitle_file::validate_document(doc, &parsed.source)
            })?;
            Ok(())
        })
        .unwrap();
    let fixed = editor.document().clone();
    assert_eq!(fixed.cues()[3].text(), r#""Ready?""#);
    assert_eq!(fixed.cues()[4].text(), r#""Go""#);
    assert!(run.prepare(&fixed).unwrap().groups[0].findings.is_empty());
    assert!(editor.undo(1).unwrap());
    assert_eq!(editor.document(), &parsed.document);
    assert!(editor.redo(2).unwrap());
    assert_eq!(editor.document(), &fixed);
}

#[test]
fn choose_native_reflow_or_entire_checker_group_before_rechecking_the_exact_selection() {
    use vsf_application::quality::issue_plan::{self, Kind, Reason};
    let fixture = "1\n00:00:00,000 --> 00:00:04,000\nThis “line” is too long to fit on a single line of text.\n\n2\n00:00:05,000 --> 00:00:07,000\n“Ready?”\n\n3\n00:00:08,000 --> 00:00:10,000\n“Go”\n";
    let parsed = subtitle_formats::parse(fixture, None).unwrap();
    let mut profile = Profile::default().custom("mixed".into(), "Mixed".into());
    profile.rules.speed.enabled = false;
    let cancel = AtomicBool::new(false);
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("automatic.json");
    let mut quotes = grant(dir.path(), "quotes", QUOTES);
    for include in [true, false] {
        quotes["include"] = json!(include);
        fs::write(&path, json!([quotes]).to_string()).unwrap();
        let run = Run {
            path: &path,
            source: &parsed.source,
            profile: &profile,
            key: Key {
                generation: 1.try_into().unwrap(),
                revision: 0.try_into().unwrap(),
                epoch: 1.try_into().unwrap(),
                loaded: true,
            },
            scenes: &Scenes::NoMedia,
            cancel: &cancel,
            budget: Budget::new(&cancel, OPERATION_TIMEOUT),
            helper: super::super::tests::local_engine,
        };
        let mut prepared = run.prepare(&parsed.document).unwrap();
        let mut plan = issue_plan::prepare(
            parsed.document.clone(),
            (&profile).into(),
            run.scenes,
            Default::default(),
            &prepared.groups,
            || Ok(()),
        )
        .unwrap();
        prepared.validate_defaults(&mut plan, &cancel).unwrap();
        assert!(prepared.failures.is_empty());
        let native = plan
            .proposals
            .iter()
            .find(|p| p.kind == Kind::Text)
            .unwrap();
        let checker = plan
            .proposals
            .iter()
            .find(|p| p.kind == Kind::Plugin)
            .unwrap();
        assert_eq!(checker.reason, Reason::Decision);
        assert_eq!(checker.changes.len(), 3);
        assert_eq!(
            native.reason,
            if include {
                Reason::Decision
            } else {
                Reason::Eligible
            }
        );
        assert!(
            plan.select(&[native.id.clone(), checker.id.clone()], || Ok(()))
                .is_err()
        );
        for selected in [native, checker] {
            let mut result = plan
                .select(std::slice::from_ref(&selected.id), || Ok(()))
                .unwrap();
            prepared.validate_selection(&mut result, &cancel).unwrap();
            let cues = result.candidate.cues();
            if selected.kind == Kind::Text {
                assert!(cues[0].text().contains('\n'));
                assert!(cues[0].text().contains("“line”"));
                assert_eq!(cues[1..], parsed.document.cues()[1..]);
                assert_eq!((result.before, result.after), (4, 3));
            } else {
                assert!(cues[0].text().contains(r#""line""#));
                assert!(!cues[0].text().contains('\n'));
                assert_eq!(cues[1].text(), r#""Ready?""#);
                assert_eq!(cues[2].text(), r#""Go""#);
                assert_eq!((result.before, result.after), (4, 1));
            }
        }
    }
}

#[test]
fn admission_wait_is_cancellable_and_bounded() {
    let running = AtomicBool::new(false);
    let _guard = reserve_helper(&running, Duration::from_secs(5)).unwrap();
    assert!(matches!(
        reserve_helper(&AtomicBool::new(true), Duration::from_secs(5)),
        Err(vsf_plugin_host::Failure::Cancelled)
    ));
    assert!(matches!(
        reserve_helper(&running, Duration::from_millis(2)),
        Err(vsf_plugin_host::Failure::Timeout)
    ));
}

#[test]
#[ignore = "Requires a freshly built vsf CLI next to VSF_PLUGIN_DESKTOP_EXECUTABLE"]
fn installed_automatic_checker_keeps_ten_thousand_cues_in_one_group() {
    fn installed_helper(
        execution: engine::Execution,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> ExecutionResult {
        let desktop = std::env::var_os("VSF_PLUGIN_DESKTOP_EXECUTABLE")
            .expect("Supply a desktop executable path alongside the freshly built CLI");
        execute_from(Path::new(&desktop), execution, cancel, timeout)
    }
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    fs::write(
        &file,
        json!([grant(dir.path(), "quotes", QUOTES)]).to_string(),
    )
    .unwrap();
    let start = std::time::Instant::now();
    let mut ready = prepare_with(&file, 10_000, installed_helper);
    assert!(
        ready.failures.is_empty(),
        "{:?}",
        ready.failures.first().map(|f| &f.message)
    );
    assert_eq!(ready.groups.len(), 1);
    assert_eq!(ready.groups[0].findings.len(), 10_000);
    assert_eq!(ready.groups[0].changes.len(), 10_000);
    assert!(!ready.groups[0].conflict);
    ready.with_current(|| Ok(())).unwrap();
    let parsed = subtitle_formats::parse(&quote_fixture(10_000), None).unwrap();
    let profile = Profile::default();
    let cancel = AtomicBool::new(false);
    let mut plan = vsf_application::quality::issue_plan::prepare(
        parsed.document,
        (&profile).into(),
        &Scenes::NoMedia,
        Default::default(),
        &ready.groups,
        || Ok(()),
    )
    .unwrap();
    ready.validate_defaults(&mut plan, &cancel).unwrap();
    assert!(
        ready.failures.is_empty(),
        "{:?}",
        ready.failures.first().map(|f| &f.message)
    );
    assert_eq!(plan.eligible().len(), 1);
    let mut selected = plan.select(&plan.eligible(), || Ok(())).unwrap();
    ready.validate_selection(&mut selected, &cancel).unwrap();
    assert_eq!((selected.before, selected.after), (10_000, 0));
    eprintln!(
        "10k automatic check, fix, default and selection rechecks including fixture setup: {:?}",
        start.elapsed()
    );
}

#[test]
fn checker_cannot_reverse_native_reflow_or_hide_review_by_throwing() {
    use vsf_application::quality::issue_plan;
    let fixture = "1\n00:00:00,000 --> 00:00:04,000\nThis line is too long to fit on a single line of text.\n";
    let parsed = subtitle_formats::parse(fixture, None).unwrap();
    let profile = Profile::default();
    let cancel = AtomicBool::new(false);
    for (name, script, failed) in [
        (
            "nowrap",
            r#"VSFPlugin={check(c){return c.text.includes("\n")?'Remove line break':''},fix(c,h){h.update(c.id,{text:c.text.replace("\n"," ")})}}"#,
            false,
        ),
        (
            "broken",
            r#"VSFPlugin={check(c){if(c.text.includes("\n"))throw Error('broken');return ''}}"#,
            true,
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("automatic.json");
        fs::write(&path, json!([grant(dir.path(), name, script)]).to_string()).unwrap();
        let run = Run {
            path: &path,
            source: &parsed.source,
            profile: &profile,
            key: Key {
                generation: 1.try_into().unwrap(),
                revision: 0.try_into().unwrap(),
                epoch: 1.try_into().unwrap(),
                loaded: true,
            },
            scenes: &Scenes::NoMedia,
            cancel: &cancel,
            budget: Budget::new(&cancel, OPERATION_TIMEOUT),
            helper: super::super::tests::local_engine,
        };
        let mut prepared = run.prepare(&parsed.document).unwrap();
        assert!(prepared.failures.is_empty());
        let mut plan = issue_plan::prepare(
            parsed.document.clone(),
            (&profile).into(),
            run.scenes,
            Default::default(),
            &prepared.groups,
            || Ok(()),
        )
        .unwrap();
        assert_eq!(plan.eligible().len(), 1);
        let mut result = plan.select(&plan.eligible(), || Ok(())).unwrap();
        assert!(prepared.validate_selection(&mut result, &cancel).is_err());
        prepared.validate_defaults(&mut plan, &cancel).unwrap();
        if failed {
            assert_eq!(prepared.failures.len(), 1);
            assert_eq!(plan.eligible().len(), 1);
            prepared.validate_selection(&mut result, &cancel).unwrap();
        } else {
            assert!(plan.eligible().is_empty());
            assert_eq!(plan.proposals[0].reason, issue_plan::Reason::Conflict);
        }
    }
}

#[test]
fn excluding_a_checker_on_the_next_cue_invalidates_a_dependent_claim() {
    use vsf_application::quality::issue_plan;
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let first = grant(
        dir.path(),
        "first",
        r#"VSFPlugin={
      check(c,h){return c.index===1 && (c.text!=='"Ready?"' || h.getNext(c.id).text!=='"Go"')?'Pair':''},
      fix(c,h){h.update(c.id,{text:'"Ready?"'})}
    }"#,
    );
    let second = grant(
        dir.path(),
        "second",
        r#"VSFPlugin={
      check(c){return c.index===2 && c.text!=='"Go"'?'Second':''},
      fix(c,h){h.update(c.id,{text:'"Go"'})}
    }"#,
    );
    fs::write(&file, json!([first, second]).to_string()).unwrap();
    let ready = prepare(&file, 2);
    assert!(ready.failures.is_empty());
    let parsed = subtitle_formats::parse(&quote_fixture(2), None).unwrap();
    let plan = issue_plan::prepare(
        parsed.document,
        (&Profile::default()).into(),
        &Scenes::NoMedia,
        Default::default(),
        &ready.groups,
        || Ok(()),
    )
    .unwrap();
    let ids = vec!["g0".into(), "g1".into()];
    assert!(
        ids.iter().all(|id| plan.eligible().contains(id)),
        "{:?}",
        plan.proposals
    );
    let mut pair = plan.select(&ids, || Ok(())).unwrap();
    let mut subset = plan.select(&ids[..1], || Ok(())).unwrap();
    let cancel = AtomicBool::new(false);
    ready.validate_selection(&mut pair, &cancel).unwrap();
    assert!(ready.validate_selection(&mut subset, &cancel).is_err());
}
