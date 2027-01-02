//! Independent binary fixtures: no STL writer, parser constants or private media.
use std::sync::atomic::AtomicBool;
use vsf_application::stl_check::{Report, Status, check};

fn sample() -> Vec<u8> {
    let mut bytes = vec![b' '; 1024];
    bytes[..16].copy_from_slice(b"850STL25.011000F");
    bytes[238..274].copy_from_slice(b"000010000100140231100000001000002411");
    // Group 7, subtitle 255, one block, 10:00:00:24 to 10:00:01:00, centered.
    bytes.extend([7, 255, 0, 255, 0, 10, 0, 0, 24, 10, 0, 1, 0, 22, 2, 0]);
    bytes.extend([0x0d, 3, b'E', b't', 0xc2, b'e']);
    bytes.resize(1152, 0x8f);
    bytes
}

fn inspect(bytes: &[u8]) -> Report {
    check(bytes, &AtomicBool::new(false)).unwrap()
}

fn expect(report: &Report, field: &str, offset: usize) {
    assert!(
        report
            .diagnostics
            .iter()
            .any(|d| d.field == field && d.offset == offset),
        "missing {field} at {offset}: {report:?}"
    );
}

#[test]
fn never_uses_declared_counts_for_framing() {
    let mut bytes = sample();
    let clean = inspect(&bytes);
    assert_eq!(clean.blocks, 1);
    assert_eq!(clean.status, Status::Passed, "{clean:?}");
    bytes[238..248].copy_from_slice(b"9999900002");
    bytes.push(0);
    let report = inspect(&bytes);
    assert_eq!(report.blocks, 1);
    assert_eq!(report.status, Status::Failed);
    expect(&report, "TTI", 1152);
    expect(&report, "TNB", 238);
    expect(&report, "TNS", 243);
    assert!(report.diagnostics.iter().any(|d| d.block == Some(2)));
    for len in 0..1152 {
        assert_ne!(inspect(&bytes[..len]).status, Status::Passed, "{len}");
    }
}

#[test]
fn reads_space_padded_decimals_but_not_embedded_spaces_or_control_bytes() {
    let mut bytes = sample();
    bytes[224..251].copy_from_slice(b"2402292412311 1        1 1 ");
    bytes[448..].get_mut(..576).unwrap().fill(0xff); // opaque UDA
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Passed, "{report:?}");
    bytes[224..230].copy_from_slice(b"230229");
    bytes[238..243].copy_from_slice(b"0 0 1");
    bytes[243] = b'+';
    bytes[248..251].copy_from_slice(b"256");
    bytes[251..255].copy_from_slice(b"0000");
    bytes[447] = 0;
    let report = inspect(&bytes);
    for (field, offset) in [
        ("CD", 224),
        ("TNB", 238),
        ("TNS", 243),
        ("TNG", 248),
        ("MNC", 251),
        ("MNR", 253),
        ("spare", 447),
    ] {
        expect(&report, field, offset);
    }
}

#[test]
fn rejects_malformed_identifiers_and_disk_numbers() {
    for (offset, value, field) in [
        (0, &b"8a0"[..], "CPN"),
        (3, b"STL24.01", "DFC"),
        (11, b"3", "DSC"),
        (12, b"05", "CCT"),
        (14, b"ZZ", "LC"),
        (236, b"x1", "RN"),
        (255, b"2", "TCS"),
        (272, b"0", "TND"),
        (273, b"2", "DSN"),
        (274, b"..3", "CO"),
    ] {
        let mut bytes = sample();
        bytes[offset..offset + value.len()].copy_from_slice(value);
        let report = inspect(&bytes);
        assert_eq!(report.status, Status::Failed, "{field}: {report:?}");
        expect(&report, field, offset);
    }
}

