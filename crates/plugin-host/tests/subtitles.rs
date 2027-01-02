//! Actual helper execution plus pure application validation and domain history.
//! All inline scripts are independently authored behavior probes, not legacy code.
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::Path, sync::atomic::AtomicBool};
use subtitle_core::{CueId, Editor, Milliseconds};
use subtitle_formats::{Format, Parsed, parse};
use vsf_application::{
    plugins::{
        Api, Capture, Context, Key, Manifest, MarkupWarning, Mode, Package, Preferences, Proposal,
        Request, Scenes,
    },
    subtitle_file,
};

#[path = "subtitles/resync.rs"]
mod resync;

fn fixture() -> Parsed {
    parse("1\n00:00:01,000 --> 00:00:01,900\n{\\i1}Été 😀{\\i0}  \nsecond\n\n2\n00:00:02,000 --> 00:00:02,900\nWorld\t\n\n3\n00:00:03,000 --> 00:00:03,900\n世界  \n",Some(Format::Srt)).unwrap()
}
fn request(p: &Parsed, mode: Mode) -> Request {
    Request {
        key: Key {
            generation: u64::MAX,
            revision: 0,
            context: 7,
        },
        mode,
        scope: p.document.cues().iter().map(|c| c.id()).collect(),
        settings: BTreeMap::new(),
        context: Context {
            text_selection: None,
            selection: vec![
                p.document.cues()[0].id(),
                p.document.cues()[2.min(p.document.cues().len() - 1)].id(),
            ],
            cursor: Some(Milliseconds::new(1500).unwrap()),
            preferences: Preferences {
                minimum_blank_ms: 80,
                minimum_duration_ms: 500,
                maximum_duration_ms: 6000,
                cps_target: 20.0,
                rs_target_index: Some(1),
            },
            scenes: Some(Scenes {
                cuts_ms: vec![0, 1500, 3000],
                start_offset_ms: 0,
                stop_offset_ms: 130,
                filter_offset_ms: 250,
            }),
        },
    }
}
fn package(api: Api, script: &str) -> Package {
    Package {
        manifest: Manifest {
            version: 1,
            id: "test.probe".into(),
            name: "Probe".into(),
            api,
            entry: "main.js".into(),
            requires: vec![],
            editorial_languages: vec![],
            settings: BTreeMap::new(),
        },
        legacy: BTreeMap::new(),
        files: BTreeMap::from([("main.js".into(), script.into())]),
    }
}
fn capture(p: &Parsed, package: Package, r: &Request) -> Result<Capture, String> {
    Capture::new(
        p.document.clone(),
        p.source.clone(),
        package,
        r.clone(),
        || Ok(()),
    )
}
fn output(c: &Capture) -> Result<Value, String> {
    let execution = c.execution(|| Ok(()))?;
    vsf_plugin_host::run(
        Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
        &[],
        &vsf_plugin_host::Request::new(execution.script, execution.input),
        &AtomicBool::new(false),
    )
    .map_err(|e| e.to_string())
}
fn invoke(p: &Parsed, package: Package, r: &Request) -> Result<Proposal, String> {
    let c = capture(p, package, r)?;
    let value = output(&c)?;
    c.validate(value, || Ok(()))
}
fn apply(e: &mut Editor<subtitle_formats::Source>, p: &Proposal, r: &Request) {
    let edit = p.edit(e.document(), e.properties(), r).unwrap();
    e.apply_edit_with_properties(r.key.revision, edit, subtitle_file::validate_document)
        .unwrap();
}
fn vss(body: &str) -> Package {
    package(Api::Vss1, &format!("VSSPlugin={{Name:'Probe',{body}}};"))
}
fn modern(body: &str) -> Package {
    package(Api::Vsf1, &format!("VSFPlugin={{{body}}};"))
}

#[test]
fn authored_modern_and_vss_rules_have_reviewed_fixes_and_one_undo() {
    for (manifest, script) in [
        (
            include_str!("../../../examples/plugins/trim-trailing/manifest.json"),
            include_str!("../../../examples/plugins/trim-trailing/main.js"),
        ),
        (
            include_str!("../../../examples/plugins/vss-trim-trailing/manifest.json"),
            include_str!("../../../examples/plugins/vss-trim-trailing/main.js"),
        ),
    ] {
        let package = Package {
            manifest: serde_json::from_str(manifest).unwrap(),
            legacy: BTreeMap::new(),
            files: BTreeMap::from([("main.js".into(), script.into())]),
        };
        let p = fixture();
        let check = request(&p, Mode::Check);
        let report = invoke(&p, package.clone(), &check).unwrap();
        assert_eq!(report.findings().len(), 2);
        assert!(report.rows().is_empty());
        assert!(report.can_fix());
        let fix = request(&p, Mode::Fix);
        let proposal = invoke(&p, package, &fix).unwrap();
        assert_eq!(proposal.rows().len(), 2);
        assert!(proposal.rows().iter().all(|r| r.warning.is_none()));
        let mut e = Editor::with_properties(p.document.clone(), p.source.clone());
        apply(&mut e, &proposal, &fix);
        assert_eq!(e.document().cues()[1].text(), "World");
        assert_eq!(e.document().cues()[2].text(), "世界");
        assert_eq!(e.document().cues()[0], p.document.cues()[0]);
        let after = e.document().clone();
        e.undo(1).unwrap();
        assert_eq!(e.document(), &p.document);
        assert!(!e.can_undo());
        assert!(!e.dirty());
        e.redo(2).unwrap();
        assert_eq!(e.document(), &after);
        assert!(e.dirty());
    }
}

// Each callback looks up a single cue at the opposite end of a large file.
// The ordinary helper deadline covers the same work as the desktop/CLI.
fn check_last_selected_at_scale(package: Package) {
    use std::fmt::Write;
    let mut srt = String::new();
    for i in 1..=10_000 {
        writeln!(srt, "{i}\n00:00:00,000 --> 00:00:01,000\nCaption {i}\n").unwrap();
    }
    let p = parse(&srt, Some(Format::Srt)).unwrap();
    let mut r = request(&p, Mode::Check);
    r.context.selection = vec![CueId(10_000)];
    let report = invoke(&p, package, &r).unwrap();
    assert!(report.findings().is_empty());
}

#[test]
fn modern_last_selected_at_scale() {
    check_last_selected_at_scale(modern(
        "check(c,h){const [selected]=h.getSelection(); if(selected.id!=='10000'||selected.text!=='Caption 10000')throw Error('selection'); return ''}",
    ));
}

#[test]
fn vss_last_selected_at_scale() {
    check_last_selected_at_scale(vss(
        "HasError(c){const selected=VSSCore.GetFirstSelected(); if(selected.Index!==10000||selected.Text!=='Caption 10000')throw Error('selection'); return ''}",
    ));
}

#[test]
fn selection_in_file_order_observes_earlier_fixes() {
    let p = fixture();
    let mut r = request(&p, Mode::Fix);
    r.context.selection.reverse();
    for package in [
        modern(
            r#"check(c,h){
            const a=h.getSelection();
            if(!Object.isFrozen(a)||!Object.isFrozen(a[1])||a.map(x=>x.id).join(',')!=='1,3')throw Error('order');
            if(c.id!=='1'&&a[1].text!=='updated')throw Error('stale selection');
            return c.id==='1'?'change':'';
        },fix(c,h){h.update(h.getSelection()[1].id,{text:'updated'})}"#,
        ),
        vss(r#"HasError(c){
            const first=VSSCore.GetFirstSelected(), last=VSSCore.GetNextSelected(first);
            if(first.Index!==1||last.Index!==3||VSSCore.GetNextSelected(VSSCore.GetSubAt(1))!==last||VSSCore.GetNextSelected(last)!==null)throw Error('order');
            if(c.Index!==1&&last.Text!=='updated')throw Error('stale selection');
            return c.Index===1?'change':'';
        },FixError(){VSSCore.GetNextSelected(VSSCore.GetFirstSelected()).Text='updated'}"#),
    ] {
        let proposal = invoke(&p, package, &r).unwrap();
        assert_eq!(proposal.rows().len(), 1);
        assert_eq!(proposal.rows()[0].after.text, "updated");
    }
}

#[test]
fn selection_snapshots_stay_frozen_and_refresh_after_each_write() {
    let p = fixture();
    let mut r = request(&p, Mode::Fix);
    r.scope.truncate(1);
    let script = modern(
        r#"check(c,h) { return h.getSelection().length ? 'fix' : ''; },
        fix(c,h) {
            const before = h.getSelection();
            const id = before[0].id;
            h.update(id, {text:'first'});
            const first = h.getSelection();
            h.update(id, {text:'second'});
            const second = h.getSelection();
            if (!Object.isFrozen(second) || !Object.isFrozen(second[0]) ||
                before[0].text !== c.text || first[0].text !== 'first' ||
                second[0].text !== 'second') throw Error('stale or mutable selection');
        }"#,
    );
    let proposal = invoke(&p, script, &r).unwrap();
    assert_eq!(proposal.rows().len(), 1);
    assert_eq!(proposal.rows()[0].after.text, "second");
}

#[test]
fn neighbor_wrappers_are_stable_and_observe_all_transaction_writes() {
    let p = fixture();
    let mut r = request(&p, Mode::Fix);
    r.scope.truncate(1);
    let script = vss(
        "HasError(c,p,n){if(p!==null||n!==VSSCore.GetSubAt(1)||c!==VSSCore.GetFirst()||VSSCore.GetNext(c)!==n||VSSCore.GetPrevious(n)!==c)throw Error('wrapper identity');return 'repair'},FixError(c,p,n){c.Stop=1800;n.Start=1850;n.Text+=' corrected';if(VSSCore.GetNext(c).Start!==1850||n.Text!=='World\\t corrected')throw Error('read writes');}",
    );
    let proposal = invoke(&p, script, &r).unwrap();
    assert_eq!(proposal.rows().len(), 2);
    assert!(!proposal.rows()[0].outside_scope);
    assert!(proposal.rows()[1].outside_scope);
    let mut e = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut e, &proposal, &r);
    assert_eq!(e.document().cues()[0].end().get(), 1800);
    assert_eq!(e.document().cues()[1].start().get(), 1850);
    e.undo(1).unwrap();
    assert_eq!(e.document(), &p.document);
    assert!(!e.can_undo());
    // Every next check sees edits from the previous fix, in document order.
    let script = vss(
        "HasError(c,p){if(p&&p.Text!=='fixed')throw Error('earlier write');return 'repair'},FixError(c){c.Text='fixed'}",
    );
    assert_eq!(
        invoke(&p, script, &request(&p, Mode::Fix))
            .unwrap()
            .rows()
            .len(),
        3
    );
}

