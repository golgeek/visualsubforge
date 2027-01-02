use vsf_application::conversion::{
    self, ConversionFormat, ConversionOptions, ConversionPrecision, Proposal,
};

fn propose(input: &str, target: ConversionFormat, precision: ConversionPrecision) -> Proposal {
    let source = subtitle_formats::parse(input, None).unwrap();
    let result = conversion::propose(
        &source.document,
        &source.source,
        ConversionOptions { target, precision },
        || Ok(()),
    )
    .unwrap();
    assert_eq!(source.source.serialize(&source.document).unwrap(), input);
    result
}

#[test]
fn review_retains_the_exact_binary_file_and_does_not_claim_an_editable_format() {
    let input = "1\n10:00:01,040 --> 10:00:02,000\nHi\n\n";
    let p = propose(input, ConversionFormat::Stl25, ConversionPrecision::Exact);
    assert!(!p.report().blocked(), "{:?}", p.report());
    assert_eq!(p.report().output_bytes, Some(1152));
    assert!(p.output().is_none());
    assert_eq!(ConversionFormat::Stl25.extension(), "stl");
    assert!(subtitle_formats::Format::from_extension("stl").is_none());
    let bytes = p.bytes().unwrap();
    assert_eq!(&bytes[..16], b"850STL25.0110000");
    assert_eq!(&bytes[238..274], b"000010000100140231000000001000010111");
    assert!(bytes[274..1024].iter().all(|&b| b == b' '));
    assert_eq!(
        &bytes[1024..1040],
        &[0, 1, 0, 255, 0, 10, 0, 1, 1, 10, 0, 2, 0, 22, 2, 0]
    );
    assert_eq!(&bytes[1040..1047], b"\x0d\x0b\x0bHi\x0a\x0a");
    assert!(bytes[1047..].iter().all(|&b| b == 0x8f));
}

fn stl(input: &str, precision: ConversionPrecision) -> Proposal {
    propose(input, ConversionFormat::Stl25, precision)
}

fn blocked(p: &Proposal, code: &str) {
    assert!(
        p.report().blocked() && p.bytes().is_none() && p.report().output_bytes.is_none(),
        "{code}: {:?}",
        p.report()
    );
    assert!(
        p.report().issues.iter().any(|i| i.code == code
            && i.severity == conversion::ConversionSeverity::Blocked
            && i.examples[0].cue_id.is_some()),
        "{code}: {:?}",
        p.report()
    );
}

#[test]
fn frames_are_explicit_and_never_wrap_collapse_or_overlap() {
    use ConversionPrecision::{Exact, Nearest};
    let input = "1\n00:00:59,980 --> 00:01:01,019\nHi\n\n";
    blocked(&stl(input, Exact), "stl_precision");
    let rounded = stl(input, Nearest);
    assert_eq!(
        &rounded.bytes().unwrap()[1029..1037],
        &[0, 1, 0, 0, 0, 1, 1, 0]
    );
    assert_eq!(&rounded.bytes().unwrap()[264..272], b"00010000");
    assert!(
        rounded
            .report()
            .issues
            .iter()
            .any(|i| i.code == "stl_rounded"
                && i.count == 1
                && i.severity == conversion::ConversionSeverity::Loss)
    );
    for (time, code) in [
        ("00:00:00,001 --> 00:00:00,019", "stl_time"),
        ("23:59:59,900 --> 23:59:59,980", "stl_time"),
    ] {
        blocked(&stl(&format!("1\n{time}\nA\n\n"), Nearest), code);
    }
    let a = "1\n00:00:01,000 --> 00:00:02,000\nA\n\n";
    for start in ["00:00:01,960", "00:00:01,999", "00:00:00,000"] {
        blocked(
            &stl(&format!("{a}2\n{start} --> 00:00:03,000\nB\n\n"), Nearest),
            "stl_overlap",
        );
    }
    let adjacent = stl(
        &format!("{a}2\n00:00:02,000 --> 00:00:03,000\nB\n\n"),
        Exact,
    );
    assert_eq!(&adjacent.bytes().unwrap()[238..248], b"0000200002");
    assert_eq!(&adjacent.bytes().unwrap()[1152..1157], &[0, 2, 0, 255, 0]);
}

fn text(value: &str) -> Proposal {
    stl(
        &format!("1\n00:00:01,000 --> 00:00:02,000\n{value}\n\n"),
        ConversionPrecision::Exact,
    )
}

