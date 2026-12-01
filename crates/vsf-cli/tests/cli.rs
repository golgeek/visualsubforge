use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    time::{Duration, Instant},
};

struct Running {
    child: Child,
    stdout: tempfile::NamedTempFile,
    stderr: tempfile::NamedTempFile,
}
impl Running {
    fn start(command: &mut Command) -> Self {
        let stdout = tempfile::NamedTempFile::new().unwrap();
        let stderr = tempfile::NamedTempFile::new().unwrap();
        let child = command
            .stdin(Stdio::null())
            .stdout(stdout.as_file().try_clone().unwrap())
            .stderr(stderr.as_file().try_clone().unwrap())
            .spawn()
            .unwrap();
        Self {
            child,
            stdout,
            stderr,
        }
    }
    fn finish(mut self) -> Output {
        let started = Instant::now();
        let status = loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                break status;
            }
            assert!(
                started.elapsed() < Duration::from_secs(90),
                "CLI exceeded test deadline"
            );
            std::thread::sleep(Duration::from_millis(10));
        };
        assert!(self.stdout.as_file().metadata().unwrap().len() < 1_000_000);
        assert!(self.stderr.as_file().metadata().unwrap().len() < 1_000_000);
        Output {
            status,
            stdout: fs::read(self.stdout.path()).unwrap(),
            stderr: fs::read(self.stderr.path()).unwrap(),
        }
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
fn vsf() -> Command {
    Command::new(env!("CARGO_BIN_EXE_vsf"))
}
fn run(command: &mut Command) -> Output {
    Running::start(command).finish()
}
const SRT: &str = "7\n00:00:03,000 --> 00:00:04,000\n<i>世界</i>\n\n9\n00:00:04,100 --> 00:00:05,000\nAfter 100 ms\n";

fn setup(dir: &Path) -> Command {
    fs::write(dir.join("source.srt"), SRT).unwrap();
    fs::write(dir.join("source.mkv"), b"input video placeholder").unwrap();
    fs::write(dir.join("target.mkv"), b"target video placeholder").unwrap();
    let mut command = vsf();
    command.current_dir(dir).args([
        "resync",
        "--source-video",
        "source.mkv",
        "--source-subtitles",
        "source.srt",
        "--target-video",
        "target.mkv",
        "--report",
        "report.json",
    ]);
    command
}

#[test]
fn help_and_invalid_combinations_have_documented_streams_and_exit_status() {
    for args in [vec!["--help"], vec!["resync", "--help"], vec!["--version"]] {
        let output = run(vsf().args(args));
        assert!(output.status.success());
        assert!(!output.stdout.is_empty());
        assert!(output.stderr.is_empty());
    }
    let dir = tempfile::tempdir().unwrap();
    for options in [
        vec![],
        vec!["--analysis-only", "--output", "out.srt"],
        vec!["--analysis-only", "--timeout-seconds", "0"],
        vec!["--analysis-only", "--timeout-seconds", "14401"],
    ] {
        let output = run(setup(dir.path()).args(options));
        assert_eq!(output.status.code(), Some(2));
        assert!(output.stdout.is_empty());
        assert!(!output.stderr.is_empty());
        assert!(!dir.path().join("report.json").exists());
    }
}

#[test]
fn invalid_input_existing_outputs_and_missing_tools_preserve_files() {
    let dir = tempfile::tempdir().unwrap();
    let mut command = setup(dir.path());
    command.args(["--output", "out.srt"]);
    fs::write(dir.path().join("source.srt"), b"invalid subtitles").unwrap();
    assert_eq!(run(&mut command).status.code(), Some(2));
    fs::write(dir.path().join("source.srt"), SRT).unwrap();
    fs::write(dir.path().join("out.srt"), b"existing output").unwrap();
    assert_eq!(run(&mut command).status.code(), Some(2));
    assert_eq!(
        fs::read(dir.path().join("out.srt")).unwrap(),
        b"existing output"
    );
    let mut command = setup(dir.path());
    command.args(["--analysis-only"]);
    command.env("VSF_FFMPEG", dir.path().join("missing-ffmpeg"));
    let output = run(&mut command);
    assert_eq!(output.status.code(), Some(4));
    assert!(String::from_utf8_lossy(&output.stderr).contains("missing-ffmpeg"));
    assert!(output.stdout.is_empty());
    assert!(!dir.path().join("report.json").exists());
    assert_eq!(
        fs::read_to_string(dir.path().join("source.srt")).unwrap(),
        SRT
    );
}

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/generated/resync")
}

