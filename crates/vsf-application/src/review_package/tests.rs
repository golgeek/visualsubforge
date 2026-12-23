use super::*;
use crate::comparison::{self, Kind};
use serde_json::{Value, json};
use subtitle_core::{Cue, CueId, Milliseconds};

const GOLD: &str = include_str!("../../tests/fixtures/review-v1.vsfreview");
fn fixture() -> Package {
    read(GOLD.as_bytes()).unwrap()
}
fn cue(i: u64, start: u64, end: u64, text: &str) -> Cue {
    Cue::new(
        CueId(i),
        Milliseconds::new(start).unwrap(),
        Milliseconds::new(end).unwrap(),
        text.into(),
    )
    .unwrap()
}
fn compare(a: &[Cue], b: &[Cue]) -> comparison::Comparison {
    comparison::compare(
        a,
        Format::Srt,
        b,
        Format::Srt,
        Options::default(),
        || Ok(()),
    )
    .unwrap()
}
fn positions(t: &[Thread], c: &comparison::Comparison) -> Vec<Option<usize>> {
    reanchor(t, c, Format::Srt, Format::Srt, || Ok(())).unwrap()
}
fn thread(c: &comparison::Change) -> Thread {
    Thread::new(Anchor::from_change(c, 0), "Ana".into(), 20, "Check".into()).unwrap()
}
#[test]
fn wire_fixture_and_untrusted_fields() {
    let p = fixture();
    assert_eq!(p.write().unwrap(), GOLD.trim().as_bytes());
    for (path, value, error) in [
        ("/version", json!(2), "newer VisualSubForge"),
        ("/options", json!({"irrelevant":1}), "unknown field"),
        ("/revised/bytes", json!("!!!!"), "base64"),
        ("/original/sha256", json!("wrong"), "fingerprint"),
        ("/threads/0/id", json!("wrong"), "Thread ID"),
        ("/threads/0/messages/0/author", json!("Other"), "Thread ID"),
        ("/threads/0/messages/0/text", json!("X"), "Thread ID"),
        ("/threads/0/anchor/kind", json!("time"), "unknown variant"),
    ] {
        let mut v: Value = serde_json::from_str(GOLD).unwrap();
        *v.pointer_mut(path).unwrap() = value;
        assert!(
            read(&serde_json::to_vec(&v).unwrap())
                .unwrap_err()
                .contains(error),
            "{path}"
        );
    }
    let mut p = p;
    let mut bytes = vec![255, 254];
    bytes.extend(
        String::from_utf8(p.original.decode().unwrap())
            .unwrap()
            .encode_utf16()
            .flat_map(u16::to_le_bytes),
    );
    p.original = Subtitle::capture("../../Sample.srt", Format::Srt, &bytes);
    assert_eq!(
        read(&p.write().unwrap())
            .unwrap()
            .original
            .decode()
            .unwrap(),
        bytes
    );
    assert_eq!(safe_name("C:\\..\\con.srt", "srt"), "Subtitles.srt");
}
#[test]
fn payload_size_boundaries() {
    assert!(
        read(&vec![b' '; MAX_BYTES + 1])
            .unwrap_err()
            .contains("64 MiB")
    );
    let mut p = fixture();
    let mut bytes = p.original.decode().unwrap();
    bytes.resize(srt_limits::MAX_BYTES, b'\n');
    p.original = Subtitle::capture("a", Format::Srt, &bytes);
    p.revised = p.original.clone();
    assert_eq!(
        read(&p.write().unwrap())
            .unwrap()
            .revised
            .decode()
            .unwrap()
            .len(),
        bytes.len()
    );
    bytes.push(b'\n');
    p.original = Subtitle::capture("a", Format::Srt, &bytes);
    assert!(p.original.parsed().unwrap_err().contains("16 MiB"));
}
#[test]
fn discussion_limits_and_event_integrity() {
    let p = fixture();
    let mut t = p.threads[0].clone();
    assert!(
        validate_threads(&vec![t.clone(); MAX_THREADS + 1])
            .unwrap_err()
            .contains("10,000")
    );
    for author in ["a".repeat(101), "a\nb".into()] {
        assert!(validate_name(&author).is_err())
    }
    for text in ["a".repeat(10_001), "a\0b".into()] {
        assert!(Message::new(&t.id, "A".into(), 20, Event::Comment, Some(text)).is_err())
    }
    let msg = Message::new(&t.id, "B".into(), 11, Event::Resolve, None).unwrap();
    t.messages.push(msg);
    t.messages[1].id = "wrong".into();
    assert!(
        validate_threads(&[t.clone()])
            .unwrap_err()
            .contains("message ID")
    );
    t.messages = vec![t.messages[0].clone(); MAX_MESSAGES + 1];
    assert!(validate_threads(&[t]).unwrap_err().contains("100,000"));
    let mut t = p.threads[0].clone();
    let Anchor::Cue { revised } = &mut t.anchor else {
        unreachable!()
    };
    revised[0].text = "x".repeat(MAX_TEXT_BYTES);
    assert!(validate_threads(&[t]).unwrap_err().contains("16 MiB"));
}
#[test]
fn merge_laws_for_all_subsets_of_concurrent_events() {
    let t = fixture().threads.remove(0);
    let mut states = Vec::new();
    for mask in 0..8 {
        let mut t = t.clone();
        for (bit, event) in [Event::Resolve, Event::Reopen, Event::Comment]
            .into_iter()
            .enumerate()
        {
            if mask & (1 << bit) != 0 {
                t.messages.push(
                    Message::new(
                        &t.id,
                        "Other".into(),
                        11 + bit as u64,
                        event,
                        (event == Event::Comment).then(|| "Reply".into()),
                    )
                    .unwrap(),
                )
            }
        }
        t.sort_messages();
        assert_eq!(t.resolved(), mask & 1 != 0 && mask & 2 == 0);
        states.push(vec![t]);
    }
    states.push(vec![]);
    for a in &states {
        assert_eq!(merge(a, a).unwrap(), *a);
        for b in &states {
            let ab = merge(a, b).unwrap();
            assert_eq!(ab, merge(b, a).unwrap());
            for c in &states {
                assert_eq!(
                    merge(&ab, c).unwrap(),
                    merge(a, &merge(b, c).unwrap()).unwrap()
                );
            }
        }
    }
}
#[test]
fn immutable_anchors_insert_revert_split_and_retime() {
    let a = cue(1, 2000, 4000, "one two");
    let b = cue(2, 2000, 4000, "one new");
    let changed = compare(std::slice::from_ref(&a), std::slice::from_ref(&b));
    let t = thread(&changed.changes[0]);
    let ins = cue(3, 0, 500, "early");
    let c = compare(&[ins.clone(), a.clone()], &[ins, b]);
    assert_eq!(positions(std::slice::from_ref(&t), &c), vec![Some(1)]);
    let c = compare(std::slice::from_ref(&a), std::slice::from_ref(&a));
    assert_eq!(positions(std::slice::from_ref(&t), &c), [None]);
    let unchanged = thread(&c.changes[0]);
    let c = compare(std::slice::from_ref(&a), &[cue(4, 2100, 4100, "one two")]);
    assert_eq!(positions(&[unchanged], &c), [Some(0)]);
    let c = compare(
        &[a],
        &[cue(2, 2000, 3000, "one"), cue(3, 3000, 4000, "two")],
    );
    assert_eq!(c.changes[0].kind, Kind::Split);
    // A text-edit anchor survives a new split whose content key differs.
    assert_ne!(changed.changes[0].key, c.changes[0].key);
    for _ in 0..2 {
        assert_eq!(positions(std::slice::from_ref(&t), &c), [Some(0)]);
    }
}
#[test]
fn report_summary_uses_singular_for_one_open_thread() {
    let p = fixture();
    let parsed = p.original.parsed().unwrap();
    let c = compare(parsed.document.cues(), parsed.document.cues());
    let report = sections(&p, &c, false, 0).unwrap();
    let html = comparison::html(
        &c,
        &comparison::ReportOptions {
            original_name: "a",
            revised_name: "b",
            original_format: Format::Srt,
            revised_format: Format::Srt,
            date: "fixture",
            include_unchanged: false,
        },
        &report,
    );
    assert!(html.contains(">1 open thread<") && html.contains(">of 1 thread<"));
}