#[test]
fn utf16_crlf_stripping_alias_and_unclosed_tag_semantics_are_explicit() {
    let text = "{\\i1}<b>😀</b>{\\i0}\n&amp;\\N";
    let mut p = fixture();
    p.document = parse(
        &format!("1\n00:00:01,000 --> 00:00:02,000\n{text}\n"),
        Some(Format::Srt),
    )
    .unwrap()
    .document;
    let mut r = request(&fixture(), Mode::Fix);
    r.scope = vec![CueId(1)];
    r.context.selection = vec![CueId(1)];
    let script = vss(
        "HasError(c){if(c.StrippedText!=='😀\\r\\n&amp;\\\\N'||c.StrippedText.length!==11||c.Text.indexOf('\\r\\n')<0)throw Error('UTF16/CRLF');return 'strip'},FixError(c){c.StrippedText=c.StrippedText}",
    );
    let proposal = invoke(&p, script, &r).unwrap();
    assert_eq!(proposal.rows()[0].after.text, "😀\n&amp;\\N");
    assert!(proposal.rows()[0].warning.is_some());
    for (raw, expected) in [
        (
            "before {\\broken <b>after</b>",
            "before {\\broken <b>after</b>",
        ),
        ("before <broken {\\i1}after", "before <broken {\\i1}after"),
        ("{\\}", "{\\}"),
        ("{\\}x", "x"),
        ("{plain}<b>x</b>", "{plain}x"),
    ] {
        p.document = parse(
            &format!("1\n00:00:01,000 --> 00:00:02,000\n{raw}\n"),
            Some(Format::Srt),
        )
        .unwrap()
        .document;
        let body = format!(
            "HasError(c){{if(c.StrippedText!=={})throw Error('strip mismatch');return ''}}",
            json!(expected)
        );
        let mut check = r.clone();
        check.mode = Mode::Check;
        invoke(&p, vss(&body), &check).unwrap();
    }
}

#[test]
fn vss_text_readback_preserves_unicode_and_normalizes_only_line_endings() {
    let p = fixture();
    let mut r = request(&p, Mode::Fix);
    r.scope = vec![CueId(1)];
    for (written, accepted) in [
        (
            "{\\i1}Été 世界 😀{\\i0}\\Nliteral",
            "{\\i1}Été 世界 😀{\\i0}\\Nliteral",
        ),
        ("Été\r\n世界\n😀", "Été\n世界\n😀"),
    ] {
        let visible = accepted.replace('\n', "\r\n");
        let script = vss(&format!(
            "HasError(){{return 'edit'}},FixError(c){{c.Text={};if(c.Text!=={}||VSSCore.GetSubAt(c.Index-1).Text!=={})throw Error('line readback')}}",
            json!(written),
            json!(visible),
            json!(visible),
        ));
        let proposal = invoke(&p, script, &r).unwrap();
        assert_eq!(proposal.rows().len(), 1);
        assert_eq!(proposal.rows()[0].after.text, accepted);
    }
    assert!(
        invoke(
            &p,
            vss("HasError(){return 'edit'},FixError(c){c.Text='bare\\rCR'}"),
            &r
        )
        .is_err()
    );
}

#[test]
fn exceptions_and_caught_invalid_mutations_publish_nothing() {
    let p = fixture();
    let r = request(&p, Mode::Fix);
    for body in [
        "HasError(){return 'fix'},FixError(c,p,n){c.Text='partial';n.Start+=1;throw Error('after write')}",
        "HasError(c){try{c.Text='bad'}catch(e){}return ''},FixError(){}",
        "HasError(){return 'fix'},FixError(c){c.Text='partial';try{c.Start=1.5}catch(e){}}",
        "HasError(){return 'fix'},FixError(c){c.Text='partial';try{VSSCore.MeasureStringWidth('x')}catch(e){}}",
        "HasError(){return 'fix'},FixError(c){c.Text='partial';return Promise.resolve()}",
        "HasError(){return 'fix'},FixError(c){c.Text='partial';Promise.resolve().then(()=>{c.Text='late'})}",
    ] {
        let e = Editor::with_properties(p.document.clone(), p.source.clone());
        assert!(invoke(&p, vss(body), &r).is_err(), "{body}");
        assert_eq!(e.document(), &p.document);
        assert_eq!(e.revision(), 0);
        assert!(!e.can_undo());
        assert!(!e.dirty());
    }
    for body in [
        "check(c,h){h.update(c.id,{text:'bad'});return ''}",
        "check(){return 'fix'},fix(c,h){h.update(c.id,{text:'partial',style:'bad'})}",
    ] {
        assert!(invoke(&p, modern(body), &r).is_err());
    }
}

#[test]
fn package_loading_globals_settings_and_fresh_regexp_state() {
    let p = fixture();
    let r = request(&p, Mode::Check);
    let mut pkg = package(
        Api::Vss1,
        "LoadScript('common/helper.js'); LoadScript('common/helper.js'); VSSPlugin={Name:'Probe',ParamFlag:{Value:false},HasError(c){if(loads!==2||deep!==7||!this.ParamFlag.Value)throw Error('settings/load');return expression.test('a')?'match':''}};",
    );
    pkg.files.insert("common/helper.js".into(),"var loads=(typeof loads==='undefined'?0:loads)+1;var expression=/a/g;LoadScript('../shared/deep.js');".into());
    pkg.files
        .insert("shared/deep.js".into(), "var deep=7;".into());
    pkg.manifest
        .settings
        .insert("ParamFlag".into(), json!(true));
    for _ in 0..2 {
        let report = invoke(&p, pkg.clone(), &r).unwrap();
        assert_eq!(
            report
                .findings()
                .iter()
                .map(|f| f.cue_id.as_str())
                .collect::<Vec<_>>(),
            ["1", "3"]
        );
        assert_eq!(report.settings()["ParamFlag"], true);
    }
    for path in [
        "missing.js",
        "../escape.js",
        "/absolute.js",
        "*.js",
        "C:\\other.js",
        "main.js",
    ] {
        let script = format!(
            "LoadScript({});VSSPlugin={{Name:'x',HasError(){{return ''}}}}",
            json!(path)
        );
        assert!(
            invoke(&p, package(Api::Vss1, &script), &r).is_err(),
            "{path}"
        );
    }
    let mut bad = r.clone();
    bad.settings.insert("ParamFlag".into(), json!("wrong type"));
    assert!(invoke(&p, pkg.clone(), &bad).is_err());
    bad.settings = BTreeMap::from([("unknown".into(), json!(true))]);
    assert!(invoke(&p, pkg, &bad).is_err());
    let mut pkg = modern("check(){return ''}");
    pkg.manifest.requires = vec!["gdi-text-width".into()];
    assert!(capture(&p, pkg, &r).err().unwrap().contains("Unsupported"));
}

#[test]
fn scene_selection_preferences_cursor_and_missing_capabilities() {
    let p = fixture();
    let r = request(&p, Mode::Check);
    let script = vss(
        "HasError(c){if(SceneChange.GetCount()!==3||SceneChange.GetAt(-1)!==-1||SceneChange.GetAt(3)!==-1||SceneChange.GetNext(1500)!==1500||SceneChange.GetPrevious(1500)!==1500||!SceneChange.Contains(1500,1500)||SceneChange.Contains(1501,2999)||SceneChange.GetNext(3001)!==-1||SceneChange.GetPrevious(-1)!==-1||SceneChange.StartOffset!==0||SceneChange.StopOffset!==130||SceneChange.FilterOffset!==250)throw Error('scenes');if(VSSCore.GetSelectedCount()!==2||VSSCore.GetFirstSelected().Index!==1||VSSCore.GetNextSelected(VSSCore.GetFirstSelected()).Index!==3||VSSCore.GetNextSelected(VSSCore.GetSubAt(2))!==null||VSSCore.GetAudioCursorPosition()!==1500||VSSCore.MinimumBlank!==80||VSSCore.MinimumDuration!==500||VSSCore.MaximumDuration!==6000||VSSCore.CpsTarget!==20||VSSCore.RsTargetIndex!==1)throw Error('context');return ''}",
    );
    invoke(&p, script, &r).unwrap();
    let mut empty = r.clone();
    empty.context.scenes.as_mut().unwrap().cuts_ms.clear();
    invoke(&p,vss("HasError(){if(SceneChange.GetCount()!==0||SceneChange.GetNext(0)!==-1||SceneChange.GetPrevious(0)!==-1)throw Error('empty');return ''}"),&empty).unwrap();
    empty.context.scenes = None;
    assert!(
        invoke(
            &p,
            vss("HasError(){SceneChange.GetCount();return ''}"),
            &empty
        )
        .err()
        .unwrap()
        .contains("unavailable")
    );
    let mut required = modern("check(){return ''}");
    required.manifest.requires.push("scene-data".into());
    assert!(capture(&p, required, &empty).is_err());
    empty.context.cursor = None;
    empty.context.preferences.rs_target_index = None;
    for call in [
        "VSSCore.GetAudioCursorPosition()",
        "VSSCore.RsTargetIndex",
        "VSSCore.RegisterJavascriptAction()",
        "VSSCore.GetTextSelection()",
    ] {
        assert!(
            invoke(&p, vss(&format!("HasError(){{{call};return ''}}")), &empty)
                .err()
                .unwrap()
                .contains("unavailable")
        );
    }
    empty.context.cursor = Some(Milliseconds::new(i32::MAX as u64 + 1).unwrap());
    assert!(capture(&p, vss("HasError(){return ''}"), &empty).is_err());
    assert!(capture(&p, modern("check(){return ''}"), &empty).is_ok());
}

