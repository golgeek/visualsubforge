use std::sync::atomic::AtomicBool;
use vsf_application::{
    conversion::{
        self, ConversionFormat, ConversionOptions, ConversionPrecision, Proposal, StlFrame,
        StlSettings,
    },
    stl_check,
};

const OPTIONS: ConversionOptions = ConversionOptions {
    target: ConversionFormat::Stl25,
    precision: ConversionPrecision::Exact,
};

fn review(text: &str, settings: &StlSettings) -> (Proposal, Vec<StlFrame>) {
    let input = format!("1\n10:00:01,040 --> 10:00:02,000\n{text}\n\n");
    let parsed = subtitle_formats::parse(&input, None).unwrap();
    let result =
        conversion::propose_stl(&parsed.document, &parsed.source, OPTIONS, settings, || {
            Ok(())
        })
        .unwrap();
    assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), input);
    result
}

fn check(proposal: &Proposal) -> stl_check::Report {
    assert!(!proposal.report().blocked(), "{:?}", proposal.report());
    let report = stl_check::check(proposal.bytes().unwrap(), &AtomicBool::new(false)).unwrap();
    assert_eq!(report.status, stl_check::Status::Passed, "{report:?}");
    report
}

#[test]
fn manual_control_count_matches_the_export_parser() {
    for (wrap, text, count) in [
        (0, r"A\nB", 1),
        (2, r"A\nB", 2),
        (0, r"A\NB", 2),
        (0, r"{\q2}A\nB", 2),
        (0, r"{\q02}A\nB", 2),
    ] {
        let input = format!(
            "[Script Info]\nScriptType: v4.00+\nWrapStyle: {wrap}\n[Events]\nFormat: Start, End, Style, Effect, Text\nDialogue: 0:00:01.00,0:00:02.00,Default,,{text}\n"
        );
        let input = input.replace("WrapStyle: 2", "wrapstyle: 02");
        let p = subtitle_formats::parse(&input, None).unwrap();
        assert_eq!(
            conversion::stl_line_count(&p.document.cues()[0], &p.source),
            count
        );
    }
    let srt = subtitle_formats::parse("1\n00:00:01,040 --> 00:00:02,000\nA\\NB\n\n", None).unwrap();
    assert_eq!(
        conversion::stl_line_count(&srt.document.cues()[0], &srt.source),
        1
    );
}

#[test]
fn gsi_uses_padded_cp850_without_shifting_the_absolute_timeline() {
    let settings = StlSettings {
        language: "0f".into(),
        original_title: "Été".into(),
        episode_title: String::new(),
        translated_title: "Ç".repeat(32),
        translator: "Noe\u{308}l".into(),
        publisher: "ÆØß".into(),
        country: "fra".into(),
        creation_date: "2024-02-29".into(),
        revision_date: "2026-03-04".into(),
        revision_number: "03".into(),
        programme_start: "09:59:59:24".into(),
        placements: vec![],
    };
    let (p, _) = review("Été", &settings);
    check(&p);
    let bytes = p.bytes().unwrap();
    assert_eq!(&bytes[14..19], b"0F\x90t\x82");
    assert_eq!(&bytes[19..80], &[b' '; 61]);
    assert_eq!(&bytes[80..112], &[0x80; 32]);
    assert_eq!(&bytes[144..149], b"No\x89l ");
    assert_eq!(&bytes[224..238], b"24022926030403");
    assert_eq!(&bytes[256..272], b"0959592410000101");
    assert_eq!(&bytes[274..281], b"FRA\x92\x9d\xe1 ");
    assert_eq!(
        &bytes[1024..],
        &review("Été", &StlSettings::default()).0.bytes().unwrap()[1024..]
    );
}

fn blocked(p: &Proposal, code: &str) {
    assert!(
        p.report().blocked() && p.bytes().is_none() && p.report().output_bytes.is_none(),
        "{:?}",
        p.report()
    );
    assert!(
        p.report()
            .issues
            .iter()
            .any(|issue| issue.code == code && !issue.examples.is_empty()),
        "{code}: {:?}",
        p.report()
    );
}

#[test]
fn malformed_fields_are_not_truncated_substituted_or_parsed_loosely() {
    for (key, value, field) in [
        ("language", "GG", "LC"),
        ("language", "F", "LC"),
        ("country", "F1A", "CO"),
        ("originalTitle", "€", "OPT"),
        ("translatedTitle", "Œ", "TPT"),
        ("translator", "A\nB", "TN"),
        ("publisher", &"é".repeat(33), "PUB"),
        ("creationDate", "2025-02-29", "CD"),
        ("creationDate", "1900-02-29", "CD"),
        ("revisionDate", "2024-04-31", "RD"),
        ("revisionDate", "20240430", "RD"),
        ("revisionDate", "é24-04-30", "RD"),
        ("revisionNumber", "1", "RN"),
        ("revisionNumber", "+1", "RN"),
        ("programmeStart", "24:00:00:00", "TCP"),
        ("programmeStart", "01:60:00:00", "TCP"),
        ("programmeStart", "01:01:60:00", "TCP"),
        ("programmeStart", "01:01:01:25", "TCP"),
        ("programmeStart", "01010101", "TCP"),
        ("programmeStart", "10:00:01:02", "TCP"),
    ] {
        let mut settings = serde_json::to_value(StlSettings::default()).unwrap();
        settings[key] = value.into();
        let (p, _) = review("X", &serde_json::from_value(settings).unwrap());
        blocked(&p, "stl_gsi");
        assert!(
            p.report()
                .issues
                .iter()
                .flat_map(|i| &i.examples)
                .any(|ex| ex.detail.starts_with(field)),
            "{key} {value}"
        );
    }
}

