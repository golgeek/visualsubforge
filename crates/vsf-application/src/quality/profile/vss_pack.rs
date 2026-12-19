//! The supported subset of the twelve FR/EN INIs in the recovered VSS pack.
use super::{DurationRule, LineRule, Profile, Rules, SpeedBasis, SpeedRule, Timing};
use crate::language::{Language, Settings};
use std::sync::LazyLock;

const PACK_SHA256: &str = "8dc985d2ea63a326715a7f5b514b794bf6c2b27fa24a9cc6e13f54efeab1efdd";

pub(super) static PROFILES: LazyLock<Vec<Profile>> = LazyLock::new(|| {
    let mut profiles = Vec::with_capacity(12);
    // The INIs specify milliseconds directly for each region.
    for (level, region, gap_ms, cut_ms) in [
        (2, "UK", 120, 80),
        (2, "US", 125, 83),
        (3, "UK", 160, 120),
        (3, "US", 167, 125),
        (4, "UK", 240, 120),
        (4, "US", 250, 125),
    ] {
        let (min_ms, max_ms) = if region == "UK" {
            (800, 5000)
        } else {
            (792, 5005)
        };
        let max_rs = if level == 4 { 31 } else { 35 };
        for (edition, language, dictionary) in [
            ("FR", "fr", Language::French),
            ("EN", "en", Language::EnglishUs),
        ] {
            // SW3_UK_FR retains the earlier 37/40 line thresholds.
            let (preferred, strict) = if edition == "FR" && (level, region) != (3, "UK") {
                (36, 38)
            } else {
                (37, 40)
            };
            let mut limitations = vec![
                "Duration checks use the strict bounds. Historical short-cue exemptions and tolerances are unavailable.".into(),
                "Cut margins are checked with VSF's endpoint rules. Historical scene filters, cut sequences and sticky blanks are unavailable.".into(),
                "Legacy dictionaries and typography, case, dialogue, tag and linguistic line-splitting rules are outside this subset.".into(),
            ];
            if level >= 3 {
                limitations
                    .push("The historical consecutive-fast-subtitle check is unavailable.".into());
            }
            if level == 4 {
                limitations.push("Line checks use character counts. The 454-pixel line-width check is unavailable.".into());
            }
            let rules = Rules {
                duration: DurationRule {
                    enabled: true,
                    minimum_ms: min_ms,
                    maximum_ms: max_ms,
                },
                speed: SpeedRule {
                    enabled: true,
                    minimum_rs: Some(5),
                    maximum_rs_exclusive: Some(max_rs),
                    minimum_cps: None,
                    maximum_cps: None,
                },
                lines: LineRule {
                    enabled: true,
                    maximum_lines: 2,
                    single_line_preferred: preferred,
                    maximum_characters: strict,
                },
                gaps: true,
                empty: true,
            };
            profiles.push(Profile {
                id: format!("sw{level}-{region}-{edition}-subset").to_ascii_lowercase(),
                name: format!("SW{level} {region} {edition} — VSS pack subset"),
                publisher: "VisualSubForge".into(),
                source: format!("VisualSubSync.zip (SHA-256 {PACK_SHA256}), VisualSubSync/presets/SW{level}_{region}_{edition}.ini"),
                language: language.into(),
                speed_basis: SpeedBasis::VssOverlapV1,
                timing: Timing {
                    cue_gap_ms: gap_ms,
                    scene_before_ms: cut_ms,
                    scene_after_ms: cut_ms,
                },
                rules,
                language_tools: Settings {
                    dictionary,
                    ..Settings::default()
                },
                limitations,
                ..Profile::default()
            });
        }
    }
    profiles
});
