//! Opt-in desktop checks. Needs a real window/GPU; never a headless CI claim.
use crate::media::{Action, Audition, Media, OpenFailure, RunState, Status};
use std::time::{Duration, Instant};
use tauri::Manager;

pub fn start(app: tauri::AppHandle, path: String) {
    tauri::async_runtime::spawn_blocking(move || {
        let result = run(&app.state::<Media>(), &path).and_then(|()| {
            if std::env::var("VSF_ANALYSIS_SMOKE").as_deref() == Ok("1") {
                tauri::async_runtime::block_on(async {
                    tokio::time::timeout(Duration::from_secs(45), analysis(&app, &path))
                        .await
                        .map_err(|_| "Timed out waiting for packaged analysis")?
                })?;
            }
            Ok(())
        });
        let success = result.is_ok();
        match result {
            Ok(()) => eprintln!(
                "VSF GPU SMOKE: PASS (command/property checks; visual confirmation still required)"
            ),
            Err(error) => eprintln!("VSF GPU SMOKE: FAIL: {error}"),
        }
        crate::diagnostic_exit(&app, success);
    });
}
// The playback smoke leaves its recovered fixture selected. Use the desktop
// commands so admission, bundled-tool discovery and result publication all run.
async fn analysis(app: &tauri::AppHandle, path: &str) -> Result<(), String> {
    use crate::{scenes, waveform};
    let session = app.state::<Media>().current_session().try_into()?;
    let start = 0.0.try_into()?;
    let end = 1.0.try_into()?;
    let wave = waveform::waveform_start(app.clone(), path.into(), 0, session).await?;
    loop {
        let view = waveform::waveform_view(app.state(), wave, start, end, 100).await?;
        if let Some(error) = view.error {
            return Err(error);
        }
        if !view.running {
            require(!view.peaks.is_empty(), "Waveform returned no fixture peaks")?;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let scan = scenes::scenes_start(
        app.clone(),
        path.into(),
        session,
        scenes::Mode::Visual,
        None,
        Some(false),
    )
    .await?;
    loop {
        let view = scenes::scenes_view(app.state(), scan, start, end, start).await?;
        if let Some(error) = view.error {
            return Err(error);
        }
        if !view.running {
            require(
                view.mode == Some(scenes::Mode::Visual) && !view.partial,
                "Scene scan did not finish",
            )?;
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    eprintln!("VSF ANALYSIS SMOKE: PASS");
    Ok(())
}
pub(super) fn wait(media: &Media, predicate: impl Fn(&Status) -> bool) -> Result<Status, String> {
    let start = Instant::now();
    loop {
        let status = media.request(Action::Status, 0)?;
        if let Some(error) = &status.error {
            return Err(error.clone());
        }
        if !status.seeking && predicate(&status) {
            return Ok(status);
        }
        if start.elapsed() > Duration::from_secs(10) {
            return Err(format!(
                "Timed out: session={} loaded={} paused={} position={:?} swaps={}",
                status.session,
                status.loaded,
                status.paused,
                status.position_seconds,
                status.rendered_frames
            ));
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}
fn require(condition: bool, message: &str) -> Result<(), String> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}
// Direct Windows VO does not expose our render-API swap counter. This checks
// configuration there; visible pixels remain a separate desktop acceptance gate.
fn video_ready(status: &Status) -> bool {
    status.loaded
        && if status.swap_counter_available {
            status.rendered_frames > 0
        } else {
            status.video_output_configured
                && (!cfg!(target_os = "linux") || status.rendered_frames > 0)
        }
}
// This opt-in lane uses the same worker and VFR fixture as the ordinary GPU
// smoke. Position and VO PTS are separate observations; neither measures sound.
fn waveform_transport(media: &Media, session: u64) -> Result<(), String> {
    let send = |action| media.request(action, session);
    let patched = send(Action::Status)?.frame_preview_available;
    let at_frame = |expected: f64| {
        wait(media, |s| {
            s.paused
                && !s.seeking
                && s.position_seconds
                    .is_some_and(|t| (t - expected).abs() < 1e-6)
                && (!patched
                    || s.displayed_frame_seconds
                        .is_some_and(|pts| (pts - expected).abs() < 1e-6))
        })
    };
    if patched {
        send(Action::PreviewPoint { seconds: 2.05 })?;
        at_frame(2.0)?;
        send(Action::PreviewPoint { seconds: 2.1 })?;
        at_frame(2.1)?;
        eprintln!("VSF WAVEFORM SMOKE: preview clock and VO PTS agree at 2.000 and 2.100");
    }
    send(Action::Seek { seconds: 2.0 })?;
    at_frame(2.0)?;
    send(Action::Step { backwards: false })?;
    at_frame(2.1)?;
    eprintln!(
        "VSF WAVEFORM SMOKE: stepped from 2.000 to 2.100 (frame preview capability: {patched})"
    );
    send(Action::StartRun {
        start: 0.5,
        end: Some(1.5),
        looping: true,
        audition: Audition::Whole,
    })?;
    wait(media, |s| {
        s.run_state == RunState::Running
            && s.position_seconds.is_some_and(|t| (0.65..1.4).contains(&t))
    })?;
    send(Action::Pause { paused: true })?;
    let paused = wait(media, |s| {
        s.run_state == RunState::Paused
            && !s.seeking
            && (!patched || s.displayed_frame_seconds.is_some())
    })?;
    send(Action::PreviewPoint { seconds: 3.05 })?;
    let retained = wait(media, |s| {
        !s.seeking && (!patched || s.displayed_frame_seconds.is_some())
    })?;
    require(
        retained.run_state == RunState::Paused
            && retained.loop_active
            && retained.displayed_frame_seconds == paused.displayed_frame_seconds
            && retained.position_seconds == paused.position_seconds,
        "A point moved a paused loop",
    )?;
    send(Action::RetargetRun { start: 2., end: 3. })?;
    let retargeted = at_frame(2.)?;
    require(
        retargeted.run_state == RunState::Paused && retargeted.loop_active,
        "Retarget resumed a paused loop",
    )?;
    send(Action::Pause { paused: false })?;
    send(Action::PreviewPoint { seconds: 0.3 })?;
    wait(media, |s| {
        s.run_state == RunState::Running
            && s.position_seconds.is_some_and(|t| (2.1..3.).contains(&t))
    })?;
    send(Action::StopRun)?;
    send(Action::StartRun {
        start: 1.,
        end: Some(3.),
        looping: false,
        audition: Audition::End,
    })?;
    wait(media, |s| {
        s.run_state == RunState::Running
            && s.position_seconds.is_some_and(|t| (2.5..3.).contains(&t))
    })?;
    send(Action::RetargetRun {
        start: 0.5,
        end: 1.,
    })?;
    wait(media, |s| {
        s.run_state == RunState::Idle && s.paused && !s.loop_active
    })?;
    send(Action::StartRun {
        start: 0.5,
        end: Some(1.5),
        looping: false,
        audition: Audition::Start,
    })?;
    wait(media, |s| {
        s.run_state == RunState::Idle
            && s.paused
            && s.position_seconds.is_some_and(|t| (0.9..1.1).contains(&t))
    })?;
    eprintln!(
        "VSF WAVEFORM SMOKE: PASS (frame step, loop pause/resume, retarget, stop and auditions)"
    );
    Ok(())
}
// Exercise the installed adapter after the timed VFR/loop checks.
// Only the worker accesses mpv. No pixels or file commands cross frontend IPC.
#[cfg(target_os = "windows")]
fn windows_color(media: &Media, root: &std::path::Path) -> Result<(), String> {
    let output = root.join("rendered");
    std::fs::create_dir(&output).map_err(|error| error.to_string())?;
    for (name, hardware) in [
        ("profile5", true),
        ("profile5", false),
        ("profile81", true),
        ("hdr10", true),
        ("sdr", true),
    ] {
        let path = root.join(format!("{name}.mp4"));
        let opened = media.request(
            Action::Open {
                path: path.to_str().ok_or("Invalid color fixture path")?.into(),
                hardware,
            },
            0,
        )?;
        if let Some(error) = opened.error {
            return Err(error);
        }
        let session = opened.session;
        let mode = if hardware { "auto" } else { "software" };
        for second in 0..=1 {
            if second == 1 {
                media.request(Action::Pause { paused: false }, session)?;
                wait(media, |s| s.position_seconds.is_some_and(|t| t > 0.1))?;
                media.request(Action::Pause { paused: true }, session)?;
                media.request(Action::Seek { seconds: 1.0 }, session)?;
            }
            let frame = wait(media, |s| {
                s.session == session
                    && video_ready(s)
                    && s.displayed_frame_seconds == Some(f64::from(second))
            })?;
            if let Some(warning) = frame.video_color_warning {
                use crate::media::VideoColorWarning;
                // Keep the command-line smoke diagnostics independent of the UI locale.
                return Err(match warning {
                    VideoColorWarning::UpdateDriver => "Dolby Vision Profile 5 colors may be wrong. Update your graphics driver or use an SDR copy.",
                    VideoColorWarning::UseSoftware => "Dolby Vision Profile 5 colors may be wrong. Choose Software in Playback diagnostics and reopen the video.",
                    VideoColorWarning::UseSdr => "Dolby Vision Profile 5 color data unavailable. Use an SDR copy for accurate colors.",
                }.into());
            }
            let capture = output.join(format!("{name}-{mode}-{second}.jpg"));
            media.request(
                Action::CaptureColor {
                    path: capture.to_str().ok_or("Invalid capture path")?.into(),
                },
                session,
            )?;
        }
        media.request(Action::Close, session)?;
    }
    Ok(())
}

fn run(media: &Media, path: &str) -> Result<(), String> {
    #[cfg(all(target_os = "macos", feature = "macos-angle"))]
    if std::env::var_os("VSF_RENDER_FAILURE_SMOKE").is_some() {
        let open = || {
            media.request(
                Action::Open {
                    path: path.into(),
                    hardware: false,
                },
                0,
            )
        };
        let first = open()?;
        let error = match first.error {
            Some(error) => error,
            None => wait(media, |_| false)
                .err()
                .ok_or("Expected injected renderer failure")?,
        };
        require(error.starts_with("Video renderer stopped:"), &error)?;
        let next = open()?;
        wait(media, |s| s.session == next.session && video_ready(s))?;
        eprintln!("VSF RENDER RECOVERY: PASS (new player presented frames)");
        return Ok(());
    }
    // Exercise the XML demuxer alongside the real WebKit runtime. The
    // usual VFR and virtual-audio checks follow in the same GUI process.
    #[cfg(target_os = "linux")]
    if let Ok(path) = std::env::var("VSF_MEDIA_SMOKE_XML") {
        let xml = media.request(
            Action::Open {
                path,
                hardware: false,
            },
            0,
        )?;
        wait(media, |s| s.session == xml.session && video_ready(s))?;
        media.request(Action::Pause { paused: false }, xml.session)?;
        wait(media, |s| {
            s.session == xml.session && s.position_seconds.is_some_and(|t| t > 0.3)
        })?;
        eprintln!("VSF XML SMOKE: rendered and played the DASH fixture");
    }
    let start = Instant::now();
    media.request(
        Action::Open {
            path: path.into(),
            hardware: true,
        },
        0,
    )?;
    let first = wait(media, video_ready)?;
    eprintln!(
        "VSF GPU SMOKE: open-to-video-ready {:.3}s",
        start.elapsed().as_secs_f64()
    );
    let session = first.session;
    if std::env::var("VSF_WAVEFORM_SMOKE").as_deref() == Ok("1") {
        waveform_transport(media, session)?;
    }
    media.request(Action::Seek { seconds: 2.0 }, session)?;
    wait(media, |s| {
        s.position_seconds.is_some_and(|t| (t - 2.0).abs() < 0.025)
    })?;
    media.request(Action::Step { backwards: false }, session)?;
    // VFR fixture switches to 10 fps at two seconds.
    wait(media, |s| {
        s.position_seconds.is_some_and(|t| (t - 2.1).abs() < 0.025)
    })?;
    media.request(Action::Step { backwards: true }, session)?;
    wait(media, |s| {
        s.position_seconds.is_some_and(|t| (t - 2.0).abs() < 0.025)
    })?;
    for seconds in [0.4, 3.0, 1.2, 2.5, 0.0] {
        media.request(Action::Seek { seconds }, session)?;
        wait(media, |s| {
            s.position_seconds
                .is_some_and(|t| (t - seconds).abs() < 0.025)
        })?;
    }
    media.request(Action::Track { id: 2 }, session)?;
    wait(media, |s| s.audio_track == Some(2.0))?;
    media.request(
        Action::Loop {
            start: 1.0,
            end: 1.5,
        },
        session,
    )?;
    media.request(Action::Seek { seconds: 1.0 }, session)?;
    media.request(Action::Pause { paused: false }, session)?;
    let start = Instant::now();
    let mut previous = 0.0;
    let mut wraps = 0;
    let mut observations = Vec::new();
    while start.elapsed() < Duration::from_secs(2) {
        let status = media.request(Action::Status, session)?;
        if let Some(position) = status.position_seconds {
            if previous > position + 0.2 {
                wraps += 1;
            }
            previous = position;
        }
        observations.push((start.elapsed().as_secs_f64(), status));
        std::thread::sleep(Duration::from_millis(30));
    }
    // Print after the measurement window so diagnostic IO cannot delay polling.
    // Retain the same count/deadline while exposing startup, seek and A/V stalls.
    eprintln!("VSF GPU SMOKE: selection-loop wraps={wraps}");
    for (elapsed, status) in observations {
        eprintln!(
            "VSF GPU SMOKE: loop t={elapsed:.3} position={:?} paused={} seeking={} av-sync={:?} error={:?}",
            status.position_seconds,
            status.paused,
            status.seeking,
            status.av_sync_seconds,
            status.error
        );
    }
    require(wraps >= 2, "Selection loop did not wrap twice")?;
    media.request(Action::Pause { paused: true }, session)?;
    media.request(Action::ClearLoop, session)?;
    // Reuse must isolate per-file track, loop and pause state, not just generations.
    for _ in 0..3 {
        let current = media.request(Action::Status, 0)?;
        if current.loaded {
            media.request(Action::Track { id: 2 }, current.session)?;
            media.request(
                Action::Loop {
                    start: 1.0,
                    end: 1.5,
                },
                current.session,
            )?;
            media.request(Action::Pause { paused: false }, current.session)?;
        }
        media.request(
            Action::Open {
                path: path.into(),
                hardware: true,
            },
            0,
        )?;
        let replacement = wait(media, video_ready)?;
        require(replacement.paused, "Replacement inherited playing state")?;
        require(
            replacement.audio_track == Some(1.0),
            "Replacement inherited track choice",
        )?;
        require(
            replacement.session > session,
            "Replacement did not change session",
        )?;
        require(
            media
                .request(Action::Seek { seconds: 0.0 }, session)
                .is_err(),
            "Stale command was accepted",
        )?;
        wait(media, |s| s.session == replacement.session && s.loaded)?;
        media.request(Action::Seek { seconds: 2.5 }, replacement.session)?;
        wait(media, |s| {
            s.position_seconds.is_some_and(|t| (t - 2.5).abs() < 0.025)
        })?;
        media.request(Action::Pause { paused: false }, replacement.session)?;
        wait(media, |s| s.position_seconds.is_some_and(|t| t > 2.7))?;
        let closed = media.request(Action::Close, replacement.session)?;
        require(
            !closed.loaded && closed.position_seconds.is_none() && closed.rendered_frames == 0,
            "Close retained media state",
        )?;
        require(
            media
                .request(Action::Pause { paused: false }, closed.session)
                .is_err(),
            "Closed engine accepted a playback command",
        )?;
    }
    #[cfg(target_os = "windows")]
    if let Some(root) = std::env::var_os("VSF_MEDIA_SMOKE_COLOR") {
        windows_color(media, std::path::Path::new(&root))?;
    }
    require(
        media
            .request(
                Action::Open {
                    path: format!("{path}.missing"),
                    hardware: true,
                },
                0,
            )?
            .open_failure
            == Some(OpenFailure::PreviousSurvived),
        "Missing file was accepted",
    )?;
    // A real file that fails asynchronously in mpv must not poison the next load.
    let invalid =
        std::env::temp_dir().join(format!("vsf-invalid-media-{}.txt", std::process::id()));
    std::fs::write(&invalid, "not a media file").map_err(|e| e.to_string())?;
    let invalid_result = (|| {
        let outcome = media.request(
            Action::Open {
                path: invalid.to_string_lossy().into_owned(),
                hardware: true,
            },
            0,
        )?;
        require(
            outcome.open_failure == Some(OpenFailure::Cleared) && outcome.error.is_some(),
            "Invalid media did not clear the workspace",
        )
    })();
    let _ = std::fs::remove_file(invalid);
    invalid_result?;
    media.request(
        Action::Open {
            path: path.into(),
            hardware: true,
        },
        0,
    )?;
    let recovered = wait(media, video_ready)?;
    // Run after the replacement sequence so the frontend has supplied layout.
    // Windows logs actual child visibility after each main-thread acknowledgement;
    // inspect those values separately from the command/property PASS below.
    media.request(Action::Occlude { occluded: true }, recovered.session)?;
    media.request(Action::Occlude { occluded: false }, recovered.session)?;
    Ok(())
}
