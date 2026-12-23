use super::*;
use subtitle_core::{CueId, Milliseconds};
fn cue(i: u64, s: u64, e: u64, text: &str) -> Cue {
    Cue::new(
        CueId(i),
        Milliseconds::new(s).unwrap(),
        Milliseconds::new(e).unwrap(),
        text.into(),
    )
    .unwrap()
}
fn run(a: &[Cue], b: &[Cue], o: Options) -> Comparison {
    compare(a, Format::Srt, b, Format::Srt, o, || Ok(())).unwrap()
}
fn kinds(c: &Comparison) -> Vec<Kind> {
    c.changes.iter().map(|c| c.kind).collect()
}
#[test]
fn classifications_tolerances_options_and_symmetry() {
    let a = vec![cue(1, 1000, 4000, "one two three")];
    assert_eq!(kinds(&run(&a, &a, Options::default())), [Kind::Unchanged]);
    assert_eq!(
        kinds(&run(
            &a,
            &[cue(1, 1000, 4000, "one new three")],
            Options::default()
        )),
        [Kind::Text]
    );
    assert_eq!(
        kinds(&run(
            &a,
            &[cue(1, 1001, 4001, "one two three")],
            Options::default()
        )),
        [Kind::Unchanged]
    );
    assert_eq!(
        kinds(&run(
            &a,
            &[cue(1, 1002, 4002, "one two three")],
            Options::default()
        )),
        [Kind::Timing]
    );
    assert_eq!(
        kinds(&run(
            &a,
            &[cue(1, 1002, 4002, "one new three")],
            Options::default()
        )),
        [Kind::TextAndTiming]
    );
    for b in [
        vec![cue(1, 1000, 2500, "one"), cue(2, 2500, 4000, "two three")],
        vec![
            cue(1, 1000, 2000, "one"),
            cue(2, 2000, 3000, "two"),
            cue(3, 3000, 4000, "three"),
        ],
    ] {
        assert_eq!(kinds(&run(&a, &b, Options::default())), [Kind::Split]);
        assert_eq!(kinds(&run(&b, &a, Options::default())), [Kind::Merged]);
    }
    assert_eq!(kinds(&run(&a, &[], Options::default())), [Kind::Removed]);
    assert_eq!(kinds(&run(&[], &a, Options::default())), [Kind::Added]);
    let b = vec![cue(1, 1000, 4000, "one\ntwo three")];
    assert_eq!(kinds(&run(&a, &b, Options::default())), [Kind::Text]);
    assert_eq!(
        kinds(&run(
            &a,
            &b,
            Options {
                ignore_line_breaks: true,
                ..Options::default()
            }
        )),
        [Kind::Unchanged]
    );
    let b = vec![cue(1, 1000, 4000, "<i>one two three</i>")];
    assert_eq!(kinds(&run(&a, &b, Options::default())), [Kind::Text]);
    assert_eq!(
        kinds(&run(
            &a,
            &b,
            Options {
                ignore_tags: true,
                ..Options::default()
            }
        )),
        [Kind::Unchanged]
    );
    let different = vec![cue(1, 90000, 92000, "unrelated")];
    let c = run(&a, &different, Options::default());
    assert!(kinds(&c).contains(&Kind::Removed));
    assert!(kinds(&c).contains(&Kind::Added));
    assert_eq!(c.statistics.total_percent, 100.0);
    assert_eq!(c.statistics.added_cues, 1);
    assert_eq!(
        run(&[], &a, Options::default()).statistics.total_percent,
        0.0
    );
}
fn compare_line(original: (&str, Format), revised: (&str, Format), options: Options) -> Kind {
    let result = compare(
        &[cue(1, 0, 2000, original.0)],
        original.1,
        &[cue(1, 0, 2000, revised.0)],
        revised.1,
        options,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(result.changes.len(), 1);
    result.changes[0].kind
}

#[test]
fn ass_and_ssa_breaks_respect_both_comparison_options() {
    for format in [Format::Ass, Format::Ssa] {
        for native in [r"First\Nsecond", r"First\nsecond"] {
            for revised in ["First second", "First\nsecond"] {
                for (ignore_tags, ignore_line_breaks) in
                    [(false, false), (true, false), (false, true), (true, true)]
                {
                    let options = Options {
                        ignore_tags,
                        ignore_line_breaks,
                        ..Options::default()
                    };
                    let expected = if ignore_line_breaks || (ignore_tags && revised.contains('\n'))
                    {
                        Kind::Unchanged
                    } else {
                        Kind::Text
                    };
                    assert_eq!(
                        compare_line((native, format), (revised, format), options),
                        expected,
                        "{format:?} {native:?} {revised:?} tags={ignore_tags} breaks={ignore_line_breaks}"
                    );
                }
            }
        }
    }
}

#[test]
fn ignoring_native_breaks_preserves_raw_syntax_and_literal_backslashes() {
    let options = Options {
        ignore_line_breaks: true,
        ..Options::default()
    };
    for format in [Format::Ass, Format::Ssa] {
        for (original, revised, expected) in [
            (r"{\i1}First\Nsecond", "First second", Kind::Text),
            (
                r"{note\Nhere}First\Nsecond",
                "{note here}First second",
                Kind::Text,
            ),
            (
                r"{note\Nhere}First\Nsecond",
                r"{note\Nhere}First second",
                Kind::Unchanged,
            ),
            (r"\{First\Nsecond\}", r"\{First second\}", Kind::Unchanged),
            (r"First\hsecond", "First second", Kind::Text),
        ] {
            assert_eq!(
                compare_line((original, format), (revised, format), options.clone()),
                expected
            );
        }
    }
    for literal in [Format::Srt, Format::WebVtt] {
        let native = (r"First\Nsecond", Format::Ass);
        let physical = ("First\nsecond", literal);
        for (a, b) in [(native, physical), (physical, native)] {
            assert_eq!(compare_line(a, b, options.clone()), Kind::Unchanged);
        }
        assert_eq!(
            compare_line((r"First\Nsecond", literal), physical, options.clone()),
            Kind::Text
        );
        assert_eq!(
            compare_line((r"First\Nsecond", literal), native, options.clone()),
            Kind::Text
        );
    }
}

#[test]
fn native_breaks_can_anchor_a_shift_across_formats() {
    let original = [
        cue(1, 0, 2000, r"First\Nline"),
        cue(2, 4000, 6000, r"Next\nline"),
    ];
    let revised = [
        cue(1, 30000, 32000, "First\nline"),
        cue(2, 34000, 36000, "Next\nline"),
    ];
    let options = Options {
        ignore_line_breaks: true,
        ..Options::default()
    };
    let result = compare(
        &original,
        Format::Ass,
        &revised,
        Format::Srt,
        options,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(kinds(&result), [Kind::Timing, Kind::Timing]);
}

#[test]
fn ordering_metadata_content_keys_and_word_script() {
    let a = vec![cue(1, 1000, 4000, "A"), cue(2, 1500, 3500, "B")];
    let b = vec![a[1].clone(), a[0].clone()];
    assert_eq!(
        kinds(&run(&a, &b, Options::default())),
        [Kind::Unchanged, Kind::Unchanged]
    );
    let c = run(&a, &b, Options::default());
    assert_eq!(c, run(&a, &b, Options::default()));
    let base = cue(1, 1000, 4000, "A").with_metadata(
        subtitle_core::CueMetadata::new(vec![("Style".into(), "Default".into())]).unwrap(),
    );
    let changed = base
        .clone()
        .with_metadata(base.metadata().unwrap().with_style("Title".into()).unwrap());
    assert_eq!(
        kinds(&run(&[base], &[changed], Options::default())),
        [Kind::Style]
    );
    let parts = word_diff("Hello old <i>world</i>\n!", "Hello new <i>world</i>\n!");
    assert_eq!(
        parts,
        vec![
            TokenChange {
                kind: TokenKind::Equal,
                text: "Hello ".into()
            },
            TokenChange {
                kind: TokenKind::Removed,
                text: "old".into()
            },
            TokenChange {
                kind: TokenKind::Added,
                text: "new".into()
            },
            TokenChange {
                kind: TokenKind::Equal,
                text: " <i>world</i>\n!".into()
            }
        ]
    );
    for (a, b) in [
        ("", "abc"),
        ("abc", ""),
        ("<i>a</i>", "{\\an8}b"),
        ("a b c", "a c"),
        ("x", "y"),
    ] {
        let parts = word_diff(a, b);
        assert_eq!(
            parts
                .iter()
                .filter(|p| p.kind != TokenKind::Added)
                .map(|p| p.text.as_str())
                .collect::<String>(),
            a
        );
        assert_eq!(
            parts
                .iter()
                .filter(|p| p.kind != TokenKind::Removed)
                .map(|p| p.text.as_str())
                .collect::<String>(),
            b
        );
    }
}
#[test]
fn report_escapes_text_names_and_extensions_are_explicit() {
    let a = vec![cue(1, 0, 1000, "<script>&{\\fnArial}")];
    let c = run(&[], &a, Options::default());
    let report = html(
        &c,
        &ReportOptions {
            original_format: subtitle_formats::Format::Srt,
            revised_format: subtitle_formats::Format::Srt,
            original_name: "<original>",
            revised_name: "&revised",
            date: "today",
            include_unchanged: false,
        },
        &ExtraSections::default(),
    );
    assert!(!report.contains("<script>"));
    assert!(report.contains("&lt;script&gt;&amp;{\\fnArial}"));
    assert!(report.contains("&lt;original&gt;"));
    assert!(report.contains(&format!("id=\"change-{}\"", c.changes[0].key)));
    assert_eq!(
        report,
        html(
            &c,
            &ReportOptions {
                original_format: subtitle_formats::Format::Srt,
                revised_format: subtitle_formats::Format::Srt,
                original_name: "<original>",
                revised_name: "&revised",
                date: "today",
                include_unchanged: false
            },
            &ExtraSections::default()
        )
    );
}
#[test]
fn ten_thousand_five_percent_budget_and_cancellation() {
    let a: Vec<_> = (0..10000)
        .map(|i| cue(i + 1, i * 3000, i * 3000 + 2000, &format!("Unique cue {i}")))
        .collect();
    let b: Vec<_> = a
        .iter()
        .enumerate()
        .map(|(i, c)| {
            if i % 20 == 0 {
                cue(
                    c.id().0,
                    c.start().get() + 100,
                    c.end().get() + 100,
                    &format!("Changed cue {i}"),
                )
            } else {
                c.clone()
            }
        })
        .collect();
    let start = std::time::Instant::now();
    let c = run(&a, &b, Options::default());
    let elapsed = start.elapsed();
    eprintln!("10k / 5% comparison: {elapsed:?}; budget 2 seconds");
    assert_eq!(c.statistics.changes, 500);
    assert_eq!(c.statistics.total_percent, 5.0);
    assert!(elapsed < std::time::Duration::from_secs(2));
    assert!(
        compare(
            &a,
            Format::Srt,
            &b,
            Format::Srt,
            Options::default(),
            || Err("cancelled".into())
        )
        .is_err()
    );
}

#[test]
fn global_retimes_and_interrupted_blocks() {
    for (count, spacing) in [(10000, 1000), (3000, 300)] {
        let side = |delta| {
            (0..count)
                .map(|i| {
                    cue(
                        i + 1,
                        i * spacing + delta,
                        i * spacing + spacing / 2 + delta,
                        &format!("Cue {i}"),
                    )
                })
                .collect::<Vec<_>>()
        };
        let (a, b) = (side(0), side(400));
        let start = std::time::Instant::now();
        let comparison = run(&a, &b, Options::default());
        let elapsed = start.elapsed();
        eprintln!("{count} cues at {spacing} ms, +400 ms: {elapsed:?}");
        assert!(elapsed < std::time::Duration::from_secs(2));
        assert_eq!(comparison.blocks.len(), 1);
        assert_eq!(comparison.blocks[0].end, count as u32);
    }
    let a: Vec<_> = (0..9)
        .map(|i| cue(i + 1, i * 2000, i * 2000 + 1000, &format!("line {i}")))
        .collect();
    let mut b = a
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let shift = if i >= 6 { 600 } else { 400 };
            cue(
                c.id().0,
                c.start().get() + shift,
                c.end().get() + shift,
                c.text(),
            )
        })
        .collect::<Vec<_>>();
    assert_eq!(run(&a, &b, Options::default()).blocks.len(), 2);
    b[3] = cue(4, 6400, 7400, "edited line 3");
    b.insert(4, cue(10, 7500, 7900, "Inserted"));
    for (x, y) in [(&a, &b), (&b, &a)] {
        let c = run(x, y, Options::default());
        assert_eq!(
            c.blocks.iter().map(|b| b.end - b.first).collect::<Vec<_>>(),
            [3, 3]
        );
        assert_eq!(c, run(x, y, Options::default()));
        assert!(kinds(&c).contains(&Kind::TextAndTiming));
    }
}