#[test]
fn report_block_is_inert_unique_and_optional() {
    let mut p = fixture();
    let parsed = p.original.parsed().unwrap();
    let c = compare(parsed.document.cues(), parsed.document.cues());
    p.threads = vec![
        Thread::new(
            p.threads[0].anchor.clone(),
            "<img>".into(),
            10,
            "</script>&\u{2028}\u{2029}".into(),
        )
        .unwrap(),
    ];
    let opts = comparison::ReportOptions {
        original_format: subtitle_formats::Format::Srt,
        revised_format: subtitle_formats::Format::Srt,
        original_name: "A",
        revised_name: "B",
        date: "today",
        include_unchanged: false,
    };
    let render = |embed| comparison::html(&c, &opts, &sections(&p, &c, embed, 0).unwrap());
    let html = render(true);
    assert_eq!(read(html.as_bytes()).unwrap(), p);
    for input in [html.as_bytes(), &p.write().unwrap()] {
        assert_eq!(read(&[b"\xef\xbb\xbf", input].concat()).unwrap(), p);
    }
    assert!(html.contains("&lt;img&gt;") && !html.contains("<img>"));
    for page in [
        html.replace(
            OPEN_TAG,
            r#"<script type="text/javascript" id="vsf-review-package">"#,
        ),
        render(false),
    ] {
        assert!(
            read(page.as_bytes())
                .unwrap_err()
                .contains("doesn't contain review data")
        )
    }
    assert!(
        check_report_size(MAX_BYTES + 1)
            .unwrap_err()
            .contains("Readable only")
    );
    let mut oversized = OPEN_TAG.as_bytes().to_vec();
    oversized.resize(MAX_BYTES, b' ');
    oversized.extend_from_slice(b"</script>");
    assert!(read(&oversized).unwrap_err().contains("64 MiB"));
    for page in [
        format!("{html}{OPEN_TAG}"),
        html.replacen("visualsubforge-review", "</script>", 1),
    ] {
        assert!(read(page.as_bytes()).is_err())
    }
}
#[test]
fn ten_thousand_cues_one_thousand_threads_budget() {
    let a: Vec<_> = (0..10_000)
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
                    &format!("Updated cue {i}"),
                )
            } else {
                c.clone()
            }
        })
        .collect();
    let start = std::time::Instant::now();
    let c = compare(&a, &b);
    let comparison = start.elapsed();
    let threads: Vec<_> = c.changes.iter().step_by(10).map(thread).collect();
    let start = std::time::Instant::now();
    let found = positions(&threads, &c);
    let elapsed = start.elapsed();
    assert!(found.iter().enumerate().all(|(i, p)| *p == Some(i * 10)));
    eprintln!(
        "10k cues, 1k threads: comparison {comparison:?}; re-anchoring {elapsed:?}; margin 500 ms over comparison budget 2 s"
    );
    assert!(elapsed < std::time::Duration::from_millis(500));
    assert!(comparison + elapsed < std::time::Duration::from_millis(2500));
}

