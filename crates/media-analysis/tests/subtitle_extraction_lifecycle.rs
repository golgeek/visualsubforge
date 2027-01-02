//! Controlled subprocesses exercise extraction admission and cleanup, not media decoding.
#![cfg(unix)]

use std::{fs, path::Path, process, thread, time::Duration};

// Compiled without the test harness so the child accepts the real tool arguments.
#[cfg(not(test))]
fn main() -> std::io::Result<()> {
    use std::io::{self, Read};

    if std::env::args_os().any(|arg| arg == "-show_entries") {
        let listing = r#"{"streams":[
            {"index":2,"codec_type":"subtitle","codec_name":"subrip"},
            {"index":3,"codec_type":"subtitle","codec_name":"subrip"}
        ]}"#;
        print!("{listing}");
        return Ok(());
    }

    let mut args = std::env::args_os();
    assert!(args.any(|arg| arg == "-i"));
    let input = args.next().unwrap();
    assert!(args.any(|arg| arg == "-map"));
    match args.next().unwrap().to_str() {
        Some("0:2") => {
            // Publish a complete PID only from the blocking decoder, never the probe.
            let marker = Path::new(&input).with_extension("pid");
            let pending = marker.with_extension("pending");
            fs::write(&pending, process::id().to_string())?;
            fs::rename(pending, marker)?;
            thread::sleep(Duration::from_secs(60));
        }
        Some("0:3") => {
            io::copy(
                &mut io::repeat(0).take(17 * 1024 * 1024),
                &mut io::stdout().lock(),
            )?;
        }
        other => panic!("unexpected track: {other:?}"),
    }
    Ok(())
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "Builds and primes a private executable fixture before measuring extraction"
)]
fn fixture(directory: &Path) -> media_analysis::Tools {
    // Only the compiler opens the executable for writing. Concurrent tests can't
    // inherit each other's writable descriptors and cause ETXTBSY on Linux.
    let tool = directory.join("tool");
    let build = process::Command::new("rustc")
        .arg("--edition=2024")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/subtitle_extraction_lifecycle.rs"
        ))
        .arg("-o")
        .arg(&tool)
        .output()
        .unwrap();
    assert!(
        build.status.success(),
        "{}",
        String::from_utf8_lossy(&build.stderr)
    );

    // First execution of a new file can cost the entire 500 ms budget on macOS.
    // Both stages use this binary; extract still runs its own timed probe.
    let probe = process::Command::new(&tool)
        .arg("-show_entries")
        .output()
        .unwrap();
    assert!(
        probe.status.success(),
        "{}",
        String::from_utf8_lossy(&probe.stderr)
    );
    media_analysis::Tools {
        ffprobe: tool.clone(),
        ffmpeg: tool,
    }
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "Uses kill -0 to check the decoder before and after reaping"
)]
fn decoder_is_alive(pid: &str) -> bool {
    let check = process::Command::new("kill")
        .env("LC_ALL", "C")
        .args(["-0", pid])
        .output()
        .unwrap();
    if !check.status.success() {
        // A permission error or a failed command is not evidence of reaping.
        assert!(
            check.status.code() == Some(1)
                && String::from_utf8_lossy(&check.stderr).contains("No such process"),
            "kill -0 {pid}: {check:?}"
        );
    }
    check.status.success()
}

#[test]
fn cancellation_and_timeout_reap_the_extraction_child_without_a_result() {
    use media_analysis::{Cancellation, Error, subtitle_tracks};
    use std::time::Instant;

    let directory = tempfile::tempdir().unwrap();
    let tools = fixture(directory.path());
    let timeout = Duration::from_millis(500);
    for cancel in [false, true] {
        let input = directory
            .path()
            .join(if cancel { "cancel.mkv" } else { "timeout.mkv" });
        fs::write(&input, []).unwrap();
        let marker = input.with_extension("pid");
        let token = Cancellation::default();
        let started = Instant::now();
        thread::scope(|scope| {
            let worker =
                scope.spawn(|| subtitle_tracks::extract(&tools, &input, 2, &token, timeout));
            while !marker.try_exists().unwrap()
                && !worker.is_finished()
                && started.elapsed() < Duration::from_secs(3)
            {
                thread::sleep(Duration::from_millis(5));
            }
            if !marker.try_exists().unwrap() {
                panic!(
                    "decoder never started (cancel={cancel}): {:?}",
                    worker.join().unwrap().err()
                );
            }
            let pid = fs::read_to_string(marker)
                .unwrap()
                .parse::<std::num::NonZeroU32>()
                .unwrap()
                .to_string();
            assert!(decoder_is_alive(&pid), "decoder {pid} was not live");
            if cancel {
                token.cancel();
            }
            let result = worker.join().unwrap();
            let elapsed = started.elapsed();
            assert!(!decoder_is_alive(&pid), "decoder {pid} was not reaped");
            assert!(elapsed < Duration::from_secs(3));
            let error = result.err().expect("unexpected extraction result");
            if cancel {
                assert!(matches!(error, Error::Cancelled), "{error:?}");
            } else {
                assert!(matches!(error, Error::Timeout), "{error:?}");
                assert!(elapsed >= timeout);
            }
        });
    }
}

#[test]
fn oversized_decoder_output_names_the_track_and_limit() {
    use media_analysis::{Cancellation, subtitle_tracks};

    let directory = tempfile::tempdir().unwrap();
    let tools = fixture(directory.path());
    let input = directory.path().join("synthetic.mkv");
    fs::write(&input, []).unwrap();
    let err = subtitle_tracks::extract(
        &tools,
        &input,
        3,
        &Cancellation::default(),
        Duration::from_secs(10),
    )
    .err()
    .unwrap();
    assert_eq!(
        err.to_string(),
        "Track 3 is larger than the 16 MiB subtitle limit"
    );
}