// Test cue IDs identify the intended correspondence even when every word is
// identical. Production alignment must recover it from times and text alone.
fn assert_alignment(original: &[Cue], revised: &[Cue], expected_blocks: &[(u32, i64)]) {
    use std::collections::{HashMap, HashSet};
    let index = |side: &[Cue]| side.iter().map(|c| c.id().0).collect::<HashSet<_>>();
    for (a, b, sign) in [(original, revised, 1), (revised, original, -1)] {
        let result = run(a, b, Options::default());
        assert_eq!(result, run(a, b, Options::default()));
        let a_ids = index(a);
        let b_ids = index(b);
        let mut seen = HashMap::new();
        for c in &result.changes {
            let (id, expected) = match (c.original.as_slice(), c.revised.as_slice()) {
                ([x], [y]) => {
                    assert_eq!(x.cue_id, y.cue_id, "mispaired cue at {}", x.start_ms);
                    let retimed = (x.start_ms, x.end_ms) != (y.start_ms, y.end_ms);
                    (
                        x.cue_id,
                        match (x.text != y.text, retimed) {
                            (true, true) => Kind::TextAndTiming,
                            (false, true) => Kind::Timing,
                            (true, false) => Kind::Text,
                            (false, false) => Kind::Unchanged,
                        },
                    )
                }
                ([x], []) => {
                    assert!(!b_ids.contains(&x.cue_id), "unexpected removal {x:?}");
                    (x.cue_id, Kind::Removed)
                }
                ([], [y]) => {
                    assert!(!a_ids.contains(&y.cue_id));
                    (y.cue_id, Kind::Added)
                }
                _ => panic!("unexpected group {:?}", c.kind),
            };
            assert_eq!(c.kind, expected);
            assert!(seen.insert(id, expected).is_none());
        }
        assert_eq!(seen.len(), a_ids.union(&b_ids).count());
        assert_eq!(
            result
                .blocks
                .iter()
                .map(|b| (b.end - b.first, b.delta_ms))
                .collect::<Vec<_>>(),
            expected_blocks
                .iter()
                .map(|&(len, d)| (len, d * sign))
                .collect::<Vec<_>>()
        );
    }
}
fn shifted(c: &Cue, delta: u64) -> Cue {
    cue(
        c.id().0,
        c.start().get() + delta,
        c.end().get() + delta,
        c.text(),
    )
}
#[test]
fn split_and_merge_on_aligned_and_shifted_clocks() {
    let first = cue(1, 0, 2000, "Opening");
    let bridge = cue(2, 4000, 6000, "Bridge");
    let last = cue(5, 14000, 16000, "Closing");
    let single = [
        first.clone(),
        bridge.clone(),
        cue(3, 8000, 12000, "first second"),
        last.clone(),
    ];
    let parts = [
        first,
        bridge,
        cue(3, 8000, 10000, "first"),
        cue(4, 10000, 12000, "second"),
        last,
    ];
    for (a, b, edit) in [
        (&single[..], &parts[..], Kind::Split),
        (&parts[..], &single[..], Kind::Merged),
    ] {
        for (offset, anchor) in [(0, Kind::Unchanged), (30000, Kind::Timing)] {
            let revised: Vec<_> = b.iter().map(|c| shifted(c, offset)).collect();
            assert_eq!(
                kinds(&run(a, &revised, Options::default())),
                [anchor, anchor, edit, anchor]
            );
        }
    }
}