#[test]
fn latin_table_uses_the_ebu_unicode_assignments_not_lookalikes() {
    // Tech 3360 Annex B, p. 67 (B7 is a middle dot; E2 is capital eth).
    let p = text("·Ððđ‘’“”Łł");
    assert!(p.bytes().unwrap()[1043..].starts_with(b"\xb7\xe2\xf3\xf2\xa9\xb9\xaa\xba\xe8\xf8"));
    for unsupported in ["•", "Đ"] {
        blocked(&text(unsupported), "stl_character");
    }
}

#[test]
fn cct00_keeps_accents_and_counts_cells_separately_from_bytes() {
    let p = text("Éte\u{301} çà œŒ\n« Noël » $¤♪");
    assert!(!p.report().blocked(), "{:?}", p.report());
    let file = p.bytes().unwrap();
    assert_eq!(file[1037], 20);
    let field = b"\x0d\x0b\x0b\xc2Et\xc2e \xcbc\xc1a \xfa\xea\x0a\x0a\x8a\x0d\x0b\x0b\xab No\xc8el \xbb \xa4\x24\xd5\x0a\x0a\x8f";
    assert!(file[1040..].starts_with(field));
    let wide = "é".repeat(35);
    assert!(text(&wide).bytes().is_some());
    // At column 40, the row itself ends the box (EBU Tech 3360 §1.4).
    for (width, tail) in [
        (35, b"\x0a\x0a\x8f".as_slice()),
        (36, b"\x0a\x8f"),
        (37, b"\x8f"),
    ] {
        assert!(text(&"a".repeat(width)).bytes().unwrap()[1043 + width..].starts_with(tail));
    }
    blocked(&text(&"a".repeat(38)), "stl_width");
    blocked(&text(&format!("{wide}\n{wide}")), "stl_bytes");
    blocked(&text("a\nb\nc"), "stl_rows");
    for unsupported in ["π", "👋", "A\u{80}", "a\u{301}\u{301}", "A\u{0307}"] {
        blocked(&text(unsupported), "stl_character");
    }
}

#[test]
fn line_colors_are_projected_in_source_order_and_never_approximated() {
    for (hex, code) in [
        ("0000ff", 1),
        ("00ff00", 2),
        ("00FFFF", 3),
        ("FF0000", 4),
        ("ff00ff", 5),
        ("ffff00", 6),
        ("FFFFFF", 7),
    ] {
        let p = text(&format!(r"{{\1C&h{hex}&}}A{{\1c}}\NB"));
        assert!(!p.report().blocked(), "{:?}", p.report());
        let row = &p.bytes().unwrap()[1040..];
        assert!(row.starts_with(&[
            13, code, 11, 11, b'A', 10, 10, 138, 13, 11, 11, b'B', 10, 10, 143
        ]));
    }
    let restored = text("{\\c&H00FFFF&}A\n{\\1c&H0000FF&}B{\\1c&H00FFFF&}");
    assert!(
        restored.bytes().unwrap()[1040..]
            .starts_with(b"\x0d\x03\x0b\x0bA\x0a\x0a\x8a\x0d\x01\x0b\x0bB")
    );
    let same = text(r"{\c&HFFFF00&}A\NB");
    assert_eq!(same.bytes().unwrap()[1049], 6);
    let plain = text(r"C:\Name");
    assert!(plain.bytes().unwrap()[1043..].starts_with(br"C:\Name"));
    assert!(
        text(&format!(r"{{\1c&HFF0000&}}{}", "X".repeat(36)))
            .bytes()
            .is_some()
    );
    blocked(
        &text(&format!(r"{{\1c&HFF0000&}}{}", "X".repeat(37))),
        "stl_width",
    );
    for s in [
        r"A{\c&H0000FF&}B",
        r"{\c&H000000&}A",
        r"{\1c&H010203&}A",
        r"{\1c&HFF&}A",
    ] {
        blocked(&text(s), "stl_color");
    }
}

fn script(variant: &str, wrap: u8, effect: &str, body: &str) -> Proposal {
    stl(
        &format!(
            "[Script Info]\nScriptType: {variant}\nWrapStyle: {wrap}\n[Events]\nFormat: Start, End, Style, Effect, Text\nComment: 0:00:00.00,0:00:01.00,Default,,Private\nDialogue: 0:00:01.00,0:00:02.00,Default,{effect},{body}\n"
        ),
        ConversionPrecision::Exact,
    )
}

fn loss(p: &Proposal, code: &str) {
    assert!(
        p.report()
            .issues
            .iter()
            .any(|i| i.code == code && i.severity == conversion::ConversionSeverity::Loss),
        "Missing {code}: {:?}",
        p.report()
    );
}