#[test]
fn default_review_matches_export_and_measures_closed_boxes_from_the_same_projection() {
    let input =
        "1\n10:00:01,040 --> 10:00:02,000\n{\\1c&H00FFFF&}E\u{301}te\u{301}{\\1c}\n<i>Hi</i>\n\n";
    let parsed = subtitle_formats::parse(input, None).unwrap();
    let baseline =
        conversion::propose(&parsed.document, &parsed.source, OPTIONS, || Ok(())).unwrap();
    let (p, frames) = conversion::propose_stl(
        &parsed.document,
        &parsed.source,
        OPTIONS,
        &StlSettings::default(),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(p.bytes(), baseline.bytes());
    assert_eq!(p.report(), baseline.report());
    check(&p);
    assert_eq!(
        serde_json::to_value(frames).unwrap(),
        serde_json::json!([{
            "cueId":parsed.document.cues()[0].id().0.to_string(), "rows":[
                {"row":20,"column":19,"text":"Été","color":3,"characters":3,"bytes":11,"cells":9},
                {"row":22,"column":19,"text":"Hi","color":7,"characters":2,"bytes":7,"cells":7}
            ]
        }])
    );
}

fn placement(row: Option<u8>, align: u8, offsets: &[u8]) -> StlSettings {
    StlSettings {
        placements: vec![conversion::StlPlacement {
            cue_id: "1".into(),
            inherited: false,
            row,
            align,
            offsets: offsets.to_vec(),
        }],
        ..Default::default()
    }
}

#[test]
fn manual_margins_precede_controls_and_are_not_displayed_text() {
    let (p, frames) = review(
        "{\\1c&H0000FF&}é{\\1c}\nHi",
        &placement(Some(1), 0, &[4, 2]),
    );
    let qc = check(&p);
    assert!(p.bytes().unwrap()[1037..].starts_with(
        b"\x01\x00\x00    \x0d\x01\x0b\x0b\xc2e\x0a\x0a\x8a  \x0d\x0b\x0bHi\x0a\x0a\x8f"
    ));
    let rows = &frames[0].rows;
    assert_eq!(
        (
            qc.max_row_bytes,
            qc.max_row_cells,
            qc.max_row_characters,
            qc.max_rows
        ),
        (12, 11, 2, 4)
    );
    assert_eq!(
        (
            rows[0].row,
            rows[0].column,
            rows[0].color,
            rows[0].text.as_str()
        ),
        (1, 8, 1, "é")
    );
    assert_eq!(
        (rows[0].bytes, rows[0].cells, rows[0].characters),
        (12, 11, 1)
    );
    assert_eq!((rows[1].row, rows[1].column, rows[1].color), (3, 5, 7));
    assert_eq!(
        (rows[1].bytes, rows[1].cells, rows[1].characters),
        (9, 9, 2)
    );
}

#[test]
fn justification_moves_each_closed_box_but_does_not_encode_margins() {
    for (align, column) in [(1, 3), (2, 19), (3, 36)] {
        let (p, frames) = review("Hi", &placement(None, align, &[]));
        check(&p);
        assert_eq!(&p.bytes().unwrap()[1037..1041], &[22, align, 0, 13]);
        assert_eq!(
            (frames[0].rows[0].column, frames[0].rows[0].cells),
            (column, 7)
        );
    }
}

#[test]
fn placement_requires_one_unambiguous_source_identity() {
    let mut settings = placement(Some(2), 1, &[]);
    settings.placements.push(settings.placements[0].clone());
    blocked(&review("A", &settings).0, "stl_placement");
    settings.placements.pop();
    for id in ["2", "01", "", "18446744073709551616"] {
        settings.placements[0].cue_id = id.into();
        blocked(&review("A", &settings).0, "stl_placement");
    }
}

#[test]
fn rows_must_fit_both_halves_and_offsets_match_manual_lines_only() {
    for (text, row, align, offsets) in [
        ("A", 0, 1, &[][..]),
        ("A", 23, 1, &[]),
        ("A\nB", 21, 1, &[]),
        ("A\nB", 255, 1, &[]),
        ("A", 22, 4, &[]),
        ("A", 22, 2, &[1]),
        ("A", 22, 0, &[1, 2]),
        ("A\nB", 20, 0, &[1]),
    ] {
        blocked(
            &review(text, &placement(Some(row), align, offsets)).0,
            "stl_placement",
        );
    }
    check(&review("A\nB", &placement(Some(20), 0, &[0, 0])).0);
}

#[test]
fn width_and_byte_overflow_are_reviewable_but_never_publishable() {
    let (p, frames) = review(
        &format!("{{\\1c&H00FFFF&}}{}\nB", "é".repeat(36)),
        &placement(None, 0, &[1, 3]),
    );
    blocked(&p, "stl_width");
    let rows = &frames[0].rows;
    assert_eq!(rows.len(), 2);
    assert_eq!(
        (
            rows[0].characters,
            rows[0].cells,
            rows[0].bytes,
            rows[0].color,
            rows[0].column
        ),
        (36, 41, 77, 3, 5)
    );
    assert_eq!((rows[1].cells, rows[1].color, rows[1].column), (10, 3, 7));
    blocked(&review("A", &placement(None, 0, &[255])).0, "stl_width");
    let text = format!("{}\n{}", "é".repeat(25), "à".repeat(24));
    for (offset, allowed) in [(2, true), (3, false)] {
        let (p, frames) = review(&text, &placement(None, 0, &[0, offset]));
        let rows = &frames[0].rows;
        assert_eq!(rows[0].bytes + 1 + rows[1].bytes, 109 + u32::from(offset));
        if allowed {
            check(&p);
            assert_eq!(&p.bytes().unwrap()[1150..], &[0x0a, 0x8f]);
        } else {
            blocked(&p, "stl_bytes");
        }
    }
}

#[test]
fn closing_controls_shrink_at_the_edge_and_metrics_match_independent_inspection() {
    for (margin, ends) in [(1, 2), (2, 1), (3, 0)] {
        let (p, frames) = review(&"é".repeat(34), &placement(None, 0, &[margin]));
        let qc = check(&p);
        let row = &frames[0].rows[0];
        assert_eq!(
            (row.column, row.cells, row.bytes, row.characters),
            (3 + margin, 40, 74, 34)
        );
        assert_eq!(
            (qc.max_row_cells, qc.max_row_bytes, qc.max_row_characters),
            (40, 74, 34)
        );
        assert_eq!(
            p.bytes().unwrap()[1040..]
                .iter()
                .filter(|&&b| b == 0x0a)
                .count(),
            ends
        );
    }
}

#[test]
fn sparse_placements_follow_source_ids_and_review_can_be_cancelled() {
    use subtitle_core::{Cue, CueId, Document, Milliseconds};
    let source = subtitle_formats::parse("1\n00:00:00,000 --> 00:00:01,000\nA\n\n", None)
        .unwrap()
        .source;
    let ms = |n| Milliseconds::new(n).unwrap();
    let doc = Document::new(vec![
        Cue::new(CueId(9), ms(0), ms(1000), "A".into()).unwrap(),
        Cue::new(CueId(2), ms(1000), ms(2000), "B".into()).unwrap(),
        Cue::new(CueId(42), ms(2000), ms(3000), "C".into()).unwrap(),
    ])
    .unwrap();
    let mut settings = placement(Some(18), 3, &[]);
    settings.placements[0].cue_id = "42".into();
    settings.placements.push(conversion::StlPlacement {
        cue_id: "9".into(),
        inherited: false,
        row: Some(2),
        align: 1,
        offsets: vec![],
    });
    let mut checkpoints = 0;
    let (p, frames) = conversion::propose_stl(&doc, &source, OPTIONS, &settings, || {
        checkpoints += 1;
        Ok(())
    })
    .unwrap();
    check(&p);
    for (i, (id, row, jc)) in [("9", 2, 1), ("2", 22, 2), ("42", 18, 3)]
        .into_iter()
        .enumerate()
    {
        assert_eq!(frames[i].cue_id, id);
        assert_eq!(frames[i].rows[0].row, row);
        let at = 1037 + 128 * i;
        assert_eq!(&p.bytes().unwrap()[at..at + 2], &[row, jc]);
    }
    for stop in 1..=checkpoints {
        let mut n = 0;
        let result = conversion::propose_stl(&doc, &source, OPTIONS, &settings, || {
            n += 1;
            if n == stop {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        });
        assert_eq!(result.err().as_deref(), Some("cancelled"));
    }
    let wrong = ConversionOptions {
        target: ConversionFormat::Ass,
        ..OPTIONS
    };
    assert!(conversion::propose_stl(&doc, &source, wrong, &settings, || Ok(())).is_err());
}

#[test]
fn settings_wire_format_is_camel_case_and_strict_at_both_levels() {
    let mut value = serde_json::to_value(placement(None, 0, &[2])).unwrap();
    assert_eq!(
        value["placements"][0],
        serde_json::json!({"cueId":"1","row":null,"align":0,"offsets":[2]})
    );
    assert_eq!(value["programmeStart"], "");
    assert!(serde_json::from_value::<StlSettings>(value.clone()).is_ok());
    value["placements"][0]["column"] = 3.into();
    assert!(serde_json::from_value::<StlSettings>(value.clone()).is_err());
    value["placements"] = serde_json::json!([]);
    value["programStart"] = "00:00:00:00".into();
    assert!(serde_json::from_value::<StlSettings>(value).is_err());
}