#[test]
#[ignore = "Requires python3 scripts/resync-fixtures.py and FFmpeg/ffprobe"]
fn styled_and_tagged_resync_preserves_sources_and_refuses_unsafe_or_cross_format_outputs() {
    let subtitles =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/subtitles");
    for extension in ["ass", "ssa", "srt"] {
        let original = fs::read_to_string(subtitles.join(format!("resync.{extension}"))).unwrap();
        // Offset preserves timed tags; rate change refuses timed effects. A
        // separate static input demonstrates actual grid-rounded rate changes.
        for (target, timed, output_extension, expected_code) in [
            ("offset.mkv", true, extension, 0),
            ("speed-ads.mkv", true, extension, 3),
            ("speed-ads.mkv", false, extension, 0),
            ("offset.mkv", true, "vtt", 2),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let source = dir.path().join(format!("original.{extension}"));
            let input = if timed {
                original.clone()
            } else {
                original.replace(r"{\k20}", "")
            };
            fs::write(&source, &input).unwrap();
            let output_path = dir.path().join(format!("output.{output_extension}"));
            let report_path = dir.path().join("report.json");
            let output = run(vsf()
                .args(["resync", "--source-video"])
                .arg(fixtures().join("source.mkv"))
                .arg("--target-video")
                .arg(fixtures().join(target))
                .arg("--source-subtitles")
                .arg(&source)
                .arg("--output")
                .arg(&output_path)
                .arg("--report")
                .arg(&report_path)
                .arg("--json"));
            assert_eq!(
                output.status.code(),
                Some(expected_code),
                "{extension} {target}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(fs::read_to_string(&source).unwrap(), input);
            if expected_code == 2 {
                assert!(!report_path.exists() && !output_path.exists());
                assert!(String::from_utf8_lossy(&output.stderr).contains("source ."));
                continue;
            }
            let report: serde_json::Value =
                serde_json::from_slice(&fs::read(&report_path).unwrap()).unwrap();
            assert_eq!(report["schema_version"], 3);
            assert_eq!(report["subtitle_format"], extension);
            assert_eq!(
                report["time_step_ms"],
                if extension == "srt" { 1 } else { 10 }
            );
            assert_eq!(
                report["endpoint_rounding"],
                "nearest_source_tick_ties_later"
            );
            if expected_code == 3 {
                assert!(!output_path.exists());
                assert_eq!(report["complete"], false);
                assert!(report["proposed_subtitle_sha256"].is_null());
                assert_eq!(
                    report["cues"][0]["outcome"]["reason"],
                    "timed_effects_need_review"
                );
                assert_eq!(report["cues"][1]["outcome"]["status"], "mapped");
                continue;
            }
            let result = fs::read_to_string(&output_path).unwrap();
            let before = subtitle_formats::parse(&input, None).unwrap();
            let after = subtitle_formats::parse(&result, None).unwrap();
            assert_eq!(after.source.format(), before.source.format());
            let expected = if target == "offset.mkv" {
                [(6000, 7000), (7100, 8000)]
            } else if extension == "srt" {
                [(1960, 2920), (3016, 3880)]
            } else {
                [(1960, 2920), (3020, 3880)]
            };
            for ((a, b), (start, end)) in before
                .document
                .cues()
                .iter()
                .zip(after.document.cues())
                .zip(expected)
            {
                assert_eq!((b.start().get(), b.end().get()), (start, end));
                assert_eq!(a.text(), b.text());
                assert_eq!(a.metadata(), b.metadata());
            }
            assert_eq!(after.source.serialize(&after.document).unwrap(), result);
            if extension == "ass" {
                assert!(result.contains("[Fonts]"));
            }
            // Only live Dialogue timestamps may change. Comments and all
            // remaining records, including encoded attachment bytes, are exact.
            if extension != "srt" {
                let opaque = |s: &str| {
                    s.lines()
                        .filter(|l| !l.starts_with("Dialogue:"))
                        .collect::<Vec<_>>()
                        .join("\n")
                };
                assert_eq!(opaque(&input), opaque(&result));
            }
        }
    }
}

#[test]
#[ignore = "Requires python3 scripts/resync-fixtures.py and FFmpeg/ffprobe"]
fn real_binary_publishes_round_trip_srt_and_json_and_refuses_retry() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("original.srt");
    fs::write(&source, SRT).unwrap();
    let mut command = vsf();
    command
        .current_dir(dir.path())
        .args(["resync", "--source-video"])
        .arg(fixtures().join("source.mkv"))
        .arg("--target-video")
        .arg(fixtures().join("offset.mkv"))
        .arg("--source-subtitles")
        .arg(&source)
        .args([
            "--output",
            "result.srt",
            "--report",
            "report.json",
            "--json",
        ]);
    let output = run(&mut command);
    assert_eq!(
        output.status.code(),
        Some(0),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let summary: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(summary["status"], "complete");
    assert_eq!(summary["unresolved_cues"], 0);
    let result = fs::read_to_string(dir.path().join("result.srt")).unwrap();
    let parsed = subtitle_formats::srt::parse(&result).unwrap();
    assert_eq!(
        (
            parsed.document.cues()[0].start().get(),
            parsed.document.cues()[0].end().get()
        ),
        (6000, 7000)
    );
    assert_eq!(parsed.document.cues()[0].text(), "<i>世界</i>");
    assert_eq!(
        subtitle_formats::srt::serialize(&parsed.document, &parsed.source).unwrap(),
        result
    );
    assert_eq!(fs::read_to_string(&source).unwrap(), SRT);
    let report = fs::read(dir.path().join("report.json")).unwrap();
    assert_eq!(run(&mut command).status.code(), Some(2));
    assert_eq!(fs::read(dir.path().join("report.json")).unwrap(), report);
    assert_eq!(
        fs::read_to_string(dir.path().join("result.srt")).unwrap(),
        result
    );
}

#[test]
#[ignore = "Requires python3 scripts/resync-fixtures.py and FFmpeg/ffprobe"]
fn analysis_only_and_needs_review_do_not_create_subtitle_outputs() {
    for (srt, options, code, status) in [
        (SRT, vec!["--analysis-only"], 0, "analysis_only"),
        (
            "1\n00:00:12,200 --> 00:00:13,000\nDeleted ad\n",
            vec!["--output", "result.srt"],
            3,
            "needs_review",
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("source.srt"), srt).unwrap();
        let mut command = vsf();
        command
            .current_dir(dir.path())
            .args(["resync", "--source-video"])
            .arg(fixtures().join("source.mkv"))
            .arg("--target-video")
            .arg(fixtures().join("speed-ads.mkv"))
            .args([
                "--source-subtitles",
                "source.srt",
                "--report",
                "report.json",
                "--json",
            ])
            .args(options);
        let output = run(&mut command);
        assert_eq!(
            output.status.code(),
            Some(code),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let summary: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(summary["status"], status);
        assert!(summary["output"].is_null());
        assert!(!dir.path().join("result.srt").exists());
        assert!(dir.path().join("report.json").is_file());
        if status == "analysis_only" {
            let report: serde_json::Value =
                serde_json::from_slice(&fs::read(dir.path().join("report.json")).unwrap()).unwrap();
            assert_eq!(report["cues"][0]["outcome"]["end_ms"], 2920);
            assert_eq!(report["cues"][1]["outcome"]["start_ms"], 3016);
            assert_eq!(
                report["cues"][0]["following_gap"]["outcome"]["target_ms"],
                96
            );
        }
        assert_eq!(
            fs::read_to_string(dir.path().join("source.srt")).unwrap(),
            srt
        );
    }
}

#[cfg(unix)]
#[test]
fn ctrl_c_and_timeout_reap_the_active_tool_and_publish_nothing() {
    for interrupt in [true, false] {
        let dir = tempfile::tempdir().unwrap();
        let mut command = setup(dir.path());
        let tool = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/slow-tool.sh");
        let pid_path = dir.path().join("tool.pid");
        command.args([
            "--analysis-only",
            "--timeout-seconds",
            if interrupt { "30" } else { "1" },
        ]);
        command
            .env("VSF_FFMPEG", &tool)
            .env("VSF_TEST_CHILD_PID", &pid_path);
        let running = Running::start(&mut command);
        let started = Instant::now();
        let tool_pid = loop {
            if let Ok(pid) = fs::read_to_string(&pid_path)
                && pid.parse::<u32>().is_ok()
            {
                break pid;
            }
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "Tool did not start"
            );
            std::thread::sleep(Duration::from_millis(10));
        };
        if interrupt {
            assert!(
                Command::new("kill")
                    .args(["-INT", &running.child.id().to_string()])
                    .status()
                    .unwrap()
                    .success()
            );
        }
        let output = running.finish();
        assert_eq!(
            output.status.code(),
            Some(if interrupt { 130 } else { 7 }),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(started.elapsed() < Duration::from_secs(5));
        assert!(
            !Command::new("kill")
                .args(["-0", &tool_pid])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success(),
            "Analysis child survived CLI exit"
        );
        assert!(output.stdout.is_empty());
        assert!(!dir.path().join("report.json").exists());
        assert_eq!(
            fs::read_to_string(dir.path().join("source.srt")).unwrap(),
            SRT
        );
    }
}

#[test]
fn compare_distinguishes_oversized_inputs_from_missing_files() {
    let temp = tempfile::tempdir().unwrap();
    fs::write(
        temp.path().join("valid.srt"),
        "1\n00:00:00,000 --> 00:00:01,000\nHi\n",
    )
    .unwrap();
    fs::File::create(temp.path().join("large.srt"))
        .unwrap()
        .set_len(vsf_application::srt_limits::MAX_BYTES as u64 + 1)
        .unwrap();
    let statuses = [
        ("large.srt", "valid.srt"),
        ("valid.srt", "large.srt"),
        ("valid.srt", "missing.srt"),
    ]
    .map(|(a, b)| {
        Command::new(env!("CARGO_BIN_EXE_vsf"))
            .current_dir(temp.path())
            .args(["compare", a, b])
            .output()
            .unwrap()
            .status
            .code()
    });
    assert_eq!(statuses, [Some(2), Some(2), Some(5)]);
}

#[cfg(unix)]
#[test]
#[ignore = "Requires generated resync fixtures and FFmpeg/ffprobe"]
fn changed_inputs_exit_six_and_missing_initial_input_exits_five() {
    use std::os::unix::fs::{PermissionsExt, symlink};

    let mut outcomes = Vec::new();
    for (filename, operation) in [
        ("source.srt", "move"),
        ("source.srt", "edit"),
        ("source.srt", "initially-missing"),
        ("source.mkv", "move"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("source.srt"), SRT).unwrap();
        symlink(fixtures().join("source.mkv"), root.join("source.mkv")).unwrap();
        let input = root.join(filename);
        if operation == "initially-missing" {
            fs::remove_file(&input).unwrap();
        }
        // Tool-version discovery happens after all three paths are captured.
        // Decoders still have the canonical video path when its alias moves.
        let tool = root.join("ffmpeg-wrapper");
        fs::write(
            &tool,
            r#"#!/bin/sh
if [ "$1" = -version ]; then
    case "$CHANGE" in
        move) mv "$INPUT" "$INPUT.moved" || exit 1 ;;
        edit) printf 'changed' >> "$INPUT" || exit 1 ;;
    esac
fi
exec "$REAL_FFMPEG" "$@"
"#,
        )
        .unwrap();
        fs::set_permissions(&tool, fs::Permissions::from_mode(0o755)).unwrap();
        let output = run(vsf()
            .current_dir(root)
            .env(
                "REAL_FFMPEG",
                std::env::var_os("VSF_FFMPEG").unwrap_or_else(|| "ffmpeg".into()),
            )
            .env("VSF_FFMPEG", &tool)
            .env("CHANGE", operation)
            .env("INPUT", &input)
            .args(["resync", "--source-video", "source.mkv", "--target-video"])
            .arg(fixtures().join("offset.mkv"))
            .args([
                "--source-subtitles",
                "source.srt",
                "--analysis-only",
                "--report",
                "report.json",
            ]));
        assert!(!root.join("report.json").exists());
        outcomes.push(output.status.code());
    }
    assert_eq!(outcomes, [Some(6), Some(6), Some(5), Some(6)]);
}

