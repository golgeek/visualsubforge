use super::*;
use crate::quality::{Profile, evaluate};
use subtitle_formats::Format;

fn ms(value: u64) -> Milliseconds {
    Milliseconds::new(value).unwrap()
}

fn document(rows: &[(u64, u64, &str)]) -> Document {
    Document::new(
        rows.iter()
            .enumerate()
            .map(|(index, &(start, end, text))| {
                Cue::new(CueId(index as u64 + 1), ms(start), ms(end), text.into()).unwrap()
            })
            .collect(),
    )
    .unwrap()
}

const TEXT: &str = "123456789012345678901234567890123456";

fn custom_profile() -> Profile {
    Profile::default().custom("fit-end-test".into(), "Fit end test".into())
}

#[test]
fn moves_toward_rs_twenty_in_both_directions() {
    let profile = Profile::default();
    for before in [1400, 2700, 3300, 4100] {
        let doc = document(&[(1000, before, TEXT)]);
        let fit = fit_end(&doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
        assert_eq!(fit.end_ms, ms(3300));
        assert_eq!(fit.after_rs, Some(20.0));
        assert_eq!(fit.before_rs.is_none(), before == 1400);
        assert_eq!(fit.limit, None);
        assert_eq!(doc.cues()[0].end(), ms(before));
    }
}

#[test]
fn the_first_forward_limit_wins_on_the_format_grid() {
    let profile = Profile::default();
    let context = Evaluation::from(&profile).with_format(Format::Ass);
    // Input order deliberately differs from chronological order.
    let doc = document(&[(3100, 4000, "Next cue"), (1000, 2700, TEXT)]);
    let virtual_eof = Some(ms(3150));
    let plan =
        |scenes: &Scenes, media_end| fit_end(&doc, context, scenes, CueId(2), media_end).unwrap();
    let gap = plan(&Scenes::Complete(vec![ms(3213)]), virtual_eof);
    assert_eq!(gap.end_ms, ms(3020));
    assert_eq!(
        gap.limit,
        Some(FitEndLimit::NextCue {
            number: 1,
            gap_ms: 80
        })
    );
    let shot = plan(&Scenes::Provisional(vec![ms(3123)]), virtual_eof);
    assert_eq!(shot.end_ms, ms(2990));
    assert_eq!(shot.limit, Some(FitEndLimit::ShotChange(ms(3123))));
    assert_eq!(shot.scene_coverage, SceneCoverage::Partial);
    let media = plan(&Scenes::Complete(vec![]), Some(ms(2905)));
    assert_eq!(media.end_ms, ms(2900));
    assert_eq!(media.limit, Some(FitEndLimit::MediaEnd));

    let blocked = plan(&Scenes::Complete(vec![ms(2780)]), virtual_eof);
    assert_eq!(blocked.end_ms, ms(2700));
    assert_eq!(blocked.limit, Some(FitEndLimit::ShotChange(ms(2780))));
}

#[test]
fn shortening_chooses_a_legal_endpoint_outside_the_shot_buffer() {
    let profile = Profile::default();
    let doc = document(&[(1000, 4700, TEXT)]);
    let scenes = Scenes::Complete(vec![ms(3333)]);
    let fit = fit_end(&doc, (&profile).into(), &scenes, CueId(1), None).unwrap();
    assert_eq!(fit.end_ms, ms(3203));
    assert_eq!(fit.limit, Some(FitEndLimit::ShotChange(ms(3333))));
}

#[test]
fn shortening_improves_an_existing_gap_even_if_the_full_gap_would_worsen_rs() {
    let profile = Profile::default();
    let limit = Some(FitEndLimit::NextCue {
        number: 2,
        gap_ms: 80,
    });
    for (original, next, expected) in [
        (3320, 3340, 3300), // Partial gap at RS 20.
        (3340, 3370, 3290), // Prefer repairing the gap when RS improves.
        (3350, 3290, 3290), // Clear the overlap before permitting a partial gap.
    ] {
        let doc = document(&[(1000, original, TEXT), (next, 4400, "Next")]);
        let fit = fit_end(&doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
        assert_eq!(fit.end_ms, ms(expected));
        assert_eq!(fit.limit, limit);
        assert!((fit.after_rs.unwrap() - 20.0).abs() < (fit.before_rs.unwrap() - 20.0).abs());
        assert!(fit.end_ms.get() < original);
        assert!(fit.end_ms.get() <= next);
    }
}

#[test]
fn extension_reserves_the_full_gap_even_if_the_original_gap_is_too_small() {
    let profile = Profile::default();
    let doc = document(&[(1000, 2700, TEXT), (2750, 4400, "Next")]);
    let fit = fit_end(&doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
    assert_eq!(fit.end_ms, ms(2700));
    assert_eq!(fit.after_rs, fit.before_rs);
    assert_eq!(
        fit.limit,
        Some(FitEndLimit::NextCue {
            number: 2,
            gap_ms: 80,
        })
    );
}

#[test]
fn does_not_overshoot_to_a_worse_reading_speed() {
    let mut profile = custom_profile();
    profile.rules.speed.maximum_cps = None;
    profile.rules.speed.maximum_rs_exclusive = None;
    let doc = document(&[(0, 6000, &"x".repeat(60)), (2000, 8000, "Next")]);
    let fit = fit_end(&doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
    // 1920 ms is closer to the ideal time than 6000 ms, but RS 42.25 is
    // further from 20 than RS 10.91.
    assert_eq!(fit.end_ms, ms(6000));
    assert_eq!(fit.after_rs, fit.before_rs);
}

#[test]
fn the_profile_can_constrain_a_trim_or_allow_a_partial_extension() {
    let profile = Profile::default();
    let plan =
        |doc: &Document| fit_end(doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
    let trim = plan(&document(&[(1000, 2500, "Hi")]));
    assert_eq!(trim.end_ms, ms(1800));
    assert_eq!(trim.limit, Some(FitEndLimit::Profile));
    let partial = plan(&document(&[(1000, 4000, &"x".repeat(200))]));
    assert_eq!(partial.end_ms, ms(8000));
    assert_eq!(partial.limit, Some(FitEndLimit::Profile));
    assert!(partial.after_rs.unwrap() < partial.before_rs.unwrap());
}

#[test]
fn overlap_counting_uses_the_checker_reading_start_and_exact_grid() {
    let mut profile = custom_profile();
    profile.speed_basis = SpeedBasis::VssOverlapV1;
    let context = Evaluation::from(&profile).with_format(Format::Ass);
    let doc = document(&[(10, 1800, "Prior"), (100, 2600, TEXT)]);
    let report = evaluate(&doc, context, |_, _| Ok(())).unwrap();
    let fit = fit_end(&doc, context, &Scenes::NoMedia, CueId(2), None).unwrap();
    assert_eq!(fit.before_rs, report.metrics[1].rs.value());
    assert_eq!(fit.end_ms, ms(2950));
    assert_eq!(fit.limit, Some(FitEndLimit::FormatPrecision));
}

#[test]
fn refuses_to_slow_a_neighbour_already_below_the_minimum() {
    let mut profile = custom_profile();
    profile.speed_basis = SpeedBasis::VssOverlapV1;
    profile.rules.speed.maximum_cps = None;
    profile.rules.speed.maximum_rs_exclusive = None;
    profile.timing.cue_gap_ms = 0;
    let doc = document(&[(0, 14000, &"x".repeat(60)), (2200, 16000, "Next")]);
    let fit = fit_end(&doc, (&profile).into(), &Scenes::NoMedia, CueId(1), None).unwrap();
    assert_eq!(fit.end_ms, ms(14000));
    assert_eq!(fit.limit, Some(FitEndLimit::NeighbourSpeed { number: 2 }));
}

#[test]
fn uses_format_text_rules_and_refuses_timed_or_ambiguous_spans() {
    let profile = Profile::default();
    let plan = |doc: &Document, format| {
        fit_end(
            doc,
            Evaluation::from(&profile).with_format(format),
            &Scenes::NoMedia,
            CueId(1),
            None,
        )
        .unwrap()
    };
    let webvtt = plan(
        &document(&[(1000, 1700, "<v Speaker>Hi &amp; bye")]),
        Format::WebVtt,
    );
    assert_eq!(webvtt.end_ms, ms(1900));
    assert_eq!(webvtt.after_rs, Some(20.0));
    let empty = plan(&document(&[(1000, 1700, "<i>&nbsp;</i>")]), Format::WebVtt);
    assert_eq!(empty.limit, Some(FitEndLimit::EmptyText));
    let timed = plan(&document(&[(1000, 1700, r"{\k25}Timed")]), Format::Ass);
    assert_eq!(timed.limit, Some(FitEndLimit::AmbiguousMarkup));
    let nested = plan(
        &document(&[(1000, 3000, TEXT), (1800, 2700, "Nested")]),
        Format::Srt,
    );
    assert_eq!(nested.limit, Some(FitEndLimit::OverlappingCues));
}
