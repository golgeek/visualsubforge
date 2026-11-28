use subtitle_core::{Cue, CueId, CueMetadata, Document, Editor, Milliseconds};
use subtitle_formats::srt::{self, LineEnding};
use vsf_application::{cue_transfer::*, srt_limits};

const TIME: &str = "00:00:02,000 --> 00:00:03,000";
const BLOCK: &str = "12\n00:00:02,000 --> 00:00:03,000\nA";

#[test]
fn ambiguous_payload_requires_a_blank_separator() {
    for (separator, timing_line) in [("\n", 5), ("", 4)] {
        let input = format!("{BLOCK}{separator}{BLOCK}");
        let error = read_srt_text(&input).unwrap_err();
        for hint in [
            format!("Line {timing_line}:"),
            "blank separator".into(),
            "file paths".into(),
        ] {
            assert!(error.contains(&hint), "{error}");
        }
        assert_eq!(srt::parse(&input).unwrap().document.cues().len(), 1);
    }
    assert_eq!(
        read_srt_text(&format!("{BLOCK}\n\n{BLOCK}"))
            .unwrap()
            .cues()
            .len(),
        2
    );
    assert!(
        read_srt_text(&format!("{BLOCK}\r\n  {TIME}  "))
            .unwrap_err()
            .contains("Line 4:")
    );
    let literal = format!("{BLOCK}\n00:99:00,000 --> 00:00:03,000");
    assert!(
        read_srt_text(&literal).unwrap().cues()[0]
            .text()
            .contains("-->")
    );
}

#[test]
fn normalizes_only_the_transfer_conventions_and_preserves_diagnostic_lines() {
    let mut input = format!("\u{feff}12\r\n{TIME}\n日本語\r\nété 🦀\r\n\n");
    for label in ["15", "16", "1"] {
        input.push_str(&format!("\u{feff}{label}\n{TIME}\r\n{label}\n\n"));
    }
    let doc = read_srt_text(&input).unwrap();
    assert_eq!(
        doc.cues().iter().map(Cue::text).collect::<Vec<_>>(),
        ["日本語\nété 🦀", "15", "16", "1"]
    );
    for bad in [
        format!("\u{feff}\u{feff}{BLOCK}"),
        format!("{BLOCK}\u{feff}"),
        format!("{BLOCK}\n\n\u{feff}wrong"),
        format!("12\n\u{feff}{TIME}"),
        format!("{BLOCK}\r"),
        format!("{BLOCK}\0"),
        format!("{BLOCK}\rB"),
    ] {
        assert!(read_srt_text(&bad).is_err(), "{bad:?}");
    }
    for blank in ["", " \r\n\t", "\u{feff}\n"] {
        assert!(read_srt_text(blank).unwrap_err().contains("Empty"));
    }
    let ordinary_error = read_srt_text(&format!("{input}wat\r\n{TIME}")).unwrap_err();
    assert!(ordinary_error.contains("line 18"), "{ordinary_error}");
    assert!(srt::parse(&input).is_err());
}

#[test]
fn canonical_writer_respects_order_endings_and_last_separator() {
    let input = format!("\u{feff}{BLOCK}\n\n15\n{TIME}\nété\n世界");
    let doc = read_srt_text(&input).unwrap();
    let expected = format!("1\n{TIME}\nA\n\n2\n{TIME}\nété\n世界\n\n");
    assert_eq!(write_canonical(&doc, LineEnding::Lf).unwrap(), expected);
    assert_eq!(
        write_canonical(&doc, LineEnding::Crlf).unwrap(),
        expected.replace('\n', "\r\n")
    );
}

fn ms(value: u64) -> Milliseconds {
    Milliseconds::new(value).unwrap()
}

#[test]
fn shifts_by_first_in_encounter_order_and_rejects_the_whole_out_of_range_group() {
    let cues = [(12_000, 14_000), (10_000, 13_000), (10_000, 13_000)]
        .into_iter()
        .enumerate()
        .map(|(i, (start, end))| {
            Cue::new(CueId(i as u64 + 1), ms(start), ms(end), "é".into()).unwrap()
        })
        .collect::<Vec<_>>();
    let shifted = shift_group(&cues, ms(60_000)).unwrap();
    assert_eq!(
        shifted
            .iter()
            .map(|c| (c.start().get(), c.end().get()))
            .collect::<Vec<_>>(),
        [(60_000, 62_000), (58_000, 61_000), (58_000, 61_000)]
    );
    assert_eq!(shift_group(&cues, ms(2_000)).unwrap()[1].start(), ms(0));
    assert!(shift_group(&cues, ms(1_999)).is_err());
    assert_eq!(
        shift_group(&cues, ms(Milliseconds::MAX - 2_000)).unwrap()[0].end(),
        ms(Milliseconds::MAX)
    );
    assert!(shift_group(&cues, ms(Milliseconds::MAX - 1_999)).is_err());
}

