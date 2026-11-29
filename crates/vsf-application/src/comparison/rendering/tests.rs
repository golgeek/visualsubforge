use super::*;
use crate::comparison::{ExtraSections, ReportOptions, html};
use subtitle_formats::{Format, parse};

const ASS: &str = include_str!("../../../../../tests/fixtures/subtitles/styles.ass");
const SSA: &str = include_str!("../../../../../tests/fixtures/subtitles/styles.ssa");
const VTT: &str = "WEBVTT\n\nSTYLE\n::cue { color: red }\n\nREGION\nid:top\nwidth:80%\n\nNOTE a comment\n\n00:00:01.000 --> 00:00:03.000 line:0% align:start\nHello\n";
const SRT: &str = "1\n00:00:01,000 --> 00:00:03,000\nHello\n";

fn compared(original: &str, revised: &str) -> Comparison {
    let a = parse(original, None).unwrap();
    let b = parse(revised, None).unwrap();
    compare_sources(
        a.document.cues(),
        &a.source,
        b.document.cues(),
        &b.source,
        Options::default(),
        || Ok(()),
    )
    .unwrap()
}

fn notice(original: &str, revised: &str) -> Option<String> {
    let result = compared(original, revised);
    assert_eq!(result.statistics.changes, 0);
    result.rendering_notice.map(|n| n.to_string())
}

#[test]
fn ass_rendering_fields_are_independent_of_cue_changes() {
    for (old, new, category) in [
        (",2,actor,", ",3,actor,", "cue layers"),
        ("0000,,retain", "0000,banner,retain", "cue effects"),
        ("0000,,retain", "0020,,retain", "cue margins"),
        ("24,&H00FFFFFF", "24,&H00FF0000", "style definitions"),
        ("PlayResY: 360", "PlayResY: 720", "Script Info"),
    ] {
        assert_eq!(
            notice(ASS, &ASS.replace(old, new)),
            Some(format!("Rendering changed: {category}"))
        );
    }
    assert_eq!(
        notice(SSA, &SSA.replace("0000,,Red", "0020,,Red")).as_deref(),
        Some("Rendering changed: cue margins")
    );
}

#[test]
fn webvtt_layout_and_blocks_report_only_the_changed_categories() {
    for (before, after, expected) in [
        ("line:0%", "line:90%", "cue layout"),
        ("color: red", "color: blue", "STYLE blocks"),
        ("width:80%", "width:90%", "REGION blocks"),
    ] {
        assert_eq!(
            notice(VTT, &VTT.replace(before, after)),
            Some(format!("Rendering changed: {expected}"))
        );
    }
    assert_eq!(
        notice(
            VTT,
            &VTT.replace("line:0%", "line:90%")
                .replace("color: red", "color: blue")
        )
        .as_deref(),
        Some("Rendering changed: STYLE blocks, cue layout")
    );
}

#[test]
fn rendering_category_json_uses_stable_identifiers_in_declaration_order() {
    let revised = ASS
        .replace("0000,,retain", "0020,banner,retain")
        .replace(",2,actor,", ",3,actor,")
        .replace("PlayResY: 360", "PlayResY: 720")
        .replace("24,&H00FFFFFF", "24,&H00FF0000");
    let json = serde_json::to_value(compared(ASS, &revised)).unwrap();
    assert_eq!(
        json["rendering_notice"]["categories"],
        serde_json::json!([
            "style_definitions",
            "script_info",
            "cue_layers",
            "cue_margins",
            "cue_effects"
        ])
    );

    let revised = VTT
        .replace("line:0%", "line:90%")
        .replace("width:80%", "width:90%")
        .replace("color: red", "color: blue");
    let json = serde_json::to_value(compared(VTT, &revised)).unwrap();
    assert_eq!(
        json["rendering_notice"]["categories"],
        serde_json::json!(["style_blocks", "region_blocks", "cue_layout"])
    );
    let reordered: RenderingNotice = serde_json::from_value(serde_json::json!({
        "kind": "changed", "categories": ["cue_layout", "region_blocks", "style_blocks"]
    }))
    .unwrap();
    assert_eq!(
        serde_json::to_value(reordered).unwrap(),
        json["rendering_notice"]
    );
}

