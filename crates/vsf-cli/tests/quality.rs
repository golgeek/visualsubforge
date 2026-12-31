use std::{
    fs,
    process::{Command, Output},
};
use vsf_application::quality::{self, Profile};

fn run(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(args)
        // The checker must never discover/decode media.
        .env("VSF_FFMPEG", "/missing-ffmpeg")
        .env("VSF_FFPROBE", "/missing-ffprobe")
        .output()
        .unwrap()
}

#[test]
fn english_french_language_profiles_check_all_formats_without_desktop_preferences_or_source_writes()
{
    use vsf_application::{language::Language, subtitle_file};
    let dir = tempfile::tempdir().unwrap();
    for language in [Language::EnglishUs, Language::French] {
        let mut profile = Profile::default().custom("language-cli".into(), "Language CLI".into());
        profile.language_tools.dictionary = language;
        profile.language_tools.spelling = true;
        profile.rules.duration.enabled = false;
        profile.rules.speed.enabled = false;
        profile.rules.lines.enabled = false;
        profile.rules.gaps = false;
        profile.timing.scene_before_ms = 0;
        profile.timing.scene_after_ms = 0;
        let preset = dir.path().join("language.vsfpreset");
        quality::write_profile(&preset, &profile).unwrap();
        let typo = if language == Language::French {
            "bonjor"
        } else {
            "helo"
        };
        for (extension, template) in [
            ("srt", "1\n00:00:01,001 --> 00:00:04,999\nHello\n\n"),
            (
                "ass",
                include_str!("../../../tests/fixtures/subtitles/styles.ass"),
            ),
            (
                "ssa",
                include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
            ),
        ] {
            let line = format!(r"{{\i1}}😀 {typo}{{\i0}}");
            let source = template
                .replace("Hello", &line)
                .replace("Red title", &line)
                .replace(r"Second line\N世界", &line);
            let parsed = subtitle_file::parse_document(source.as_bytes(), Some(extension)).unwrap();
            let path = dir.path().join(format!("input.{extension}"));
            fs::write(&path, &source).unwrap();
            let args = [
                "check",
                "--subtitles",
                path.to_str().unwrap(),
                "--profile",
                preset.to_str().unwrap(),
            ];
            let output = run(&[args.as_slice(), &["--json"]].concat());
            assert_eq!(
                output.status.code(),
                Some(1),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let report: quality::Report = serde_json::from_slice(&output.stdout).unwrap();
            assert!(
                report.complete
                    && report.language_coverage.enabled
                    && !report.language_coverage.personalized
            );
            assert_eq!(report.findings.len(), parsed.document.cues().len());
            assert!(
                report
                    .findings
                    .iter()
                    .all(|f| f.rule == quality::Rule::Spelling
                        && f.language.as_ref().is_some_and(|d| d.word == typo
                            && d.start == 8
                            && d.end == 8 + typo.len() as u32))
            );
            let output = run(&args);
            let human = String::from_utf8(output.stdout).unwrap();
            assert!(human.contains(language.name()) && human.contains(&format!("Text \"{typo}\"")));
            assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
        }
    }
}

#[test]
fn check_cli_matches_shared_report_preserves_inputs_and_distinguishes_partial_coverage() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("input.srt");
    let source = "\u{feff}007\r\n00:00:00,000 --> 00:00:02,500\r\n<i>Thirty five characters of dialogue.</i>\r\n\r\n";
    fs::write(&path, source).unwrap();
    let parsed = vsf_application::subtitle_file::parse(source.as_bytes()).unwrap();
    let expected = quality::evaluate(&parsed.document, &Profile::default(), |_, _| Ok(())).unwrap();
    assert_eq!(expected.metrics[0].characters, 35);
    assert!(expected.findings.is_empty());
    let output = run(&[
        "check",
        "--subtitles",
        path.to_str().unwrap(),
        "--profile",
        "vsf-default",
        "--json",
    ]);
    assert_eq!(
        output.status.code(),
        Some(3),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.stderr.is_empty());
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap(),
        serde_json::to_value(&expected).unwrap()
    );
    let output = run(&[
        "check",
        "--subtitles",
        path.to_str().unwrap(),
        "--profile",
        "sw3-uk-vo-subset",
    ]);
    assert_eq!(output.status.code(), Some(3));
    let human = String::from_utf8(output.stdout).unwrap();
    assert!(human.starts_with("SW3 UK EN"));
    assert!(human.contains("0 findings"));
    assert!(human.contains("partial"));
    assert!(human.contains("Not checked:"));
    assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
    assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    assert!(!expected.complete);
    assert_eq!(
        expected.scene_coverage,
        quality::scene::SceneCoverage::NoMedia
    );
    // Text-only checking must be explicit; missing media cannot silently pass
    // a policy whose nonzero scene buffers request endpoint checks.
    let mut text_only = Profile::default().custom("text-only".into(), "Text only".into());
    text_only.timing.scene_before_ms = 0;
    text_only.timing.scene_after_ms = 0;
    let preset = dir.path().join("text-only.vsfpreset");
    quality::write_profile(&preset, &text_only).unwrap();
    let output = run(&[
        "check",
        "--subtitles",
        path.to_str().unwrap(),
        "--profile",
        preset.to_str().unwrap(),
        "--json",
    ]);
    assert_eq!(output.status.code(), Some(0));
    let report: quality::Report = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report.schema_version, 3);
    assert!(report.complete);
    assert_eq!(
        report.scene_coverage,
        quality::scene::SceneCoverage::NotRequired
    );
    assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
}

