use super::*;

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/generated")
        .join(name)
}

#[test]
#[ignore = "requires generated scene fixtures and FFmpeg"]
fn preview_delivery_does_not_change_completed_cuts() {
    let tools = Tools::default();
    for (name, verified) in [
        ("scene-stripes.mkv", vec![1.]),
        ("scene-intra-cfr.mkv", vec![1., 2.]),
        ("scene-cfr.mkv", vec![]), // FFV1
    ] {
        for detail in [Detail::Standard, Detail::Reduced] {
            for (deadline, limit) in [
                (Duration::MAX, 2000),  // all previews delivered
                (Duration::ZERO, 2000), // preview refused from the header stage
                (Duration::MAX, 1),     // stop publication after the first score
            ] {
                let mut preview = Vec::new();
                let cuts = scan_with_budget(
                    &tools,
                    VideoInput::First(&fixture(name)),
                    &Cancellation::default(),
                    Duration::from_secs(30),
                    detail,
                    ScanBudget {
                        // Make the first published candidate deterministic.
                        quick_workers: 1,
                        preview_timeout: deadline,
                        preview_candidates: limit,
                        ..scan_budget(2)
                    },
                    |update| {
                        if matches!(update.phase, Phase::Verifying)
                            && let Some(cuts) = update.cuts
                        {
                            preview = cuts;
                        }
                    },
                )
                .unwrap()
                .seconds;
                let expected = if name == "scene-stripes.mkv" && detail == Detail::Reduced {
                    vec![1.]
                } else {
                    vec![1., 2.]
                };
                assert_eq!(cuts, expected, "{name} {detail:?}");
                let shown = if deadline.is_zero() {
                    0
                } else {
                    limit.min(verified.len())
                };
                assert_eq!(preview, verified[..shown], "{name} {detail:?}");
            }
        }
    }
}

#[test]
#[ignore = "requires generated H.264 fixture and FFmpeg"]
fn mp4_remux_with_b_frames_preserves_stripe_cuts() {
    let dir = tempfile::tempdir().unwrap();
    let mp4 = dir.path().join("stripes.mp4");
    let tools = Tools::default();
    let status = ToolLaunch::Normal
        .command(&tools.ffmpeg)
        .args(["-v", "error", "-nostdin", "-i"])
        .arg(fixture("scene-stripes.mkv"))
        .args(["-c", "copy"])
        .arg(&mp4)
        .status()
        .unwrap();
    assert!(status.success());
    for (detail, expected) in [
        (Detail::Standard, vec![1., 2.]),
        (Detail::Reduced, vec![1.]),
    ] {
        let result = scan(
            &tools,
            &mp4,
            &Cancellation::default(),
            Duration::from_secs(30),
            detail,
            |u| {
                assert_eq!(u.note, None);
            },
        )
        .unwrap();
        assert_eq!(result.seconds, expected);
    }
}

#[test]
#[ignore = "requires generated dense H.264 fixture and FFmpeg"]
fn dense_verification_and_detail_cover_every_alternating_shot() {
    let mut previews = 0;
    let mut progress = 0.;
    let mut progress_only = 0;
    let mut verified_cuts = 0;
    let result = scan_with_budget(
        &Tools::default(),
        VideoInput::First(&fixture("scene-dense.mkv")),
        &Cancellation::default(),
        Duration::from_secs(300),
        Detail::Reduced,
        ScanBudget {
            preview_timeout: Duration::MAX,
            preview_candidates: 1,
            progress_interval: Duration::ZERO,
            ..scan_budget(4)
        },
        |update| {
            if matches!(update.phase, Phase::Verifying) && update.progress > 0. {
                assert!(update.progress > progress);
                progress = update.progress;
                if let Some(cuts) = update.cuts {
                    previews += 1;
                    assert_eq!(cuts.len(), 1);
                } else {
                    assert_eq!(previews, 1);
                    progress_only += 1;
                }
            } else if matches!(update.phase, Phase::Full) && update.progress == 0. {
                verified_cuts = update.cuts.unwrap().len();
            }
        },
    )
    .unwrap();
    assert_eq!(previews, 1);
    assert_eq!(progress, 1.);
    assert_eq!(progress_only + previews, verified_cuts);
    assert!(verified_cuts > 2000, "only {verified_cuts} verified cuts");
    assert_eq!(result.seconds.len(), 2400);
    for (cut, index) in result.seconds.iter().zip(1..) {
        assert!((cut - f64::from(index) * 8. / 25.).abs() < 0.000001);
    }
}