#[test]
fn unsupported_profiles_do_not_pass_or_decode_as_level_one_latin() {
    for (offset, value, field) in [
        (0, &b"928"[..], "CPN"),
        (11, b"0", "DSC"),
        (11, b"2", "DSC"),
        (11, b" ", "DSC"),
        (12, b"02", "CCT"),
        (255, b"0", "TCS"),
        (272, b"2", "TND"),
    ] {
        let mut bytes = sample();
        bytes[offset..offset + value.len()].copy_from_slice(value);
        let report = inspect(&bytes);
        assert_eq!(report.status, Status::Incomplete, "{field}: {report:?}");
        expect(&report, field, offset);
    }
}
fn two() -> Vec<u8> {
    let mut bytes = sample();
    bytes[238..248].copy_from_slice(b"0000200002");
    bytes.extend_from_within(1024..1152);
    // 256 little-endian; adjacent endpoints are legal.
    bytes[1153..1155].copy_from_slice(&[0, 1]);
    bytes[1157..1165].copy_from_slice(&[10, 0, 1, 0, 10, 0, 1, 1]);
    bytes
}

#[test]
fn detects_non_ascii_counts_and_non_printable_header_metadata() {
    let mut bytes = sample();
    bytes[238] = 0xff;
    bytes[313] = 0;
    let report = inspect(&bytes);
    expect(&report, "TNB", 238);
    expect(&report, "EN", 313);
}

#[test]
fn physical_order_uses_contiguous_little_endian_numbers_and_counts_groups() {
    let mut bytes = two();
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Passed, "{report:?}");
    assert_eq!((report.blocks, report.subtitles, report.groups), (2, 2, 1));
    bytes[1152..1155].copy_from_slice(&[8, 1, 1]);
    let report = inspect(&bytes);
    expect(&report, "SGN", 1152);
    expect(&report, "TNG", 248);
    expect(&report, "SN", 1153);
    bytes[248..251].copy_from_slice(b"002");
    bytes[1153] = 0;
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Incomplete);
    assert_eq!(report.errors, 0);
}

#[test]
fn gsi_ascii_and_tti_binary_timecodes_use_the_selected_cadence() {
    let mut bytes = sample();
    bytes[270..272].copy_from_slice(b"29");
    bytes[1032] = 29;
    let report = inspect(&bytes);
    expect(&report, "TCF", 270);
    expect(&report, "TCI", 1032);
    bytes[3..11].copy_from_slice(b"STL30.01");
    let report = inspect(&bytes);
    assert_eq!(report.fps, Some(30));
    assert_eq!(report.status, Status::Passed, "{report:?}");
    for (offset, byte, field, expected) in [
        (256, b'3', "TCP", 256),
        (259, 0xff, "TCP", 259),
        (264, b'2', "TCF", 264),
        (266, b'6', "TCF", 266),
        (268, b'6', "TCF", 268),
        (1033, 24, "TCO", 1033),
        (1034, 60, "TCO", 1034),
        (1035, 60, "TCO", 1035),
        (1036, 30, "TCO", 1036),
    ] {
        let mut bad = bytes.clone();
        bad[offset] = byte;
        let report = inspect(&bad);
        assert_eq!(report.status, Status::Failed, "{report:?}");
        expect(&report, field, expected);
    }
}

#[test]
fn time_relationships_are_checked_in_frames_without_rounding() {
    for (offset, value, code) in [
        (257, b'1', "programme_start"),
        (271, b'3', "first_in"),
        (1035, 0, "duration"),
        (1160, 1, "duration"),
        (1036, 1, "overlap"),
        (1159, 0, "time_order"),
    ] {
        let mut bytes = two();
        bytes[offset] = value;
        let report = inspect(&bytes);
        assert!(
            report.diagnostics.iter().any(|d| d.code == code),
            "{code}: {report:?}"
        );
    }
}