#[test]
fn four_formats_retain_metadata_and_original_bytes_after_undo() {
    for raw in [
        "1\r\n00:00:01,000 --> 00:00:02,000\r\n{\\b1}😀{\\b0}\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nsecond\r\n\r\n",
        include_str!("../../../tests/fixtures/subtitles/styles.ass"),
        include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
        include_str!("../../../tests/fixtures/subtitles/embedded-font.ass"),
        include_str!("../../../tests/fixtures/subtitles/styles.vtt"),
    ] {
        let p = parse(raw, None).unwrap();
        let mut r = request(&p, Mode::Fix);
        r.context.selection.clear();
        let proposal = invoke(
            &p,
            modern("check(){return 'append'},fix(c,h){h.update(c.id,{text:c.text+'!'})}"),
            &r,
        )
        .unwrap();
        let mut e = Editor::with_properties(p.document.clone(), p.source.clone());
        apply(&mut e, &proposal, &r);
        for (old, new) in p.document.cues().iter().zip(e.document().cues()) {
            assert_eq!(old.id(), new.id());
            assert_eq!(old.metadata(), new.metadata());
            assert_eq!(old.start(), new.start());
            assert_eq!(old.end(), new.end());
        }
        assert_eq!(e.properties(), &p.source);
        let saved = e.properties().serialize(e.document()).unwrap();
        let reopened = parse(&saved, Some(p.source.format())).unwrap();
        assert_eq!(&reopened.document, e.document());
        e.undo(1).unwrap();
        assert_eq!(e.properties().serialize(e.document()).unwrap(), raw);
        e.redo(2).unwrap();
        assert_eq!(e.properties().serialize(e.document()).unwrap(), saved);
    }
}

#[test]
fn format_precision_timed_effects_invalid_text_and_order_are_atomic() {
    let fix = modern("check(){return 'time'},fix(c,h){h.update(c.id,{endMs:c.endMs+1})}");
    for raw in [
        include_str!("../../../tests/fixtures/subtitles/styles.ass"),
        include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
    ] {
        let p = parse(raw, None).unwrap();
        assert!(
            invoke(&p, fix.clone(), &request(&p, Mode::Fix))
                .err()
                .unwrap()
                .contains("precision")
        );
    }
    for text in ["{\\k20}song", "{\\t(0,100,\\fs30)}x", "{\\broken"] {
        let p=parse(&format!("1\n00:00:01,000 --> 00:00:02,000\n{text}\n\n2\n00:00:03,000 --> 00:00:04,000\nother\n"),None).unwrap();
        let r = request(&p, Mode::Fix);
        assert!(
            invoke(&p, fix.clone(), &r)
                .err()
                .unwrap()
                .contains("timed effects")
        );
        // Removing tags in the same proposal cannot bypass the old-text guard.
        assert!(
            invoke(
                &p,
                modern(
                    "check(){return 'time'},fix(c,h){h.update(c.id,{endMs:c.endMs+1,text:'plain'})}"
                ),
                &r
            )
            .is_err()
        );
        invoke(&p,modern("check(){return 'shift'},fix(c,h){h.update(c.id,{startMs:c.startMs+10,endMs:c.endMs+10})}"),&r).unwrap();
    }
    let p = parse(
        include_str!("../../../tests/fixtures/subtitles/styles.vtt"),
        None,
    )
    .unwrap();
    assert!(invoke(&p,modern("check(){return 'shift'},fix(c,h){h.update(c.id,{startMs:c.startMs+10,endMs:c.endMs+10})}"),&request(&p,Mode::Fix)).err().unwrap().contains("timed effects"));
    let p = fixture();
    let r = request(&p, Mode::Fix);
    for patch in [
        "{endMs:c.startMs}",
        "{text:'bad\\0text'}",
        "{text:'bare\\rCR'}",
        "{startMs:1.5}",
        "{startMs:-1}",
        "{startMs:c.index===1?2500:c.startMs,endMs:3500}",
    ] {
        assert!(
            invoke(
                &p,
                modern(&format!(
                    "check(){{return 'fix'}},fix(c,h){{h.update(c.id,{patch})}}"
                )),
                &r
            )
            .is_err(),
            "{patch}"
        );
    }
}

#[test]
fn malformed_results_are_validated_independently_of_the_adapter() {
    let p = fixture();
    let r = request(&p, Mode::Fix);
    let pkg = modern("check(){return 'fix'},fix(c,h){h.update(c.id,{text:c.text+'!'})}");
    let good = output(&capture(&p, pkg.clone(), &r).unwrap()).unwrap();
    let mut bad = Vec::new();
    let mut v = good.clone();
    v["key"]["revision"] = json!("1");
    bad.push(v);
    let mut v = good.clone();
    v["fingerprint"] = json!("wrong");
    bad.push(v);
    let mut v = good.clone();
    v["extra"] = json!(true);
    bad.push(v);
    let mut v = good.clone();
    v["edits"][0]["style"] = json!("injected");
    bad.push(v);
    let mut v = good.clone();
    v["edits"][0]["cueId"] = json!("01");
    bad.push(v);
    let mut v = good.clone();
    v["edits"][1]["cueId"] = json!("1");
    bad.push(v);
    let mut v = good.clone();
    v["edits"][0]["startMs"] = json!(1.5);
    bad.push(v);
    let mut v = good.clone();
    v["edits"][0]["startMs"] = json!(-1);
    bad.push(v);
    let mut v = good.clone();
    v["edits"][0]["endMs"] = Value::Null;
    bad.push(v);
    let mut v = good.clone();
    v["findings"][0]["cueId"] = json!("99");
    bad.push(v);
    let mut v = good.clone();
    v["findings"][1]["cueId"] = json!("1");
    bad.push(v);
    for v in bad {
        assert!(
            capture(&p, pkg.clone(), &r)
                .unwrap()
                .validate(v, || Ok(()))
                .is_err()
        );
    }
    let mut check = r.clone();
    check.mode = Mode::Check;
    assert!(
        capture(&p, pkg.clone(), &check)
            .unwrap()
            .validate(good.clone(), || Ok(()))
            .is_err()
    );
    let mut oversized = good;
    oversized["edits"][0]["text"] = json!("x".repeat(16 * 1024 * 1024));
    assert!(
        capture(&p, pkg, &r)
            .unwrap()
            .validate(oversized, || Ok(()))
            .err()
            .unwrap()
            .contains("16 MiB")
    );
}

#[test]
fn every_captured_context_change_and_undo_revision_invalidates_review() {
    let p = fixture();
    let r = request(&p, Mode::Fix);
    let pkg = modern("check(){return 'fix'},fix(c,h){h.update(c.id,{text:c.text+'!'})}");
    let proposal = invoke(&p, pkg, &r).unwrap();
    let mut variants = Vec::new();
    let mut v = r.clone();
    v.key.generation -= 1;
    variants.push(v);
    let mut v = r.clone();
    v.key.revision += 1;
    variants.push(v);
    let mut v = r.clone();
    v.key.context += 1;
    variants.push(v);
    let mut v = r.clone();
    v.scope.pop();
    variants.push(v);
    let mut v = r.clone();
    v.context.selection.clear();
    variants.push(v);
    let mut v = r.clone();
    v.context.cursor = None;
    variants.push(v);
    let mut v = r.clone();
    v.context.preferences.minimum_blank_ms += 1;
    variants.push(v);
    let mut v = r.clone();
    v.context.scenes.as_mut().unwrap().cuts_ms.push(4000);
    variants.push(v);
    let mut v = r.clone();
    v.settings.insert("changed".into(), json!(true));
    variants.push(v);
    for v in variants {
        assert!(proposal.edit(&p.document, &p.source, &v).is_err());
    }
    let different = parse("1\n00:00:01,000 --> 00:00:02,000\nchanged\n", None).unwrap();
    assert!(proposal.edit(&different.document, &p.source, &r).is_err());
    let different_source = parse(
        &p.source
            .serialize(&p.document)
            .unwrap()
            .replace('\n', "\r\n"),
        None,
    )
    .unwrap()
    .source;
    assert!(proposal.edit(&p.document, &different_source, &r).is_err());
    let mut e = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut e, &proposal, &r);
    e.undo(1).unwrap();
    assert_eq!(e.document(), &p.document);
    let mut current = r.clone();
    current.key.revision = e.revision();
    assert!(
        proposal
            .edit(e.document(), e.properties(), &current)
            .is_err()
    );
    // Even a caller that mistakenly reused the old request cannot bypass Editor.
    let stale = proposal.edit(e.document(), e.properties(), &r).unwrap();
    assert!(
        e.apply_edit_with_properties(0, stale, subtitle_file::validate_document)
            .is_err()
    );
    assert!(e.can_redo());
    assert!(!e.dirty());
}

