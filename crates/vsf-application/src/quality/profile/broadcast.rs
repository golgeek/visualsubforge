//! Offline editing aids. See docs/studio-profiles.md for scope and sources.
use super::{DurationRule, LineRule, Profile, SpeedRule, TextAlgorithm, Timing};
use crate::language::Language;
use std::sync::LazyLock;

#[rustfmt::skip]
pub(super) static PROFILES: LazyLock<Vec<Profile>> = LazyLock::new(|| {
    // id, name, language, source, limitations, columns, cps, duration, (gap, before, after) in ms
    let rows = [
        ("generic", "Generic template · 25 fps", "und", "VSF Studio · 25 fps", "Example only. Customize a copy for your client.", 42, Some(17), (840,7000), (80,0,0)),
        ("netflix-fr", "Netflix FR · Adults · 25 fps", "fr", "Netflix · French (France) I.4, I.19, II.4 · General §1,4 · Timing", "French (France). Check shot changes, audio, glyphs and editorial rules manually.", 42, Some(17), (840,7000), (80,0,0)),
        ("netflix-fr-kids", "Netflix FR · Children · 25 fps", "fr", "Netflix · French (France) I.4, I.19, II.4 · General §1,4 · Timing", "French (France). Check shot changes, audio, glyphs and editorial rules manually.", 42, Some(13), (840,7000), (80,0,0)),
        ("netflix-fr-sdh", "Netflix FR · SDH adults · 25 fps", "fr", "Netflix · French (France) I.4, I.19, II.4 · General §1,4 · Timing", "French (France). Check shot changes, audio, glyphs and editorial rules manually.", 42, Some(20), (840,7000), (80,0,0)),
        ("netflix-fr-sdh-kids", "Netflix FR · SDH children · 25 fps", "fr", "Netflix · French (France) I.4, I.19, II.4 · General §1,4 · Timing", "French (France). Check shot changes, audio, glyphs and editorial rules manually.", 42, Some(17), (840,7000), (80,0,0)),
        ("prime", "Prime Video · Adults · 25 fps", "und", "Prime Video Subtitling Guidelines · 2026-12-09 · Technical Requirements", "General targets, not rejection limits. Check language rules and exceptions manually.", 42, Some(17), (840,7000), (80,0,0)),
        ("prime-kids", "Prime Video · Children · 25 fps", "und", "Prime Video Subtitling Guidelines · 2026-12-09 · Technical Requirements", "General targets, not rejection limits. Check language rules and exceptions manually.", 42, Some(13), (840,7000), (80,0,0)),
        ("paramount-stl", "Paramount · EBU STL · 25 fps", "und", "Paramount Onboarding Portal · General Requirements / EBU STL", "Not US linear captions. Review sync, padding and shot changes.", 37, Some(18), (800,6000), (80,80,80)),
        ("tf1-fr", "TF1 FR · VM / SDH · 25 fps", "fr", "TF1 · PAD v7.3 §4.3, 6.3", "Two lines and the one-hour ceiling are VSF limits. Check SDH lead-in, GSI and audio.", 36, None, (600,3600000), (160,120,80)),
        ("arte-fr", "ARTE FR · Subtitles · 25 fps", "fr", "ARTE GEIE · v2-01-03 §4.3.6–11", "Recorded programmes only. Review colour capacity, initial blank TTI, cuts and variable SDH speeds.", 37, None, (1000,10000), (200,160,160)),
        ("arte-fr-sdh", "ARTE FR · SDH · 25 fps", "fr", "ARTE GEIE · v2-01-03 §4.3.6–11", "Recorded programmes only. Review colour capacity, initial blank TTI, cuts and variable SDH speeds.", 37, None, (1000,10000), (80,160,160)),
        ("canal-fr", "CANAL+ FR · Line limits · 25 fps", "fr", "CANAL+ · PAD v7.1 · 2017-12 · p. 14", "Historical line limits only. Check the current contract and the separate STL profile.", 37, None, (0,0), (0,0,0)),
    ];
    rows.into_iter().map(|(slug, name, language, source, note, columns, cps, (min, max), (gap, before, after))| {
        let mut p = Profile {
            id: format!("studio-{slug}"), name: name.into(), language: language.into(),
            publisher: "VSF Studio".into(), source: source.into(),
            limitations: vec!["25 fps only. Partial checks, not delivery approval.".into(), note.into()],
            text_algorithm: TextAlgorithm::VisibleUtf16V1,
            timing: Timing { cue_gap_ms: gap, scene_before_ms: before, scene_after_ms: after },
            ..Profile::default()
        };
        if language == "fr" { p.language_tools.dictionary = Language::French; }
        p.rules.duration = DurationRule { enabled: min != 0, minimum_ms: min.max(1), maximum_ms: max.max(1) };
        p.rules.lines = LineRule { enabled: true, maximum_lines: 2, single_line_preferred: columns, maximum_characters: columns };
        p.rules.speed = SpeedRule { enabled: cps.is_some(), minimum_rs: None, maximum_rs_exclusive: None, minimum_cps: None, maximum_cps: cps };
        p.rules.gaps = gap != 0;
        p
    }).collect()
});