#[test]
fn sorted_paste_and_combine_agree_and_editor_restores_source_and_ids() {
    let original = format!(
        "\u{feff}12\r\n{TIME}\r\nsame\r\n\r\n15\r\n00:00:01,000 --> 00:00:02,000\r\nearly\r\n\r\n"
    );
    let before = srt::parse(&original).unwrap();
    let incoming = read_srt_text(&format!("1\n{TIME}\nsame\n\n2\n{TIME}\nsame\n\n3\n{TIME}\ntie\n\n4\n00:00:02,000 --> 00:00:02,900\nshort")).unwrap();
    let plan = paste_plan(&before.document, incoming.cues()).unwrap();
    let mut editor = Editor::new(before.document.clone());
    editor
        .apply_edit(0, plan, |doc| {
            srt_limits::validate_document(doc, &before.source)
        })
        .unwrap();
    let after = editor.document().clone();
    assert_eq!(
        after.cues().iter().map(Cue::text).collect::<Vec<_>>(),
        ["early", "short", "same", "same", "same", "tie"]
    );
    let ids = after.cues().iter().map(Cue::id).collect::<Vec<_>>();
    assert_eq!((ids[0], ids[2]), (CueId(2), CueId(1)));
    assert_eq!(
        inserted_ids(&before.document, &after),
        [ids[1], ids[3], ids[4], ids[5]]
    );
    assert_ne!(ids[2], ids[3]);
    assert_ne!(ids[3], ids[4]);
    let bytes = srt::serialize(&after, &before.source).unwrap();
    let combined = combine(&[before.document.clone(), incoming]).unwrap();
    assert_eq!(bytes, format!("\u{feff}{}", combined.replace('\n', "\r\n")));
    let reopened = srt::parse(&bytes).unwrap();
    assert_eq!(
        write_canonical(&reopened.document, LineEnding::Lf).unwrap(),
        combined
    );
    assert!(editor.undo(1).unwrap());
    assert_eq!(editor.document(), &before.document);
    assert_eq!(
        srt::serialize(editor.document(), &before.source).unwrap(),
        original
    );
    assert!(!editor.dirty());
    assert!(editor.redo(2).unwrap());
    assert_eq!(editor.document(), &after);
    assert_eq!(
        srt::serialize(editor.document(), &before.source).unwrap(),
        bytes
    );
}

#[test]
fn refuses_destination_metadata() {
    let incoming = read_srt_text(BLOCK).unwrap();
    let styled = incoming.cues()[0]
        .clone()
        .with_metadata(CueMetadata::new(vec![("Style".into(), "Default".into())]).unwrap());
    let destination = Document::new(vec![styled]).unwrap();
    assert!(paste_plan(&destination, incoming.cues()).is_err());
}

#[test]
fn byte_budget_counts_original_input_before_bom_and_newline_normalization() {
    let mut input = format!("\u{feff}{}\r\n", BLOCK.replace('\n', "\r\n"));
    input.push_str(&" ".repeat(srt_limits::MAX_BYTES - input.len()));
    assert!(read_srt_text(&input).is_ok());
    input.push(' ');
    assert!(read_srt_text(&input).unwrap_err().contains("16 MiB"));
}

#[test]
fn cue_text_budget_counts_utf8_bytes_and_normalized_embedded_newlines() {
    let mut input = format!("{BLOCK}\r\n{}", "é".repeat((64 * 1024 - 2) / 2));
    assert_eq!(
        read_srt_text(&input).unwrap().cues()[0].text().len(),
        64 * 1024
    );
    input.push('x');
    assert!(read_srt_text(&input).unwrap_err().contains("64 KiB"));
}

#[test]
fn cue_budget_counts_blocks_independently_of_labels() {
    let mut input = format!("{BLOCK}\n\n").repeat(100_000);
    assert_eq!(read_srt_text(&input).unwrap().cues().len(), 100_000);
    input.push_str(BLOCK);
    assert!(read_srt_text(&input).unwrap_err().contains("100,000"));
}

#[test]
fn paste_budget_counts_existing_and_incoming_without_mutating_the_destination() {
    let destination = read_srt_text(BLOCK).unwrap();
    let before = destination.clone();
    let incoming = vec![destination.cues()[0].clone(); 100_000];
    let subtitle_core::Edit::ReplaceCues { cues } =
        paste_plan(&destination, &incoming[..99_999]).unwrap()
    else {
        panic!("expected one replacement edit");
    };
    assert_eq!(cues.len(), 100_000);
    assert_eq!(
        paste_plan(&destination, &incoming).err().as_deref(),
        Some("Combined transfer exceeds 100,000 cues")
    );
    assert_eq!(destination, before);
}