#[test]
fn capture_and_proposal_checkpoints_cancel_without_edits() {
    let p = fixture();
    let r = request(&p, Mode::Fix);
    let pkg = modern("check(){return 'fix'},fix(c,h){h.update(c.id,{text:'changed'})}");
    assert!(
        Capture::new(
            p.document.clone(),
            p.source.clone(),
            pkg.clone(),
            r.clone(),
            || Err("cancelled".into())
        )
        .is_err()
    );
    let c = capture(&p, pkg.clone(), &r).unwrap();
    let mut calls = 0;
    assert!(
        c.execution(|| {
            calls += 1;
            if calls == 2 {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        })
        .is_err()
    );
    let value = output(&c).unwrap();
    let mut calls = 0;
    assert!(
        c.validate(value, || {
            calls += 1;
            if calls == 4 {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        })
        .is_err()
    );
    assert_eq!(invoke(&p, pkg, &r).unwrap().rows().len(), 3);
    let empty = parse("", Some(Format::Srt)).unwrap();
    let mut empty_request = r;
    empty_request.scope.clear();
    empty_request.context.selection.clear();
    let c = capture(&empty, modern("check(){return ''}"), &empty_request).unwrap();
    assert!(
        c.execution(|| Err("cancelled before an empty scope".into()))
            .is_err()
    );
}

#[test]
fn modern_snapshots_settings_and_diagnostic_limits() {
    let p = fixture();
    let mut r = request(&p, Mode::Check);
    let mut pkg = modern(
        "check(c,h){if(!Object.isFrozen(c)||!Object.isFrozen(h.getAllCues())||!Object.isFrozen(h.settings)||h.getAllCues().length!==3||h.getSelection().map(c=>c.id).join(',')!=='1,3'||h.getPrevious('1')!==null||h.getNext('3')!==null||h.cursorMs!==1500||h.getSceneCuts().join(',')!=='0,1500,3000'||h.sourceFormat!=='srt'||h.settings.flag!==false||h.settings.label.length!==4096)throw Error('snapshot/settings');return ''}",
    );
    pkg.manifest.settings = BTreeMap::from([
        ("flag".into(), json!(true)),
        ("label".into(), json!("x".repeat(4096))),
    ]);
    r.settings.insert("flag".into(), json!(false));
    let report = invoke(&p, pkg, &r).unwrap();
    assert_eq!(report.settings()["flag"], false);
    let r = request(&p, Mode::Check);
    for script in [
        "check(){return 'x'.repeat(1025)}",
        "check(c,h){h.log('x'.repeat(1025));return ''}",
        "check(c,h){for(let i=0;i<101;i++)h.log('');return ''}",
        "check(c,h){for(let i=0;i<5;i++)h.log('x'.repeat(1024));return ''}",
    ] {
        assert!(invoke(&p, modern(script), &r).is_err(), "{script}");
    }
    let report = invoke(&p, modern("check(c,h){h.log('cue '+c.id);return ''}"), &r).unwrap();
    assert_eq!(report.logs(), ["cue 1", "cue 2", "cue 3"]);
}

#[test]
fn bounded_fix_loop_returns_no_proposal_and_next_invocation_still_works() {
    let p = fixture();
    let r = request(&p, Mode::Fix);
    for pkg in [
        modern("check(){return 'fix'},fix(c,h){h.update(c.id,{text:'partial'});while(true){}}"),
        vss("HasError(){return 'fix'},FixError(c){c.Text='partial';while(true){c.Stop+=1}}"),
    ] {
        let capture = capture(&p, pkg, &r).unwrap();
        let execution = capture.execution(|| Ok(())).unwrap();
        let mut invocation = vsf_plugin_host::Request::new(execution.script, execution.input);
        invocation.limits.timeout_ms = 150;
        assert_eq!(
            vsf_plugin_host::run(
                Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
                &[],
                &invocation,
                &AtomicBool::new(false)
            ),
            Err(vsf_plugin_host::Failure::Timeout)
        );
    }
    assert_eq!(
        invoke(
            &p,
            modern("check(){return 'fix'},fix(c,h){h.update(c.id,{text:'completed'})}"),
            &r
        )
        .unwrap()
        .rows()
        .len(),
        3
    );
}

#[test]
fn package_identity_paths_capabilities_and_settings_are_bounded() {
    let base = modern("check(){return ''}");
    let fingerprint = base.fingerprint().unwrap();
    let mut changed = base.clone();
    changed.files.get_mut("main.js").unwrap().push(' ');
    assert_ne!(changed.fingerprint().unwrap(), fingerprint);
    for path in [
        "../outside.js",
        "/root.js",
        "x/./y.js",
        "x//y.js",
        "a\\b.js",
        "c:file.js",
        "*.js",
        "main.JS",
    ] {
        let mut p = base.clone();
        p.files.insert(path.into(), String::new());
        assert!(p.validate().is_err(), "{path}");
    }
    let mut p = base.clone();
    p.files.insert("MAIN.js".into(), String::new());
    assert!(p.validate().is_err());
    let mut p = base.clone();
    p.files.insert("huge.js".into(), "x".repeat(1024 * 1024));
    assert!(p.validate().is_err());
    for value in [
        json!(null),
        json!([]),
        json!({}),
        json!(9_007_199_254_740_992u64),
    ] {
        let mut p = base.clone();
        p.manifest.settings.insert("setting".into(), value);
        assert!(p.validate().is_err());
    }
    for name in ["__proto__", "constructor", "prototype", "bad-name"] {
        let mut p = base.clone();
        p.manifest.settings.insert(name.into(), json!(true));
        assert!(p.validate().is_err());
    }
    let mut p = base.clone();
    p.manifest.requires = vec!["rules".into(), "rules".into()];
    assert!(p.validate().is_err());
    let mut p = base;
    p.manifest.version = 2;
    assert!(p.validate().is_err());
}

fn unclosed_tags_document() -> Parsed {
    parse(
        "1\n00:00:01,000 --> 00:00:01,900\n<i>Hello\n\n2\n00:00:02,000 --> 00:00:02,900\n<b>World</b>\n\n3\n00:00:03,000 --> 00:00:03,900\n<u>À demain\n",
        Some(Format::Srt),
    )
    .unwrap()
}

#[test]
#[ignore = "requires a separate public copy of the VisualSubSync Enhanced checker"]
fn unchanged_unclosed_tags_checker_and_fix() {
    use sha2::{Digest, Sha256};
    let path = std::env::var_os("VSF_UNCLOSED_TAGS_SCRIPT")
        .expect("Set VSF_UNCLOSED_TAGS_SCRIPT to the pinned un-closed_tags.js");
    let bytes = std::fs::read(path).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(&bytes)),
        "38e3fcc21fcdc14d59b1793396cd4cefe0d887a91d400d7508d5b011d68c13db"
    );
    let pkg = package(Api::Vss1, &String::from_utf8(bytes).unwrap());
    let p = unclosed_tags_document();
    let report = invoke(&p, pkg.clone(), &request(&p, Mode::Check)).unwrap();
    let messages: Vec<_> = report
        .findings()
        .iter()
        .map(|f| f.message.as_str())
        .collect();
    assert_eq!(messages, ["<i>", "<u>"]);
    let fix = request(&p, Mode::Fix);
    let proposal = invoke(&p, pkg, &fix).unwrap();
    assert_eq!(proposal.rows().len(), 2);
    let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut editor, &proposal, &fix);
    assert_eq!(editor.document().cues()[0].text(), "<i>Hello</i>");
    assert_eq!(editor.document().cues()[1], p.document.cues()[1]);
    assert_eq!(editor.document().cues()[2].text(), "<u>À demain</u>");
    editor.undo(1).unwrap();
    assert_eq!(editor.document(), &p.document);
}

#[test]
fn legacy_captures_persist_across_callbacks_but_not_helpers() {
    let p = unclosed_tags_document();
    let pkg = vss(r#"
        HasError(c) {
            if (c.Index === 1 && RegExp.$1 !== '') throw Error('leaked capture');
            if (c.Index === 2 && RegExp.$1 !== 'i') throw Error('lost capture');
            if (/<([a-z]+)>/.test(c.Text)) {
                const end = new RegExp('</' + RegExp.$1 + '>');
                if (!end.test(c.Text)) return 'opening tag = ' + RegExp.$1;
            }
            return '';
        },
        FixError(c) { c.Text += '</' + RegExp.$1 + '>'; }
    "#);
    let check = invoke(&p, pkg.clone(), &request(&p, Mode::Check)).unwrap();
    assert_eq!(check.findings().len(), 2);
    assert_eq!(check.findings()[0].message, "opening tag = i");
    let fix = request(&p, Mode::Fix);
    let proposal = invoke(&p, pkg, &fix).unwrap();
    let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut editor, &proposal, &fix);
    assert_eq!(editor.document().cues()[0].text(), "<i>Hello</i>");
    assert_eq!(editor.document().cues()[1], p.document.cues()[1]);
    assert_eq!(editor.document().cues()[2].text(), "<u>À demain</u>");

    let native = modern("check() { /(tag)/.test('tag'); return '$1' in RegExp ? 'changed' : ''; }");
    assert!(
        invoke(&p, native, &request(&p, Mode::Check))
            .unwrap()
            .findings()
            .is_empty()
    );
}

#[test]
fn legacy_captures_follow_successful_matches_and_preserve_last_index() {
    let p = fixture();
    let pkg = vss(r#"
        HasError() {
            const re = new RegExp('(a)?(.)', 'g');
            const m = re.exec('abc');
            m[1] = 'changed';
            if (RegExp.$1 !== 'a' || RegExp.$2 !== 'b' || re.lastIndex !== 2)
                throw Error('snapshot');
            if (!re.test('abc') || RegExp.$1 !== '' || RegExp.$2 !== 'c' || re.lastIndex !== 3)
                throw Error('optional');
            if (re.test('abc') || RegExp.$2 !== 'c' || re.lastIndex !== 0)
                throw Error('failed match');
            '123456789'.match(/(.)(.)(.)(.)(.)(.)(.)(.)(.)/);
            if (RegExp.$9 !== '9') throw Error('ninth capture');
            'abc'.replace(/(b)/, function () {
                if (RegExp.$1 !== 'b' || RegExp.$9 !== '') throw Error('replacement');
            });
            // QuickJS collects global matches before calling the replacer.
            const seen = [];
            'abc'.replace(/(.)/g, function (_, group) {
                seen.push(group + RegExp.$1);
            });
            if (seen.join() !== 'ac,bc,cc') throw Error('global replacement');
            'abc'.search(/(c)/);
            if (RegExp.$1 !== 'c') throw Error('search');
            /a/.test('abc');
            if (RegExp.$1 !== '') throw Error('no captures');
            return '';
        }
    "#);
    invoke(&p, pkg, &request(&p, Mode::Check)).unwrap();
}

#[test]
fn adapter_work_does_not_replace_legacy_captures() {
    let p = fixture();
    let mut pkg = general(
        r#"
        /(first)/.test('first');
        LoadScript('action_*.js');
        if (RegExp.$1 !== 'second') throw Error('loaded capture');
        VSSPlugin = {OnSelectedSubtitle(c) {
            VSSCore.MeasureStringWidth('Arial', 12, false, 'Wide');
            SetStatusBarText(c.Text.includes('\r\n') ? RegExp.$1 : 'no newline');
        }};
    "#,
    );
    pkg.manifest.requires.push("approximate-text-width".into());
    pkg.files.insert(
        "action_capture.js".into(),
        r#"
        if (RegExp.$1 !== 'first') throw Error('path handling');
        /(second)/.test('second');
        Action = { onExecute() {} };
        VSSCore.RegisterJavascriptAction('Action', 'Action', '');
    "#
        .into(),
    );
    let report = invoke(&p, pkg, &request(&p, Mode::Check)).unwrap();
    assert_eq!(report.general().unwrap().status, "second");
}

#[test]
#[ignore = "requires the separately acquired, hash-verified legacy file; no source redistribution"]
fn unchanged_archived_overlap_rule_and_fix_run_locally() {
    use sha2::{Digest, Sha256};
    let path = std::env::var_os("VSF_LEGACY_OVERLAP_SCRIPT")
        .expect("Set VSF_LEGACY_OVERLAP_SCRIPT to the verified archive's jsplugin/overlapping.js");
    let bytes = std::fs::read(path).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(&bytes)),
        "56a698e5569fdce0d9103d25708a992aa299a68f5879fc8c5186be655b85b278"
    );
    let script = String::from_utf8(bytes).unwrap();
    let pkg = package(Api::Vss1, &script);
    let p=parse("1\n00:00:01,000 --> 00:00:01,900\n{\\i1}first\n\n2\n00:00:01,850 --> 00:00:02,900\nsecond\n\n3\n00:00:03,000 --> 00:00:03,900\nthird\n",None).unwrap();
    let report = invoke(&p, pkg.clone(), &request(&p, Mode::Check)).unwrap();
    assert_eq!(report.findings().len(), 1);
    assert_eq!(report.findings()[0].message, "50ms overlap");
    for (mode, stop, start) in [(1, 1835, 1915), (2, 1770, 1850), (3, 1900, 1980)] {
        let mut r = request(&p, Mode::Fix);
        r.scope.truncate(1);
        r.settings.insert("ParamMode".into(), json!(mode));
        let proposal = invoke(&p, pkg.clone(), &r).unwrap();
        let mut e = Editor::with_properties(p.document.clone(), p.source.clone());
        apply(&mut e, &proposal, &r);
        assert_eq!(e.document().cues()[0].end().get(), stop);
        assert_eq!(e.document().cues()[1].start().get(), start);
        assert_eq!(e.document().cues()[0].text(), p.document.cues()[0].text());
        if mode != 2 {
            assert!(proposal.rows().iter().any(|row| row.outside_scope));
        }
        e.undo(1).unwrap();
        assert_eq!(e.document(), &p.document);
        assert!(!e.can_undo());
    }
    // Deliberate subset boundary: no guessed Delphi fractional-number coercion.
    let odd = parse(
        "1\n00:00:01,000 --> 00:00:01,901\nfirst\n\n2\n00:00:01,850 --> 00:00:02,900\nsecond\n",
        None,
    )
    .unwrap();
    let mut r = request(&odd, Mode::Fix);
    r.settings.insert("ParamMode".into(), json!(1));
    assert!(
        invoke(&odd, pkg, &r)
            .err()
            .unwrap()
            .contains("exact supported integer")
    );
}