#[test]
fn imported_profiles_and_errors_have_documented_exit_codes_without_file_changes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("input.srt");
    let source = "1\n00:00:00,000 --> 00:00:00,500\nShort\n";
    fs::write(&path, source).unwrap();
    let profile_path = dir.path().join("custom.vsfpreset");
    let mut p = Profile::default().custom("custom".into(), "Custom example".into());
    p.rules.speed.enabled = false;
    p.timing.scene_before_ms = 0;
    p.timing.scene_after_ms = 0;
    quality::write_profile(&profile_path, &p).unwrap();
    let preset = fs::read(&profile_path).unwrap();
    let args = [
        "check",
        "--subtitles",
        path.to_str().unwrap(),
        "--profile",
        profile_path.to_str().unwrap(),
        "--json",
    ];
    let output = run(&args);
    assert_eq!(output.status.code(), Some(1));
    let report: quality::Report = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report.findings.len(), 1);
    assert_eq!(report.findings[0].rule, quality::Rule::DurationShort);
    assert_eq!(fs::read(&profile_path).unwrap(), preset);
    fs::write(&profile_path, b"{\"version\":999}").unwrap();
    let output = run(&args);
    assert_eq!(output.status.code(), Some(2));
    assert!(output.stdout.is_empty());
    assert!(!output.stderr.is_empty());
    assert_eq!(fs::read(&path).unwrap(), source.as_bytes());
    quality::write_profile(&profile_path, &p).unwrap();
    fs::write(&path, b"not SRT").unwrap();
    assert_eq!(run(&args).status.code(), Some(2));
    fs::remove_file(&path).unwrap();
    assert_eq!(run(&args).status.code(), Some(5));
    assert_eq!(
        run(&["check", "--subtitles", "missing.srt"]).status.code(),
        Some(2)
    );
    assert_eq!(run(&["check", "--help"]).status.code(), Some(0));
}

#[test]
fn check_and_stats_read_ass_ssa_without_losing_source_or_changing_metric_policy() {
    use quality::statistics::{self, Selection};
    for (extension, source) in [
        (
            "ass",
            include_str!("../../../tests/fixtures/subtitles/styles.ass"),
        ),
        (
            "ssa",
            include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(format!("input.{extension}"));
        fs::write(&path, source).unwrap();
        let parsed =
            vsf_application::subtitle_file::parse_document(source.as_bytes(), Some(extension))
                .unwrap();
        let expected =
            quality::evaluate(&parsed.document, &Profile::default(), |_, _| Ok(())).unwrap();
        let expected_stats =
            statistics::summarize(expected.clone(), Selection::default(), || Ok(())).unwrap();
        for (command, expected) in [
            ("check", serde_json::to_value(expected).unwrap()),
            ("stats", serde_json::to_value(expected_stats).unwrap()),
        ] {
            let output = run(&[
                command,
                "--subtitles",
                path.to_str().unwrap(),
                "--profile",
                "vsf-default",
                "--json",
            ]);
            assert_eq!(
                output.status.code(),
                Some(3),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap(),
                expected
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), source);
        }
    }
}

#[test]
fn legacy_checks_and_statistics_accept_a_deterministic_override_without_changing_input() {
    use vsf_application::encoding::Codec;
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("legacy.srt");
    let bytes = Codec::Central
        .encode("1\n00:00:01,000 --> 00:00:04,000\nPříští vlak\n\n")
        .unwrap();
    fs::write(&path, &bytes).unwrap();
    for command in ["check", "stats"] {
        let mut args = vec![
            command,
            "--subtitles",
            path.to_str().unwrap(),
            "--profile",
            "vsf-default",
            "--json",
        ];
        let auto = run(&args);
        assert!(
            String::from_utf8_lossy(&auto.stderr).contains("Guessed"),
            "{auto:?}"
        );
        args.extend(["--encoding", "windows-1250"]);
        let chosen = run(&args);
        assert!(
            String::from_utf8_lossy(&chosen.stderr).contains("windows-1250"),
            "{chosen:?}"
        );
        assert!(
            serde_json::from_slice::<serde_json::Value>(&chosen.stdout).is_ok(),
            "{chosen:?}"
        );
        args.pop();
        args.push("utf-8");
        assert_eq!(run(&args).status.code(), Some(2));
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
}

#[test]
fn archived_sw2_and_custom_line_limits_differ_on_the_same_captions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("limits.srt");
    let source = include_bytes!("../../../tests/fixtures/subtitles/preset-boundaries.srt");
    fs::write(&path, source).unwrap();
    // Isolate only the two line limits. This does not emulate VSS script execution.
    let mut profile = Profile::builtin("sw2-uk-fr-subset")
        .unwrap()
        .custom("line-comparison".into(), "Line comparison".into());
    profile.rules.lines.single_line_preferred = 37;
    profile.rules.lines.maximum_characters = 40;
    let preset = dir.path().join("lines.vsfpreset");
    quality::write_profile(&preset, &profile).unwrap();
    let findings = |id: &str| {
        let output = run(&[
            "check",
            "--subtitles",
            path.to_str().unwrap(),
            "--profile",
            id,
            "--json",
        ]);
        assert_eq!(
            output.status.code(),
            Some(3),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let report: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        report["findings"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| serde_json::json!([f["cueIndex"], f["rule"], f["severity"]]))
            .collect::<Vec<_>>()
    };
    // Gaps 119/120/121 ms and RS 35/34 straddle the same two thresholds.
    let gap = serde_json::json!([0, "gap", "violation"]);
    let speed = serde_json::json!([2, "rs_high", "violation"]);
    assert_eq!(
        findings("sw2-uk-fr-subset"),
        [
            serde_json::json!([0, "line_length", "advisory"]),
            gap.clone(),
            serde_json::json!([1, "line_length", "violation"]),
            speed.clone()
        ]
    );
    assert_eq!(findings(preset.to_str().unwrap()), [gap, speed]);
    assert_eq!(fs::read(path).unwrap(), source);
}