#[test]
fn splits_and_merges_on_both_sides_of_one_offset_transition() {
    // No anchors between the four edits: the same gap has both offset hypotheses.
    let mut original = Vec::new();
    let mut revised = Vec::new();
    let mut group = |start, offset, before: &[&str], after: &[&str]| {
        let append = |side: &mut Vec<Cue>, start, texts: &[&str]| {
            let duration = 4000 / texts.len() as u64;
            for (i, text) in texts.iter().enumerate() {
                let t = start + i as u64 * duration;
                side.push(cue(side.len() as u64 + 1, t, t + duration, text));
            }
        };
        append(&mut original, start, before);
        append(&mut revised, start + offset, after);
    };
    group(0, 30000, &["opening"], &["opening"]);
    group(5000, 30000, &["bridge"], &["bridge"]);
    group(10000, 30000, &["first second"], &["first", "second"]);
    group(15000, 30000, &["third", "fourth"], &["third fourth"]);
    group(20000, 120000, &["fifth sixth"], &["fifth", "sixth"]);
    group(25000, 120000, &["seventh", "eighth"], &["seventh eighth"]);
    group(30000, 120000, &["closing"], &["closing"]);
    group(35000, 120000, &["credits"], &["credits"]);
    use Kind::{Merged, Split, Timing};
    assert_eq!(
        kinds(&run(&original, &revised, Options::default())),
        [Timing, Timing, Split, Merged, Split, Merged, Timing, Timing]
    );
    assert_eq!(
        kinds(&run(&revised, &original, Options::default())),
        [Timing, Timing, Merged, Split, Merged, Split, Timing, Timing]
    );
}