#[test]
fn reserved_values_are_findings_but_defined_out_of_scope_modes_are_incomplete() {
    for (offset, field, invalid, unsupported) in [
        (1027, "EBN", 0xf1, Some(0xfe)),
        (1028, "CS", 4, Some(1)),
        (1037, "VP", 0, None),
        (1038, "JC", 4, None),
        (1039, "CF", 2, Some(1)),
    ] {
        let mut bytes = sample();
        bytes[offset] = invalid;
        let report = inspect(&bytes);
        assert_eq!(report.status, Status::Failed, "{report:?}");
        expect(&report, field, offset);
        if let Some(value) = unsupported {
            bytes[offset] = value;
            let report = inspect(&bytes);
            assert_eq!(report.status, Status::Incomplete, "{report:?}");
            expect(&report, field, offset);
        }
    }
}

#[test]
fn extension_data_and_non_authoritative_continuation_headers_are_not_reinterpreted() {
    let mut bytes = two();
    bytes[243..248].copy_from_slice(b"00001");
    bytes[1027] = 0;
    bytes[1153..1155].copy_from_slice(&[255, 0]);
    bytes[1156..].fill(0xff);
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Incomplete);
    assert_eq!((report.errors, report.subtitles), (0, 1), "{report:?}");
    expect(&report, "EBN", 1027);
}

#[test]
fn beyond_the_diagnostic_cap_unsupported_input_still_changes_the_exit_status() {
    let mut bytes = sample();
    bytes[1038] = 9;
    for _ in 0..110 {
        bytes.extend_from_within(1024..1152);
    }
    let last = bytes.len() - 128;
    bytes[last + 4] = 3;
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Incomplete);
    assert_eq!(report.diagnostics.len(), 100);
    assert!(report.unsupported > 0);
    assert_eq!(report.omitted, report.errors + report.unsupported - 100);
    assert!(check(&bytes, &AtomicBool::new(true)).is_none());
}
fn text(content: &[u8]) -> Vec<u8> {
    let mut bytes = sample();
    bytes[1040..].fill(0x8f);
    bytes[1040..1040 + content.len()].copy_from_slice(content);
    bytes
}

fn assert_code(bytes: &[u8], code: &str, offset: usize) {
    let report = inspect(bytes);
    assert!(
        report
            .diagnostics
            .iter()
            .any(|d| d.code == code && d.offset == offset),
        "{code} at {offset}: {report:?}"
    );
    assert_ne!(report.status, Status::Passed);
}

#[test]
fn explicit_boxes_require_visible_content_inside_the_box() {
    for outside in [b"A".as_slice(), b"\xc2e"] {
        let mut bytes = text(&[b"\x0b\x0b \x0a\x0a".as_slice(), outside].concat());
        bytes[1038] = 0;
        assert_code(&bytes, "empty_text", 1040);
        assert_code(
            &text(&[outside, b"\x0b\x0b \x0a\x0a"].concat()),
            "empty_text",
            1040,
        );
    }
    assert_eq!(
        inspect(&text(b"\x0b\x0b\xc2e\x0a\x0a")).status,
        Status::Passed
    );
}

#[test]
fn hidden_glyphs_take_cells_but_do_not_count_as_displayed_characters() {
    let mut bytes = text(b"X\x0d\x0b\x0b\xc2e\x0a\x0aY");
    bytes[251..253].copy_from_slice(b"01");
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Passed, "{report:?}");
    assert_eq!(report.max_row_characters, 1);
    assert_eq!(report.max_row_cells, 8);
    assert_eq!(report.max_row_bytes, 9);
    assert_eq!(report.max_rows, 2);
    // The box does not carry over to another row of the same subtitle.
    assert_code(&text(b"\x0b\x0b \x0a\x0a\x8aB"), "empty_text", 1040);
}

#[test]
fn double_height_spacer_is_measured_after_justification() {
    let mut bytes = text(b"\x0dA\x8a \x8a\x0dB");
    bytes[1037] = 20;
    let report = inspect(&bytes);
    assert_eq!(report.max_rows, 4);
    assert_eq!(report.status, Status::Passed);
    bytes[1038] = 0;
    assert_code(&bytes, "screen_height", 1037);

    let mut bytes = text(b"\x0dA\x8a     \x8a\x0dB\x80");
    bytes[1037] = 20;
    for jc in 1..=3 {
        bytes[1038] = jc;
        let report = inspect(&bytes);
        assert_eq!(report.max_rows, 4);
        assert_eq!(report.max_row_bytes, 5);
        assert_code(&bytes, "open_attribute", 1051);
    }
}

