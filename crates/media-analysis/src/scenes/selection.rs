//! Local candidates only. Run on an analysis worker. The caller owns the
//! selected media identity, request/session lifetime and cancellation token.
use super::{
    Cancellation, Detail, Error, Result, ToolLaunch, Tools, inspect_video, process, spatial,
};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader, Read},
    ops::Range,
    path::Path,
    time::{Duration, Instant},
};

const SECOND: i64 = 1_000_000;
const PULSE_US: i64 = 200_000;
const PREROLL: i64 = 5 * SECOND;
const MAX_FRAMES: usize = 4096;
const MAX_BYTES: u64 = 8 * 1024 * 1024;
const MAX_RESULTS: usize = 8;
const UNSUPPORTED: &str = "Cannot establish a bounded seek with sufficient scene context";

#[derive(Debug, PartialEq)]
pub struct Candidate {
    /// Incoming picture PTS, relative to container start.
    pub at_us: u64,
    /// Spatial change after discounting the global YUV step.
    pub strength: f64,
}

struct Window {
    origin: i64,
    seek: i64,
    selected: Range<i64>,
    stop: i64,
}

/// Find the strongest isolated changes in a half-open project interval.
/// No full-scan fallback, cache updates or marker changes.
pub fn candidates(
    tools: &Tools,
    path: &Path,
    stream: u32,
    selected_us: Range<u64>,
    cancel: &Cancellation,
    timeout: Duration,
) -> Result<Vec<Candidate>> {
    if selected_us.is_empty()
        || selected_us.end > 14_400_000_000
        || selected_us.end - selected_us.start > 10_000_000
    {
        return Err(Error::Message(
            "Select a nonempty interval of at most ten seconds within four hours".into(),
        ));
    }
    let started = Instant::now();
    let remaining = || {
        timeout
            .min(Duration::from_secs(15))
            .checked_sub(started.elapsed())
            .filter(|d| !d.is_zero())
            .ok_or(Error::Timeout)
    };
    let source = inspect_video(tools, path, Some(stream), cancel, remaining()?)?;
    let start = selected_us.start as i64;
    let end = selected_us.end as i64;
    let origin = (source.origin * SECOND as f64).round();
    if origin.abs() > (1_u64 << 52) as f64 || end > (source.duration * SECOND as f64).round() as i64
    {
        return Err(Error::Message(
            "Selection outside the supported media timeline".into(),
        ));
    }
    let window = Window {
        origin: origin as i64,
        seek: (start - SECOND).max(0),
        selected: start..end,
        stop: end + SECOND,
    };
    // Accurate seek can silently decode the entire leading GOP. Keep preroll
    // visible to the reader, trim only the end, and preserve absolute PTS.
    let mut command = ToolLaunch::SceneScan.command(&tools.ffmpeg);
    command
        .args([
            "-nostdin",
            "-xerror",
            "-threads",
            "2",
            "-ss",
            &format!("{}us", window.seek),
            "-noaccurate_seek",
            "-t",
            &format!("{}us", window.stop - window.seek + PREROLL),
            "-copyts",
            "-i",
        ])
        .arg(&source.path);
    // A transport stream can start decoding between keyframes with missing
    // references. Keep the first keyframe and every picture after it.
    let filter = format!(
        "{},settb=expr=1/1000000,trim=end_pts={},select='key+selected_n',\
        metadata=mode=delete,scdet=threshold=10,\
        scale=8:6:flags=area,format=yuv444p,signalstats,metadata=mode=print:file=-:direct=1",
        Detail::Standard.scale(),
        window.origin + window.stop
    );
    command.args([
        "-map",
        &format!("0:{}", source.stream),
        "-an",
        "-sn",
        "-dn",
        "-filter_threads",
        "1",
        "-vf",
        &filter,
        "-fps_mode",
        "passthrough",
        "-f",
        "null",
        "-",
    ]);
    let result = process::run_demux(command, cancel, remaining()?, |reader| window.read(reader))?;
    if cancel.is_cancelled() {
        return Err(Error::Cancelled);
    }
    remaining()?;
    result.ok_or_else(|| Error::Message(UNSUPPORTED.into()))
}

