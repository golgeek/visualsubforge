use serde::Deserialize;
use subtitle_core::Milliseconds;
use vsf_application::{ass_transfer_input::read_clipboard, cue_transfer::shift_group};

const BARE: &str = "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,hello";
const FORMAT: &str =
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text";
fn refusal(text: &str) -> String {
    read_clipboard(text).err().expect("must reject the batch")
}

#[derive(Deserialize)]
struct ScriptFixture {
    script: String,
    srt: Option<String>,
    error: Option<String>,
}

#[test]
fn complete_scripts_match_the_selected_event_mapping() {
    let scripts: Vec<ScriptFixture> =
        serde_json::from_str(include_str!("fixtures/ass-copy.json")).unwrap();
    for fixture in scripts {
        if let Some(srt) = fixture.srt {
            let ass = read_clipboard(&fixture.script).unwrap();
            let expected = read_clipboard(&srt).unwrap();
            assert_eq!(ass.document, expected.document);
            assert!(ass.loss.is_some() && expected.loss.is_none());
        } else {
            assert!(fixture.error.is_some() && read_clipboard(&fixture.script).is_err());
        }
    }
}
#[test]
fn paste_counts_clipboard_comments_and_names_the_original_dialogue_line() {
    let events = format!("[Events]\n{FORMAT}\nComment: one\n{BARE}\nComment: two");
    let timing = BARE.replace("hello", "00:00:01,000 --> 00:00:02,000");
    for (prefix, bad_line) in [("", 6), ("[Script Info]\nScriptType: v4.00+\n", 8)] {
        let input = format!("{prefix}{events}");
        let parsed = read_clipboard(&input).unwrap();
        assert_eq!(parsed.document.cues().len(), 1);
        assert_eq!(parsed.loss.unwrap().comments, 2);
        assert_eq!(
            refusal(&format!("{input}\n{timing}")),
            format!(
                "ASS/SSA line {bad_line}: timing line inside cue text cannot be transferred as SRT"
            )
        );
    }
}

#[test]
fn external_events_format_and_canonical_bare_dialects_keep_commas() {
    let section = "[Events]\r\nFormat: Start, End, Layer, Name, Style, MarginV, MarginL, MarginR, Effect, Text\nDialogue: 0:00:01.23,0:00:02.34,0,Aki,Default,30,10,20,,a,b\n";
    let group = read_clipboard(section).unwrap();
    let cue = &group.document.cues()[0];
    assert_eq!(
        (cue.start().get(), cue.end().get(), cue.text()),
        (1230, 2340, "a,b")
    );
    let loss = group.loss.unwrap();
    assert_eq!((loss.actors, loss.margins), (1, 1));
    for text in [
        BARE.to_string(),
        format!("{FORMAT}\n{BARE}"),
        BARE.replace("Dialogue: 0,", "Dialogue: Marked=1,"),
    ] {
        assert_eq!(
            read_clipboard(&text).unwrap().document.cues()[0].text(),
            "hello"
        );
    }
    for prefix in [
        "",
        "[Events]\n",
        "[Script Info]\nScriptType: v4.00+\n[Events]\n",
    ] {
        let text = format!(
            "{prefix}Format: End, Start, Text\nDialogue: 0:00:02.00,0:00:01.00, no style, no trim"
        );
        assert_eq!(
            read_clipboard(&text).unwrap().document.cues()[0].text(),
            " no style, no trim"
        );
    }
}

#[test]
fn srt_payload_is_opaque_and_separate_mixed_records_are_refused() {
    let srt = format!("1\n00:00:00,100 --> 00:00:02,000\n{BARE}");
    let input = read_clipboard(&srt).unwrap();
    assert!(input.loss.is_none());
    assert_eq!(input.document.cues()[0].text(), BARE);
    assert!(refusal(&format!("{srt}\n\n{BARE}")).contains("line 5"));
    assert!(
        refusal(&format!("{BARE}\n1\n00:00:00,100 --> 00:00:02,000\nmixed")).contains("line 2")
    );
}

#[test]
fn malformed_batches_report_the_original_line() {
    for (input, line) in [
        (
            "Dialogue: 0:00:01.00,0:00:02.00,0,Aki,Default,30,10,20,,a,b".into(),
            1,
        ),
        (format!("{BARE}\nDialogue: too,few"), 2),
        (BARE.replace("1.00", "1.001"), 1),
        (BARE.replace(",,0,0,0,", ",,0,no,0,"), 1),
        (BARE.replace("hello", "00:00:01,000 --> 00:00:02,000"), 1),
        (format!("{FORMAT}\n{BARE}\nFormat: End, Start, Text"), 3),
        ("Format: Start, End, Text, Style".into(), 1),
        ("Format: Start, Start, End, Text".into(), 1),
        (format!("[Events]\n{FORMAT}\n{BARE}\r"), 3),
    ] {
        assert!(refusal(&input).contains(&format!("line {line}")), "{input}");
    }
    assert!(refusal("Comment: skipped").contains("No dialogue remains"));
}

#[test]
fn first_retained_dialogue_anchors_cursor_even_when_time_order_differs() {
    let empty = BARE.replace("hello", "");
    let later = BARE.replace("01.00", "12.00").replace("02.00", "13.00");
    let earlier = BARE.replace("01.00", "10.00").replace("02.00", "11.00");
    let input = read_clipboard(&format!("Comment: ignored\n{empty}\n{later}\n{earlier}")).unwrap();
    let loss = input.loss.unwrap();
    assert_eq!((loss.comments, loss.empty_events), (1, 1));
    let cues = input.document.cues();
    assert_eq!(
        shift_group(cues, Milliseconds::new(60_000).unwrap()).unwrap()[1]
            .start()
            .get(),
        58_000
    );
    assert!(shift_group(cues, Milliseconds::new(0).unwrap()).is_err());
}

#[test]
fn every_ass_input_grammar_checks_transfer_budgets() {
    let huge = BARE.replace("hello", &"x".repeat(65_537));
    for header in [
        String::new(),
        format!("[Events]\n{FORMAT}\n"),
        format!("[Script Info]\nScriptType: v4.00+\n[Events]\n{FORMAT}\n"),
    ] {
        assert!(refusal(&format!("{header}{huge}")).contains("64 KiB"));
        assert!(
            refusal(&format!("{header}{}", "Comment: skipped\n".repeat(100_001)))
                .contains("100,000")
        );
        assert!(
            refusal(&format!("{header}{}", "X".repeat(16 * 1024 * 1024 + 1))).contains("16 MiB")
        );
    }
}