#[test]
fn reverted_similar_line_detaches_but_edits_in_the_same_span_follow() {
    let original = [
        cue(1, 1000, 2500, "Come on, let's go."),
        cue(2, 6000, 7500, "Come on, let's go now."),
    ];
    let mut revised = [
        cue(1, 1000, 2500, "Come on, let’s go!"),
        cue(2, 6000, 7500, "Come on, let's go!"),
    ];
    let t = thread(&compare(&original, &revised).changes[0]);
    revised[0] = cue(1, 1000, 2500, "Let's go!");
    assert_eq!(
        positions(std::slice::from_ref(&t), &compare(&original, &revised)),
        [Some(0)]
    );
    revised[0] = original[0].clone();
    assert_eq!(positions(&[t], &compare(&original, &revised)), [None]);
}

#[test]
fn identical_changes_keep_the_commented_occurrence_across_exchange() {
    let mut c = compare(&[cue(1, 10, 20, "old")], &[cue(1, 10, 20, "new")]);
    c.changes.push(c.changes[0].clone());
    let second = Thread::new(
        Anchor::from_change(&c.changes[1], 1),
        "Ana".into(),
        1,
        "Second".into(),
    )
    .unwrap();
    let mut package = fixture();
    package.threads = vec![second];
    assert_eq!(
        positions(&read(&package.write().unwrap()).unwrap().threads, &c),
        [Some(1)]
    );
}

