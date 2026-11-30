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
                    &fixture(name),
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
                        if matches!(update.phase, Phase::Verifying) {
                            preview = update.cuts;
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
#[ignore = "requires generated dense H.264 fixture and FFmpeg"]
fn dense_verification_and_detail_cover_every_alternating_shot() {
    let mut previews = 0;
    let mut verified_cuts = 0;
    let result = scan_with_budget(
        &Tools::default(),
        &fixture("scene-dense.mkv"),
        &Cancellation::default(),
        Duration::from_secs(300),
        Detail::Reduced,
        ScanBudget {
            preview_candidates: 1,
            ..scan_budget(4)
        },
        |update| {
            if matches!(update.phase, Phase::Verifying) && update.progress > 0. {
                previews += 1;
            } else if matches!(update.phase, Phase::Full) && update.progress == 0. {
                verified_cuts = update.cuts.len();
            }
        },
    )
    .unwrap();
    assert_eq!(previews, 1);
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
    // Refuse a required header, refuse a verifier, and return a successful
    // verifier process with a target score but neither predecessor.
    for (argument, action) in [
        ("trace_headers", "exit 71"),
        ("-ss", "exit 72"),
        (
            "-ss",
            "printf 'frame:0 pts:1000000\\nlavfi.scd.score=9\\n'; exit 0",
        ),
        (
            "trace_headers",
            "echo '[trace_headers @ x] Packet: 5 bytes, pts N/A,' >&2; exit 73",
        ),
    ] {
        fs::write(&wrapper, format!("#!/bin/sh\nfor arg do\nif [ \"$arg\" = '{argument}' ]; then {action}; fi\ndone\nexec ffmpeg \"$@\"\n")).unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o755)).unwrap();
        let mut complete = false;
        let result = scan(
            &tools,
            &fixture("scene-stripes.mkv"),
            &Cancellation::default(),
            Duration::from_secs(30),
            Detail::Reduced,
            |u| complete |= matches!(u.phase, Phase::Full) && u.progress == 1.,
        );
        assert!(result.is_err(), "{argument} {action}");
        assert!(!complete);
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
