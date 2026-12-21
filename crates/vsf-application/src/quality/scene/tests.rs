use super::*;
use crate::quality::{evaluate_with_scenes, timing_fix};
use subtitle_core::{Cue, CueId, Document};
fn ms(value: u64) -> Milliseconds {
    Milliseconds::new(value).unwrap()
}
fn document(rows: &[(u64, u64, &str)]) -> Document {
    Document::new(
        rows.iter()
            .enumerate()
            .map(|(i, &(a, b, t))| Cue::new(CueId(i as u64 + 1), ms(a), ms(b), t.into()).unwrap())
            .collect(),
    )
    .unwrap()
}
fn profile() -> Profile {
    let mut p = Profile::default().custom("scene-test".into(), "Scene test".into());
    p.rules.speed.enabled = false;
    p.timing.scene_before_ms = 100;
    p.timing.scene_after_ms = 150;
    p
}
fn cuts(values: &[u64]) -> Scenes {
    Scenes::Complete(values.iter().copied().map(ms).collect())
}
fn plan(d: &Document, p: &Profile, s: &Scenes) -> timing_fix::Proposal {
    timing_fix::propose(
        d.clone(),
        p.into(),
        s,
        timing_fix::Request {
            families: timing_fix::Families {
                gaps: false,
                speed: false,
                shots: true,
            },
            ..Default::default()
        },
        || Ok(()),
    )
    .unwrap()
}
fn report(d: &Document, p: &Profile, s: &Scenes) -> super::super::Report {
    evaluate_with_scenes(d, p, s, |_, _| Ok(())).unwrap()
}
fn evidence(finding: &Finding) -> &SceneWindow {
    let Some(Expectation::Scene(window)) = &finding.expectation else {
        panic!("missing scene evidence");
    };
    window
}
fn scene_rules(r: &super::super::Report) -> Vec<(u32, Rule)> {
    r.findings
        .iter()
        .filter(|f| matches!(f.rule, Rule::SceneStart | Rule::SceneEnd))
        .map(|f| (f.cue_index, f.rule))
        .collect()
}

#[test]
fn open_boundaries_crossings_zero_and_one_sided_buffers_are_exact() {
    let mut p = profile();
    let s = cuts(&[1000]);
    let d = document(&[
        (900, 1150, "Edges"),
        (0, 2000, "Crossing"),
        (901, 1149, "Inside"),
        (1000, 2000, "Cut"),
    ]);
    assert_eq!(
        scene_rules(&report(&d, &p, &s)),
        [
            (2, Rule::SceneStart),
            (2, Rule::SceneEnd),
            (3, Rule::SceneStart)
        ]
    );
    assert_eq!(
        scene_rules(&report(&document(&[(0, 2000, "Zero")]), &p, &cuts(&[0]))),
        [(0, Rule::SceneStart)]
    );
    let zero = report(&document(&[(0, 2000, "Zero")]), &p, &cuts(&[0]));
    let window = evidence(&zero.findings[0]);
    assert_eq!(window.left_ms, "-100");
    assert_eq!(window.right_ms, "150");
    assert_eq!(window.timecodes, ["00:00:00,000"]);
    assert!(!window.provisional);
    assert!(
        serde_json::to_value(&zero.findings[0])
            .unwrap()
            .get("expectation")
            .is_none()
    );
    p.timing.scene_before_ms = 0;
    assert!(scene_rules(&report(&document(&[(1000, 2000, "Cut")]), &p, &s)).is_empty());
    p.timing.scene_after_ms = 0;
    let r = report(&d, &p, &Scenes::Unavailable);
    assert_eq!(r.scene_coverage, SceneCoverage::NotRequired);
    assert!(r.complete);
}

#[test]
fn unavailable_partial_reduced_and_empty_complete_coverage_are_not_conflated() {
    let p = profile();
    let d = document(&[(950, 3000, "Text")]);
    for (s, c) in [
        (Scenes::NoMedia, SceneCoverage::NoMedia),
        (Scenes::Unavailable, SceneCoverage::Unavailable),
        (Scenes::Partial, SceneCoverage::Partial),
    ] {
        let r = report(&d, &p, &s);
        assert_eq!(r.scene_coverage, c);
        assert!(!r.complete);
        assert!(scene_rules(&r).is_empty());
        let proposal = plan(&d, &p, &s);
        assert_eq!(proposal.default_units().len(), 0);
        assert!(
            proposal
                .select(&proposal.default_units(), || Ok(()))
                .unwrap()
                .edit(&d)
                .is_err()
        );
    }
    let reduced = Scenes::Reduced(vec![ms(1000)]);
    assert_eq!(
        report(&d, &p, &reduced).scene_coverage,
        SceneCoverage::Reduced
    );
    assert_eq!(plan(&d, &p, &reduced).default_units().len(), 1);
    let empty = report(&d, &p, &cuts(&[]));
    assert!(empty.complete);
    assert_eq!(empty.scene_coverage, SceneCoverage::Checked);
}

