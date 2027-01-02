use super::*;
use subtitle_core::{CueId, Editor, Milliseconds};

#[test]
fn line_color_uses_source_caret_and_keeps_other_lines_and_emphasis() {
    let style: Format = serde_json::from_str(r#"{"lineColor":{"rgb":[255,0,0],"extended":true}}"#)
        .expect("the editor's line color command");
    let text = "😀\n<i>déjà</i>\nend";
    let result = format_selection(text, 7, 7, style).unwrap();
    assert_eq!(result.text, "😀\n<i>{\\1c&H0000FF&}déjà{\\1c}</i>\nend");
    assert_eq!(result.start, result.end);
    assert_eq!(result.start, 7 + r"{\1c&H0000FF&}".len() as u32);
}

fn line_color(rgb: [u8; 3]) -> Format {
    Format::LineColor {
        rgb,
        extended: true,
    }
}

#[test]
fn line_color_does_not_depend_on_an_uppercase_ass_reset() {
    let red = line_color([255, 0, 0]);
    let result = format_ass_selection(r"A{\1C}\NB", 0, 0, red, false).unwrap();
    assert_eq!(result.text, r"{\1c&H0000FF&}A{\1c}{\1C}\NB");
    let source = r"{\1C&HABCDEF&}A\NB\NC";
    let at = source.find("B\\N").unwrap() as u32;
    let result = format_ass_selection(source, at, at, red, false).unwrap();
    assert_eq!(result.text, r"{\1C&HABCDEF&}A\N{\1c&H0000FF&}B{\1c}\NC");

    let source = r"{\c&H123456&}A\N{\1C&HABCDEF&\i1}B{\C}\NC";
    let at = source.find("B{").unwrap() as u32;
    let result = format_ass_selection(source, at, at, red, false).unwrap();
    assert_eq!(
        result.text,
        r"{\c&H123456&}A\N{\1C&HABCDEF&\i1}{\1c&H0000FF&}B{\1c&H123456&}{\C}\NC"
    );
    let again = format_ass_selection(&result.text, result.start, result.end, red, false).unwrap();
    assert_eq!(again.text, result.text);
}

#[test]
fn line_color_respects_mixed_case_wrap_headers_and_resets() {
    let input = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/subtitles/styles.ass"
    ));
    for value in ["wrapstyle: 2", "WrApStYle: 02"] {
        let parsed = subtitle_formats::parse(
            &input.replace("WrapStyle: 2", value),
            Some(subtitle_formats::Format::Ass),
        )
        .unwrap();
        let script = parsed.source.ass().unwrap();
        let result =
            format_ass_draft(r"A\nB", 0, 0, line_color([255, 0, 0]), script, "Default").unwrap();
        assert_eq!(result.text, r"{\1c&H0000FF&}A{\1c}\nB");
        let result = format_ass_draft(
            r"{\q0}A\nB{\q}\nC",
            5,
            5,
            line_color([255, 0, 0]),
            script,
            "Default",
        )
        .unwrap();
        assert_eq!(result.text, r"{\q0}{\1c&H0000FF&}A\nB{\1c}{\q}\nC");
    }
}

#[test]
fn line_color_rejects_out_of_range_wrap_overrides() {
    let red = line_color([255, 0, 0]);
    for source in [r"{\q9}A\nB", r"{\q-1}A\nB", r"{\q4}A\nB"] {
        let at = source.find('A').unwrap() as u32;
        assert!(format_ass_selection(source, at, at, red, false).is_err());
    }
}

#[test]
fn line_color_soft_break_uses_ass_wrapping() {
    let red = line_color([255, 0, 0]);
    let result = format_ass_selection(r"A\nB\NC", 3, 3, red, false).unwrap();
    assert_eq!(result.text, r"{\1c&H0000FF&}A\nB{\1c}\NC");
    let source = r"{\q2}A\nB{\q1}\nC\ND";
    let at = source.find('C').unwrap() as u32;
    let result = format_ass_selection(source, at, at, red, false).unwrap();
    assert_eq!(result.text, r"{\q2}A\n{\1c&H0000FF&}B{\q1}\nC{\1c}\ND");
    let source = r"{\q2}A{\rTitle}\nB\NC";
    let at = source.find('B').unwrap() as u32;
    let result = format_ass_selection(source, at, at, red, false).unwrap();
    assert_eq!(result.text, r"{\q2}A{\rTitle}\n{\1c&H0000FF&}B{\1c}\NC");
    let source = r"{\i1}A\nB\NC";
    let result = format_selection(source, 8, 8, red).unwrap();
    assert_eq!(result.text, r"{\i1}{\1c&H0000FF&}A\nB{\1c}\NC");
    let result = format_selection(r"{\q2}A\nB\NC", 8, 8, red).unwrap();
    assert_eq!(result.text, r"{\q2}A\n{\1c&H0000FF&}B{\1c}\NC");
}

