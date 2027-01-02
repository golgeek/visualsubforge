//! Profiles consume independent hand-built STL fixtures, never writer output.
use std::sync::atomic::AtomicBool;
use vsf_application::stl_check::{Status, profile::Profile};

fn sample() -> Vec<u8> {
    let mut bytes = vec![b' '; 1024];
    bytes[..16].copy_from_slice(b"850STL25.011000F");
    bytes[238..274].copy_from_slice(b"000010000100140231100000001000002411");
    bytes.extend([7, 255, 0, 255, 0, 10, 0, 0, 24, 10, 0, 1, 0, 22, 2, 0]);
    bytes.extend([13, 3, b'E', b't', 0xc2, b'e']);
    bytes.resize(1152, 0x8f);
    bytes
}

#[test]
fn header_rules_do_not_use_the_display_limits_as_editorial_lengths() {
    let profile = Profile::parse(
        br#"{"schema_version":1,"fps":25,"language":"0f",
        "display_rows":23,"programme_start":"10:00:00:00","require_programme_title":true}"#,
    )
    .unwrap();
    let mut bytes = sample();
    let inspect = |b: &[u8]| profile.check(b, &AtomicBool::new(false)).unwrap();
    let report = inspect(&bytes);
    assert_eq!(report.structure.status, Status::Passed);
    assert_eq!(report.delivery.errors, 1);
    assert_eq!(report.delivery.diagnostics[0].field, "OPT");
    bytes[16] = b'P';
    assert_eq!(inspect(&bytes).status, Status::Passed);
    bytes[253..255].copy_from_slice(b"22");
    bytes[256..264].copy_from_slice(b"09000000");
    let report = inspect(&bytes);
    assert_eq!(report.structure.status, Status::Passed);
    assert_eq!(report.delivery.errors, 2);
    assert_eq!(
        report
            .delivery
            .diagnostics
            .iter()
            .map(|d| d.field)
            .collect::<Vec<_>>(),
        ["MNR", "TCP"]
    );
    assert!(profile.check(&bytes, &AtomicBool::new(true)).is_none());
}