fn general(script: &str) -> Package {
    let mut pkg = package(Api::Vss1, script);
    pkg.manifest.requires.push("vss-general".to_owned());
    pkg
}

#[test]
fn general_check_discovers_actions_and_previews_one_undo_for_the_selection() {
    let p = fixture();
    let pkg = Package {
        manifest: serde_json::from_str(include_str!(
            "../../../examples/plugins/vss-general/manifest.json"
        ))
        .unwrap(),
        legacy: BTreeMap::new(),
        files: BTreeMap::from([
            (
                "general_plugin.js".into(),
                include_str!("../../../examples/plugins/vss-general/general_plugin.js").into(),
            ),
            (
                "action_trim.js".into(),
                include_str!("../../../examples/plugins/vss-general/action_trim.js").into(),
            ),
            (
                "unrelated/action_trap.js".into(),
                "throw new Error('not a sibling')".into(),
            ),
        ]),
    };
    let mut r = request(&p, Mode::Check);
    r.context.selection.reverse();
    let report = invoke(&p, pkg.clone(), &r).unwrap();
    let summary = report.general().unwrap();
    assert_eq!(summary.cue_index, Some(1));
    assert_eq!(summary.status, "Selected cues: 2");
    assert_eq!(summary.columns, [("Duration (ms)".into(), "900".into())]);
    assert_eq!(summary.actions["TrimLines"], "Trim selected lines");
    assert!(report.rows().is_empty() && report.findings().is_empty());
    r.mode = Mode::Fix;
    assert!(invoke(&p, pkg.clone(), &r).is_err());
    r.settings.insert("Action".into(), json!("TrimLines"));
    let preview = invoke(&p, pkg, &r).unwrap();
    assert_eq!(preview.rows().len(), 2);
    let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut editor, &preview, &r);
    assert_eq!(editor.document().cues()[1], p.document.cues()[1]);
    assert_eq!(editor.document().cues()[2].text(), "世界");
    editor.undo(1).unwrap();
    assert_eq!(editor.document(), &p.document);
    assert!(!editor.can_undo());
}

#[test]
fn shortcut_suggestions_are_bounded_metadata_for_registered_actions_only() {
    let p = fixture();
    let pkg = general(
        "VSSPlugin={};Trim={onExecute(){}};VSSCore.RegisterJavascriptAction('Trim','Trim lines','Shift+Ctrl+U')",
    );
    let c = capture(&p, pkg, &request(&p, Mode::Check)).unwrap();
    let mut reply = output(&c).unwrap();
    assert_eq!(reply["general"]["suggestions"]["Trim"], "Shift+Ctrl+U");
    reply["general"]["suggestions"]["Unknown"] = json!("Ctrl+A");
    assert!(c.validate(reply, || Ok(())).is_err());
}

#[test]
fn general_actions_are_explicit_bounded_and_do_not_leak_between_runs() {
    let p = fixture();
    let mut r = request(&p, Mode::Check);
    for script in [
        "VSSPlugin={OnSelectedSubtitle(c){c.Text='changed'}}",
        "VSSPlugin={OnSplitSubtitle: true}",
        "VSSPlugin={GetExtraColumnsCount(){return 33}}",
        "VSSCore.RegisterJavascriptAction('absent','Missing','')",
        "LoadScript('../action_*.js')",
        "VSSPlugin={OnSelectedSubtitle(){SetStatusBarText('x'.repeat(1025))}}",
    ] {
        assert!(invoke(&p, general(script), &r).is_err(), "{script}");
    }
    let mut pkg = general(
        "VSSPlugin={OnSelectedSubtitle(c,p,n){SetStatusBarText([c.Index,p,n.Index,VSSCore.IsUnicode,SceneChange.Visible,VSSCore.MeasureStringWidth('Arial',18,true,'Hi')>0].join(','))},OnRangeStartDblClick(c){c.start+=1001/24}}",
    );
    assert!(invoke(&p, pkg.clone(), &r).is_err());
    pkg.manifest.requires.push("approximate-text-width".into());
    let c = capture(&p, pkg.clone(), &r).unwrap();
    let mut reply = output(&c).unwrap();
    assert_eq!(reply["general"]["status"], "1,,2,true,true,true");
    reply["general"]["cueIndex"] = json!(2);
    assert!(c.validate(reply, || Ok(())).is_err());
    r.mode = Mode::Fix;
    r.settings
        .insert("Action".into(), json!("OnRangeStartDblClick"));
    let proposal = invoke(&p, pkg.clone(), &r).unwrap();
    assert_eq!(proposal.rows()[0].after.start.get(), 1042);
    r.settings.insert("Action".into(), json!("TrimLines"));
    assert!(invoke(&p, pkg, &r).is_err());
}

#[test]
fn vss_width_profile_uses_fixed_advances_and_preserves_generic_fallback() {
    let p = fixture();
    let mut pkg = general(
        r#"VSSPlugin={OnSelectedSubtitle(){
            const width=VSSCore.MeasureStringWidth;
            SetStatusBarText([
                width('Arial',18,true,'Αθήνα — Київ'),
                width('Missing',18,true,'Merci…'.repeat(1000)),
                width('Arial',18,true,'東京の駅で会いましょう。 À demain, Sami !'),
                width('Arial',18,false,'Hi'),
                width('Arial',12,true,'Hi'),
                width('Arial',18,true,'😀'),
                width('Arial',18,true,'')
            ].join(','))
        }}"#,
    );
    pkg.manifest.requires.push("approximate-text-width".into());
    let proposal = invoke(&p, pkg, &request(&p, Mode::Check)).unwrap();
    assert_eq!(
        proposal.general().unwrap().status,
        "163,87000,438,23,16,25,0"
    );
}

#[test]
fn runaway_general_hook_is_stopped_and_the_next_check_is_clean() {
    let p = fixture();
    let r = request(&p, Mode::Check);
    let pkg = general("VSSPlugin={OnSelectedSubtitle(){while(true){}}}");
    let execution = capture(&p, pkg, &r).unwrap().execution(|| Ok(())).unwrap();
    let mut invocation = vsf_plugin_host::Request::new(execution.script, execution.input);
    invocation.limits.timeout_ms = 150;
    assert_eq!(
        vsf_plugin_host::run(
            Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
            &[],
            &invocation,
            &AtomicBool::new(false)
        ),
        Err(vsf_plugin_host::Failure::Timeout)
    );
    let safe = general("VSSPlugin={OnSelectedSubtitle(){SetStatusBarText('Ready')}}");
    assert_eq!(
        invoke(&p, safe, &r).unwrap().general().unwrap().status,
        "Ready"
    );
}

// The script clock is diagnostic only. Parent deadlines still use Instant.
// The two controls isolate startup and request overhead without trusting
// script clocks for any acceptance decision.
fn measure_at_scale(parsed: &Parsed, package: Package, mode: Mode, limit: u32) {
    use std::time::Instant;
    let size = parsed.document.cues().len();
    let mut r = request(parsed, mode);
    r.context.selection = vec![CueId(size as u64)];
    let started = Instant::now();
    let c = capture(parsed, package, &r).unwrap();
    let execution = c.execution(|| Ok(())).unwrap();
    let capture_time = started.elapsed();
    let mut request = vsf_plugin_host::Request::new("return null;", Value::Null);
    let run = |request: &vsf_plugin_host::Request| {
        let start = Instant::now();
        let value = vsf_plugin_host::run(
            Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
            &[],
            request,
            &AtomicBool::new(false),
        );
        (value, start.elapsed())
    };
    let (empty, startup) = run(&request);
    assert_eq!(empty.unwrap(), Value::Null);
    request.input = execution.input;
    let (echo, transfer) = run(&request);
    assert_eq!(echo.unwrap(), Value::Null);
    request.script = format!(
        "const start = Date.now(); const report = (()=>{{ {} }})(); return [Date.now()-start,report];",
        execution.script
    );
    request.limits.timeout_ms = limit;
    let (value, total) = run(&request);
    eprintln!(
        "{size} cues: capture {capture_time:?}, empty request {startup:?}, full input/no-op {transfer:?}, helper {total:?}"
    );
    let mut result = value.unwrap();
    let started = Instant::now();
    let report = c.validate(result[1].take(), || Ok(())).unwrap();
    let validation = started.elapsed();
    eprintln!(
        "JS {} ms, Rust validation {validation:?}, changes {}",
        result[0],
        report.rows().len()
    );
    match mode {
        Mode::Check => assert!(report.findings().is_empty()),
        Mode::Fix => assert!(!report.rows().is_empty()),
    }
}

