use super::*;
use review_package::{Anchor, Package, Subtitle, Thread};
use serde_json::json;
use subtitle_formats::Format;

const ORIGINAL: &str = "1
00:00:00,000 --> 00:00:02,000
Le jour se lève

2
00:00:04,000 --> 00:00:06,000
Tokyo 東京

3
00:00:07,000 --> 00:00:08,000
Toujours ici
";
const REVISED: &str = "1
00:00:00,000 --> 00:00:01,000
Le jour

2
00:00:01,000 --> 00:00:02,000
se lève

3
00:00:04,120 --> 00:00:06,120
Tokyo 東京

4
00:00:07,000 --> 00:00:08,000
Toujours ici
";
const FULL: &str = "/v1/reviews/7d/full";
const HTML: &str = "/v1/reviews/7d/html";
const DISPLAY: &str = r#"{"offset_minutes":-90,"include_unchanged":true,"line_limit":5}"#;
const DATE: u64 = 1_735_689_600_000;

fn compare(p: &Package) -> comparison::Comparison {
    let a = p.original.parsed().unwrap();
    let b = p.revised.parsed().unwrap();
    comparison::compare_sources(
        a.document.cues(),
        &a.source,
        b.document.cues(),
        &b.source,
        p.options.clone(),
        || Ok(()),
    )
    .unwrap()
}

fn episode() -> Package {
    let mut p = Package {
        format: "visualsubforge-review".into(),
        version: 1,
        round: 3,
        exported_by: "Zoé & Mia".into(),
        exported_at_ms: DATE,
        original: Subtitle::capture("a & b.srt", Format::Srt, ORIGINAL.as_bytes()),
        revised: Subtitle::capture("épisode.srt", Format::Srt, REVISED.as_bytes()),
        options: comparison::Options {
            tolerance_ms: 20,
            ignore_line_breaks: true,
            ..Default::default()
        },
        threads: vec![],
    };
    let c = compare(&p);
    assert_eq!(
        c.changes.iter().map(|ch| ch.kind).collect::<Vec<_>>(),
        [
            comparison::Kind::Split,
            comparison::Kind::Timing,
            comparison::Kind::Unchanged
        ]
    );
    p.threads.push(
        Thread::new(
            Anchor::from_change(&c.changes[1], 0),
            "Léo".into(),
            DATE + 60_000,
            "Check <script>alert(1)</script> & timing".into(),
        )
        .unwrap(),
    );
    p
}

// Exercise the existing desktop readable report path independently.
fn offline(p: &Package, embed: bool) -> String {
    let c = compare(p);
    let mut sections = review_package::sections(p, &c, embed, -90).unwrap();
    sections.line_limit = Some(5);
    comparison::html(
        &c,
        &comparison::ReportOptions {
            original_name: &p.original.name,
            revised_name: &p.revised.name,
            original_format: Format::Srt,
            revised_format: Format::Srt,
            date: &review_package::report_date(p.exported_at_ms, -90).unwrap(),
            include_unchanged: true,
        },
        &sections,
    )
}

fn request(path: &str) -> Upload {
    Upload::parse(path, CONTENT_TYPE, Some(DISPLAY)).unwrap()
}

#[test]
fn both_modes_match_the_readable_report_and_only_full_returns_a_separate_package() {
    let p = episode();
    let expected = offline(&p, false);
    for route in [HTML, FULL] {
        let result = request(route).render(p.write().unwrap(), || false).unwrap();
        assert_eq!(result.lifetime, Lifetime::Week);
        assert_eq!(result.html, expected);
        assert!(review_package::read(result.html.as_bytes()).is_err());
        for text in [
            "a &amp; b.srt",
            "épisode.srt",
            "Zoé &amp; Mia",
            "Tokyo 東京",
            "Toujours ici",
            "Check &lt;script&gt;alert(1)&lt;/script&gt; &amp; timing",
            "Only with open threads",
            "UTC−01:30",
            "22:31",
            "(over 5)",
        ] {
            assert!(result.html.contains(text), "{text}");
        }
        for secret in [
            &p.original.bytes,
            &p.revised.bytes,
            "<script",
            "vsf-review-package",
        ] {
            assert!(!result.html.contains(secret));
        }
        if route == FULL {
            assert_eq!(review_package::read(&result.package.unwrap()).unwrap(), p);
        } else {
            assert!(result.package.is_none());
        }
    }
}