#[test]
fn revision_and_country_are_independent_delivery_requirements() {
    let mut b = sample();
    let both = r#""require_revision_number":true,"require_country":true"#;
    assert_eq!(
        inspect(&b, r#""require_country":false"#).status,
        Status::Passed
    );
    let report = inspect(&b, both);
    assert_eq!(report.structure.status, Status::Passed);
    assert_eq!(report.status, Status::Failed);
    let missing = |b: &[u8], rules: &str| {
        inspect(b, rules)
            .delivery
            .diagnostics
            .into_iter()
            .map(|d| (d.field, d.offset, d.code))
            .collect::<Vec<_>>()
    };
    let rn = ("RN", 236, "missing_revision_number");
    let co = ("CO", 274, "missing_country");
    assert_eq!(missing(&b, both), [rn, co]);
    assert_eq!(missing(&b, r#""require_country":true"#), [co]);
    assert_eq!(missing(&b, r#""require_revision_number":true"#), [rn]);
    b[236..238].copy_from_slice(b"00");
    assert_eq!(missing(&b, both), [co]);
    b[274..277].copy_from_slice(b"FRA");
    assert_eq!(inspect(&b, both).status, Status::Passed);
    b[236..238].fill(b' ');
    assert_eq!(missing(&b, both), [rn]);
    b[236..238].copy_from_slice(b"xx");
    assert_eq!(inspect(&b, both).structure.status, Status::Failed);
}

#[test]
fn rejects_ambiguous_or_impossible_rules() {
    for bad in [
        "{}",
        "[1,25]",
        r#"{"schema_version":2,"fps":25}"#,
        r#"{"schema_version":1,"fps":50}"#,
        r#"{"schema_version":1,"fps":25,"fps":30}"#,
        r#"{"schema_version":1,"fps":25,"langauge":"0F"}"#,
        r#"{"schema_version":1,"fps":25,"language":"FF"}"#,
        r#"{"schema_version":1,"fps":25,"language":null}"#,
        r#"{"schema_version":1,"fps":25,"require_country":null}"#,
        r#"{"schema_version":1,"fps":25,"require_revision_number":1}"#,
        r#"{"schema_version":1,"fps":25,"display_rows":24}"#,
        r#"{"schema_version":1,"fps":25,"programme_start":"00:00:00:25"}"#,
        r#"{"schema_version":1,"fps":25,"programme_start":"23:59:60:04"}"#,
    ] {
        assert!(Profile::parse(bad.as_bytes()).is_err(), "{bad}");
    }
}

fn inspect(bytes: &[u8], rules: &str) -> vsf_application::stl_check::profile::ProfileReport {
    Profile::parse(format!(r#"{{"schema_version":1,"fps":25,{rules}}}"#).as_bytes())
        .unwrap()
        .check(bytes, &AtomicBool::new(false))
        .unwrap()
}

fn text(payload: &[u8]) -> Vec<u8> {
    let mut b = sample();
    b[1037] = 18;
    b[1040..].fill(0x8f);
    b[1040..1040 + payload.len()].copy_from_slice(payload);
    b
}

#[test]
fn counts_only_visible_lines_and_characters_not_controls_padding_or_height() {
    let rules = r#""max_characters":3,"max_lines":2,"require_double_height":true"#;
    let mut b = text(b"\r\x03   \x0b\x0bEt\xc2e\x0a\x0a\x8a\x8a\r\x0b\x0bB\x0a\x0a");
    b[1038] = 0;
    let r = inspect(&b, rules);
    assert_eq!(r.status, Status::Passed, "{r:?}");
    assert_eq!(r.structure.max_row_characters, 3);
    assert_eq!(r.structure.max_row_bytes, 13);
    assert_eq!(r.structure.max_row_cells, 12);
    assert_eq!(r.structure.max_rows, 4);
    assert_eq!(r.delivery.max_text_lines, 2);
    let r = inspect(&text(b"\rABC\x8a\x8a\rABCD\x8a\rE"), rules);
    assert_eq!(r.structure.status, Status::Passed);
    assert_eq!(r.delivery.errors, 2);
    let diag = &r.delivery.diagnostics;
    assert_eq!(diag[0].code, "line_length");
    assert_eq!(diag[0].line, Some(2));
    assert_eq!(diag[0].subtitle, Some(255));
    assert_eq!(diag[0].block, Some(1));
    assert_eq!(diag[0].timecode.as_deref(), Some("10:00:00:24"));
    assert_eq!(diag[1].code, "line_count");
    assert_eq!(diag[1].line, Some(3));
    assert_eq!(
        inspect(&text(b"ABC"), rules).delivery.diagnostics[0].code,
        "height"
    );
}

#[test]
fn colour_resets_at_each_line_and_only_visible_glyphs_determine_the_palette() {
    let rules = r#""allowed_colours":["yellow","white"]"#;
    assert_eq!(
        inspect(&text(b"\x04\x03Z\x8aW"), rules).status,
        Status::Passed
    );
    let r = inspect(&text(b"\x03Z\x04BBB\x8aW"), rules);
    assert_eq!(r.delivery.errors, 1);
    assert_eq!(r.delivery.diagnostics[0].offset, 1043);
    assert_eq!(r.delivery.diagnostics[0].code, "colour");
    assert_eq!(r.delivery.colour_lines[3], 1);
    assert_eq!(r.delivery.colour_lines[4], 1);
    assert_eq!(r.delivery.colour_lines[7], 1);
    assert_eq!(
        inspect(&text(b"A"), r#""allowed_colours":["yellow"]"#)
            .delivery
            .errors,
        1
    );
}

#[test]
fn marks_and_markup_are_checked_as_displayed_not_as_utf8_or_subtitle_markup() {
    let rules = r#""allowed_accents":"éçë","reject_markup":true,"warn_typographic_quotes":true"#;
    assert_eq!(
        inspect(&text(b"\xC2e\xCBc\xC8e < 5 > 3"), rules).status,
        Status::Passed
    );
    let r = inspect(&text(b"\r\xc2E\xc1a<I>word</I>\xb9"), rules);
    assert_eq!(r.structure.status, Status::Passed);
    assert_eq!(r.delivery.errors, 3);
    assert_eq!(r.delivery.warnings, 1);
    assert_eq!(
        r.delivery
            .diagnostics
            .iter()
            .map(|d| d.code)
            .collect::<Vec<_>>(),
        ["accent", "accent", "markup", "typographic_quote"]
    );
    assert_eq!(r.delivery.diagnostics[0].offset, 1041);
    assert!(r.delivery.diagnostics[0].message.contains('É'));
    let r = inspect(&text(b"\rA\xb9B"), rules);
    assert_eq!(r.status, Status::Passed);
    assert_eq!(r.delivery.warnings, 1);
    for input in [
        b"<font color='red'>".as_slice(),
        b"<b>hi",
        b"</u>",
        b"<i class='x'>",
    ] {
        assert_eq!(inspect(&text(input), rules).delivery.errors, 1);
    }
}

#[test]
fn markup_cannot_use_bytes_outside_the_current_box() {
    let check = |payload: &[u8]| {
        let mut bytes = text(payload);
        bytes[1038] = 0; // Manual justification with explicit teletext boxes.
        let r = inspect(&bytes, r#""reject_markup":true"#);
        assert_eq!(r.structure.status, Status::Passed, "{r:?}");
        r
    };
    assert_eq!(check(b"\x0b\x0b<i \x0a\x0a>").status, Status::Passed);
    assert_eq!(
        check(b"\x0b\x0b<i \x0a\x0a\x0b\x0b>\x0a\x0a").status,
        Status::Passed
    );
    let r = check(b"\x0b\x0b<i \x0a\x0a>\x0b\x0b<b>\x0a\x0a");
    assert_eq!(r.delivery.errors, 1);
    assert_eq!(r.delivery.diagnostics[0].code, "markup");
    assert_eq!(r.delivery.diagnostics[0].offset, 1050);
}

#[test]
fn bounds_the_delivery_budget_without_hiding_structure_or_counts() {
    let mut b = text(&[b'A'; 38]);
    b[238..248].copy_from_slice(b"0010500105");
    for n in 1u16..105 {
        b.extend_from_within(1024..1152);
        let at = 1024 + usize::from(n) * 128;
        b[at + 1..at + 3].copy_from_slice(&(255 + n).to_le_bytes());
    }
    let r = inspect(&b, r#""max_characters":37"#);
    assert_eq!(r.structure.errors, 104);
    assert_eq!(r.structure.omitted, 4);
    assert_eq!(r.delivery.errors, 105);
    assert_eq!(r.delivery.omitted, 5);
    assert_eq!(r.delivery.diagnostics.len(), 100);
    let mut b = text(b"\r\xc1A");
    b[1027] = 0xfe;
    let r = inspect(&b, r#""allowed_accents":"é""#);
    assert_eq!(r.status, Status::Incomplete);
    assert_eq!(r.delivery.errors, 0);
}

#[test]
fn invalid_text_limits_and_unknown_symbols_are_not_ignored() {
    for rule in [
        r#""allowed_colours":[]"#,
        r#""allowed_colours":["pink"]"#,
        r#""allowed_accents":"abc""#,
        r#""max_lines":0"#,
        r#""max_lines":24"#,
        r#""max_characters":41"#,
        r#""max_characters":0"#,
        r#""allowed_accents":null"#,
    ] {
        let input = format!(r#"{{"schema_version":1,"fps":25,{rule}}}"#);
        assert!(Profile::parse(input.as_bytes()).is_err(), "{rule}");
    }
}

#[test]
fn absent_and_unsupported_cues_never_claim_complete_tail_coverage() {
    let rules = r#""min_tail_frames":25"#;
    for size in [0, 10, 1023, 1024, 1136, 1151] {
        let r = inspect(&sample()[..size], rules);
        assert_ne!(r.status, Status::Passed);
        assert_ne!(format!("{:?}", r.delivery.tail), "Checked");
    }
    let mut b = sample();
    b[1024 + 15] = 1;
    let r = inspect(&b, rules);
    assert_eq!(r.status, Status::Incomplete);
    assert_eq!(r.delivery.max_text_lines, 0);
}

#[test]
fn delivery_keeps_a_valid_start_even_if_the_end_is_unusable() {
    let rules = r#""allowed_colours":["white"],"warn_cps_above":1,"min_tail_frames":25"#;
    for tco in [[10, 0, 0, 24], [10, 0, 0, 23], [10, 0, 0, 25]] {
        let mut b = sample();
        b[1033..1037].copy_from_slice(&tco);
        let r = inspect(&b, rules);
        assert_eq!(r.structure.status, Status::Failed);
        assert_eq!(r.delivery.warnings, 0);
        assert_eq!(r.delivery.tail_frames, None);
        let finding = &r.delivery.diagnostics[0];
        assert_eq!(finding.code, "colour");
        assert_eq!(finding.timecode.as_deref(), Some("10:00:00:24"), "{tco:?}");
    }
    let mut b = sample();
    b[1032] = 25; // An invalid start must not be copied from the GSI or the TCO.
    let r = inspect(&b, rules);
    assert_eq!(r.structure.status, Status::Failed);
    assert_eq!(r.delivery.diagnostics[0].code, "colour");
    assert_eq!(r.delivery.diagnostics[0].timecode, None);
    assert_eq!(r.delivery.warnings, 0);
}

#[test]
fn speed_is_an_advisory_in_actual_frames_not_profile_frames() {
    let mut b = sample();
    b[1036] = 2; // duration 3 frames, 3 letters at 25 fps
    let r = inspect(&b, r#""warn_cps_above":25"#);
    assert_eq!(r.delivery.warnings, 0);
    let r = inspect(&b, r#""warn_cps_above":24"#);
    assert_eq!(r.status, Status::Passed);
    assert_eq!(r.delivery.warnings, 1);
    assert_eq!(r.delivery.diagnostics[0].code, "reading_speed");
    b[3..11].copy_from_slice(b"STL30.01");
    let r = inspect(&b, r#""warn_cps_above":15"#);
    assert_eq!(r.delivery.errors, 1);
    assert_eq!(r.delivery.warnings, 0); // 3 letters in 8 frames at 30 fps
}

#[test]
fn rejects_unusable_timing_rules_and_handles_30_fps_last_picture() {
    for rule in [
        r#""warn_cps_above":0"#,
        r#""min_tail_frames":-1"#,
        r#""min_tail_frames":2160000"#,
    ] {
        let input = format!(r#"{{"schema_version":1,"fps":25,{rule}}}"#);
        assert!(Profile::parse(input.as_bytes()).is_err(), "{rule}");
    }
    let mut b = sample();
    b[3..11].copy_from_slice(b"STL30.01");
    let p = Profile::parse(br#"{"schema_version":1,"fps":30,"min_tail_frames":29}"#)
        .unwrap()
        .with_last_picture("10:00:01:29")
        .unwrap();
    assert_eq!(
        p.check(&b, &AtomicBool::new(false)).unwrap().status,
        Status::Passed
    );
    b[1036] = 30;
    let r = p.check(&b, &AtomicBool::new(false)).unwrap();
    assert_ne!(r.status, Status::Passed);
    assert!(r.delivery.tail_frames.is_none());
}