impl Window {
    fn read(&self, reader: impl Read) -> Result<Option<Vec<Candidate>>> {
        let mut input = reader.take(MAX_BYTES + 1);
        let mut buffered = BufReader::new(&mut input);
        if buffered.fill_buf()?.is_empty() {
            // No keyframe in the window, or FFmpeg failed. Let the process
            // supervisor check the exit status before reporting missing context.
            return Ok(None);
        }
        let mut count = 0;
        let mut last = None;
        let mut header = |pts: i64| {
            count += 1;
            if count > MAX_FRAMES {
                return Err(Error::Message("Local scene frame limit exceeded".into()));
            }
            if pts < self.origin + self.seek - PREROLL
                || pts >= self.origin + self.stop
                || last.is_some_and(|prev| pts <= prev)
                // At media start audio can precede video. After a seek, even
                // a pulse exactly 200 ms before the selection needs a predecessor.
                || (count == 1 && self.seek > 0
                    && pts >= self.origin + self.selected.start - PULSE_US)
            {
                return Err(Error::Message(UNSUPPORTED.into()));
            }
            last = Some(pts);
            Ok(())
        };
        let mut frames = Vec::new();
        spatial::measurements(buffered, Some(&mut header), |m| {
            if !m
                .mean
                .is_some_and(|values| values.iter().all(|v| (0.0..=255.0).contains(v)))
                || !(0.0..=200.0).contains(&m.difference)
                || !(0.0..=100.0).contains(&m.score)
            {
                return Err(Error::Message("Invalid local scene measurements".into()));
            }
            frames.push(m);
            Ok(())
        })?;
        if input.limit() == 0 {
            return Err(Error::Message("Local scene metadata exceeds 8 MiB".into()));
        }
        // Do not turn a late seek or a short video stream into a clean
        // "no candidates" result. At media start the first pictures have
        // no predecessor and are inherently ineligible.
        if (self.seek > 0
            && frames
                .iter()
                .take_while(|f| f.pts < self.origin + self.selected.start)
                .count()
                < 3)
            || frames
                .iter()
                .rev()
                .take_while(|f| f.pts >= self.origin + self.selected.end)
                .count()
                < 2
        {
            return Err(Error::Message(UNSUPPORTED.into()));
        }
        self.rank(&frames).map(Some)
    }