#[test]
#[ignore = "Run with --nocapture on an idle host to compare helper stages"]
fn selection_stage_timings() {
    for size in [1500, 10000] {
        let srt = (1..=size)
            .map(|i| format!("{i}\n00:00:00,000 --> 00:00:01,000\nCaption {i}\n\n"))
            .collect::<String>();
        let parsed = parse(&srt, Some(Format::Srt)).unwrap();
        for package in [
            modern(
                "check(c,h){const [s]=h.getSelection(); if(s.text!=='Caption '+h.settings.size)throw Error('selection'); return ''}",
            ),
            vss(
                "HasError(c){const s=VSSCore.GetFirstSelected(); if(s.Index!==VSSCore.GetSubCount()||s.Text!=='Caption '+s.Index)throw Error('selection'); return ''}",
            ),
        ] {
            let mut package = package;
            eprintln!("{:?}", package.manifest.api);
            if package.manifest.api == Api::Vsf1 {
                package.manifest.settings.insert("size".into(), json!(size));
            }
            measure_at_scale(&parsed, package, Mode::Check, 1000);
        }
    }
}

#[test]
#[ignore = "Set VSF_TYPOGRAPHY_DIR to the pinned public jsplugin directory"]
fn typography_stage_timings() {
    use sha2::{Digest, Sha256};
    let root = std::env::var_os("VSF_TYPOGRAPHY_DIR").expect("Set VSF_TYPOGRAPHY_DIR");
    let mut package = package(Api::Vss1, "");
    package.files.clear();
    package.manifest.entry = "typography.js".into();
    package
        .manifest
        .requires
        .push("approximate-text-width".into());
    for (name, sha) in [
        (
            "typography.js",
            "00dfea0b79782f172517f47830d56499135dc11001d252c9c371894ffcda658c",
        ),
        (
            "common/common.js",
            "1569bd949a90d55cb7b789b94c99de7e6dfdd0be25055ae6c0d67df986902664",
        ),
        (
            "common/difflib.js",
            "81629b42dbc01d98cdeaf92c67a3d9dd5b73dadb082e3c758a31be5edac97c4d",
        ),
    ] {
        let script = std::fs::read_to_string(Path::new(&root).join(name)).unwrap();
        assert_eq!(format!("{:x}", Sha256::digest(script.as_bytes())), sha);
        package.files.insert(name.into(), script);
    }
    let time = |s: usize| format!("{:02}:{:02}:{:02},000", s / 3600, s / 60 % 60, s % 60);
    let lines = [
        "Léa, attends ici.",
        "Tu as trouvé les clés?",
        "Je ne sais pas.",
        "Non, regarde...",
        "Le train arrive dans une heure.",
        "Tu le connais?",
        "C’est un ami de Paris.",
        "Il faut partir.\nOn va rater le train.",
    ];
    for size in [1500, 10000] {
        let srt = (1..=size)
            .map(|i| {
                format!(
                    "{i}\n{} --> {}\n{}\n\n",
                    time(i * 4),
                    time(i * 4 + 3),
                    lines[(i - 1) % lines.len()]
                )
            })
            .collect::<String>();
        let parsed = parse(&srt, Some(Format::Srt)).unwrap();
        measure_at_scale(&parsed, package.clone(), Mode::Fix, 3000);
    }
}

#[test]
fn general_text_selection_preserves_raw_utf16_and_undo() {
    let p = parse("1\n00:00:01,000 --> 00:00:01,900\n<i>😀</i>\\NÉ\nLe\u{301}a, attends ici.\n\n2\n00:00:02,000 --> 00:00:02,900\nNeighbor\n",Some(Format::Srt)).unwrap();
    let pkg = general(
        r#"
        VSSPlugin={OnSelectedSubtitle(){
            SetStatusBarText(VSSCore.GetTextSelectionStart ?
                VSSCore.GetTextSelectionStart()+','+VSSCore.GetTextSelectionLength() : 'absent');
        }};
        if (VSSCore.GetTextSelectionStart) {
            Upper = {onExecute(){
                var c=VSSCore.GetFirstSelected(), i=VSSCore.GetTextSelectionStart(), n=VSSCore.GetTextSelectionLength();
                c.Text=c.Text.slice(0,i)+c.Text.slice(i,i+n).toUpperCase()+c.Text.slice(i+n);
            }};
            VSSCore.RegisterJavascriptAction('Upper','Uppercase','');
        }"#,
    );
    let mut r = request(&p, Mode::Check);
    let check = |r: &Request| {
        invoke(&p, pkg.clone(), r)
            .unwrap()
            .general()
            .unwrap()
            .status
            .clone()
    };
    assert_eq!(check(&r), "absent");
    r.context.text_selection = Some((0, 0));
    assert!(invoke(&p, pkg.clone(), &r).is_err());
    r.context.selection.truncate(1);
    assert_eq!(check(&r), "0,0");
    for invalid in [(0, 4), (4, 5), (100, 100)] {
        r.context.text_selection = Some(invalid);
        assert!(invoke(&p, pkg.clone(), &r).is_err());
    }
    r.context.text_selection = Some((12, 13));
    assert_eq!(check(&r), "12,2");
    r.context.text_selection = Some((26, 19));
    assert_eq!(check(&r), "20,7");
    r.mode = Mode::Fix;
    r.settings.insert("Action".into(), json!("Upper"));
    let proposal = invoke(&p, pkg, &r).unwrap();
    let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
    let mut stale = r.clone();
    stale.context.text_selection = Some((0, 0));
    assert!(
        proposal
            .edit(editor.document(), editor.properties(), &stale)
            .is_err()
    );
    apply(&mut editor, &proposal, &r);
    assert_eq!(
        editor.document().cues()[0].text(),
        p.document.cues()[0].text().replace("attends", "ATTENDS")
    );
    assert_eq!(editor.document().cues()[1], p.document.cues()[1]);
    editor.undo(1).unwrap();
    assert_eq!(editor.document(), &p.document);
}

#[test]
fn live_feedback_pins_source_and_runs_only_read_only_callbacks() {
    let p = fixture();
    let pkg = general(
        r#"
        VSSPlugin={
            OnSelectedSubtitle(c,p,n){SetStatusBarText([c.Index,p.Index,n.Index].join('/'))},
            OnSubtitleModification(c,p,n){SetStatusBarText('modified '+c.Index)},
            GetExtraColumnsCount(){throw new Error('do not generate columns for live status')}
        };"#,
    );
    let mut r = request(&p, Mode::Check);
    r.context.selection = vec![p.document.cues()[1].id()];
    let hash = pkg.fingerprint().unwrap();
    let feedback = |package: Package, expected: &str, request: &Request, modified| {
        let c = capture(&p, package, request)?;
        let execution = c.feedback_execution(expected, modified, false, || Ok(()))?;
        let result = vsf_plugin_host::run(
            Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
            &[],
            &vsf_plugin_host::Request::new(execution.script, execution.input),
            &AtomicBool::new(false),
        )
        .map_err(|e| e.to_string())?;
        c.validate(result, || Ok(()))
    };
    for (modified, status) in [(false, "2/1/3"), (true, "modified 2")] {
        let review = feedback(pkg.clone(), &hash, &r, modified).unwrap();
        assert_eq!(review.general().unwrap().status, status);
        assert!(review.rows().is_empty());
    }
    let mut changed = pkg.clone();
    changed
        .files
        .insert("other.js".into(), "throw 'changed'".into());
    assert!(matches!(feedback(changed, &hash, &r, false), Err(e) if e.contains("Plugin changed")));
    let write = general("VSSPlugin={OnSubtitleModification(c){c.Text='changed'}}");
    assert!(feedback(write.clone(), &write.fingerprint().unwrap(), &r, true).is_err());
    r.mode = Mode::Fix;
    assert!(feedback(pkg, &hash, &r, true).is_err());
}