#[test]
fn strict_request_and_default_presentation() {
    for (tier, lifetime) in [
        ("1d", Lifetime::Day),
        ("7d", Lifetime::Week),
        ("15d", Lifetime::FifteenDays),
        ("30d", Lifetime::ThirtyDays),
    ] {
        let route = format!("/v1/reviews/{tier}/html");
        let upload = Upload::parse(&route, CONTENT_TYPE, None).unwrap();
        let mut bytes = b"\xef\xbb\xbf ".to_vec();
        bytes.extend(episode().write().unwrap());
        let rendered = upload.render(bytes, || false).unwrap();
        assert_eq!(rendered.lifetime, lifetime);
        assert!(!rendered.html.contains("Toujours ici"));
        assert!(rendered.html.contains("UTC+00:00"));
    }
    for route in [
        "/v1/reviews/0d/html",
        "/v1/reviews/07d/html",
        "/v2/reviews/1d/html",
        "/v1/reviews/1d/embed",
        "/v1/reviews/1d/html/",
        "/v1/reviews/1d/full?name=bad",
    ] {
        assert_eq!(
            Upload::parse(route, CONTENT_TYPE, None).err(),
            Some(Error::InvalidRoute)
        );
    }
    assert_eq!(
        Upload::parse(FULL, "text/html", None).err(),
        Some(Error::UnsupportedMediaType)
    );
    for header in [
        "",
        "[]",
        "null",
        "[false,42,0]",
        "{\n}",
        r#"{"line_limit":0}"#,
        r#"{"line_limit":10001}"#,
        r#"{"offset_minutes":841}"#,
        r#"{"offset_minutes":-841}"#,
        r#"{"offset_minutes":0,"offset_minutes":0}"#,
        r#"{"include_unchanged":"yes"}"#,
        r#"{"reference":"private"}"#,
        r#"{"head_html":"<script>"}"#,
        &format!("{{}}{}", " ".repeat(MAX_DISPLAY_BYTES)),
    ] {
        assert_eq!(
            Upload::parse(FULL, CONTENT_TYPE, Some(header)).err(),
            Some(Error::InvalidDisplay)
        );
    }
}

