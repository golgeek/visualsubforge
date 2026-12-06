//! Locate a captured waveform time among decoded presentation timestamps.
//! Reading is limited by elapsed time, decoder threads, interval and output bytes.
use super::{Cancellation, Error, Result, ToolLaunch, Tools, inspect_video, process};
use serde::Deserialize;
use std::{
    path::Path,
    time::{Duration, Instant},
};

#[derive(Debug, PartialEq, Eq)]
pub struct FrameBoundary {
    pub at_us: u64,
    /// Half the shortest observed distance to an adjacent frame.
    pub tolerance_us: u64,
}

pub fn nearest_frame(
    tools: &Tools,
    path: &Path,
    stream: u32,
    anchor_us: u64,
    cancellation: &Cancellation,
    timeout: Duration,
) -> Result<Option<FrameBoundary>> {
    let started = Instant::now();
    let source = inspect_video(tools, path, Some(stream), cancellation, timeout)?;
    let seconds = anchor_us as f64 / 1_000_000.;
    if seconds > source.duration {
        return Ok(None);
    }
    let start = source.origin + (seconds - 0.5).max(0.);
    let end = source.origin + seconds + 0.5;
    let mut probe = ToolLaunch::Normal.command(&tools.ffprobe);
    probe
        .args([
            "-v",
            "error",
            "-threads",
            "1",
            "-select_streams",
            &stream.to_string(),
            "-read_intervals",
            &format!("{start:.6}%{end:.6}"),
            "-show_frames",
            "-show_entries",
            "frame=pts_time",
            "-of",
            "json",
        ])
        .arg(source.path);
    let bytes = process::run(
        probe,
        cancellation,
        timeout
            .checked_sub(started.elapsed())
            .ok_or(Error::Timeout)?,
        |r| process::limited(r, 512 * 1024),
    )?;
    #[derive(Deserialize)]
    struct Frames {
        frames: Vec<Frame>,
    }
    #[derive(Deserialize)]
    struct Frame {
        pts_time: Option<String>,
    }
    let frames: Frames = serde_json::from_slice(&bytes)
        .map_err(|e| Error::Message(format!("Invalid frame timestamps: {e}")))?;
    let times: Option<Vec<_>> = frames
        .frames
        .into_iter()
        .map(|f| {
            let pts: f64 = f.pts_time?.parse().ok()?;
            let us = ((pts - source.origin) * 1_000_000.).round();
            (us.is_finite() && us.abs() <= 14_400_000_000.).then_some(us as i64)
        })
        .collect();
    Ok(times.and_then(|times| select_boundary(&times, anchor_us)))
}

fn select_boundary(times: &[i64], anchor: u64) -> Option<FrameBoundary> {
    if times.windows(2).any(|p| p[0] >= p[1]) {
        return None;
    }
    let anchor = i64::try_from(anchor).ok()?;
    let right = times.partition_point(|&t| t < anchor);
    let next = *times.get(right)?;
    let chosen = if next == anchor {
        right
    } else {
        let previous = right.checked_sub(1)?;
        if anchor - times[previous] <= next - anchor {
            previous
        } else {
            right
        }
    };
    let time = times[chosen];
    let spacing = chosen
        .checked_sub(1)
        .map(|i| time - times[i])
        .into_iter()
        .chain(times.get(chosen + 1).map(|next| next - time))
        .min()
        .unwrap_or(0);
    Some(FrameBoundary {
        at_us: time.try_into().ok()?,
        tolerance_us: spacing as u64 / 2,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn variable_frame_spacing_requires_an_exact_or_bracketed_observation() {
        let times = [0, 40_000, 150_000, 170_000];
        assert_eq!(
            select_boundary(&times, 120_000),
            Some(FrameBoundary {
                at_us: 150_000,
                tolerance_us: 10_000
            })
        );
        assert_eq!(select_boundary(&times, 95_000).unwrap().at_us, 40_000);
        assert_eq!(select_boundary(&times, 150_000).unwrap().at_us, 150_000);
        assert_eq!(select_boundary(&times, 180_000), None);
        assert_eq!(select_boundary(&times[1..], 10_000), None);
        assert_eq!(select_boundary(&[20, 10], 10), None);
    }
}