#[test]
fn line_color_replaces_its_span_without_stacking_or_recoloring_neighbors() {
    let source = r"{\an8\i1}One{\i0}\NDeux\N三";
    let red = format_ass_selection(source, 0, 0, line_color([255, 0, 0]), false).unwrap();
    let at = red.text.find("Deux").unwrap() as u32;
    let yellow =
        format_ass_selection(&red.text, at, at + 2, line_color([255, 255, 0]), false).unwrap();
    assert_eq!(
        yellow.text,
        r"{\an8\i1}{\1c&H0000FF&}One{\1c}{\i0}\N{\1c&H00FFFF&}Deux{\1c}\N三"
    );
    let blue = format_ass_selection(
        &yellow.text,
        yellow.start,
        yellow.end,
        line_color([0, 0, 255]),
        false,
    )
    .unwrap();
    assert_eq!(blue.text, yellow.text.replace("00FFFF", "FF0000"));
    assert_eq!((blue.start, blue.end), (yellow.start, yellow.end));
    let again = format_ass_selection(
        &blue.text,
        blue.start,
        blue.end,
        line_color([0, 0, 255]),
        false,
    )
    .unwrap();
    assert_eq!(again.text, blue.text);
}

#[test]
fn line_color_restores_inherited_primary_color_and_honors_named_resets() {
    let source = r"{\1C&h3aB4ef&\i1}One\NDeux{\b1}!\N三";
    let at = source.find("Deux").unwrap() as u32;
    let green = line_color([0, 255, 0]);
    let colored = format_selection(source, at, at, green).unwrap();
    assert_eq!(
        colored.text,
        r"{\1C&h3aB4ef&\i1}One\N{\1c&H00FF00&}Deux{\b1}!{\1c&H3AB4EF&}\N三"
    );
    let source = r"{\c&HFF00FF&}One\N{\rTitle\u1}Deux\N三";
    let at = source.find("Deux").unwrap() as u32;
    let colored = format_ass_selection(source, at, at, green, false).unwrap();
    assert_eq!(
        colored.text,
        r"{\c&HFF00FF&}One\N{\rTitle\u1}{\1c&H00FF00&}Deux{\1c}\N三"
    );
}

#[test]
fn line_color_refuses_ambiguous_srt_escapes_and_protected_content() {
    let white = line_color([255; 3]);
    assert!(format_webvtt_selection("one", 0, 0, white).is_err());
    assert!(
        format_selection(
            "one",
            0,
            0,
            Format::LineColor {
                rgb: [255; 3],
                extended: false
            }
        )
        .is_err()
    );
    for literal in [r"C:\New", r"a\nb", r"a\hb", r"\{literal\}", r"a\}"] {
        let source = format!("One\n{literal}");
        assert!(format_selection(&source, 0, 0, white).is_err(), "{source}");
    }
    for source in [
        r"{\1c&HXYFFFF&}One",
        r"{\c&H0000ff&\1c&Habcdef&}One",
        r"ab{\1c}cd",
        r"ab{\rTitle}cd",
        r"{\fad(50,50)}One",
        r"{\p1}m 1 2 l 3 4",
        r"{\t(\c&HFFFFFF&)}One",
        r"{\i1",
        "<i>One",
        "  ",
        "<b></b>",
        r"tail\",
    ] {
        assert!(format_selection(source, 0, 0, white).is_err(), "{source}");
    }
    assert!(format_selection("One\nTwo", 0, 6, white).is_err());
    assert!(format_ass_selection(r"a\Nb", 2, 2, white, false).is_err());
    assert!(format_selection("😀", 1, 1, white).is_err());
    assert!(format_selection(&"x".repeat(MAX_CUE_BYTES), 0, 0, white).is_err());
}