#[cfg(unix)]
#[test]
#[ignore = "requires generated H.264 fixture and FFmpeg"]
fn required_header_and_verifier_child_failures_never_complete() {
    use std::{fs, os::unix::fs::PermissionsExt};
    let dir = tempfile::tempdir().unwrap();
    let wrapper = dir.path().join("ffmpeg");
    let tools = Tools {
        ffmpeg: wrapper.clone(),
        ..Tools::default()
    };
    // A successful child can supply an unsupported layout or an unusable score.
    // A nonzero exit still fails, even with similar output.
    let missing = "printf 'frame:0 pts:1000000\\nlavfi.scd.score=9\\n'; exit 0";
    for (argument, action, completes, expected_note) in [
        ("trace_headers", "exit 71", false, None),
        ("-ss", "exit 72", false, None),
        (
            "trace_headers",
            "echo '[trace_headers @ x] Packet: 5 bytes, pts N/A,' >&2; exit 73",
            false,
            None,
        ),
        ("trace_headers", "exit 0", true, None),
        (
            "-ss",
            missing,
            true,
            Some("1 candidate could not be verified"),
        ),
        (
            "-ss",
            "exit 0",
            true,
            Some("1 candidate could not be verified"),
        ),
    ] {
        fs::write(&wrapper, format!("#!/bin/sh\nfor arg do\nif [ \"$arg\" = '{argument}' ]; then {action}; fi\ndone\nexec ffmpeg \"$@\"\n")).unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
        let mut complete = false;
        let mut note = None;
        let result = scan(
            &tools,
            &fixture("scene-stripes.mkv"),
            &Cancellation::default(),
            Duration::from_secs(30),
            Detail::Reduced,
            |u| {
                if matches!(u.phase, Phase::Full) && u.progress == 1. {
                    complete = true;
                    note = u.note;
                }
            },
        );
        assert_eq!(result.is_ok(), completes, "{argument} {action}");
        assert_eq!(complete, completes);
        assert_eq!(note.as_deref(), expected_note);
        if let Ok(result) = result {
            assert!(result.seconds.is_empty(), "{argument} {action}");
        }
    }
}

#[cfg(unix)]
#[test]
#[ignore = "requires generated H.264 fixture and FFmpeg"]
fn successfully_read_unsupported_headers_use_only_the_detail_pass() {
    use std::{fs, os::unix::fs::PermissionsExt};
    let dir = tempfile::tempdir().unwrap();
    let wrapper = dir.path().join("ffmpeg");
    fs::write(
        &wrapper,
        r#"#!/bin/sh
for arg do
    case "$arg" in
        trace_headers) echo '[trace_headers @ x] Packet: 5 bytes, pts N/A,' >&2; exit 0 ;;
        -ss) exit 77 ;;
    esac
done
exec ffmpeg "$@"
"#,
    )
    .unwrap();
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
    let tools = Tools {
        ffmpeg: wrapper,
        ..Tools::default()
    };
    for (detail, expected) in [(Detail::Standard, vec![1., 2.]), (Detail::Reduced, vec![])] {
        let result = scan(
            &tools,
            &fixture("scene-stripes.mkv"),
            &Cancellation::default(),
            Duration::from_secs(30),
            detail,
            |_| {},
        )
        .unwrap();
        assert_eq!(result.seconds, expected);
    }
}