#[test]
fn restored_neighbor_writes_do_not_leave_phantom_edits() {
    let parsed = fixture();
    for package in [
        vss(r#"HasError(c){return c.Index<=2?'change':''},
            FixError(c,p,n){
              if(c.Index===1){
                n.Text='temporary';
                n.Start=2020;
                VSSCore.GetSubAt(2).Text='last';
              } else {
                if(c.Text!=='temporary'||c.Start!==2020)throw Error('missing write');
                c.Text='World\t';
                c.Start=2000;
                p.Text='first';
              }
            }"#),
        modern(
            r#"check(c){return c.index<=2?'change':''},
            fix(c,h){
              if(c.index===1){
                h.update('2',{text:'temporary',startMs:2020});
                h.update('3',{text:'last'});
              } else {
                if(c.text!=='temporary'||c.startMs!==2020)throw Error('missing write');
                h.update(c.id,{text:'World\t',startMs:2000});
                h.update('1',{text:'first'});
              }
            }"#,
        ),
    ] {
        let proposal = invoke(&parsed, package, &request(&parsed, Mode::Fix)).unwrap();
        let edits = proposal
            .rows()
            .iter()
            .map(|r| (r.after.id, r.after.text.as_str()))
            .collect::<Vec<_>>();
        assert_eq!(edits, [(CueId(1), "first"), (CueId(3), "last")]);
    }
}

#[test]
fn split_hook_sees_the_provisional_pair_and_commits_one_undo() {
    let p = fixture();
    let pkg = general(
        r#"VSSPlugin={OnSplitSubtitle(c,p,n){
        if(p || n.Text!==c.Text || c.Stop!==1420 || n.Start!==1500 ||
           n.Stop!==1900 || VSSCore.GetSubCount()!==4) throw Error('pair');
        c.Text='Léa'; n.Text='Attends !'; n.Start+=130;
    }}"#,
    );
    let mut r = request(&p, Mode::Check);
    assert!(
        invoke(&p, pkg.clone(), &r)
            .unwrap()
            .general()
            .unwrap()
            .actions
            .contains_key("OnSplitSubtitle")
    );
    r.mode = Mode::Fix;
    r.settings.insert("Action".into(), json!("OnSplitSubtitle"));
    assert!(invoke(&p, pkg.clone(), &r).is_err());
    r.context.selection.truncate(1);
    let proposal = invoke(&p, pkg, &r).unwrap();
    assert_eq!(proposal.rows().len(), 2);
    let mut stale = r.clone();
    stale.context.cursor = None;
    assert!(proposal.edit(&p.document, &p.source, &stale).is_err());
    let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
    apply(&mut editor, &proposal, &r);
    let cues = editor.document().cues();
    assert_eq!(cues[0].text(), "Léa");
    assert_eq!(cues[1].text(), "Attends !");
    assert_eq!(cues[1].start().get(), 1630);
    assert_eq!(&cues[2..], &p.document.cues()[1..]);
    editor.undo(1).unwrap();
    assert_eq!(editor.document(), &p.document);
    assert!(!editor.can_undo());
    for script in [
        "VSSPlugin={OnSplitSubtitle(c,p,n){n.Start=c.Stop-1}}",
        "VSSPlugin={OnSplitSubtitle(c,p,n){n.Stop=2100}}",
        "VSSPlugin={OnSplitSubtitle(c){c.Stop=c.Start}}",
        "VSSPlugin={OnSplitSubtitle(c){c.Text='x';throw Error('stop')}}",
        "VSSPlugin={OnSplitSubtitle(){VSSCore.GetSubAt(3).Text='x'}}",
    ] {
        assert!(invoke(&p, general(script), &r).is_err(), "{script}");
    }
}

#[test]
fn split_reports_the_affected_boundary_even_for_existing_overlaps() {
    for (a, b, script, reason) in [
        ("00:00:01,100", "00:00:02,200", "", "previous cue"),
        ("00:00:00,950", "00:00:01,850", "", "next cue"),
        ("00:00:00,950", "00:00:02,200", "n.Stop=2250", "next cue"),
        (
            "00:00:00,950",
            "00:00:02,200",
            "c.Stop=n.Start+1",
            "two parts",
        ),
    ] {
        let p = parse(&format!("1\n00:00:00,000 --> {a}\nBefore\n\n2\n00:00:01,000 --> 00:00:01,900\nText\n\n3\n{b} --> 00:00:03,000\nAfter\n"),Some(Format::Srt)).unwrap();
        let mut r = request(&p, Mode::Fix);
        r.context.selection = vec![p.document.cues()[1].id()];
        r.settings.insert("Action".into(), json!("OnSplitSubtitle"));
        let pkg = general(&format!(
            "VSSPlugin={{OnSplitSubtitle(c,p,n){{c.Text='Left'; n.Text='Right'; {script}}}}}"
        ));
        let error = invoke(&p, pkg, &r).err().expect("overlap rejected");
        assert!(error.contains(reason), "{error}");
    }
}

#[test]
fn live_columns_in_a_gap_do_not_invent_a_selected_cue() {
    let p = fixture();
    let pkg = general(
        r#"VSSPlugin={
        OnSelectedSubtitle(){throw Error('missing selection')},
        GetExtraColumnsCount(){return 1},
        GetColumnTitle(){return 'Cue'},
        GetColumnText(i,c){if(VSSCore.GetFirstSelected())throw Error('fake selection');return c.Index}
    }"#,
    );
    let mut r = request(&p, Mode::Check);
    r.context.selection.clear();
    r.scope = vec![p.document.cues()[1].id()];
    let manual = invoke(&p, pkg.clone(), &r).unwrap();
    assert_eq!(
        manual.general().unwrap().columns,
        [("Cue".into(), String::new())]
    );
    let hash = pkg.fingerprint().unwrap();
    let c = capture(&p, pkg, &r).unwrap();
    assert!(
        c.feedback_execution(&hash, false, false, || Ok(()))
            .is_err()
    );
    assert!(c.feedback_execution(&hash, true, true, || Ok(())).is_err());
    let execution = c.feedback_execution(&hash, false, true, || Ok(())).unwrap();
    let value = vsf_plugin_host::run(
        Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
        &[],
        &vsf_plugin_host::Request::new(execution.script, execution.input),
        &AtomicBool::new(false),
    )
    .unwrap();
    let report = c.validate(value, || Ok(())).unwrap();
    let info = report.general().unwrap();
    assert_eq!(info.cue_index, None);
    assert_eq!(info.grid[0].1, [("2".into(), None)]);
}

#[test]
fn live_columns_read_visible_rows_and_validate_cell_order_and_colors() {
    let p = fixture();
    let pkg = general(
        r#"VSSPlugin={
        GetExtraColumnsCount(){return 2},
        GetColumnSize(i){return i===6 ? 40 : 1000},
        GetColumnTitle(){return 'Score'},
        HasColumnCustomText(i){return i===6},
        GetColumnText(i,c,p,n){this.cache=c.Index;return [p&&p.Index,c.Index,n&&n.Index].join('/')},
        IsColumnBGColorized(i){return i===6},
        GetColumnBGColor(){return this.cache}
    }"#,
    );
    let mut r = request(&p, Mode::Check);
    r.context.selection.truncate(1);
    r.scope.reverse();
    let manual = invoke(&p, pkg.clone(), &r).unwrap();
    assert_eq!(manual.general().unwrap().widths, [40, 360]);
    let hash = pkg.fingerprint().unwrap();
    let c = capture(&p, pkg.clone(), &r).unwrap();
    let execution = c.feedback_execution(&hash, false, true, || Ok(())).unwrap();
    let value = vsf_plugin_host::run(
        Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
        &[],
        &vsf_plugin_host::Request::new(execution.script, execution.input),
        &AtomicBool::new(false),
    )
    .unwrap();
    let mut missing_header = value.clone();
    missing_header["general"]["columns"] = json!([]);
    assert!(
        capture(&p, pkg.clone(), &r)
            .unwrap()
            .validate(missing_header, || Ok(()))
            .is_err()
    );
    for invalid in [json!(-1), json!(0x1000000)] {
        let mut bad = value.clone();
        bad["general"]["grid"][0][1][0][1] = invalid;
        assert!(
            capture(&p, pkg.clone(), &r)
                .unwrap()
                .validate(bad, || Ok(()))
                .is_err()
        );
    }
    let report = c.validate(value, || Ok(())).unwrap();
    let grid = &report.general().unwrap().grid;
    assert_eq!(grid.len(), 3);
    assert_eq!(grid[0].1, [("2/3/".into(), Some(3)), ("".into(), None)]);
    assert_eq!(grid[2].1[0].0, manual.general().unwrap().columns[0].1);
}