#[test]
fn snapshot_controls_follow_cue_rules_and_comment_controls_remain_strict() {
    let c = compare(
        &[cue(1, 10, 20, "a\u{85}\x0c\x1bb")],
        &[cue(2, 10, 20, "edited")],
    );
    let mut p = fixture();
    p.threads = vec![thread(&c.changes[0])];
    assert_eq!(read(&p.write().unwrap()).unwrap().threads, p.threads);
    for control in ["\u{85}", "\x0c", "\x1b"] {
        assert!(
            Message::new(
                "id",
                "Ana".into(),
                1,
                Event::Comment,
                Some(format!("a{control}b"))
            )
            .is_err()
        );
        assert!(validate_name(&format!("Ana{control}")).is_err());
    }
}

#[test]
fn merge_laws_for_independent_threads_random_subsets_and_clock_ties() {
    let anchor = fixture().threads.remove(0).anchor;
    // Reproducible subsets and arrival orders without a runtime RNG dependency.
    let mut seed = 17u32;
    let mut next = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed >> 16
    };
    let mut sample = || {
        let mut threads = Vec::new();
        for i in 0..4 {
            if next() % 5 == 0 {
                continue;
            }
            let mut t =
                Thread::new(anchor.clone(), format!("Reviewer {i}"), 12, "First".into()).unwrap();
            for (j, event) in [
                Event::Resolve,
                Event::Reopen,
                Event::Comment,
                Event::Comment,
            ]
            .into_iter()
            .enumerate()
            {
                if next() & 1 != 0 {
                    t.messages.push(
                        Message::new(
                            &t.id,
                            "Sam".into(),
                            12,
                            event,
                            (event == Event::Comment).then(|| format!("Reply {j}")),
                        )
                        .unwrap(),
                    );
                }
            }
            if next() & 1 != 0 {
                t.messages.reverse();
            }
            threads.push(t)
        }
        if next() & 1 != 0 {
            threads.reverse();
        }
        threads
    };
    for _ in 0..32 {
        let (a, b, c) = (sample(), sample(), sample());
        let ab = merge(&a, &b).unwrap();
        assert_eq!(ab, merge(&b, &a).unwrap());
        assert_eq!(ab, merge(&ab, &ab).unwrap());
        assert_eq!(
            merge(&ab, &c).unwrap(),
            merge(&a, &merge(&b, &c).unwrap()).unwrap()
        );
        for thread in ab {
            let expected = thread
                .messages
                .iter()
                .filter(|m| m.event != Event::Comment)
                .max_by_key(|m| &m.id);
            assert_eq!(
                thread.resolved(),
                expected.is_some_and(|m| m.event == Event::Resolve)
            );
        }
    }
}

