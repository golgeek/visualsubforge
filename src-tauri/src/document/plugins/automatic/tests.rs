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

fn prepare_with(
    path: &Path,
    count: usize,
    helper: fn(engine::Execution, &AtomicBool, Duration) -> ExecutionResult,
) -> Prepared {
    let mut srt = String::new();
    for index in 1..=count {
        let text = if index % 2 == 1 {
            "“Ready?”"
        } else {
            "“Go”"
        };
        srt.push_str(&format!(
            "{index}\n00:00:01,000 --> 00:00:03,000\n{text}\n\n"
        ));
    }
    let parsed = subtitle_formats::parse(&srt, None).unwrap();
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
fn one_group_spans_multiple_pages_without_applying_and_rechecks_permissions() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("automatic.json");
    let choice = grant(dir.path(), "quotes", QUOTES);
    assert!(prepare(&file, 2).groups.is_empty());
    fs::write(&file, json!([choice]).to_string()).unwrap();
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
        let ready = prepare(&file, 2);
        assert!(ready.failures.is_empty());
        assert_eq!(ready.groups.len(), 2);
        assert!(
            ready
                .groups
                .iter()
                .find(|g| !g.changes.is_empty())
                .unwrap()
                .conflict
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