#[test]
fn country_code_is_not_an_arbitrary_three_letter_label() {
    let mut bytes = sample();
    for country in [
        b"Fra", b"GBR", b"USA", b"ZWE", b"   ", b"SUN", b"TWN", b"CZE", b"ind",
    ] {
        bytes[274..277].copy_from_slice(country);
        assert_eq!(inspect(&bytes).status, Status::Passed);
    }
    for country in [
        b"ABC", b"OOO", b"ZZZ", b"aaa", b"QMA", b"XZZ", b"WAK", b"F R",
    ] {
        bytes[274..277].copy_from_slice(country);
        assert_code(&bytes, "invalid_co", 274);
    }
}

#[test]
fn later_disks_do_not_restart_the_subtitle_list() {
    let mut bytes = sample();
    bytes[238..248].copy_from_slice(b"0000200002");
    bytes[264..274].copy_from_slice(b"1000000022");
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Incomplete);
    assert_eq!(report.errors, 0, "{report:?}");
    bytes[273] = b'1';
    assert_code(&bytes, "first_in", 264);
    bytes[273] = b'2';
    bytes[271] = b'x';
    assert_code(&bytes, "invalid_timecode", 271);
    bytes[1032] = 25;
    assert_code(&bytes, "timecode_range", 1032);
}

#[test]
fn tf_requires_a_terminator_uniform_padding_and_visible_content() {
    assert_code(&text(&[b'A'; 112]), "missing_terminator", 1151);
    assert_code(&text(b"A\x8fB"), "tf_padding", 1042);
    for payload in [&b""[..], b"  ", b"\x01\x0d", b"\x8a"] {
        assert_code(&text(payload), "empty_text", 1040);
    }
    let mut full = vec![b'a'; 111];
    full[39] = 0x8a;
    full[79] = 0x8a;
    let mut bytes = text(&full);
    bytes[1037] = 21;
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Passed, "{report:?}");
}

#[test]
fn latin_pairs_are_one_character_and_cannot_consume_a_control_or_padding() {
    for payload in [
        &b"\xc2"[..],
        b"\xc2\x8aA",
        b"\xc2\x03",
        b"\xc2\xc1a",
        b"\xc2!",
        b"\xc1z",
    ] {
        assert_code(&text(payload), "diacritic", 1040);
    }
    for code in [
        0x7f, 0x86, 0x89, 0x8b, 0x9f, 0xa6, 0xc0, 0xc9, 0xd8, 0xe5, 0x1b,
    ] {
        assert_code(&text(&[b'A', code]), "reserved_character", 1041);
    }
    let pairs = [
        0xc1, b'a', 0xc2, b'E', 0xc3, b'u', 0xc4, b'n', 0xc5, b'o', 0xc6, b'G', 0xc7, b'Z', 0xc8,
        b'i', 0xca, b'A', 0xcb, b'c', 0xcd, b'O', 0xce, b'e', 0xcf, b'S',
    ];
    let mut bytes = text(&pairs);
    bytes[251..253].copy_from_slice(b"13");
    let report = inspect(&bytes);
    assert_eq!(report.status, Status::Passed, "{report:?}");
    bytes[252] = b'2';
    assert_code(&bytes, "mnc_exceeded", 1040);
}

