//! Protect the historical profile while adding opt-in styled subtitle tools.
use serde_json::Value;
use std::{fs, process::Command};
use vsf_application::subtitle_file;

const SCENE: &str = include_str!("../../../tests/fixtures/subtitles/station.ass");

#[test]
fn format_round_trips_preserve_cues_and_opaque_fields() {
    for (ext, source) in [
        ("ass", SCENE),
        (
            "srt",
            include_str!("../../../tests/fixtures/subtitles/station.srt"),
        ),
        (
            "ssa",
            include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
        ),
        (
            "ass",
            include_str!("../../../tests/fixtures/subtitles/embedded-font.ass"),
        ),
        (
            "vtt",
            include_str!("../../../tests/fixtures/subtitles/styles.vtt"),
        ),
        ("srt", "1\r\n00:00:00,001 --> 00:00:01,999\r\nWest Gate\r\n"),
    ] {
        let parsed = subtitle_file::parse_document(source.as_bytes(), Some(ext)).unwrap();
        // SRT serialization canonicalizes the final separator. Unchanged
        // file bytes are a separate contract at the save boundary.
        let expected = if ext == "srt" {
            format!(
                "{source}{}",
                if source.contains("\r\n") {
                    "\r\n"
                } else {
                    "\n"
                }
            )
        } else {
            source.to_owned()
        };
        assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), expected);
    }
    let mixed = SCENE.replace('\r', "").replacen('\n', "\r\n", 3);
    let parsed = subtitle_file::parse_document(mixed.as_bytes(), Some("ass")).unwrap();
    assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), mixed);
}

fn report(source: &str, args: &[&str]) -> Value {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("scene.ass");
    fs::write(&path, source).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(args)
        .args(["--profile", "vsf-default", "--json", "--subtitles"])
        .arg(&path)
        .output()
        .unwrap();
    assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
    assert!(
        matches!(output.status.code(), Some(0 | 1 | 3)),
        "{output:?}"
    );
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn default_timing_review_distinguishes_nested_events_from_speech_alone() {
    let short = SCENE
        .lines()
        .take_while(|line| !line.contains(r"{\p1}"))
        .collect::<Vec<_>>();
    let speech = short
        .iter()
        .copied()
        .filter(|line| !line.contains("West Gate"))
        .collect::<Vec<_>>()
        .join("\n");
    let nested = short.join("\n");
    let timing = ["fix", "timing", "--fix", "gaps", "--without-scenes"];
    let overlaps = |text| {
        report(text, &["check"])["findings"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|f| f["rule"] == "overlap")
            .map(|f| f["measured"].as_f64().unwrap())
            .collect::<Vec<_>>()
    };
    assert_eq!(overlaps(&speech), [-100.0]);
    assert_eq!(
        report(&speech, &timing)["changes"][0]["endpoints"][0]["after"]["endMs"],
        2820
    );
    assert_eq!(overlaps(&nested), [-5000.0, -3100.0]);
    let review = report(&nested, &timing);
    assert!(review["changes"].as_array().unwrap().is_empty());
    assert!(!review["manual"].as_array().unwrap().is_empty());
}

#[test]
fn historical_source_count_includes_the_vector_path() {
    let result = report(SCENE, &["check"]);
    let findings = result["findings"].as_array().unwrap();
    for (rule, measured) in [("cps_high", 25.5), ("line_length", 51.0)] {
        assert!(
            findings
                .iter()
                .any(|f| f["cueIndex"] == 3 && f["rule"] == rule && f["measured"] == measured),
            "{findings:?}"
        );
    }
}

#[test]
fn visible_profile_round_trips_and_agrees_across_checks_preview_and_stats() {
    use vsf_application::quality::{self, profile::TextAlgorithm, timing_metrics::Context};
    let temp = tempfile::tempdir().unwrap();
    let preset = temp.path().join("visible.vsfpreset");
    let path = temp.path().join("station.ass");
    let mut profile = quality::Profile::default().custom("display".into(), "On screen".into());
    let hash = profile.fingerprint().unwrap();
    profile.text_algorithm = TextAlgorithm::VisibleUtf16V1;
    assert_ne!(profile.fingerprint().unwrap(), hash);
    quality::write_profile(&preset, &profile).unwrap();
    assert_eq!(quality::read_profile(&preset).unwrap(), profile);
    fs::write(&path, SCENE).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(["check", "--subtitles"])
        .arg(&path)
        .arg("--profile")
        .arg(&preset)
        .arg("--json")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(3), "{output:?}");
    let result: quality::Report = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(result.profile, profile);
    assert_eq!(result.metrics[3].characters, 0);
    assert!(result.metrics[3].cps.value().is_none());
    assert!(!result.findings.iter().any(|f| f.cue_index == 3));
    assert_eq!(result.metrics[5].characters, 10);
    let parsed = subtitle_file::parse_document(SCENE.as_bytes(), Some("ass")).unwrap();
    let cue = &parsed.document.cues()[5];
    let timing = Context::prepare_with_algorithm(
        &parsed.document,
        cue.id(),
        parsed.source.format(),
        profile.speed_basis,
        profile.text_algorithm,
    )
    .unwrap();
    let rates = timing.measure(cue.start(), cue.end()).unwrap();
    assert_eq!(rates.cps, result.metrics[5].cps);
    assert_eq!(rates.rs, result.metrics[5].rs);
    let summary = quality::statistics::summarize(
        result,
        quality::statistics::Selection {
            range: None,
            excluded: vec![],
        },
        || Ok(()),
    )
    .unwrap()
    .summary;
    assert_eq!(summary.cps.count, 5);
    assert_eq!(summary.empty_text_cues, 1);
    assert_eq!(fs::read(&path).unwrap(), SCENE.as_bytes());
}