#[test]
fn overlapping_windows_merge_but_touching_windows_keep_the_safe_boundary() {
    let p = profile();
    let s = cuts(&[1000, 1200, 2000, 2250]);
    let w = Windows::for_format(&p, &s, subtitle_formats::Format::Srt, || Ok(())).unwrap();
    assert_eq!(w.containing(1150), Some((900, 1350)));
    assert_eq!(w.containing(2150), None);
    assert_eq!(w.containing(2151), Some((2150, 2400)));
    let d = document(&[(950, 3000, "Trim start"), (0, 1250, "Trim end")]);
    // Independently inspect safe target edges; overlapping ambiguity is tested below.
    let first = plan(&document(&[(950, 3000, "Trim start")]), &p, &s);
    assert_eq!(first.units()[0].endpoints[0].after.start_ms, 1350);
    let second = plan(&document(&[(0, 1250, "Trim end")]), &p, &s);
    assert_eq!(second.units()[0].endpoints[0].after.end_ms, 900);
    assert_eq!(scene_rules(&report(&d, &p, &s)).len(), 2);
}

#[test]
fn cut_evidence_tracks_the_whole_merged_window_even_when_the_unit_is_unticked() {
    let p = profile();
    let s = cuts(&[1000, 1200, 1400, 1650]);
    let d = document(&[(950, 3500, "Only the first buffer contains the start")]);
    let r = report(&d, &p, &s);
    let finding = r
        .findings
        .iter()
        .find(|f| f.rule == Rule::SceneStart)
        .unwrap();
    assert!(finding.expected.contains("(900, 1550) ms"));
    let times = ["00:00:01,000", "00:00:01,200", "00:00:01,400"];
    for time in times {
        assert!(finding.explanation.contains(time));
    }
    assert!(!finding.explanation.contains("00:00:01,650"));
    let proposal = plan(&d, &p, &s);
    for toggled in [&[][..], &[0][..]] {
        let review = proposal.review(toggled, false, || Ok(())).unwrap();
        let row = &review.changes[0];
        assert_eq!(row.unit.cut_timecodes, times);
        assert_eq!(row.unit.endpoints[0].after.start_ms, 1550);
    }
}

#[test]
fn added_interior_cut_preserves_cue_nine_but_flags_an_endpoint_near_the_new_cut() {
    let mut p = profile();
    p.timing.scene_before_ms = 130;
    p.timing.scene_after_ms = 130;
    let mut rows = (0..8)
        .map(|i| (i * 3000, i * 3000 + 2000, "Earlier cue"))
        .collect::<Vec<_>>();
    rows.push((138000, 142200, "Cue nine"));
    let d = document(&rows);
    let original = cuts(&[138125]);
    let added = cuts(&[138125, 141000]);
    for scenes in [&original, &added] {
        let report = report(&d, &p, scenes);
        assert_eq!(scene_rules(&report), [(8, Rule::SceneStart)]);
        let finding = report
            .findings
            .iter()
            .find(|f| f.rule == Rule::SceneStart)
            .unwrap();
        assert!(finding.explanation.contains("00:02:18,125"));
        assert!(!finding.explanation.contains("00:02:21,000"));
        let proposal = plan(&d, &p, scenes);
        let unit = &proposal.units()[0];
        assert_eq!(unit.cut_timecodes, ["00:02:18,125"]);
        assert_eq!(unit.endpoints[0].after.start_ms, 138255);
    }
    let near_added = document(&[(140950, 143000, "Newly found cut")]);
    assert!(scene_rules(&report(&near_added, &p, &original)).is_empty());
    assert_eq!(
        scene_rules(&report(&near_added, &p, &added)),
        [(0, Rule::SceneStart)]
    );
}

