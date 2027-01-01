//! Run after python3 scripts/scene-fixtures.py with FFmpeg on PATH.
use media_analysis::{
    Cancellation, Error, Tools,
    scenes::{Detail, detect},
};
use std::{path::PathBuf, time::Duration};
fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/generated")
        .join(name)
}
fn tools() -> Tools {
    Tools {
        ffmpeg: std::env::var_os("VSF_FFMPEG")
            .unwrap_or_else(|| "ffmpeg".into())
            .into(),
        ffprobe: std::env::var_os("VSF_FFPROBE")
            .unwrap_or_else(|| "ffprobe".into())
            .into(),
    }
}
#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn cfr_and_vfr_cuts_use_container_relative_presentation_timestamps() {
    for (name, detail) in [
        ("scene-cfr.mkv", Detail::Standard),
        ("scene-vfr.mkv", Detail::Standard),
        ("scene-cfr.mkv", Detail::Reduced),
        ("scene-vfr.mkv", Detail::Reduced),
    ] {
        let result = detect(
            &tools(),
            &fixture(name),
            &Cancellation::default(),
            Duration::from_secs(30),
            detail,
        )
        .unwrap();
        assert_eq!(result.seconds, vec![1.0, 2.0], "{name}");
    }
}
#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn cancelled_and_expired_detection_never_returns_partial_cuts() {
    let token = Cancellation::default();
    token.cancel();
    assert!(matches!(
        detect(
            &tools(),
            &fixture("scene-cfr.mkv"),
            &token,
            Duration::from_secs(30),
            Detail::Reduced,
        ),
        Err(Error::Cancelled)
    ));
    assert!(matches!(
        detect(
            &tools(),
            &fixture("scene-cfr.mkv"),
            &Cancellation::default(),
            Duration::ZERO,
            Detail::Reduced,
        ),
        Err(Error::Timeout)
    ));
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn flat_video_has_no_cuts_and_audio_only_media_is_rejected() {
    assert!(
        detect(
            &tools(),
            &fixture("scene-flat.mkv"),
            &Cancellation::default(),
            Duration::from_secs(30),
            Detail::Reduced,
        )
        .unwrap()
        .seconds
        .is_empty()
    );
    assert!(
        detect(
            &tools(),
            &fixture("scene-audio.wav"),
            &Cancellation::default(),
            Duration::from_secs(30),
            Detail::Reduced,
        )
        .unwrap_err()
        .to_string()
        .contains("no video track")
    );
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn fast_keyframes_use_presentation_origin_and_differ_from_visual_cuts() {
    for name in ["scene-cfr.mkv", "scene-vfr.mkv"] {
        let result = media_analysis::scenes::keyframes(
            &tools(),
            &fixture(name),
            &Cancellation::default(),
            Duration::from_secs(30),
        )
        .unwrap();
        assert_eq!(result.seconds.first(), Some(&0.));
        assert!(result.seconds.windows(2).all(|p| p[0] < p[1]));
        assert!(result.seconds.last().unwrap() < &3.);
    }
    assert!(
        media_analysis::scenes::keyframes(
            &tools(),
            &fixture("scene-audio.wav"),
            &Cancellation::default(),
            Duration::from_secs(30)
        )
        .is_err()
    );
    let token = Cancellation::default();
    token.cancel();
    assert!(matches!(
        media_analysis::scenes::keyframes(
            &tools(),
            &fixture("scene-cfr.mkv"),
            &token,
            Duration::from_secs(30)
        ),
        Err(Error::Cancelled)
    ));
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn low_resolution_scan_finds_non_keyframe_cuts_and_ignores_continuous_motion() {
    let path = fixture("scene-fixed-gop.mkv");
    let keyframes = media_analysis::scenes::keyframes(
        &tools(),
        &path,
        &Cancellation::default(),
        Duration::from_secs(30),
    )
    .unwrap();
    assert_eq!(keyframes.seconds, vec![0.]);
    let cuts = detect(
        &tools(),
        &path,
        &Cancellation::default(),
        Duration::from_secs(30),
        Detail::Reduced,
    )
    .unwrap();
    assert_eq!(cuts.seconds.len(), 2, "{:?}", cuts.seconds);
    for (actual, expected) in cuts.seconds.iter().zip([1.12, 2.24]) {
        assert!(
            (actual - expected).abs() < 0.000001,
            "{actual} != {expected}"
        );
    }
    let motion = detect(
        &tools(),
        &fixture("scene-motion-portrait.mkv"),
        &Cancellation::default(),
        Duration::from_secs(30),
        Detail::Reduced,
    )
    .unwrap();
    assert!(motion.seconds.is_empty(), "{:?}", motion.seconds);
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn pipeline_verifies_intra_candidates_and_fills_fixed_gop_and_other_codec_gaps() {
    use media_analysis::scenes::{Phase, scan};
    for name in [
        "scene-intra-cfr.mkv",
        "scene-intra-vfr.mkv",
        "scene-fixed-gop.mkv",
        "scene-cfr.mkv",
        "scene-motion-portrait.mkv",
    ] {
        let mut quick = vec![];
        let mut progress = vec![];
        let mut published = None;
        let result = scan(
            &tools(),
            &fixture(name),
            &Cancellation::default(),
            Duration::from_secs(30),
            Detail::Standard,
            |update| match update.phase {
                Phase::Verifying => {
                    if let Some(cuts) = update.cuts {
                        quick = cuts;
                    }
                }
                Phase::Full => {
                    if let Some(supported) = update.quick_supported {
                        assert!(published.is_none(), "Quick published twice for {name}");
                        assert_eq!(update.progress, 0.);
                        published = Some((supported, update.cuts.unwrap()));
                    }
                    progress.push(update.progress);
                }
                _ => {}
            },
        )
        .unwrap();
        assert_eq!(
            published,
            Some((name != "scene-cfr.mkv", quick.clone())),
            "{name}"
        );
        assert_eq!(progress.first(), Some(&0.));
        assert_eq!(progress.last(), Some(&1.));
        assert!(progress.windows(2).all(|w| w[0] <= w[1]));
        if name.contains("intra") {
            assert_eq!(quick, vec![1., 2.], "{name}");
            assert_eq!(result.seconds, quick);
        } else {
            assert!(quick.is_empty(), "{name}");
            if name.contains("motion") {
                assert!(result.seconds.is_empty());
            } else {
                assert_eq!(result.seconds.len(), 2, "{name}");
            }
        }
    }
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn pipeline_cancellation_between_phases_never_reports_completion() {
    use media_analysis::scenes::{Phase, scan};
    for cancel_phase in ["verifying", "full"] {
        let token = Cancellation::default();
        let result = scan(
            &tools(),
            &fixture("scene-intra-vfr.mkv"),
            &token,
            Duration::from_secs(30),
            Detail::Standard,
            |update| {
                if (cancel_phase == "verifying" && matches!(update.phase, Phase::Verifying))
                    || (cancel_phase == "full" && matches!(update.phase, Phase::Full))
                {
                    token.cancel();
                }
            },
        );
        assert!(matches!(result, Err(Error::Cancelled)));
    }
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn scan_uses_the_selected_video_stream_within_one_container() {
    let input = fixture("scene-two-angles.mkv");
    let cancel = Cancellation::default();
    let tools = tools();
    for (index, expected) in [(1, vec![1.0]), (0, vec![])] {
        let result = media_analysis::scenes::scan_video(
            &tools,
            media_analysis::scenes::VideoInput::Selected {
                path: &input,
                index,
            },
            &cancel,
            Duration::from_secs(10),
            Detail::Standard,
            |_| {},
        )
        .unwrap();
        assert_eq!(result.seconds, expected, "FFmpeg stream {index}");
    }
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn full_scan_marks_a_color_layout_cut_on_its_selected_vfr_picture() {
    use media_analysis::scenes::{VideoInput, scan_video};
    let movie = fixture("scene-color-layout.mkv");
    for detail in [Detail::Standard, Detail::Reduced] {
        for (index, expected) in [(0, &[][..]), (1, &[1.][..])] {
            let mut quick = None;
            let result = scan_video(
                &tools(),
                VideoInput::Selected {
                    path: &movie,
                    index,
                },
                &Cancellation::default(),
                Duration::from_secs(10),
                detail,
                |update| {
                    if update.quick_supported == Some(true) {
                        quick = update.cuts;
                    }
                },
            )
            .unwrap();
            assert_eq!(quick.as_deref(), Some(&[][..]));
            // The cut is at PTS 6 s, relative to origin 5 s. The one-picture
            // reversal at 7 s supplies two adjacent peaks and earns no marker.
            assert_eq!(result.seconds, expected, "{detail:?}, video stream {index}");
        }
    }
}

#[test]
#[ignore = "requires generated scene fixtures and FFmpeg"]
fn full_scan_accepts_shorter_video_and_rejects_early_demux_eof() {
    use media_analysis::scenes::{Phase, scan};
    for (name, complete) in [("demux-intact.mkv", true), ("demux-incomplete.mkv", false)] {
        let mut published_complete = false;
        let result = scan(
            &tools(),
            &fixture(name),
            &Cancellation::default(),
            Duration::from_secs(20),
            Detail::Standard,
            |update| {
                if matches!(update.phase, Phase::Full) && update.progress == 1.0 {
                    published_complete = true;
                }
            },
        );
        assert_eq!(published_complete, complete, "{name}");
        if complete {
            assert_eq!(result.unwrap().seconds, [3.]);
        } else {
            assert!(
                result
                    .unwrap_err()
                    .to_string()
                    .contains("File ended prematurely")
            );
        }
    }
}

#[test]
#[ignore = "requires scene-vfr.mkv from scripts/scene-fixtures.py and ffprobe"]
fn marker_frame_lookup_uses_vfr_pts_relative_to_the_container_origin() {
    use media_analysis::scenes::frame_target::nearest_frame;
    let frame = nearest_frame(
        &tools(),
        &fixture("scene-vfr.mkv"),
        0,
        1_031_000,
        &Cancellation::default(),
        Duration::from_secs(3),
    )
    .unwrap()
    .unwrap();
    // The source with a five-second origin has frames at 0.96, 1.00 and 1.08 s.
    assert_eq!(frame.at_us, 1_000_000);
    assert_eq!(frame.tolerance_us, 20_000);
    assert!(
        nearest_frame(
            &tools(),
            &fixture("scene-vfr.mkv"),
            1,
            1_031_000,
            &Cancellation::default(),
            Duration::from_secs(3)
        )
        .is_err()
    );
}

#[test]
#[ignore = "requires scene fixtures and FFmpeg"]
fn selected_search_uses_actual_pts_and_refuses_deep_preroll() {
    use media_analysis::scenes::selection::candidates;
    let find = |file: &str, stream, range| {
        candidates(
            &tools(),
            &fixture(file),
            stream,
            range,
            &Cancellation::default(),
            Duration::from_secs(10),
        )
        .map(|hits| {
            let mut times = hits.iter().map(|hit| hit.at_us).collect::<Vec<_>>();
            times.sort_unstable();
            times
        })
    };
    assert_eq!(
        find("scene-audio-first.mkv", 0, 0..3_000_000).unwrap(),
        [2_040_000]
    );
    // The demuxer may land before the flash (no hits) or inside it
    // (insufficient context). Never propose its trailing edge.
    match find("scene-flash.ts", 0, 8_200_000..9_100_000) {
        Ok(times) => assert!(times.is_empty()),
        Err(error) => assert!(error.to_string().contains("bounded seek"), "{error}"),
    }
    let local = "scene-local.mkv";
    assert!(
        find("scene-color-gain.mkv", 0, 0..1_500_000)
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        find(local, 0, 16_000_000..18_000_001).unwrap(),
        [16_000_000, 18_000_000]
    );
    assert_eq!(
        find(local, 0, 16_000_000..18_000_000).unwrap(),
        [16_000_000]
    );
    assert!(find(local, 0, 4_000_000..10_000_000).unwrap().is_empty());
    assert!(
        find("scene-deep.mkv", 0, 16_000_000..19_000_000)
            .unwrap_err()
            .to_string()
            .contains("bounded seek")
    );
    assert!(find(local, 7, 0..100_000).is_err());
    let angles = "scene-color-layout.mkv";
    assert_eq!(find(angles, 1, 0..2_500_000).unwrap(), [1_000_000]);
    assert!(find(angles, 0, 0..2_500_000).unwrap().is_empty());
}
