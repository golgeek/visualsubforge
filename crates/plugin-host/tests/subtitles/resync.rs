//! Independent boundary probe. The public script itself runs in scripts/vss-reference.py.
use super::*;

fn action(id: &str) -> Package {
    general(&format!(
        r#"VSSPlugin={{}};
        {id}={{onExecute(){{
            for(let i=0;i<VSSCore.GetSubCount();i++){{
                let c=VSSCore.GetSubAt(i);
                c.Start+=100; c.Stop+=140;
                c.Text=c.Text.replace(/\{{\\[^}}]*\}}/g,"");
            }}
        }}}};
        VSSCore.RegisterJavascriptAction('{id}','Second pass','');"#
    ))
}

fn second_pass(p: &Parsed) -> Request {
    let mut r = request(p, Mode::Fix);
    r.settings
        .insert("Action".into(), json!("JSAction_Resync2"));
    r
}

#[test]
fn resync_preview_preserves_raw_markers_and_retimes_as_one_undoable_edit() {
    let original = concat!(
        "\u{feff}007\r\n00:00:01,000 --> 00:00:02,000\r\n{\\RS130,130}{\\SC}<i>Léa</i>{\\BSC0}\r\n\r\n",
        "8\r\n00:00:03,000 --> 00:00:04,000\r\nplain\r\n\r\n",
        "9\r\n00:00:05,000 --> 00:00:06,000\r\n{\\SC12}ici\r\nmaintenant{\\FSC183}\r\n\r\n",
        "10\r\n00:00:07,000 --> 00:00:08,000\r\n{\\ESC190}oui{\\SC}\r\n\r\n"
    );
    let parsed = parse(original, Some(Format::Srt)).unwrap();
    let r = second_pass(&parsed);
    let pkg = action("JSAction_Resync2");
    let captured = capture(&parsed, pkg.clone(), &r).unwrap();
    let raw = output(&captured).unwrap();
    let mut checks = 0;
    let cancelled = captured.validate(raw.clone(), || {
        checks += 1;
        if checks == 8 {
            Err("cancel".into())
        } else {
            Ok(())
        }
    });
    assert_eq!(cancelled.err().as_deref(), Some("cancel"));

    let proposal = capture(&parsed, pkg, &r)
        .unwrap()
        .validate(raw, || Ok(()))
        .unwrap();
    assert_eq!(proposal.rows().len(), 4);
    let row = &proposal.rows()[2];
    assert_eq!(row.before.text, "{\\SC12}ici\nmaintenant{\\FSC183}");
    assert_eq!(row.after.text, "ici\nmaintenant");
    assert_eq!((row.after.start.get(), row.after.end.get()), (5100, 6140));
    assert!(row.warning.is_some());
    let mut editor = Editor::with_properties(parsed.document.clone(), parsed.source.clone());
    let mut stale = r.clone();
    stale.context.scenes.as_mut().unwrap().cuts_ms.push(4000);
    assert!(
        proposal
            .edit(editor.document(), editor.properties(), &stale)
            .is_err()
    );
    assert_eq!(
        editor.properties().serialize(editor.document()).unwrap(),
        original
    );
    apply(&mut editor, &proposal, &r);
    let saved = editor.properties().serialize(editor.document()).unwrap();
    assert!(saved.starts_with("\u{feff}007\r\n00:00:01,100 --> 00:00:02,140\r\n<i>Léa</i>"));
    let reopened = parse(&saved, Some(Format::Srt)).unwrap();
    assert_eq!(reopened.document, *editor.document());
    editor.undo(1).unwrap();
    assert_eq!(
        editor.properties().serialize(editor.document()).unwrap(),
        original
    );
    assert!(!editor.can_undo());
    editor.redo(2).unwrap();
    assert_eq!(
        editor.properties().serialize(editor.document()).unwrap(),
        saved
    );
}

#[test]
fn resync_refuses_entire_pass_when_original_or_proposed_markup_is_unsafe() {
    let input = |text: &str| {
        let srt = format!(
            "1\n00:00:01,000 --> 00:00:02,000\nPlain\n\n2\n00:00:03,000 --> 00:00:04,000\n{text}\n"
        );
        parse(&srt, Some(Format::Srt)).unwrap()
    };
    let p = input(r"{\FSC183}Next");
    let r = second_pass(&p);
    let pkg = action("JSAction_Resync2");
    let raw = output(&capture(&p, pkg.clone(), &r).unwrap()).unwrap();
    // A forged helper response must pass the same checks as a genuine one.
    for text in [
        r"{\SC-1}x",
        r"{\SC1.5}x",
        r"{\FSC}x",
        r"{\SC2147483648}x",
        r"{\SC1\i1}x",
        r"{\SC1\k20}x",
        r"{\SC}x{\k12}",
        r"{\SC}x{\move(1,2,3,4)}",
        r"{\FSC183}{\t(0,200,\fs30)}x",
        r"{\SC}<i>x",
        r"{\SC}x{\fad(1,2)}",
        r"{\RS130,130}x",
        r"ab{\SC12}cd",
        r"{\SC",
        r"{\unknown}x{\FSC183}",
    ] {
        for original in [true, false] {
            let parsed = input(if original { text } else { r"{\SC}x" });
            let mut reply = raw.clone();
            if !original {
                reply["edits"][1]["text"] = json!(text);
            }
            let err = capture(&parsed, pkg.clone(), &r)
                .unwrap()
                .validate(reply, || Ok(()))
                .err()
                .unwrap();
            assert!(
                err.starts_with("Cue 2 plugin timing"),
                "{text} {original} {err}"
            );
        }
    }

    let mut other = r.clone();
    other.settings.insert("Action".into(), json!("Other"));
    assert!(
        invoke(&p, action("Other"), &other)
            .err()
            .unwrap()
            .starts_with("Cue 2 plugin timing")
    );
    let ass = include_str!("../../../../tests/fixtures/plugins/vss-reference/split.ass")
        .replace("Le quai est bondé.", r"{\SC12}Le quai est bondé.");
    let parsed = parse(&ass, Some(Format::Ass)).unwrap();
    assert!(
        invoke(&parsed, pkg, &second_pass(&parsed))
            .err()
            .unwrap()
            .starts_with("Cue 2 plugin timing")
    );
}