#[test]
fn proximity_and_raw_coverage_do_not_justify_a_shifted_group() {
    let original = [
        cue(1, 0, 2000, "Opening"),
        cue(2, 4000, 6000, "Bridge"),
        cue(3, 12000, 16000, "first second"),
        cue(4, 18000, 20000, "Closing"),
        cue(5, 22000, 24000, "Credits"),
    ];
    // Raw coverage is 100%. At the established +3 s offset it is only 25%,
    // and the incoming +30 s offset places the single entirely beyond the parts.
    let revised = [
        shifted(&original[0], 3000),
        shifted(&original[1], 3000),
        cue(3, 12000, 14000, "first"),
        cue(6, 14000, 16000, "second"),
        shifted(&original[3], 30000),
        shifted(&original[4], 30000),
    ];
    for (a, b) in [(&original[..], &revised[..]), (&revised[..], &original[..])] {
        let changes = kinds(&run(a, b, Options::default()));
        assert!(
            !changes.contains(&Kind::Split) && !changes.contains(&Kind::Merged),
            "{changes:?}"
        );
    }
}

#[test]
fn split_cannot_borrow_a_higher_overlap_from_an_offset_without_coverage() {
    let original = [
        cue(1, 0, 2000, "Opening"),
        cue(2, 4000, 6000, "Bridge"),
        cue(3, 20000, 30000, "one two three four"),
        cue(4, 32000, 34000, "Closing"),
        cue(5, 36000, 38000, "Credits"),
    ];
    let revised = [
        shifted(&original[0], 28000),
        shifted(&original[1], 28000),
        cue(6, 44000, 45000, "one two"),
        cue(3, 58000, 64000, "three four"),
        shifted(&original[3], 38000),
        shifted(&original[4], 38000),
    ];
    // At +28 s the single lies in the gap between the parts: IoU 1/2, coverage 0.
    // At +38 s it covers the last part: IoU 1/4, coverage 60%. Only this score
    // competes, and the one-to-one match with the last part wins after the group penalty.
    use Kind::{Added, Removed, TextAndTiming, Timing};
    assert_eq!(
        kinds(&run(&original, &revised, Options::default())),
        [Timing, Timing, Added, TextAndTiming, Timing, Timing]
    );
    assert_eq!(
        kinds(&run(&revised, &original, Options::default())),
        [Timing, Timing, Removed, TextAndTiming, Timing, Timing]
    );
}

#[test]
fn repeated_lines_keep_the_confirmed_offset_through_insertions_and_deletions() {
    let chorus = [
        "Where are you going?",
        "♪ La la la ♪",
        "♪ La la la ♪",
        "♪ La la la ♪",
        "♪ La la la ♪",
        "I told you already.",
        "Yes.",
        "Yes.",
        "Fine, go.",
    ];
    let lines = |texts: &[&str]| {
        texts
            .iter()
            .enumerate()
            .map(|(i, t)| cue(i as u64 + 1, i as u64 * 2000, i as u64 * 2000 + 1500, t))
            .collect::<Vec<_>>()
    };
    let original = lines(&chorus);
    for delta in [300, 5000] {
        for deleted in 0..original.len() {
            let mut revised = original
                .iter()
                .map(|c| shifted(c, delta))
                .collect::<Vec<_>>();
            revised.remove(deleted);
            let blocks = [deleted, original.len() - deleted - 1]
                .into_iter()
                .filter(|&len| len >= 3)
                .map(|len| (len as u32, delta as i64))
                .collect::<Vec<_>>();
            assert_alignment(&original, &revised, &blocks);
        }
    }
    let original = lines(&["Yes."; 40]);
    let mut revised = original.iter().map(|c| shifted(c, 300)).collect::<Vec<_>>();
    revised.remove(20);
    assert_alignment(&original, &revised, &[(20, 300), (19, 300)]);
    let original = (0..10)
        .map(|i| cue(i + 1, i * 2000, i * 2000 + 1500, "Yes."))
        .collect::<Vec<_>>();
    let mut revised = original.iter().map(|c| shifted(c, 300)).collect::<Vec<_>>();
    revised.insert(5, cue(11, 9700, 11200, "Yes."));
    assert_alignment(&original, &revised, &[(5, 300), (5, 300)]);
}