#[cfg(unix)]
#[test]
fn stdout_report_can_be_interrupted_or_consumed_by_a_slow_reader() {
    use std::io::Read;
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("large.srt");
    let text = (1..=1400)
        .map(|i| {
            format!(
                "{i}\n00:00:01,000 --> 00:00:02,000\n{}\n\n",
                "A".repeat(100)
            )
        })
        .collect::<String>();
    fs::write(&source, text).unwrap();
    let preset = dir.path().join("report.vsfpreset");
    let mut profile =
        vsf_application::quality::Profile::default().custom("report".into(), "Report".into());
    profile.timing.scene_before_ms = 0;
    profile.timing.scene_after_ms = 0;
    vsf_application::quality::write_profile(&preset, &profile).unwrap();
    let start = || {
        vsf()
            .args(["check", "--subtitles"])
            .arg(&source)
            .arg("--profile")
            .arg(&preset)
            .arg("--json")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap()
    };

    let mut child = start();
    let mut pipe = child.stdout.take().unwrap();
    let mut first = [0u8; 1];
    pipe.read_exact(&mut first).unwrap();
    assert_eq!(first[0], b'{');
    assert!(
        Command::new("kill")
            .args(["-INT", &child.id().to_string()])
            .status()
            .unwrap()
            .success()
    );
    let deadline = Instant::now() + Duration::from_secs(4);
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break Some(status);
        }
        if Instant::now() >= deadline {
            child.kill().unwrap();
            child.wait().unwrap();
            break None;
        }
        std::thread::sleep(Duration::from_millis(10));
    };

    let mut slow = start();
    let mut reader = slow.stdout.take().unwrap();
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = reader.read(&mut chunk).unwrap();
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&chunk[..n]);
        std::thread::sleep(Duration::from_millis(1));
    }
    assert_eq!(slow.wait().unwrap().code(), Some(1));
    let report: vsf_application::quality::Report = serde_json::from_slice(&bytes).unwrap();
    assert!(report.complete);
    assert_eq!(report.metrics.len(), 1400);
    assert_eq!(status.and_then(|s| s.code()), Some(130));
}