#[test]
fn dense_all_fallback_reanchoring_budget() {
    let make = |edit: &str| {
        (0..10_000u64)
            .map(|i| {
                let text = if i % 10 == 0 {
                    format!("Line {i} {edit}")
                } else {
                    format!("Line {i}")
                };
                cue(i + 1, i * 250, i * 250 + 500, &text)
            })
            .collect::<Vec<_>>()
    };
    let original = make("original");
    let previous = compare(&original, &make("edited"));
    let current = compare(&original, &make("revised again"));
    let threads: Vec<_> = previous
        .changes
        .iter()
        .filter(|c| c.kind != Kind::Unchanged)
        .map(thread)
        .collect();
    assert_eq!(threads.len(), 1000);
    let keys: std::collections::BTreeSet<_> = current.changes.iter().map(|c| &c.key).collect();
    assert!(
        threads.iter().all(
            |t| matches!(&t.anchor, Anchor::Change{change_key,..} if !keys.contains(change_key))
        )
    );
    let start = std::time::Instant::now();
    let attached = positions(&threads, &current);
    let elapsed = start.elapsed();
    assert!(attached.iter().enumerate().all(|(i, p)| *p == Some(i * 10)));
    eprintln!("Dense all-fallback: 10k cues, 1k threads, {elapsed:?} (500 ms budget)");
    assert!(elapsed < std::time::Duration::from_millis(500));
}
#[test]
fn detached_report_uses_each_source_clock_and_one_export_offset() {
    let original = cue(1, 3120, 4980, "Before");
    let revised = cue(1, 3120, 4980, "After");
    let mut package = fixture();
    package.original.format = "ass".into();
    package.revised.format = "vtt".into();
    package.threads = vec![thread(&compare(&[original], &[revised]).changes[0])];
    let empty = compare(&[], &[]);
    let html = comparison::html(
        &empty,
        &comparison::ReportOptions {
            original_format: Format::Ass,
            revised_format: Format::WebVtt,
            original_name: "A.ass",
            revised_name: "B.vtt",
            date: &report_date(20, -300).unwrap(),
            include_unchanged: false,
        },
        &sections(&package, &empty, false, -300).unwrap(),
    );
    assert!(html.contains("0:00:03.12–0:00:04.98 · Before"));
    assert!(html.contains("00:00:03.120–00:00:04.980 · After"));
    assert_eq!(html.matches("UTC−05:00").count(), 1);
    assert!(html.contains("<time>31 Dec 1969 at 19:00</time>"));
}
#[test]
fn discussion_report_demo() {
    let mut p = fixture();
    let lines = [
        "The station is quiet.",
        "Last train at midnight.",
        "Wait by the gate.",
        "The platform is empty.",
        "I'll bring a ticket.",
        "See you there.",
    ];
    let mut a = Vec::new();
    let mut b = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let start = i as u64 * 9000;
        a.push(cue(i as u64 + 1, start, start + 2000, line));
        let shift = if i >= 3 { 300 } else { 0 };
        b.push(cue(
            i as u64 + 1,
            start + shift,
            start + 2000 + shift,
            match i {
                0 => "The station is silent.",
                1 => "Last train\nat midnight.",
                _ => line,
            },
        ));
    }
    let c = compare(&a, &b);
    p.threads = [
        ("Ana", "Listen for the announcement before the cut."),
        ("Sam", "The break reads well here."),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (name, msg))| {
        Thread::new(
            Anchor::from_change(&c.changes[i], 0),
            name.into(),
            1795187400000 + i as u64 * 60000,
            msg.into(),
        )
        .unwrap()
    })
    .collect();
    let rendered = comparison::html(
        &c,
        &comparison::ReportOptions {
            original_format: Format::Srt,
            revised_format: Format::Srt,
            original_name: "Station.srt",
            revised_name: "Station.reviewed.srt",
            date: "20 Nov 2026 at 10:14 UTC−05:00",
            include_unchanged: true,
        },
        &sections(&p, &c, false, -300).unwrap(),
    );
    assert_eq!(
        rendered,
        include_str!("../../../../tests/fixtures/comparison/discussion/expected.html")
    );
}

#[test]
fn short_rewrite_preserves_legacy_one_sided_discussion_snapshots() {
    let a = [cue(42, 1000, 1400, "Hello")];
    let b = [cue(42, 1150, 1550, "Bye")];
    let mut package = fixture();
    package.original = Subtitle::capture(
        "before.srt",
        Format::Srt,
        b"42\n00:00:01,000 --> 00:00:01,400\nHello\n",
    );
    package.revised = Subtitle::capture(
        "after.srt",
        Format::Srt,
        b"42\n00:00:01,150 --> 00:00:01,550\nBye\n",
    );
    package.threads = vec![
        thread(&compare(&a, &[]).changes[0]),
        thread(&compare(&[], &b).changes[0]),
    ];
    let reopened = read(&package.write().unwrap()).unwrap();
    let result = compare(&a, &b);
    assert_eq!(result.changes[0].kind, Kind::TextAndTiming);
    assert_eq!(positions(&reopened.threads, &result), [None, None]);
    assert_eq!(reopened.threads, package.threads);
}