#[test]
fn ad_breaks_empty_gaps_and_trimmed_scenes() {
    let original = (0..24)
        .map(|i| {
            cue(
                i + 1,
                i * 2000,
                i * 2000 + 1500,
                &format!("Dialogue line {i}"),
            )
        })
        .collect::<Vec<_>>();
    for delta in [5000, 30000, 120000] {
        let revised = original
            .iter()
            .enumerate()
            .map(|(i, c)| shifted(c, if i >= 12 { delta } else { 0 }))
            .collect::<Vec<_>>();
        // In reverse these are removals of empty advertising gaps.
        assert_alignment(&original, &revised, &[(12, delta as i64)]);
        if delta == 5000 {
            let mut with_ad = revised.clone();
            with_ad.insert(12, cue(25, 26000, 27000, "[Advertisement]"));
            assert_alignment(&original, &with_ad, &[(12, 5000)]);
            let mut cut = revised;
            cut.remove(12);
            cut.insert(12, cue(25, 27000, 27800, "[Ad break]"));
            assert_alignment(&original, &cut, &[(11, 5000)]);
        }
    }
    let mut shifted_file = original
        .iter()
        .map(|c| shifted(c, 5000))
        .collect::<Vec<_>>();
    shifted_file.remove(6);
    shifted_file.insert(13, cue(25, 32000, 32800, "[Advertisement]"));
    assert_alignment(
        &original,
        &shifted_file,
        &[(6, 5000), (7, 5000), (10, 5000)],
    );

    let mut revised = original.clone();
    for (i, c) in revised.iter_mut().enumerate().skip(8) {
        *c = shifted(c, if i < 16 { 5000 } else { 12000 });
        if i == 11 || i == 19 {
            *c = cue(
                c.id().0,
                c.start().get(),
                c.end().get(),
                &format!("Edited dialogue line {i}"),
            );
        }
    }
    assert_alignment(
        &original,
        &revised,
        &[(3, 5000), (4, 5000), (3, 12000), (4, 12000)],
    );
    let trimmed = original
        .iter()
        .enumerate()
        .filter(|(i, _)| !(8..13).contains(i))
        .map(|(i, c)| {
            let shift = if i >= 13 { 10000 } else { 0 };
            cue(
                c.id().0,
                c.start().get() - shift,
                c.end().get() - shift,
                c.text(),
            )
        })
        .collect::<Vec<_>>();
    assert_alignment(&original, &trimmed, &[(11, -10000)]);
}
#[test]
fn long_shift_edges_pair_edits_and_keep_only_the_actual_cuts() {
    let original = (0..60)
        .map(|i| cue(i + 1, i * 2000, i * 2000 + 1500, &format!("Scene line {i}")))
        .collect::<Vec<_>>();
    for delta in [5000, 30000, 120000] {
        let shifted_section = original
            .iter()
            .enumerate()
            .map(|(i, c)| shifted(c, if i >= 30 { delta } else { 0 }))
            .collect::<Vec<_>>();
        for (edits, cut, lengths) in [
            (&[30][..], None, &[29][..]),
            (&[30, 31], None, &[28]),
            (&[], Some(30), &[29]),
            (&[], Some(31), &[28]),
            (&[59], None, &[29]),
            (&[30, 44, 59], None, &[13, 14]),
            (&[29], None, &[30]),
        ] {
            let mut revised = shifted_section.clone();
            for &i in edits {
                let c: &Cue = &revised[i];
                revised[i] = cue(
                    c.id().0,
                    c.start().get(),
                    c.end().get(),
                    &format!("Revised scene line {i}"),
                );
            }
            if let Some(i) = cut {
                revised.remove(i);
            }
            let blocks = lengths
                .iter()
                .map(|&n| (n, delta as i64))
                .collect::<Vec<_>>();
            assert_alignment(&original, &revised, &blocks);
        }
    }
}
#[test]
fn a_shift_transition_uses_both_offsets_and_reacquires_repeated_lines() {
    let original = (0..20)
        .map(|i| {
            let text = if (11..15).contains(&i) {
                "Yes.".to_owned()
            } else {
                format!("Scene line {i}")
            };
            cue(i + 1, i * 2000, i * 2000 + 1500, &text)
        })
        .collect::<Vec<_>>();
    let mut revised = original
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let c = shifted(c, if i < 9 { 30000 } else { 120000 });
            if i == 8 || i == 9 {
                cue(
                    c.id().0,
                    c.start().get(),
                    c.end().get(),
                    &format!("Revised scene line {i}"),
                )
            } else {
                c
            }
        })
        .collect::<Vec<_>>();
    revised.remove(11);
    assert_alignment(&original, &revised, &[(8, 30000), (8, 120000)]);
}
#[test]
fn ten_thousand_cues_with_mid_file_ad_break() {
    let original = (0..10000)
        .map(|i| cue(i + 1, i * 1000, i * 1000 + 800, &format!("Dialogue {i}")))
        .collect::<Vec<_>>();
    let revised = original
        .iter()
        .enumerate()
        .map(|(i, c)| shifted(c, if i >= 5000 { 5000 } else { 0 }))
        .collect::<Vec<_>>();
    for (a, b, delta) in [(&original, &revised, 5000), (&revised, &original, -5000)] {
        let start = std::time::Instant::now();
        let c = run(a, b, Options::default());
        let elapsed = start.elapsed();
        eprintln!("10k mid-file {delta:+} ms: {elapsed:?}");
        assert!(elapsed < std::time::Duration::from_secs(2));
        assert_eq!(c.blocks.len(), 1);
        assert_eq!(
            (c.blocks[0].first, c.blocks[0].end, c.blocks[0].delta_ms),
            (5000, 10000, delta)
        );
        assert!(c.changes[..5000].iter().all(|c| c.kind == Kind::Unchanged));
        assert!(c.changes[5000..].iter().all(|c| c.kind == Kind::Timing));
    }
}
#[test]
fn overview_counts_once_per_cue_at_the_displayed_start() {
    let a = [cue(1, 500, 2500, "One"), cue(2, 40_000, 41_000, "Gone")];
    let b = [cue(1, 10_500, 12_500, "One more")];
    let mut c = run(&a, &b, Options::default());
    assert_eq!(c.changes[0].kind, Kind::TextAndTiming);
    c.changes[0].style_changed = true;
    let graph = overview(&c.changes);
    assert_eq!(graph.buckets[1].kinds, [0, 0, 0, 1, 0, 0]);
    assert_eq!(graph.buckets[4].kinds, [0, 1, 0, 0, 0, 0]);
}
#[test]
fn report_counts_cue_duration_bands_and_omits_empty_controls() {
    let opts = ReportOptions {
        original_name: "A",
        revised_name: "B",
        original_format: Format::Srt,
        revised_format: Format::Srt,
        date: "fixture",
        include_unchanged: false,
    };
    let draw = |a: &[Cue], b: &[Cue]| {
        html(
            &run(a, b, Options::default()),
            &opts,
            &ExtraSections::default(),
        )
    };
    let empty = draw(&[], &[]);
    assert!(empty.contains("No cue changes"));
    assert!(!empty.contains("<svg") && !empty.contains("<nav"));
    let page = draw(
        &[cue(1, 0, 1000, "one")],
        &[cue(1, 0, 1000, "one <script>")],
    );
    assert!(!page.contains("class=\"delta\""));
    assert!(page.contains("one &lt;script&gt;</title>"));
    assert!(!page.contains("+0 / −0") && !page.contains("of 0 threads"));
    assert!(!page.contains("id=\"f-added\"") && !page.contains("<span>Not rated</span>"));

    // The first two cues overlap. Each band uses the full 1500 ms cue duration.
    let a = [
        cue(1, 0, 1500, "one"),
        cue(2, 100, 1600, "123456"),
        cue(3, 2000, 3500, &"x".repeat(33)),
        cue(4, 4000, 5500, &"y".repeat(40)),
        cue(5, 6000, 6400, "z"),
    ];
    let mut b = a.clone();
    b[0] = cue(1, 0, 1500, "a perfect sentence");
    b[3] = cue(4, 4000, 5500, "b perfect sentence");
    let page = draw(&a, &b);
    assert!(page.contains("Cues per band, by cue duration."));
    assert!(page.contains("outer reading-speed bands (by cue duration)</dt><dd>-2</dd>"));
    for (name, original, revised) in [
        ("TOO SLOW", 1, 0),
        ("Slow, acceptable", 1, 1),
        ("Fast, acceptable", 1, 1),
        ("TOO FAST", 1, 0),
        ("Perfect", 0, 2),
        ("Not rated", 1, 1),
    ] {
        let (_, band) = page
            .split_once(&format!("<div class=\"band\"><span>{name}</span>"))
            .unwrap();
        let (band, _) = band.split_once("</div>").unwrap();
        assert!(band.starts_with(&format!("<span class=\"bar-l\">{original}<")));
        assert!(band.ends_with(&format!("</i>{revised}</span>")));
    }
    assert!(page.contains("TOO SLOW → Perfect") && page.contains("TOO FAST → Perfect"));
    let shifted = draw(
        &[cue(1, 0, 1500, "same words")],
        &[cue(1, 100, 1600, "same words")],
    );
    assert!(
        !shifted.contains("class=\"metrics\">was ")
            && !shifted.contains("<span class=\"band-change\">")
    );
}