#[test]
fn distinguishes_teletext_heights_from_open_attributes_and_unsupported_controls() {
    for byte in 0x80..=0x85 {
        assert_code(&text(&[byte, b'X']), "open_attribute", 1040);
    }
    for byte in [0x0e, 0x0f, 0x10, 0x18, 0x1e, 0xcc] {
        let report = inspect(&text(&[byte, b'X']));
        assert_eq!(report.status, Status::Incomplete, "{report:?}");
        expect(&report, "TF", 1040);
    }
    let mut bytes = text(b"\x80A\x81");
    bytes[11] = b'0';
    assert_eq!(inspect(&bytes).errors, 0);
    let mut bytes = text(b"\xc2");
    bytes[13] = b'1';
    assert_eq!(inspect(&bytes).errors, 0);
}

#[test]
fn italic_errors_keep_byte_offsets_without_consuming_teletext_cells() {
    let mut row = vec![0x0d, 0x80];
    row.extend([b'A'; 38]);
    row.push(0x81);
    let report = inspect(&text(&row));
    assert_eq!(report.max_row_bytes, 41);
    assert_eq!(report.max_row_characters, 38);
    assert_eq!(report.max_row_cells, 39);
    assert_eq!(report.status, Status::Failed);
    assert_eq!(report.errors, 2);
    assert_code(&text(&row), "open_attribute", 1041);
    assert_code(&text(&row), "open_attribute", 1080);

    let mut bytes = text(b"\x80  \r\xc2e  \x81");
    let report = inspect(&bytes);
    assert_eq!((report.max_row_characters, report.max_row_cells), (1, 2));
    assert_code(&bytes, "open_attribute", 1040);
    assert_code(&bytes, "open_attribute", 1048);
    bytes[1038] = 0;
    let manual = inspect(&bytes);
    assert_eq!((manual.max_row_characters, manual.max_row_cells), (5, 6));
    bytes[1045] = b'X';
    assert_code(&bytes, "diacritic", 1044);
}

#[test]
fn width_counts_control_cells_and_preserves_manual_margins() {
    let mut row = vec![0x0d, 1];
    for _ in 0..38 {
        row.extend([0xc2, b'e']);
    }
    let report = inspect(&text(&row));
    assert_eq!(report.status, Status::Passed, "{report:?}");
    row.push(b'X');
    assert_code(&text(&row), "cell_limit", 1040);
    let mut bytes = text(format!(" {} ", "x".repeat(40)).as_bytes());
    assert_eq!(inspect(&bytes).status, Status::Passed);
    bytes[1038] = 0;
    assert_code(&bytes, "cell_limit", 1040);
}

#[test]
fn checks_double_height_and_spacers_against_screen_and_header_limits() {
    for payload in [&b"\rA\x8a\rB"[..], b"\rA\x8a\x8a\rB"] {
        let mut bytes = text(payload);
        bytes[1037] = 20;
        let report = inspect(&bytes);
        assert_eq!(report.status, Status::Passed, "{report:?}");
        bytes[1037] = 21;
        assert_code(&bytes, "screen_height", 1037);
        bytes[1037] = 1;
        bytes[253..255].copy_from_slice(b"03");
        assert_code(&bytes, "mnr_exceeded", 1037);
    }
    let mut last = text(b"\x0cX");
    last[1037] = 23;
    assert_eq!(inspect(&last).status, Status::Passed);
    last[1040] = 13;
    assert_code(&last, "screen_height", 1037);
    let mut spaced = text(b"A\x8a\x8aB");
    spaced[1037] = 22;
    assert_code(&spaced, "screen_height", 1037);
}

#[test]
fn boxes_use_consecutive_controls_with_a_full_width_end_exception() {
    for end in 0..=2 {
        let mut row = vec![0x0d, 0x0b, 0x0b];
        row.resize(40 - end, b'X');
        row.resize(40, 0x0a);
        let report = inspect(&text(&row));
        assert_eq!(report.status, Status::Passed, "{report:?}");
    }
    for payload in [&b"\x0bA"[..], b"\x0a\x0aA", b"\x0b\x0bA", b"\x0b\x0bA\x0a"] {
        let report = inspect(&text(payload));
        assert!(
            report.diagnostics.iter().any(|d| d.code == "box_sequence"),
            "{report:?}"
        );
    }
}