// Exercise live children, synchronizing cancellation with a wrapper that has
// actually entered the selected stage. The production supervisor owns its PID.
#[cfg(unix)]
#[test]
#[ignore = "requires generated H.264 fixture and FFmpeg"]
fn cancellation_with_live_header_or_verifier_reaps_the_child() {
    use std::{fs, os::unix::fs::PermissionsExt, thread};
    for argument in ["trace_headers", "-ss"] {
        let dir = tempfile::tempdir().unwrap();
        let wrapper = dir.path().join("ffmpeg");
        let marker = dir.path().join("ffmpeg.started");
        fs::write(&wrapper, format!("#!/bin/sh\nfor arg do\nif [ \"$arg\" = '{argument}' ]; then echo $$ > \"$0.started\"; exec sleep 60; fi\ndone\nexec ffmpeg \"$@\"\n")).unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
        let tools = Tools {
            ffmpeg: wrapper,
            ..Tools::default()
        };
        let token = Cancellation::default();
        thread::scope(|scope| {
            let task = scope.spawn(|| {
                scan(
                    &tools,
                    &fixture("scene-stripes.mkv"),
                    &token,
                    Duration::from_secs(30),
                    Detail::Standard,
                    |u| assert!(!matches!(u.phase, Phase::Full)),
                )
            });
            let start = Instant::now();
            let pid = loop {
                if let Some(pid) = fs::read_to_string(&marker)
                    .ok()
                    .and_then(|s| s.trim().parse::<u32>().ok())
                {
                    break pid;
                }
                assert!(
                    start.elapsed() < Duration::from_secs(10),
                    "child did not start"
                );
                thread::sleep(Duration::from_millis(5));
            };
            token.cancel();
            assert!(matches!(task.join().unwrap(), Err(Error::Cancelled)));
            #[expect(
                clippy::disallowed_methods,
                reason = "Probe the PID of the supervised test child"
            )]
            let alive = std::process::Command::new("kill")
                .args(["-0", &pid.to_string()])
                .output()
                .unwrap()
                .status
                .success();
            assert!(!alive);
        });
    }
}

#[cfg(unix)]
#[test]
#[ignore = "requires generated H.264 fixture and FFmpeg"]
fn first_failed_verifier_reaps_its_blocked_sibling() {
    use std::{fs, os::unix::fs::PermissionsExt};
    let dir = tempfile::tempdir().unwrap();
    let wrapper = dir.path().join("ffmpeg");
    fs::write(
        &wrapper,
        r#"#!/bin/sh
for arg do
    if [ "$arg" = -ss ]; then
        if mkdir "$0.first" 2>/dev/null; then
            while [ ! -s "$0.sibling" ]; do sleep 0.01; done
            touch "$0.failed"
            exit 72
        fi
        echo $$ > "$0.sibling"
        exec sleep 5
    fi
done
exec ffmpeg "$@"
"#,
    )
    .unwrap();
    fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
    let tools = Tools {
        ffmpeg: wrapper,
        ..Tools::default()
    };
    let token = Cancellation::default();
    let error = scan_with_budget(
        &tools,
        VideoInput::First(&fixture("scene-intra-cfr.mkv")),
        &token,
        Duration::from_secs(15),
        Detail::Standard,
        scan_budget(4),
        |_| {},
    )
    .unwrap_err();
    assert!(error.to_string().contains("72"), "{error}");
    assert!(!token.is_cancelled());
    let failed_at = fs::metadata(dir.path().join("ffmpeg.failed"))
        .unwrap()
        .modified()
        .unwrap();
    assert!(
        failed_at.elapsed().unwrap() < Duration::from_secs(2),
        "waited for the sibling"
    );
    let pid = fs::read_to_string(dir.path().join("ffmpeg.sibling")).unwrap();
    #[expect(
        clippy::disallowed_methods,
        reason = "Check that the supervised sibling PID was reaped"
    )]
    let alive = std::process::Command::new("kill")
        .args(["-0", pid.trim()])
        .output()
        .unwrap()
        .status
        .success();
    assert!(!alive);
}