#[test]
fn unspaced_script_edits_pair_split_merge_and_highlight() {
    for (left, right, old, new, tail) in [
        ("今日は", "晴れです", "晴", "雨", "れです"),
        ("วันนี้", "ร้อนมาก", "ร้", "ช้", "อนมาก"),
    ] {
        let original = format!("{left}{right}");
        let revised = format!("{left}{new}{tail}");
        let a = [cue(1, 1000, 4000, &original)];
        let changed = [cue(1, 3500, 6500, &revised)];
        assert_eq!(
            kinds(&run(&a, &changed, Options::default())),
            [Kind::TextAndTiming]
        );
        let parts = [cue(1, 1000, 2500, left), cue(2, 2500, 4000, right)];
        assert_eq!(kinds(&run(&a, &parts, Options::default())), [Kind::Split]);
        assert_eq!(kinds(&run(&parts, &a, Options::default())), [Kind::Merged]);
        let diff = word_diff(&original, &revised);
        assert_eq!(
            diff.iter()
                .map(|t| (t.kind, t.text.as_str()))
                .collect::<Vec<_>>(),
            [
                (TokenKind::Equal, left),
                (TokenKind::Removed, old),
                (TokenKind::Added, new),
                (TokenKind::Equal, tail)
            ]
        );
    }
}

#[test]
fn reading_tokens_keep_spaced_scripts_and_marks_intact() {
    for text in ["Hello, italic-word!", "안녕, 세계", "cafe\u{301} déjà"] {
        assert_eq!(
            words::reading_tokens(text).collect::<Vec<_>>(),
            text.split_whitespace().collect::<Vec<_>>()
        );
    }
    assert_eq!(
        words::reading_tokens("abc漢かカคำກັកាကာ").collect::<Vec<_>>(),
        ["abc", "漢", "か", "カ", "ค", "ำ", "ກັ", "កា", "ကာ"]
    );
}

fn styled(cue: Cue, style: &str, actor: &str) -> Cue {
    cue.with_metadata(
        subtitle_core::CueMetadata::new(vec![
            ("Style".into(), style.into()),
            ("Name".into(), actor.into()),
        ])
        .unwrap(),
    )
}

#[test]
fn comparison_checks_style_and_actor_on_every_split_or_merge_part() {
    let one = [styled(cue(1, 0, 3000, "one two three"), "Default", "Alice")];
    for texts in [vec!["one", "two three"], vec!["one", "two", "three"]] {
        for (style, actor) in [("Title", "Alice"), ("Default", "Bob")] {
            let step = 3000 / texts.len() as u64;
            let parts: Vec<_> = texts
                .iter()
                .enumerate()
                .map(|(i, text)| {
                    let (style, actor) = if i + 1 == texts.len() {
                        (style, actor)
                    } else {
                        ("Default", "Alice")
                    };
                    styled(
                        cue(i as u64 + 1, i as u64 * step, (i as u64 + 1) * step, text),
                        style,
                        actor,
                    )
                })
                .collect();
            for (a, b, kind) in [
                (one.as_slice(), parts.as_slice(), Kind::Split),
                (parts.as_slice(), one.as_slice(), Kind::Merged),
            ] {
                let result = compare(
                    a,
                    Format::Ass,
                    b,
                    Format::Ass,
                    Options::default(),
                    || Ok(()),
                )
                .unwrap();
                assert_eq!(kinds(&result), [kind]);
                assert!(result.changes[0].style_changed);
                assert_eq!(result.statistics.style_cues, 1);
                let report = html(
                    &result,
                    &ReportOptions {
                        original_format: Format::Ass,
                        revised_format: Format::Ass,
                        original_name: "a",
                        revised_name: "b",
                        date: "",
                        include_unchanged: false,
                    },
                    &ExtraSections::default(),
                );
                assert!(report.contains(&format!("{style} {actor}</small>")));
            }
        }
    }
}

#[test]
fn comparison_ignores_only_leading_style_padding() {
    let a = [styled(cue(1, 0, 1000, "Hello"), "Title", "Actor")];
    for (name, kind, displayed) in [
        (" \tTitle", Kind::Unchanged, "Title"),
        ("Title ", Kind::Style, "Title "),
        ("Default", Kind::Style, "Default"),
    ] {
        let b = [styled(cue(1, 0, 1000, "Hello"), name, "Actor")];
        let c = compare(&a, Format::Ass, &b, Format::Ass, Options::default(), || {
            Ok(())
        })
        .unwrap();
        assert_eq!(kinds(&c), [kind]);
        assert_eq!(c.changes[0].revised[0].style.as_deref(), Some(displayed));
    }
}