#[test]
fn ass_merged_window_uses_format_edges_and_preserves_actual_cut_times() {
    let p = profile();
    let s = cuts(&[1003, 1254]); // The 1 ms gap has no representable ASS endpoint.
    let d = document(&[(1000, 3500, "Grid")]);
    let context = crate::quality::Evaluation::from(&p).with_format(subtitle_formats::Format::Ass);
    let report = evaluate_with_scenes(&d, context, &s, |_, _| Ok(())).unwrap();
    let finding = report
        .findings
        .iter()
        .find(|f| f.rule == Rule::SceneStart)
        .unwrap();
    assert_eq!(
        finding.expected,
        "Endpoint outside (900, 1410) ms; outer edges allowed"
    );
    assert!(
        finding
            .explanation
            .contains("cuts 00:00:01,003, 00:00:01,254")
    );

    let window = evidence(finding);
    assert_eq!(window.left_ms, "900");
    assert_eq!(window.right_ms, "1410");
    assert_eq!(window.cut_count, 2);
    assert_eq!(window.timecodes, ["00:00:01,003", "00:00:01,254"]);

    // Compare every representable endpoint around the cuts to their original open buffers.
    let windows = Windows::for_format(&p, &s, context.format, || Ok(())).unwrap();
    for time in (890..=1420).step_by(10) {
        let inside_raw = (903 < time && time < 1153) || (1154 < time && time < 1404);
        assert_eq!(
            windows.containing(time).is_some(),
            inside_raw,
            "at {time} ms"
        );
    }
    let proposal =
        timing_fix::propose(d, context, &s, timing_fix::Request::default(), || Ok(())).unwrap();
    let unit = &proposal.units()[0];
    assert_eq!(unit.endpoints[0].after.start_ms, 1410);
    assert_eq!(unit.cut_timecodes, ["00:00:01,003", "00:00:01,254"]);
}

#[test]
fn dense_windows_report_the_count_and_bounding_cuts() {
    let p = profile();
    let s = cuts(&(1000..1020).collect::<Vec<_>>());
    let d = document(&[(950, 3500, "Dense")]);
    let r = report(&d, &p, &s);
    let finding = r
        .findings
        .iter()
        .find(|f| f.rule == Rule::SceneStart)
        .unwrap();
    assert!(
        finding
            .explanation
            .contains("20 consecutive cuts from 00:00:01,000 through 00:00:01,019")
    );
    let proposal = plan(&d, &p, &s);
    let window = evidence(finding);
    assert_eq!(window.cut_count, 20);
    assert_eq!(window.timecodes, ["00:00:01,000", "00:00:01,019"]);
    let u = &proposal.units()[0];
    assert_eq!(u.cut_timecodes, ["00:00:01,000", "00:00:01,019"]);
    assert!(u.effects_text.iter().any(|e| e.text.contains("20 cuts")));
}

#[test]
fn ordered_bounded_scene_inputs_and_cancellation_are_enforced() {
    let p = profile();
    let d = document(&[(950, 3000, "Text")]);
    for s in [
        cuts(&[1000, 1000]),
        cuts(&[2000, 1000]),
        cuts(&(0..100001).collect::<Vec<_>>()),
    ] {
        assert!(
            timing_fix::propose(d.clone(), (&p).into(), &s, Default::default(), || Ok(())).is_err()
        );
    }
    let mut count = 0;
    let result = timing_fix::propose(d, (&p).into(), &cuts(&[1000]), Default::default(), || {
        count += 1;
        if count >= 5 {
            Err(Error::Cancelled)
        } else {
            Ok(())
        }
    });
    assert!(matches!(result, Err(Error::Cancelled)));
}

#[test]
fn known_cut_after_endpoint_produces_a_finding_under_partial_coverage() {
    let mut p = profile();
    p.timing.scene_before_ms = 130;
    let d = document(&[(9_950, 12_000, "The next cut is within the before buffer")]);
    let partial = report(&d, &p, &Scenes::Provisional(vec![ms(10_050)]));
    assert_eq!(partial.scene_coverage, SceneCoverage::Partial);
    assert!(!partial.complete);
    assert_eq!(scene_rules(&partial), [(0, Rule::SceneStart)]);
    let finding = partial
        .findings
        .iter()
        .find(|f| f.rule == Rule::SceneStart)
        .unwrap();
    assert!(finding.explanation.contains("00:00:10,050"));
    assert!(finding.explanation.contains("Only known provisional cuts"));
    assert!(evidence(finding).provisional);
    let absent = report(&d, &p, &Scenes::Provisional(vec![]));
    assert!(!absent.complete);
    assert!(scene_rules(&absent).is_empty());
}
