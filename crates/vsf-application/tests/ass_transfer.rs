use serde::Deserialize;
use subtitle_formats::{ass, srt::LineEnding};
use vsf_application::{ass_transfer::copy_as_srt, cue_transfer::read_srt_text};

#[derive(Deserialize)]
struct Fixture {
    name: String,
    script: String,
    srt: Option<String>,
    error: Option<String>,
}

#[test]
fn copy_matches_fansub_export_fixtures_and_round_trips() {
    let fixtures: Vec<Fixture> =
        serde_json::from_str(include_str!("fixtures/ass-copy.json")).unwrap();
    for f in fixtures {
        let result = ass::parse(&f.script).and_then(|parsed| {
            copy_as_srt(
                (1..).zip(parsed.document.cues()),
                &parsed.source,
                LineEnding::Lf,
            )
        });
        if let Some(expected) = f.error {
            let error = result.err().expect(&f.name);
            assert!(error.contains(&expected), "{}: {error}", f.name);
        } else {
            let transfer = result.unwrap_or_else(|e| panic!("{}: {e}", f.name));
            assert_eq!(transfer.text, f.srt.unwrap(), "{}", f.name);
            assert_eq!(read_srt_text(&transfer.text).unwrap(), transfer.document);
            if let Some(mode) = f.name.strip_prefix("wrap") {
                assert_eq!(transfer.loss.nonzero_wrap_style, mode != "0");
            }
            if f.name == "metadata" {
                let loss = transfer.loss;
                assert!(loss.styles && loss.script_info);
                assert_eq!(
                    [loss.layers, loss.margins, loss.actors, loss.effects],
                    [1; 4]
                );
            }
        }
    }
}

#[test]
fn copy_skips_selected_empty_events_and_ignores_source_comments() {
    let script = "[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Marked, Start, End, Style, Text\nComment: a note\nDialogue: Marked=0,0:00:01.23,0:00:02.34,Default,\nDialogue: Marked=1,0:00:03.45,0:00:04.56,Default,SSA, dialogue\nDialogue: Marked=0,0:00:05.00,0:00:06.00,Default,unselected";
    let parsed = ass::parse(script).unwrap();
    let copy = copy_as_srt(
        (1..).zip(&parsed.document.cues()[..2]),
        &parsed.source,
        LineEnding::Crlf,
    )
    .unwrap();
    assert_eq!(
        copy.text,
        "1\r\n00:00:03,450 --> 00:00:04,560\r\nSSA, dialogue\r\n\r\n"
    );
    assert_eq!(
        (copy.loss.comments, copy.loss.empty_events, copy.loss.layers),
        (0, 1, 1)
    );
    let single = copy_as_srt(
        std::iter::once((2, &parsed.document.cues()[1])),
        &parsed.source,
        LineEnding::Lf,
    )
    .unwrap();
    assert_eq!(single.loss.comments, 0);
}