#[test]
fn identical_files_show_requested_unchanged_rows() {
    let cues = [cue(1, 0, 1000, "identical caption")];
    for rows in [&cues[..], &[]] {
        let comparison = run(rows, rows, Options::default());
        for include_unchanged in [false, true] {
            let report = html(
                &comparison,
                &ReportOptions {
                    original_format: Format::Srt,
                    revised_format: Format::Srt,
                    original_name: "a",
                    revised_name: "b",
                    date: "",
                    include_unchanged,
                },
                &ExtraSections::default(),
            );
            assert!(report.contains("No cue changes"));
            let drawn = include_unchanged && !rows.is_empty();
            assert_eq!(report.contains("identical caption"), drawn);
            assert_eq!(report.contains("id=\"f-unchanged\" checked"), drawn);
            assert_eq!(report.contains("<section id=\"changes\""), drawn);
        }
    }
}

#[test]
fn short_rewrite_preserves_one_pair_in_both_directions() {
    let before = [cue(42, 1000, 1400, "Hello")];
    let after = [cue(42, 1150, 1550, "Bye")];
    for (a, b) in [(&before, &after), (&after, &before)] {
        let result = run(a, b, Options::default());
        assert_eq!(kinds(&result), [Kind::TextAndTiming]);
        let change = &result.changes[0];
        assert!(change.text_changed && change.timing_changed);
        assert_eq!(result.statistics.changed_cues, 1);
        assert_eq!(result.statistics.added_cues, 0);
    }
}

#[test]
fn short_rewrite_requires_mutual_isolation_and_majority_overlap() {
    let a = [cue(1, 1000, 1400, "Hello")];
    for b in [
        vec![cue(2, 1150, 1550, "Bye"), cue(3, 1170, 1570, "Bye")],
        vec![cue(2, 1150, 1550, "Bye"), cue(3, 1150, 1550, "Other")],
        vec![cue(2, 1199, 1599, "Bye"), cue(3, 820, 1220, "Other")],
        vec![cue(2, 1200, 1600, "Bye")],
        vec![cue(2, 1190, 1390, "Bye")],
        vec![cue(2, 6000, 6400, "Bye")],
    ] {
        for (original, revised) in [(&a[..], b.as_slice()), (b.as_slice(), &a[..])] {
            let result = run(original, revised, Options::default());
            assert_eq!(result.changes.len(), original.len() + revised.len());
            assert!(
                result
                    .changes
                    .iter()
                    .all(|c| matches!(c.kind, Kind::Added | Kind::Removed))
            );
        }
    }
}

#[test]
fn additions_extend_each_denominator_once_without_changing_original_metrics() {
    let a = [cue(1, 0, 1000, "One"), cue(2, 2000, 3000, "Two")];
    let b = [
        cue(3, 0, 1000, "New"),
        cue(4, 2000, 3100, "Two"),
        cue(5, 4000, 5000, "Three"),
    ];
    let stats = run(&a, &b, Options::default()).statistics;
    assert_eq!(
        (
            stats.text_percent,
            stats.timing_percent,
            stats.total_percent
        ),
        (50.0, 50.0, 100.0)
    );
    let inc = stats.including_additions.as_ref().unwrap();
    assert_eq!(
        (
            inc.denominator,
            inc.text_cues,
            inc.timing_cues,
            inc.changed_cues
        ),
        (3, 2, 2, 3)
    );
    assert_eq!(inc.text_percent, 200.0 / 3.0);
    assert_eq!(inc.timing_percent, 200.0 / 3.0);
    assert_eq!(inc.total_percent, 100.0);
    let mut legacy = serde_json::to_value(&stats).unwrap();
    legacy
        .as_object_mut()
        .unwrap()
        .remove("including_additions");
    let old: Statistics = serde_json::from_value(legacy).unwrap();
    assert_eq!(old.text_percent, 50.0);
    assert!(old.including_additions.is_none());
    let empty = run(&[], &[], Options::default()).statistics;
    assert_eq!(empty, Statistics::default());
}

#[test]
fn inclusive_counts_follow_originals_even_when_rows_are_grouped() {
    let single = [cue(1, 1000, 4000, "one two three")];
    let parts = [cue(1, 1000, 2500, "one"), cue(2, 2500, 4000, "two three")];
    let added = cue(99, 90000, 91000, "Unrelated");
    let check = |a: &[Cue], b: &[Cue], expected: (u32, u32, u32, u32)| {
        let mut b = b.to_vec();
        b.push(added.clone());
        let stats = run(a, &b, Options::default()).statistics;
        assert_eq!(stats.added_cues, 1);
        let inc = stats.including_additions.unwrap();
        assert_eq!(
            (
                inc.denominator,
                inc.text_cues,
                inc.timing_cues,
                inc.changed_cues
            ),
            expected
        );
        assert_eq!(inc.total_percent, 100.0);
    };
    check(&[], &[], (1, 1, 1, 1));
    check(&single, &[], (2, 2, 2, 2));
    check(&single, &parts, (2, 2, 2, 2));
    check(&parts, &single, (3, 3, 3, 3));
    check(
        &single,
        &[cue(1, 1010, 4010, "one new three")],
        (2, 2, 2, 2),
    );
    let styled = single[0].clone().with_metadata(
        subtitle_core::CueMetadata::new(vec![("Style".into(), "Title".into())]).unwrap(),
    );
    check(&single, &[styled], (2, 1, 1, 2));
    let side = |delta| {
        (1..=6)
            .map(|i| {
                cue(
                    i,
                    i * 2000 + delta,
                    i * 2000 + delta + 1000,
                    &format!("word {i}"),
                )
            })
            .collect::<Vec<_>>()
    };
    let (a, b) = (side(0), side(400));
    assert_eq!(run(&a, &b, Options::default()).blocks.len(), 1);
    check(&a, &b, (7, 1, 7, 7));
}