#[test]
#[ignore = "Requires a separately reviewed external VSS pack"]
fn public_live_grid() {
    use std::{fmt::Write, time::Instant};
    let dir = std::env::var_os("VSF_PUBLIC_JSPLUGIN")
        .expect("Set VSF_PUBLIC_JSPLUGIN to the trusted jsplugin directory");
    let root = Path::new(&dir);
    let mut pkg = general("");
    pkg.manifest.entry = "general/general_plugin.js".into();
    pkg.manifest.requires.push("approximate-text-width".into());
    pkg.files.clear();
    for dir in ["general", "common"] {
        for entry in std::fs::read_dir(root.join(dir)).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|s| s == "js") {
                pkg.files.insert(
                    format!("{dir}/{}", path.file_name().unwrap().to_str().unwrap()),
                    std::fs::read_to_string(path).unwrap(),
                );
            }
        }
    }
    let mut text = String::new();
    let count: u64 = if std::env::var_os("VSF_STRESS_10K").is_some() {
        10_000
    } else {
        1_500
    };
    for i in 1..=count {
        let start = 2 * i;
        writeln!(text,"{i}\n{:02}:{:02}:{:02},000 --> {:02}:{:02}:{:02},450\nLéa, attends ici.\nOn revient bientôt !\n",start/3600,(start/60)%60,start%60,start/3600,(start/60)%60,(start+1)%60).unwrap();
    }
    let p = parse(&text, Some(Format::Srt)).unwrap();
    let mut r = request(&p, Mode::Check);
    r.context.selection = vec![CueId(count / 2)];
    r.scope = ((count / 2 - 24)..=(count / 2 + 24)).map(CueId).collect();
    let hash = pkg.fingerprint().unwrap();
    assert_eq!(
        hash, "52b903d4ee99a6f4704cd553db0df16dc89786a37fd1e0111bf3c9ade2d299d8",
        "Expected the pinned public pack files"
    );
    let manual = invoke(&p, pkg.clone(), &r).unwrap();
    let expected = manual.general().unwrap();
    eprintln!("manual: {expected:?}");
    assert_eq!(expected.columns.len(), 8);
    for modified in [false, true] {
        let start = Instant::now();
        let c = capture(&p, pkg.clone(), &r).unwrap();
        let execution = c
            .feedback_execution(&hash, modified, true, || Ok(()))
            .unwrap();
        let dispatched = start.elapsed();
        let value = vsf_plugin_host::run(
            Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
            &[],
            &vsf_plugin_host::Request::new(execution.script, execution.input),
            &AtomicBool::new(false),
        )
        .unwrap();
        let returned = start.elapsed();
        let report = c.validate(value, || Ok(())).unwrap();
        eprintln!(
            "modified={modified} prep={dispatched:?}, helper={:?}, validation={:?}",
            returned - dispatched,
            start.elapsed() - returned
        );
        let actual = report.general().unwrap();
        eprintln!("actual: {} {:?}", actual.status, actual.grid[24]);
        assert_eq!(actual.status, expected.status);
        assert_eq!(
            actual.grid[24]
                .1
                .iter()
                .map(|(text, _)| text)
                .collect::<Vec<_>>(),
            expected
                .columns
                .iter()
                .map(|(_, text)| text)
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn timed_split_interprets_ass_hard_breaks_and_preserves_raw_markup() {
    let line = r"{\pos(320,300)}{\i1}Léa,\Nattends ici.{\i0}";
    let ass = include_str!("../../../tests/fixtures/plugins/vss-reference/split.ass")
        .replace(r"– Tu viens ?\N– Oui !", r"Léa,\Nattends ici.");
    let ssa = include_str!("../../../tests/fixtures/subtitles/resync.ssa")
        .replace(r"Second line\N世界", line);
    let hook = general(
        r#"VSSPlugin={OnSplitSubtitle(c,p,n){
          if (c.Text !== n.Text || c.StrippedText !== 'Léa,\r\nattends ici.')
            throw Error('missing logical break');
          var parts = c.Text.split('\r\n');
          c.Text = parts[0] + '{\\i0}';
          n.Text = '{\\pos(320,300)}{\\i1}' + parts[1] + '\r\nVite !';
          if (n.StrippedText !== 'attends ici.\r\nVite !') throw Error('writeback');
        }}"#,
    );
    for (source, format, cursor) in [(ass, Format::Ass, 3200), (ssa, Format::Ssa, 4500)] {
        let p = parse(&source, Some(format)).unwrap();
        let last = p.document.cues().len() - 1;
        let mut r = request(&p, Mode::Fix);
        r.context.selection = vec![p.document.cues()[last].id()];
        r.context.cursor = Some(Milliseconds::new(cursor).unwrap());
        r.settings.insert("Action".into(), json!("OnSplitSubtitle"));
        let proposal = invoke(&p, hook.clone(), &r).unwrap();
        let mut editor = Editor::with_properties(p.document.clone(), p.source.clone());
        apply(&mut editor, &proposal, &r);
        let cues = editor.document().cues();
        assert_eq!(&cues[..last], &p.document.cues()[..last]);
        assert_eq!(cues[last].text(), r"{\pos(320,300)}{\i1}Léa,{\i0}");
        assert_eq!(
            cues[last + 1].text(),
            r"{\pos(320,300)}{\i1}attends ici.{\i0}\NVite !"
        );
        let saved = editor.properties().serialize(editor.document()).unwrap();
        let reopened = parse(&saved, Some(format)).unwrap();
        assert_eq!(
            reopened.document.cues()[last + 1].text(),
            cues[last + 1].text()
        );
        editor.undo(1).unwrap();
        assert_eq!(editor.document(), &p.document);
    }

    let p = parse(
        "1\n00:00:01,000 --> 00:00:02,000\nA\\NB\n",
        Some(Format::Srt),
    )
    .unwrap();
    let mut r = request(&p, Mode::Fix);
    r.context.selection.truncate(1);
    r.settings.insert("Action".into(), json!("OnSplitSubtitle"));
    let probe = general(
        r#"VSSPlugin={OnSplitSubtitle(c,p,n){
        if (c.Text !== 'A\\NB') throw Error('SRT escape changed');
        n.Text='A\r\nB';
    }}"#,
    );
    let proposal = invoke(&p, probe, &r).unwrap();
    assert_eq!(proposal.rows()[1].after.text, "A\nB");
}

#[test]
fn split_preview_flags_repositioned_italics_even_when_tag_order_is_unchanged() {
    let source = include_str!("../../../tests/fixtures/plugins/vss-reference/split.ass");
    let single_line = source.replace(r"\N", " ");
    for input in [source, &single_line] {
        let p = parse(input, Some(Format::Ass)).unwrap();
        let mut r = request(&p, Mode::Fix);
        r.context.selection = vec![p.document.cues()[2].id()];
        r.context.cursor = Some(Milliseconds::new(3200).unwrap());
        r.settings.insert("Action".into(), json!("OnSplitSubtitle"));

        // The pinned pack moves the opening tag after "Tu". Merely balancing
        // both parts still leaves the first word outside the italic span.
        let script = r#"VSSPlugin={OnSplitSubtitle(c,p,n){
        c.Text='{\\pos(320,300)}Tu{\\i1} viens ?';
        n.Text='{\\pos(320,300)}Oui !{\\i0}';
    }}"#;
        let balanced = script
            .replace(" viens ?", r" viens ?{\\i0}")
            .replace("Oui !", r"{\\i1}Oui !");
        for body in [script, &balanced] {
            let proposal = invoke(&p, general(body), &r).unwrap();
            assert_eq!(proposal.rows().len(), 2);
            for row in proposal.rows() {
                assert!(
                    matches!(
                        row.warning.unwrap().markup,
                        Some(MarkupWarning::Changed | MarkupWarning::Placement)
                    ),
                    "{:?}",
                    row.warning
                );
            }
        }
    }
}

#[test]
fn column_mask_loads_only_calling_scripts_siblings_for_inspector_and_live_rows() {
    let p = fixture();
    let mut pkg = general(
        r#"
        globalThis.columns=[];
        LoadScript("column_*.js");
        LoadScript("lib/register.js");
        VSSPlugin={
            GetExtraColumnsCount(){return columns.length},
            GetColumnTitle(i){return columns[i-6][0]},
            GetColumnText(i,c){return columns[i-6][1](c)}
        }"#,
    );
    for (name, script) in [
        ("lib/register.js", "LoadScript('column_*.js')"),
        (
            "lib/column_speed.js",
            "columns.push(['Speed',c=>'S'+c.Index])",
        ),
        (
            "lib/column_rating.js",
            "columns.push(['Rating',c=>'R'+c.Index])",
        ),
        ("lib/column_nested/trap.js", "throw Error('nested')"),
        ("lib/unrelated.js", "throw Error('unrelated')"),
    ] {
        pkg.files.insert(name.into(), script.into());
    }
    let mut r = request(&p, Mode::Check);
    r.context.selection.truncate(1);
    let manual = invoke(&p, pkg.clone(), &r).unwrap();
    assert_eq!(
        manual.general().unwrap().columns,
        [
            ("Rating".into(), "R1".into()),
            ("Speed".into(), "S1".into())
        ]
    );
    let hash = pkg.fingerprint().unwrap();
    let c = capture(&p, pkg.clone(), &r).unwrap();
    let execution = c.feedback_execution(&hash, false, true, || Ok(())).unwrap();
    let value = vsf_plugin_host::run(
        Path::new(env!("CARGO_BIN_EXE_vsf-plugin-worker")),
        &[],
        &vsf_plugin_host::Request::new(execution.script, execution.input),
        &AtomicBool::new(false),
    )
    .unwrap();
    let report = c.validate(value, || Ok(())).unwrap();
    let grid = &report.general().unwrap().grid;
    assert_eq!(grid.len(), 3);
    assert_eq!(grid[2].1, [("R3".into(), None), ("S3".into(), None)]);
    pkg.files.insert(
        "lib/column_speed.js".into(),
        "throw Error('broken column')".into(),
    );
    let changed = capture(&p, pkg.clone(), &r).unwrap();
    assert!(
        changed
            .feedback_execution(&hash, false, true, || Ok(()))
            .is_err()
    );
    assert!(invoke(&p, pkg, &r).err().unwrap().contains("broken column"));
    for script in [
        "LoadScript('../column_*.js')",
        "LoadScript('*.js')",
        "LoadScript('lib/column_*.js')",
    ] {
        assert!(invoke(&p, general(script), &r).is_err());
    }
    assert!(
        invoke(
            &p,
            package(
                Api::Vss1,
                "LoadScript('column_*.js'); VSSPlugin={HasError(){return ''}}"
            ),
            &r
        )
        .is_err()
    );
}

#[test]
fn mixed_vss_checkers_run_independently_and_fail_closed_on_unavailable_dependencies() {
    use std::{fs, time::Duration};
    use vsf_application::plugin_files::{Budget, LoadedPackage, inspect_vss};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("general")).unwrap();
    fs::write(root.join("shared.js"), b"globalThis.label = 'Pr\xe9fixe';").unwrap();
    fs::write(root.join("rule.js"), b"LoadScript('shared.js'); VSSPlugin = {Name: 'Caf\xe9', HasError(){return label + ' \x80';}};").unwrap();
    fs::write(
        root.join("requires.js"),
        "LoadScript('shared.js'); VSSPlugin = {Name: 'Test', HasError(){return label;}};",
    )
    .unwrap();
    fs::write(root.join("general/action_bad.js"), [0x81]).unwrap();
    fs::write(
        root.join("general/general_plugin.js"),
        "try { LoadScript('action_*.js'); } catch (_) {}",
    )
    .unwrap();
    fs::write(root.join("dependent.js"), "VSSPlugin = {Name: 'Test', HasError(){try { LoadScript('general/action_bad.js'); } catch (_) {} return 'incomplete';}};").unwrap();
    fs::write(
        root.join("plain.js"),
        "VSSPlugin = {Name: 'Test', HasError(){return '';}};",
    )
    .unwrap();
    let cancel = AtomicBool::new(false);
    let budget = Budget::new(&cancel, Duration::from_secs(10));
    let pack = inspect_vss(root, &budget).unwrap();
    let p = fixture();
    let check = request(&p, Mode::Check);
    let run = |entry: &str| {
        let saved = pack
            .entries
            .iter()
            .find(|item| item.entry == entry)
            .unwrap();
        let loaded = LoadedPackage::read_vss(root, entry, &saved.fingerprint, &budget).unwrap();
        invoke(&p, loaded.package().clone(), &check)
    };
    for entry in ["dependent.js", "general/general_plugin.js"] {
        let error = run(entry).err().unwrap();
        assert!(
            error.contains(entry) && error.contains("general/action_bad.js"),
            "{error}"
        );
    }
    let skipped =
        LoadedPackage::read_vss(root, "requires.js", &pack.utf8_only["requires.js"], &budget)
            .unwrap();
    let error = invoke(&p, skipped.package().clone(), &check).err().unwrap();
    assert!(
        error.contains("requires.js") && error.contains("shared.js"),
        "{error}"
    );
    assert_eq!(run("requires.js").unwrap().findings()[0].message, "Préfixe");
    assert!(run("plain.js").unwrap().findings().is_empty());
    assert_eq!(run("rule.js").unwrap().findings()[0].message, "Préfixe €");
}