    fn rank(&self, frames: &[spatial::Measurement]) -> Result<Vec<Candidate>> {
        let mut recent = VecDeque::with_capacity(5);
        let mut ranked = Vec::new();
        // The first decoded picture has no real predecessor. Require two
        // observed differences on either side, including outside the selection.
        for (i, m) in frames.iter().enumerate().skip(1) {
            let Some(pts) = spatial::grid_cut(&mut recent, m.pts, m.difference) else {
                continue;
            };
            let at = pts - self.origin;
            if !self.selected.contains(&at) || at <= 0 {
                continue;
            }
            let index = i - 2;
            let center = &frames[index];
            let mean = |j: usize| {
                frames[j]
                    .mean
                    .ok_or_else(|| Error::Message(UNSUPPORTED.into()))
            };
            let [y, u, v] = mean(index)?;
            let [prev_y, prev_u, prev_v] = mean(index - 1)?;
            let global = spatial::weighted_change(
                (y - prev_y).abs(),
                (u - prev_u).abs(),
                (v - prev_v).abs(),
            );
            let strength = center.difference - global;
            // A reversal can occur outside the selection or too close to a
            // decode edge to score as its own peak. Inspect actual differences
            // on both sides, excluding the picture without a predecessor.
            let nearby = |f: &&spatial::Measurement| f.pts.abs_diff(pts) <= PULSE_US as u64;
            let pulse = frames[1..index]
                .iter()
                .rev()
                .take_while(nearby)
                .chain(frames[index + 1..].iter().take_while(nearby))
                .any(|f| f.difference >= 3.5 && 2.5 * f.difference >= center.difference);
            if strength >= 3.5 && !pulse {
                ranked.push((
                    Candidate {
                        at_us: at as u64,
                        strength,
                    },
                    center.score,
                ));
            }
        }
        ranked.sort_by(|(a, sa), (b, sb)| {
            b.strength
                .total_cmp(&a.strength)
                .then_with(|| sb.total_cmp(sa))
                .then_with(|| a.at_us.cmp(&b.at_us))
        });
        Ok(ranked
            .into_iter()
            .take(MAX_RESULTS)
            .map(|(candidate, _)| candidate)
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt::Write;

    fn window(selected: Range<i64>) -> Window {
        Window {
            origin: -SECOND,
            seek: (selected.start - SECOND).max(0),
            stop: selected.end + SECOND,
            selected,
        }
    }

    fn sample(text: &mut String, pts: i64, difference: f64, mean: i32, score: i32) {
        writeln!(
            text,
            "frame:0 pts:{pts} pts_time:0\nlavfi.scd.score={score}\nlavfi.signalstats.YAVG={mean}\n\
            lavfi.signalstats.UAVG=128\nlavfi.signalstats.VAVG=128\nlavfi.signalstats.YDIF={}\nlavfi.signalstats.UDIF=0\nlavfi.signalstats.VDIF=0",
            difference * 2.56
        )
        .unwrap();
    }

    #[test]
    fn ranks_by_change_score_then_time_and_limits_results() {
        let w = window(0..6_000_000);
        let mut data = String::new();
        for i in 0..130 {
            let strength = match i {
                10 => 1.,
                20 => 10.,
                30 => 40.,
                i if i % 10 == 0 => 20.,
                _ => 0.,
            };
            sample(
                &mut data,
                w.origin + i * 50_000,
                strength,
                120,
                if i == 50 { 100 } else { 0 },
            );
        }
        let hits = w.read(data.as_bytes()).unwrap().unwrap();
        assert_eq!(
            hits.iter().map(|h| h.at_us).collect::<Vec<_>>(),
            [
                1_500_000, 2_500_000, 2_000_000, 3_000_000, 3_500_000, 4_000_000, 4_500_000,
                5_000_000
            ]
        );
    }

    #[test]
    fn ignores_first_picture_brightness_steps_and_pulses_even_outside_selection() {
        let w = window(0..850_000);
        let mut data = String::new();
        for i in 0..35 {
            let strength = match i {
                0 | 1 | 10 | 20 | 24 => 30.,
                5 => 3.,
                _ => 0.,
            };
            sample(
                &mut data,
                w.origin + i * 40_000,
                strength,
                if i < 10 { 60 } else { 137 },
                99,
            );
        }
        assert!(w.read(data.as_bytes()).unwrap().unwrap().is_empty());
    }

    #[test]
    fn a_seek_needs_a_predecessor_before_the_entire_pulse_window() {
        let w = window(8_200_000..8_600_000);
        for pictures in [3, 4, 5, 6] {
            let mut data = String::new();
            for i in -pictures..=12 {
                let pts = w.origin + w.selected.start + i * 40_000;
                sample(&mut data, pts, if i == 0 { 30. } else { 0. }, 120, 0);
            }
            let result = w.read(data.as_bytes());
            if pictures <= 5 {
                assert_eq!(result.unwrap_err().to_string(), UNSUPPORTED);
            } else {
                assert_eq!(result.unwrap().unwrap()[0].at_us, 8_200_000);
            }
        }
    }

    #[test]
    fn no_keyframe_is_insufficient_context_but_a_partial_frame_is_malformed() {
        let w = window(5_500_000..5_700_000);
        assert!(w.read(&b""[..]).unwrap().is_none());
        assert_eq!(
            w.read(&b"frame:0 pts:4000000\n"[..])
                .unwrap_err()
                .to_string(),
            "Incomplete spatial scene evidence"
        );
    }

    #[test]
    fn rejects_first_bad_timestamp_without_reading_statistics() {
        let w = window(10_000_000..11_000_000);
        for pts in [i64::MIN, 2_999_999, 9_000_001, i64::MAX] {
            let header = format!("frame:0 pts:{pts}\n");
            assert_eq!(
                w.read(header.as_bytes()).unwrap_err().to_string(),
                UNSUPPORTED
            );
        }
    }

    #[test]
    fn rejects_missing_context_repeated_pts_and_incomplete_or_excessive_metadata() {
        let w = window(0..500_000);
        let mut data = String::new();
        for i in 0..=10 {
            sample(&mut data, w.origin + i * 50_000, 0., 80, 0);
        }
        assert!(w.read(data.as_bytes()).is_err());
        sample(&mut data, w.origin + 550_000, 0., 80, 0);
        assert!(w.read(data.as_bytes()).unwrap().is_some());
        for corrupt in [
            data.replace("YAVG=80", "YAVG=NaN"),
            data.replace("YAVG=", "other="),
            data.replace("pts:-950000", "pts:-1000000"),
        ] {
            assert!(w.read(corrupt.as_bytes()).is_err());
        }
        let padding = ("x".repeat(2047) + "\n").repeat(MAX_BYTES as usize / 2048);
        let oversized = data.as_bytes().chain(padding.as_bytes());
        assert!(w.read(oversized).unwrap_err().to_string().contains("8 MiB"));
        data.clear();
        for i in 0..=MAX_FRAMES {
            sample(&mut data, w.origin + i as i64 * 200, 0., 80, 0);
        }
        assert!(
            w.read(data.as_bytes())
                .unwrap_err()
                .to_string()
                .contains("frame limit")
        );
    }

    #[test]
    fn validates_selection_before_probing_and_propagates_cancellation_and_timeout() {
        let tools = Tools {
            ffmpeg: "missing".into(),
            ffprobe: "missing".into(),
        };
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
        let token = Cancellation::default();
        let run = |range, timeout| candidates(&tools, &path, 0, range, &token, timeout);
        for range in [
            0..0,
            0..10_000_001,
            14_400_000_000..14_400_000_001,
            0..u64::MAX,
        ] {
            assert!(
                run(range, Duration::from_secs(1))
                    .unwrap_err()
                    .to_string()
                    .contains("Select a nonempty")
            );
        }
        assert!(run(0..1, Duration::from_secs(1)).is_err());
        assert!(matches!(run(0..1, Duration::ZERO), Err(Error::Timeout)));
        token.cancel();
        assert!(matches!(
            run(0..1, Duration::from_secs(1)),
            Err(Error::Cancelled)
        ));
    }

    #[test]
    fn rejects_reversals_even_when_one_edge_lacks_a_full_scoring_window() {
        let w = Window {
            origin: 0,
            seek: 0,
            selected: 0..450_000,
            stop: 1_450_000,
        };
        for (first, last) in [(2, 5), (9, 12)] {
            let frames = (0..14)
                .map(|i| spatial::Measurement {
                    pts: i * 40_000,
                    score: 0.,
                    difference: if i == first || i == last { 20. } else { 0. },
                    mean: Some([100., 128., 128.]),
                })
                .collect::<Vec<_>>();
            assert!(w.rank(&frames).unwrap().is_empty());
        }
    }
}