#[test]
fn comments_line_endings_and_setting_order_are_outside_rendering_scope() {
    for input in [ASS, VTT, SRT] {
        assert_eq!(notice(input, &input.replace('\n', "\r\n")), None);
    }
    assert_eq!(notice(VTT, &VTT.replace('\n', "\r")), None);
    assert_eq!(
        notice(
            ASS,
            &ASS.replace("; Synthetic", "; Changed")
                .replace("Keep this comment", "Other comment")
                .replace("Title: Unicode 世界", "Title: Different")
        ),
        None
    );
    assert_eq!(
        notice(VTT, &VTT.replace("NOTE a comment", "NOTE changed")),
        None
    );
    assert_eq!(
        notice(
            VTT,
            &VTT.replace("line:0% align:start", "align:start\t  line:0%")
        ),
        None
    );
    assert_eq!(notice(ASS, &ASS.replace("0000,,retain", "0,,retain")), None);
    assert!(
        compared(VTT, &VTT.replace("Hello", "Revised"))
            .rendering_notice
            .is_none()
    );
}

#[test]
fn cross_format_scope_and_old_comparison_json() {
    let mut json = serde_json::to_value(compared(ASS, SRT)).unwrap();
    assert_eq!(json["rendering_notice"]["kind"], "across_formats");
    let prior = json.as_object_mut().unwrap().remove("rendering_notice");
    assert!(prior.is_some());
    let old: Comparison = serde_json::from_value(json).unwrap();
    assert!(old.rendering_notice.is_none());
    assert_eq!(
        compared(SSA, ASS).rendering_notice.unwrap().to_string(),
        "Rendering properties aren't compared across formats."
    );
}

#[test]
fn report_places_rendering_notice_beside_zero_cue_changes() {
    let c = compared(VTT, &VTT.replace("line:0%", "line:90%"));
    let report = html(
        &c,
        &ReportOptions {
            original_name: "<old>",
            revised_name: "A&B",
            original_format: Format::WebVtt,
            revised_format: Format::WebVtt,
            date: "test",
            include_unchanged: false,
        },
        &ExtraSections::default(),
    );
    assert!(report.contains("No cue changes"));
    assert!(report.contains("Rendering changed: cue layout"));
    assert!(report.contains("&lt;old&gt; → A&amp;B"));
    assert!(!report.contains("same cues") && !report.contains("No differences"));
}

#[test]
fn aligned_parts_use_source_indices_and_unmatched_cues_have_no_counterpart() {
    let tail = "\n00:00:05.000 --> 00:00:06.000 line:90%\nLast\n";
    let original = format!("{VTT}{tail}");
    let mut lines: Vec<_> = ASS.lines().collect();
    let first = lines
        .iter()
        .position(|line| line.starts_with("Dialogue:"))
        .unwrap();
    lines.swap(first, first + 1);
    assert_eq!(notice(ASS, &lines.join("\n")), None);
    assert!(compared(VTT, &original).rendering_notice.is_none());
    let single = VTT.replace("Hello", "one two");
    let split = single.replace("03.000 line:0% align:start\none two", "02.000 line:0% align:start\none\n\n00:00:02.000 --> 00:00:03.000 line:90% align:start\ntwo");
    for (a, b, kind) in [
        (&single, &split, super::super::Kind::Split),
        (&split, &single, super::super::Kind::Merged),
    ] {
        let c = compared(a, b);
        assert_eq!(c.changes[0].kind, kind);
        assert_eq!(
            c.rendering_notice.unwrap().to_string(),
            "Rendering changed: cue layout"
        );
    }
}