#[test]
fn translation_context_uses_only_overlapping_parts_and_all_source_pages() {
    use crate::translation::{Offset, Reference};
    let mut source = String::new();
    for (i, (start, end)) in [
        (0, 900),
        (900, 1900),
        (1900, 2400),
        (2400, 3900),
        (900, 3900),
        (3900, 4900),
    ]
    .into_iter()
    .enumerate()
    {
        use subtitle_formats::srt::format_time;
        source.push_str(&format!(
            "{}\n{} --> {}\nSource {i}\n\n",
            i + 1,
            format_time(Milliseconds::new(start).unwrap()),
            format_time(Milliseconds::new(end).unwrap())
        ));
    }
    let reference = Reference::parse(source.into_bytes(), Some("srt"), || Ok(())).unwrap();
    let mut context = ReferenceContext::new(&reference, Offset::new(100).unwrap());
    let single = [cue(1, 1000, 4000, "one two three")];
    let parts = [cue(1, 1000, 2000, "one"), cue(2, 2500, 4000, "two three")];
    let mut check = |a: &[Cue], b: &[Cue], kind, expected: &[u32]| {
        let c = run(a, b, Options::default());
        assert_eq!(kinds(&c), [kind]);
        let lines = context.lines(&c.changes[0]).unwrap();
        assert_eq!(
            lines.iter().map(|line| line.number).collect::<Vec<_>>(),
            expected
        );
    };
    check(&single, &parts, Kind::Split, &[2, 5, 4]);
    check(&parts, &single, Kind::Merged, &[2, 5, 3, 4]);
    check(&[], &single, Kind::Added, &[2, 5, 3, 4]);
    check(&single, &[], Kind::Removed, &[2, 5, 3, 4]);
    check(
        &single,
        &[cue(1, 4000, 5000, "one two three")],
        Kind::Timing,
        &[6],
    );
    check(&[], &[cue(1, 5100, 6000, "unrelated")], Kind::Added, &[]);
    let dense = (1..=201)
        .map(|i| format!("{i}\n00:00:01,000 --> 00:00:02,000\nline {i}\n\n"))
        .collect::<String>();
    let reference = Reference::parse(dense.into_bytes(), Some("srt"), || Ok(())).unwrap();
    let c = run(&[], &single, Options::default());
    let lines = ReferenceContext::new(&reference, Offset::default())
        .lines(&c.changes[0])
        .unwrap();
    assert_eq!(lines.len(), 201);
    assert_eq!(lines[200].text, "line 201");
}

#[test]
fn scene_changes_are_bounded_unicode_sorted_and_half_open() {
    use crate::encoding::Codec;
    let input = "\u{feff}00:00:02.150\r\n00:00:01.100\n00:00:01.000\n \n00:00:01.100\n00:00:02.000\n00:00:01.150\n";
    for codec in [Codec::Utf8, Codec::Utf16Le, Codec::Utf16Be] {
        let cuts = SceneCuts::parse(&codec.encode(input).unwrap()).unwrap();
        assert_eq!(cuts.times(), [1000, 1100, 1150, 2000, 2150]);
        let a = [cue(1, 1000, 2000, "one two three")];
        let b = [cue(1, 1150, 2150, "one two three")];
        let window = |a: &[Cue], b: &[Cue]| cuts.window(&run(a, b, Options::default()).changes[0]);
        let row = window(&a, &b);
        assert_eq!(
            row.markers
                .iter()
                .map(|m| (m.original, m.revised))
                .collect::<Vec<_>>(),
            [
                (true, false),
                (true, false),
                (true, true),
                (false, true),
                (false, false)
            ]
        );
        assert!(window(&[], &b).markers.iter().all(|m| !m.original));
        assert!(window(&a, &[]).markers.iter().all(|m| !m.revised));
        let parts = [cue(1, 1000, 1080, "one"), cue(2, 1150, 2000, "two three")];
        let split = window(&a, &parts);
        assert!(split.markers[1].original && !split.markers[1].revised);
        assert!(
            window(&[], &[cue(1, 3000, 4000, "no cuts")])
                .markers
                .is_empty()
        );
    }
    for invalid in [
        "",
        "\n ",
        "00:60:00.000",
        "00:00:60.000",
        "00:00.123",
        "00:00:01,001",
        "10000:00:00.000",
        "00:00:01.000\nBAD",
    ] {
        assert!(SceneCuts::parse(invalid.as_bytes()).is_err(), "{invalid}");
    }
    assert!(SceneCuts::parse(&[0xff, 0xfe, 0]).is_err());
    assert!(SceneCuts::parse(&vec![0; MAX_SCENE_BYTES + 1]).is_err());
    assert!(SceneCuts::parse("00:00:01.000\n".repeat(100_001).as_bytes()).is_err());
}

#[test]
fn snapshot_speed_bands_use_exact_duration_and_utf16_counts() {
    use metrics::Rating::*;
    for (ms, band) in [
        (499, None),
        (500, None),
        (501, Some(TooFast)),
        (1500, Some(Perfect)),
        (1501, Some(GoodSlow)),
    ] {
        let c = run(&[cue(1, 0, ms, "1234567890123😀")], &[], Options::default());
        let q = &c.changes[0].original[0];
        assert_eq!(q.characters, 15);
        assert_eq!(q.speed_band, band);
        assert_eq!(q.duration_rating(), band);
        let page = html(
            &c,
            &ReportOptions {
                original_name: "a",
                revised_name: "b",
                original_format: Format::Srt,
                revised_format: Format::Srt,
                date: "",
                include_unchanged: false,
            },
            &ExtraSections::default(),
        );
        assert_eq!(page.contains("Insufficient reading time"), ms <= 500);
        if ms == 1501 {
            assert_eq!(format!("{:.1}", q.reading_speed.value().unwrap()), "15.0");
            assert!(page.contains("Good (slow side)"));
        }
    }
}