#[test]
fn ass_search_protects_escapes_and_comments_but_treats_html_as_visible_text() {
    let doc = document(&[r"First\N世界{translator note}<i>literal</i>"]);
    let format = subtitle_formats::Format::Ass;
    for query in ["translator", "N"] {
        let p = propose_for_format(
            doc.clone(),
            format,
            &profile(),
            &replace(query, "other"),
            || Ok(()),
        )
        .unwrap();
        assert_eq!(p.matches(), 0);
    }
    let p = propose_for_format(
        doc.clone(),
        format,
        &profile(),
        &replace("literal", "visible"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(
        p.rows()[0].after.as_deref(),
        Some(r"First\N世界{translator note}<i>visible</i>")
    );
    let p = propose_for_format(
        doc.clone(),
        format,
        &profile(),
        &replace("First\n世界", "crossed"),
        || Ok(()),
    )
    .unwrap();
    assert!(p.rows()[0].matches[0].skipped.is_some());
    assert_eq!(p.changed(), 0);
    assert!(
        propose_for_format(
            doc.clone(),
            format,
            &profile(),
            &replace("First", "first\nsecond"),
            || Ok(())
        )
        .is_err()
    );
    let srt = propose(
        document(&[r"First\Nlast"]),
        &profile(),
        &replace("N", "n"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(srt.matches(), 1, "Plain SRT keeps literal escape policy");
}

#[test]
fn ass_line_repairs_preserve_overrides_metadata_and_undo() {
    let parsed = subtitle_formats::parse(
        include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/fixtures/subtitles/styles.ass"
        )),
        Some(subtitle_formats::Format::Ass),
    )
    .unwrap();
    let source = parsed.source;
    let mut editor = Editor::new(parsed.document);
    editor
        .apply_edit(
            0,
            Edit::TextBatch {
                texts: vec![
                    CueText {
                        id: CueId(1),
                        text: r"{\i1}One two three four five six{\i0}".into(),
                    },
                    CueText {
                        id: CueId(2),
                        text: r"First\Nsecond".into(),
                    },
                ],
            },
            |document| crate::subtitle_file::validate_document(document, &source),
        )
        .unwrap();
    let before = source.serialize(editor.document()).unwrap();
    let metadata = editor.document().cues()[0].metadata().cloned();
    let mut rules = profile();
    rules.rules.lines.maximum_characters = 18;
    rules.rules.lines.single_line_preferred = 16;
    let p = propose_for_format(
        editor.document().clone(),
        source.format(),
        &rules,
        &Operation::Reflow,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(
        p.rows()[0].after.as_deref(),
        Some(r"{\i1}One two three\Nfour five six{\i0}")
    );
    assert_eq!(p.rows()[1].after.as_deref(), Some("First second"));
    let edit = p.edit(editor.document(), None).unwrap();
    editor
        .apply_edit(1, edit, |document| {
            crate::subtitle_file::validate_document(document, &source)
        })
        .unwrap();
    assert_eq!(editor.document().cues()[0].metadata(), metadata.as_ref());
    assert!(
        source
            .serialize(editor.document())
            .unwrap()
            .contains("Comment:")
    );
    editor.undo(2).unwrap();
    assert_eq!(source.serialize(editor.document()).unwrap(), before);
    let p = propose_for_format(
        editor.document().clone(),
        source.format(),
        &rules,
        &Operation::JoinLines,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(p.rows()[0].cue_index, 1);
    assert_eq!(p.rows()[0].after.as_deref(), Some("First second"));
}

#[test]
fn ass_formatting_preserves_comment_prefixed_style_and_reset() {
    for prefix in [r"{note\b1}", r"{note\rDefault}"] {
        let text = format!("{prefix}Hello world");
        let start = prefix.len() as u32;
        assert!(
            format_ass_selection(&text, start, start + 5, Format::Bold, false).is_err(),
            "{text}"
        );
    }
}

#[test]
fn ass_formatting_restores_inherited_styles_and_toggles_only_its_exact_span() {
    let text = "😀 A<B>";
    let formatted = format_ass_selection(text, 3, 4, Format::Italic, false).unwrap();
    assert_eq!(formatted.text, "😀 {\\i1}A{\\i0}<B>");
    assert_eq!(
        format_ass_selection(
            &formatted.text,
            formatted.start,
            formatted.end,
            Format::Italic,
            false
        )
        .unwrap()
        .text,
        text
    );
    assert_eq!(
        format_ass_selection("Bold tail", 0, 4, Format::Bold, true)
            .unwrap()
            .text,
        "{\\b0}Bold{\\b1} tail"
    );
    for text in [r"{\rTitle}Hello", r"{\b700}Hello", r"{\k40}Hello"] {
        let start = text.find("Hello").unwrap() as u32;
        assert!(format_ass_selection(text, start, start + 5, Format::Bold, false).is_err());
    }
    assert!(format_ass_selection(r"A\N B", 1, 3, Format::Bold, false).is_err());
    assert!(format_ass_selection("😀", 1, 2, Format::Bold, false).is_err());
}

fn document(texts: &[&str]) -> Document {
    Document::new(
        texts
            .iter()
            .enumerate()
            .map(|(i, text)| {
                Cue::new(
                    CueId(i as u64 + 1),
                    Milliseconds::new(i as u64 * 2000).unwrap(),
                    Milliseconds::new(i as u64 * 2000 + 1500).unwrap(),
                    (*text).into(),
                )
                .unwrap()
            })
            .collect(),
    )
    .unwrap()
}
fn profile() -> Profile {
    Profile::builtins()
        .remove(0)
        .custom("test-text".into(), "Text test".into())
}
fn replace(query: &str, replacement: &str) -> Operation {
    Operation::Replace {
        query: query.into(),
        replacement: replacement.into(),
        case_sensitive: false,
    }
}
fn preview(texts: &[&str], op: Operation) -> Proposal {
    propose(document(texts), &profile(), &op, || Ok(())).unwrap()
}

#[test]
fn unicode_literal_search_preserves_original_tags_times_and_history() {
    let original = document(&[
        r"{\an8\c&HFF0000&}<i>ÉTÉ 😀 été</i>",
        "日本語 Σςσ",
        r"C:\new\here",
    ]);
    let proposal = propose(
        original.clone(),
        &profile(),
        &replace("été", "été!"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(proposal.matches(), 2);
    let row = &proposal.rows()[0];
    assert_eq!(
        row.after.as_deref(),
        Some(r"{\an8\c&HFF0000&}<i>été! 😀 été!</i>")
    );
    let mut e = Editor::new(original.clone());
    e.apply_edit(0, proposal.edit(e.document(), None).unwrap(), |_| Ok(()))
        .unwrap();
    assert_eq!(e.document().cues()[1], original.cues()[1]);
    assert_eq!(e.document().cues()[0].start(), original.cues()[0].start());
    e.undo(1).unwrap();
    assert_eq!(e.document(), &original);
    e.redo(2).unwrap();
    assert!(proposal.edit(e.document(), None).is_err());
    let greek = preview(&["Σςσ"], replace("σ", "x"));
    assert_eq!(greek.rows()[0].after.as_deref(), Some("xxx"));
    // Unicode simple folding is intentionally not normalization or ß -> ss.
    assert_eq!(
        preview(&["Straße e\u{301}"], replace("ss", "X")).matches(),
        0
    );
    let literal = preview(&["a.* a[0]"], replace(".*", "$1"));
    assert_eq!(literal.rows()[0].after.as_deref(), Some("a$1 a[0]"));
}

#[test]
fn matches_across_tags_escapes_drawings_and_malformed_markup_are_visible_but_skipped() {
    let p = preview(
        &[
            "<b>he</b>llo",
            r"{\r}he\Nllo",
            r"{\k10}hello",
            r"{\p1}hello",
            "<i>hello",
            r"{\future9}hello",
        ],
        replace("hello", "hi"),
    );
    assert_eq!(p.matches(), 5);
    assert_eq!(p.changed(), 0);
    assert!(p.rows().iter().all(|r| r.matches[0].skipped.is_some()));
    let p = preview(&[r"{\r}he\Nllo"], replace("he\nllo", "hi"));
    assert_eq!(p.matches(), 1);
    assert_eq!(p.changed(), 0);
    let p = preview(&[r"{X\b1}hello"], replace("X", ""));
    assert_eq!(p.changed(), 0);
    assert_eq!(
        p.rows()[0].matches[0].skipped,
        Some(SkipReason::MarkupChange)
    );
    let p = preview(&["<b>hello</b> hello"], replace("hello", "hi"));
    assert_eq!(p.rows()[0].after.as_deref(), Some("<b>hi</b> hi"));
}

#[test]
fn search_offsets_are_source_utf16_and_plain_srt_backslashes_stay_literal() {
    let p = preview(
        &["<i>😀 日本</i>", r"C:\new\here", r"{\r}A\hB"],
        Operation::Find {
            query: "日本".into(),
            case_sensitive: true,
        },
    );
    assert_eq!(
        (p.rows()[0].matches[0].start, p.rows()[0].matches[0].end),
        (6, 8)
    );
    assert_eq!(p.changed(), 0);
    assert_eq!(
        preview(&[r"C:\new\here"], replace(r"\new", "new")).rows()[0]
            .after
            .as_deref(),
        Some(r"C:new\here")
    );
    assert_eq!(
        preview(&[r"{\r}A\hB"], replace("A\u{a0}B", "X")).changed(),
        0
    );
}

#[test]
fn reflow_changes_only_whitespace_preserving_tag_bytes_and_profile_limits() {
    let mut profile = profile();
    profile.rules.lines.maximum_characters = 18;
    profile.rules.lines.single_line_preferred = 16;
    let doc = document(&[
        "<i>One two three four five six</i>",
        "First\nsecond",
        r"{\b1}One two three four five six",
        "- One\n- Two",
        r"{\pos(2,3)}First\nsecond",
        r"{\r}First\Nsecond",
    ]);
    let p = propose(doc, &profile, &Operation::Reflow, || Ok(())).unwrap();
    assert_eq!(
        p.rows()[0].after.as_deref(),
        Some("<i>One two three\nfour five six</i>")
    );
    assert_eq!(p.rows()[1].after.as_deref(), Some("First second"));
    assert_eq!(
        p.rows()[2].after.as_deref(),
        Some("{\\b1}One two three\nfour five six")
    );
    assert!(
        p.rows()[3..]
            .iter()
            .all(|r| r.after.is_none() && r.skipped.is_some())
    );
    let p = preview(&["<b>First</b>\n<i>second</i>"], Operation::JoinLines);
    assert_eq!(
        p.rows()[0].after.as_deref(),
        Some("<b>First</b> <i>second</i>")
    );
    let p = preview(&["<b>First\n</b> second"], Operation::JoinLines);
    assert_eq!(p.rows()[0].skipped, Some(SkipReason::FormattingBoundary));
}

#[test]
fn reflow_does_not_split_words_nonbreaking_spaces_unicode_or_dialogue() {
    let mut profile = profile();
    profile.rules.lines.maximum_characters = 8;
    profile.rules.lines.single_line_preferred = 8;
    let p = propose(
        document(&[
            "é😀 ab cd",
            "long\u{a0}word x",
            "a\n\nb",
            "\tIndented",
            "— Dialogue",
            " leading text",
        ]),
        &profile,
        &Operation::Reflow,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(p.rows()[0].after.as_deref(), Some("é😀\nab cd"));
    assert!(
        p.rows()[1..]
            .iter()
            .all(|r| r.after.is_none() && r.skipped.is_some())
    );
}

#[test]
fn formatting_toggles_plain_selected_source_and_refuses_ambiguous_boundaries() {
    let v = format_selection("😀 日本語", 3, 6, Format::Italic).unwrap();
    assert_eq!(v.text, "😀 <i>日本語</i>");
    assert_eq!((v.start, v.end), (6, 9));
    let back = format_selection(&v.text, v.start, v.end, Format::Italic).unwrap();
    assert_eq!(back.text, "😀 日本語");
    assert_eq!((back.start, back.end), (3, 6));
    assert!(format_selection("😀 日本語", 1, 4, Format::Bold).is_err());
    assert!(format_selection("<i>Hello</i>", 1, 7, Format::Bold).is_err());
    assert!(format_selection(r"{\b1}Hello", 5, 10, Format::Bold).is_err());
    assert!(format_selection(r"{\k5}Hello", 5, 10, Format::Italic).is_err());
    assert_eq!(
        format_selection(r"{\an8}Hello", 6, 11, Format::Bold)
            .unwrap()
            .text,
        r"{\an8}<b>Hello</b>"
    );
}

#[test]
fn cancelled_oversized_noop_and_expanding_requests_do_not_publish_partial_proposals() {
    let mut calls = 0;
    let result = propose(
        document(&["hello", "hello"]),
        &profile(),
        &replace("hello", "hi"),
        || {
            calls += 1;
            if calls > 4 {
                Err(Error::Cancelled)
            } else {
                Ok(())
            }
        },
    );
    assert!(matches!(result, Err(Error::Cancelled)));
    let large = "a".repeat(MAX_CUE_BYTES + 1);
    let p = preview(&[&large, "hello"], replace("hello", "hi"));
    assert!(p.rows()[0].skipped.is_some());
    assert_eq!(p.changed(), 1);
    assert!(
        preview(&["same"], replace("same", "same"))
            .edit(&document(&["same"]), None)
            .is_err()
    );
    for op in [
        replace("", "a"),
        replace("a", "<i>"),
        replace("a", "{\\b1}"),
        replace("a", "\r"),
    ] {
        assert!(propose(document(&["a"]), &profile(), &op, || Ok(())).is_err());
    }
    let input = "a".repeat(5000);
    assert!(
        propose(
            document(&[&input]),
            &profile(),
            &replace("a", &"b".repeat(MAX_INPUT_BYTES)),
            || Ok(())
        )
        .is_err()
    );
}

#[test]
fn malformed_markup_remains_searchable_and_long_words_are_explained() {
    assert!(format_selection(r"{<b>\b1</b>}", 4, 7, Format::Bold).is_err());
    let p = preview(
        &["<b>hello"],
        Operation::Find {
            query: "<b>".into(),
            case_sensitive: true,
        },
    );
    assert_eq!(p.matches(), 1);
    assert!(p.rows()[0].matches[0].skipped.is_some());
    let p = preview(&[&"x".repeat(100)], Operation::Reflow);
    assert_eq!(p.rows()[0].skipped, Some(SkipReason::WordBoundary));
    let p = preview(
        &[&"<".repeat(MAX_CUE_BYTES)],
        Operation::Find {
            query: "<".into(),
            case_sensitive: true,
        },
    );
    assert_eq!(p.matches(), MAX_CUE_BYTES);
}

#[test]
fn replace_all_skips_invalid_payloads_and_undo_restores_the_batch() {
    use subtitle_formats::Format;
    for (format, source) in [
        (
            Format::Srt,
            "1\n00:00:01,000 --> 00:00:02,000\nKeep\nX\nEnd\n\n2\n00:00:03,000 --> 00:00:04,000\nword X here\n",
        ),
        (
            Format::WebVtt,
            "WEBVTT\n\n00:01.000 --> 00:02.000\nKeep\nX\nEnd\n\n00:03.000 --> 00:04.000\nword X here\n",
        ),
    ] {
        let parsed = subtitle_formats::parse(source, Some(format)).unwrap();
        let original = parsed.document.clone();
        let mut editor = Editor::with_properties(parsed.document, parsed.source);
        let proposal = propose_for_format(
            original.clone(),
            format,
            &profile(),
            &replace("X", ""),
            || Ok(()),
        )
        .unwrap();
        assert_eq!(proposal.changed(), 1, "{format:?}");
        let payload = if format == Format::Srt {
            InvalidPayload::Srt
        } else {
            InvalidPayload::WebVtt
        };
        assert_eq!(
            proposal.rows()[0].skipped,
            Some(SkipReason::Payload(payload))
        );
        assert_eq!(
            proposal.rows()[0].matches[0].skipped,
            proposal.rows()[0].skipped
        );
        assert!(proposal.edit(&original, Some((0, 0))).is_err());
        let edit = proposal.edit(&original, None).unwrap();
        editor
            .apply_edit_with_properties(0, edit, crate::subtitle_file::validate_document)
            .unwrap();
        assert_eq!(editor.document().cues()[0], original.cues()[0]);
        assert_eq!(editor.document().cues()[1].text(), "word  here");
        assert!(editor.undo(1).unwrap());
        assert_eq!(editor.document(), &original);
        assert!(!editor.can_undo());
    }
}

#[test]
fn replacing_one_match_rechecks_its_own_payload() {
    for format in [
        subtitle_formats::Format::Srt,
        subtitle_formats::Format::WebVtt,
    ] {
        let original = document(&["X\nKeep X here"]);
        let proposal = propose_for_format(
            original.clone(),
            format,
            &profile(),
            &replace("X", ""),
            || Ok(()),
        )
        .unwrap();
        assert!(proposal.edit(&original, Some((0, 0))).is_err());
        assert!(proposal.edit(&original, Some((0, 1))).is_ok());
    }
}