#[test]
fn invalid_input_never_yields_publishable_data_or_parser_details() {
    let p = episode();
    let embedded = offline(&p, true);
    assert!(review_package::read(embedded.as_bytes()).is_ok());
    for data in [
        vec![],
        b"{}".to_vec(),
        b"\xff".to_vec(),
        b"<html>raw</html>".to_vec(),
        embedded.into_bytes(),
    ] {
        assert_eq!(
            request(FULL).render(data, || false).err(),
            Some(Error::InvalidPackage)
        );
    }
    for (path, bad) in [
        ("/version", json!(2)),
        ("/original/sha256", json!("a".repeat(64))),
        ("/revised/bytes", json!("garbage")),
        ("/threads/0/messages/0/text", json!("forged")),
    ] {
        let mut value = serde_json::to_value(&p).unwrap();
        *value.pointer_mut(path).unwrap() = bad;
        let err = request(HTML)
            .render(serde_json::to_vec(&value).unwrap(), || false)
            .err()
            .unwrap();
        assert_eq!(serde_json::to_string(&err).unwrap(), r#""invalid_package""#);
    }
}

#[test]
fn limits_and_cancellation_discard_partial_reports() {
    assert_eq!(
        request(HTML).render(vec![0; MAX_BYTES + 1], || false).err(),
        Some(Error::PackageTooLarge)
    );
    let bytes = episode().write().unwrap();
    let mut steps = 0;
    let page = request(FULL)
        .render(bytes.clone(), || {
            steps += 1;
            false
        })
        .unwrap();
    assert!(steps > 10);
    for at in 1..=steps {
        let mut n = 0;
        assert_eq!(
            request(FULL)
                .render(bytes.clone(), || {
                    n += 1;
                    n == at
                })
                .err(),
            Some(Error::Cancelled),
            "{at}"
        );
    }
    for limit in [1, page.html.len() - 1] {
        assert_eq!(
            request(HTML)
                .render_with_limit(bytes.clone(), || false, limit)
                .err(),
            Some(Error::ReportTooLarge)
        );
    }
    assert_eq!(
        request(HTML)
            .render_with_limit(bytes, || false, page.html.len())
            .unwrap()
            .html,
        page.html
    );
}

#[test]
fn full_reviews_preserve_attachment_bytes_and_strip_filename_paths() {
    for (format, bytes) in [
        (
            Format::Ass,
            include_bytes!("../../../tests/fixtures/subtitles/styles.ass").as_slice(),
        ),
        (
            Format::Ssa,
            include_bytes!("../../../tests/fixtures/subtitles/styles.ssa").as_slice(),
        ),
        (
            Format::WebVtt,
            include_bytes!("../../../tests/fixtures/subtitles/styles.vtt").as_slice(),
        ),
        (Format::Srt, REVISED.as_bytes()),
    ] {
        let mut p = episode();
        p.revised = Subtitle::capture("résumé", format, bytes);
        p.revised.name = format!("C:\\local-secret\\résumé.{}", format.extension());
        let rendered = request(FULL).render(p.write().unwrap(), || false).unwrap();
        assert!(!rendered.html.contains("local-secret"));
        let normalized = review_package::read(rendered.package.as_ref().unwrap()).unwrap();
        assert_eq!(normalized.revised.decode().unwrap(), bytes);
        assert_eq!(normalized.original.decode().unwrap(), ORIGINAL.as_bytes());
        assert_eq!(
            normalized.revised.name,
            format!("résumé.{}", format.extension())
        );
        assert!(
            !String::from_utf8(rendered.package.unwrap())
                .unwrap()
                .contains("local-secret")
        );
    }
}

#[test]
fn upload_rejects_non_utf8_webvtt_without_changing_offline_import() {
    let mut p = episode();
    let mut bytes = vec![255, 254];
    bytes.extend(
        "WEBVTT\n\n00:00.100 --> 00:01.000\nTest\n"
            .encode_utf16()
            .flat_map(u16::to_le_bytes),
    );
    p.original = Subtitle::capture("original.vtt", Format::WebVtt, &bytes);
    let encoded = p.write().unwrap();
    assert!(review_package::read(&encoded).is_ok());
    assert_eq!(
        request(FULL).render(encoded, || false).err(),
        Some(Error::InvalidPackage)
    );
}

#[test]
#[ignore = "10,000 cue success and real 64 MiB report refusal"]
fn large_shared_reports() {
    use std::{fmt::Write, time::Instant};
    let mut p = episode();
    p.threads.clear();
    for count in [10_000, 65_000] {
        let mut text = String::new();
        for i in 0..count {
            let clock = |t: usize| format!("{:02}:{:02}:{:02},000", t / 3600, t / 60 % 60, t % 60);
            writeln!(
                text,
                "{}\n{} --> {}\nÉpisode {i} {}\n",
                i + 1,
                clock(i * 2),
                clock(i * 2 + 1),
                "&".repeat(80)
            )
            .unwrap();
        }
        p.original = Subtitle::capture("start.srt", Format::Srt, text.as_bytes());
        p.revised = Subtitle::capture("end.srt", Format::Srt, text.as_bytes());
        let data = p.write().unwrap();
        let size = data.len();
        let start = Instant::now();
        let rendered = request(HTML).render(data, || false);
        eprintln!(
            "{count} cues per side, input {size}, result {:?}, {:?}",
            rendered.as_ref().map(|r| r.html.len()),
            start.elapsed()
        );
        if count == 10_000 {
            assert!(rendered.is_ok());
        } else {
            assert_eq!(rendered.err(), Some(Error::ReportTooLarge));
        }
    }
}

#[test]
fn upload_requires_named_objects_and_json_whitespace_in_both_modes() {
    let valid = include_str!("../../vsf-application/tests/fixtures/review-v1.vsfreview");
    let mut cases = vec![format!("\u{b}{valid}"), format!("\u{a0}{valid}")];
    for (path, bad) in [
        ("/options", json!([1, false, false, true])),
        ("/threads/0/anchor/revised/0", json!([0, 1000, "Hello"])),
        ("/threads/0/messages/0/type", json!({"comment":null})),
    ] {
        let mut input: serde_json::Value = serde_json::from_str(valid).unwrap();
        *input.pointer_mut(path).unwrap() = bad;
        cases.push(input.to_string());
    }
    let mut codec: serde_json::Value = serde_json::from_str(valid).unwrap();
    codec["original"]["codec"] = json!({"windows-1252":null});
    cases.push(codec.to_string());
    codec["original"]["codec"] = json!(null);
    cases.push(codec.to_string());
    for (case, input) in cases.iter().enumerate() {
        assert!(
            review_package::read(input.as_bytes()).is_ok(),
            "offline {case}"
        );
        for route in [HTML, FULL] {
            assert_eq!(
                request(route)
                    .render(input.as_bytes().to_vec(), || false)
                    .err(),
                Some(Error::InvalidPackage),
                "{route} {case}"
            );
        }
    }
}

#[test]
#[ignore = "optimized cancellation latency for a long literal cue"]
fn unclosed_markup_does_not_starve_cancellation() {
    use std::time::{Duration, Instant};
    for opener in ["<", "{"] {
        let mut p = episode();
        p.threads.clear();
        let file = |end| {
            let srt = format!(
                "1\n00:00:00,000 --> 00:00:02,000\n{}{end}\n",
                opener.repeat(400_000)
            );
            Subtitle::capture("literal.srt", Format::Srt, srt.as_bytes())
        };
        p.original = file('a');
        p.revised = file('b');
        let bytes = p.write().unwrap();
        let mut last = Instant::now();
        let mut longest = Duration::ZERO;
        let mut steps = 0;
        let mut slowest = 0;
        let page = request(HTML)
            .render(bytes.clone(), || {
                steps += 1;
                let elapsed = last.elapsed();
                if elapsed > longest {
                    longest = elapsed;
                    slowest = steps;
                }
                last = Instant::now();
                false
            })
            .unwrap();
        assert!(
            page.html
                .contains(&if opener == "<" { "&lt;" } else { "{" }.repeat(400_000))
        );
        eprintln!(
            "{opener} {} bytes, longest interval {longest:?} at {slowest}/{steps}",
            bytes.len()
        );
        assert!(longest < Duration::from_secs(2));
        let mut step = 0;
        let start = Instant::now();
        let cancelled = request(HTML).render(bytes, || {
            step += 1;
            step == slowest
        });
        assert_eq!(cancelled.err(), Some(Error::Cancelled));
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