#[test]
fn styles_are_reported_not_emitted_and_unsafe_overrides_block_the_file() {
    let p = text("<i>Ça</i> {\\b1}va{\\b0} ?");
    loss(&p, "stl_style");
    assert!(p.bytes().unwrap()[1043..].starts_with(b"\xcbCa va ?\x0a\x0a\x8f"));
    for bad in [
        "<b>Bad",
        "<font color=red>A</font>",
        r"{\an8",
        r"{\t(\c&H0000FF&)}A",
        r"{\k12}A",
        r"{\p1}m 0 0",
        r"{\alpha&HFF&}A",
        r"{\1a&HFF&}A",
        r"{\foo}A",
        r"{\move(1,2,3,4)}A",
        r"{\clip(1,2,3,4)}A",
        r"{\q9}A\nB",
    ] {
        blocked(&text(bad), "stl_markup");
    }
    for variant in ["v4.00+", "v4.00"] {
        let p = script(variant, 0, "", r"{\an8\1c&H00FFFF&}A\hB\nC{\1c}\ND");
        assert!(!p.report().blocked(), "{:?}", p.report());
        assert!(
            p.bytes().unwrap()[1040..]
                .starts_with(b"\x0d\x03\x0b\x0bA\xa0B C\x0a\x0a\x8a\x0d\x0b\x0bD\x0a\x0a\x8f")
        );
        for code in ["stl_script", "other_records_removed", "stl_style"] {
            loss(&p, code);
        }
        assert_eq!(script(variant, 2, "", r"A\nB").bytes().unwrap()[1037], 20);
        assert_eq!(
            script(variant, 0, "", r"{\q2}A\nB").bytes().unwrap()[1037],
            20
        );
        assert_eq!(
            script(variant, 2, "", r"{\q0}A\nB").bytes().unwrap()[1037],
            22
        );
        blocked(&script(variant, 0, "Banner;1", "A"), "stl_markup");
        blocked(&script(variant, 0, "", r"A{\1c&HFF&}"), "stl_color");
    }
}

#[test]
fn preserves_literal_case_and_refuses_a_blank_or_clipped_box() {
    let p = text(r"{\r}C:\Code\hX");
    assert!(p.bytes().unwrap()[1043..].starts_with(b"C:\\Code\xa0X"));
    blocked(&text("<b></b>"), "stl_rows");
    blocked(&text(&format!("{} ", "A".repeat(36))), "stl_width");
    assert!(
        text("L’été, c’est ici.").bytes().unwrap()[1043..]
            .starts_with(b"L\xb9\xc2et\xc2e, c\xb9est ici.")
    );
}

#[test]
fn limits_and_cancellation_apply_to_the_whole_review() {
    let rows = (1..=12)
        .map(|n| format!("{n}\n00:00:{n:02},000 --> 00:00:{n:02},080\n👋\n\n"))
        .collect::<String>();
    let p = stl(&rows, ConversionPrecision::Exact);
    blocked(&p, "stl_character");
    let issue = p
        .report()
        .issues
        .iter()
        .find(|i| i.code == "stl_character")
        .unwrap();
    assert_eq!((issue.count, issue.examples.len()), (12, 8));
    let parsed = subtitle_formats::parse(&rows, None).unwrap();
    let mut checkpoints = 0;
    let cancelled =
        conversion::propose(&parsed.document, &parsed.source, p.report().options, || {
            checkpoints += 1;
            if checkpoints > 5 {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        });
    assert_eq!(cancelled.err().as_deref(), Some("cancelled"));
    let good = text(&format!("{}\n{}", "é".repeat(25), "à".repeat(25)));
    let bytes = good.bytes().unwrap();
    assert_eq!(bytes.len(), 1152);
    assert_eq!(&bytes[1150..], &[0x0a, 0x8f]);
    blocked(
        &text(&format!("{}\n{}X", "é".repeat(25), "à".repeat(25))),
        "stl_bytes",
    );
}

#[test]
fn native_aliases_and_explicit_breaks_preserve_the_editor_interpretation() {
    let p = script(
        "v4.00+",
        0,
        "",
        r"{\1C&H0000FF&}White\N{\1c&H00FF00&}Green{\1c}",
    );
    assert!(
        p.bytes().unwrap()[1040..]
            .starts_with(b"\x0d\x0b\x0bWhite\x0a\x0a\x8a\x0d\x02\x0b\x0bGreen")
    );
    loss(&p, "stl_style");
    let nested = text(r"{\1c&H0000FF&\1c&HFFFFFF&}A");
    blocked(&nested, "stl_color");
    blocked(&text(r"{\1c&H0000FF&}A{\1c&HFFFFFF&}B"), "stl_color");
}
