//! Read the existing whole-picture score and a spatially pooled YUV difference
//! from one selected-stream decode. The delayed decision retains its incoming PTS.
use super::{Error, Result, frame_pts_us, lines, number};
use std::collections::VecDeque;
use std::io::BufRead;

#[derive(Default)]
struct Frame {
    pts: Option<i64>,
    score: Option<f64>,
    mean: [Option<f64>; 3],
    y: Option<f64>,
    u: Option<f64>,
    v: Option<f64>,
}

// Each entry is the difference from the previous picture, timestamped on the
// incoming picture. Wait for both future neighbors before deciding the center.
pub(super) fn grid_cut(
    recent: &mut VecDeque<(i64, f64)>,
    pts_us: i64,
    difference: f64,
) -> Option<i64> {
    if recent
        .back()
        .is_some_and(|&(last_pts, _)| pts_us <= last_pts)
    {
        recent.clear();
    }
    recent.push_back((pts_us, difference));
    if recent.len() < 5 {
        return None;
    }
    let (center_pts, center) = recent[2];
    let neighbor = recent[0]
        .1
        .max(recent[1].1)
        .max(recent[3].1)
        .max(recent[4].1);
    recent.pop_front();
    (center >= 3.5 && center >= 2.5 * neighbor).then_some(center_pts)
}

pub(super) fn read(
    reader: impl BufRead,
    mut visit: impl FnMut(i64, bool, Option<i64>) -> Result<()>,
) -> Result<()> {
    let mut recent = VecDeque::with_capacity(5);
    measurements(reader, None, |m| {
        visit(
            m.pts,
            m.score >= 10.,
            grid_cut(&mut recent, m.pts, m.difference),
        )
    })
}

pub(super) struct Measurement {
    pub pts: i64,
    pub score: f64,
    pub difference: f64,
    pub mean: Option<[f64; 3]>,
}

pub(super) fn weighted_change(y: f64, u: f64, v: f64) -> f64 {
    (y + (u + v) * 0.5) / 2.56
}

// Local searches inspect the first timestamp before waiting for the picture
// statistics. Full scans retain the original fields and validation.
pub(super) fn measurements(
    reader: impl BufRead,
    mut local_header: Option<&mut dyn FnMut(i64) -> Result<()>>,
    mut visit: impl FnMut(Measurement) -> Result<()>,
) -> Result<()> {
    let mut pending = Frame::default();
    let mut count = 0;
    let mut deliver = |frame: Frame| -> Result<()> {
        let (Some(pts), Some(score), Some(y), Some(u), Some(v)) =
            (frame.pts, frame.score, frame.y, frame.u, frame.v)
        else {
            return Err(Error::Message("Incomplete spatial scene evidence".into()));
        };
        count += 1;
        if count > 2_000_000 {
            return Err(Error::Message("Scene frame count exceeds limit".into()));
        }
        // YDIF/UDIF/VDIF are the mean differences between corresponding 8-bit cells.
        let difference = weighted_change(y, u, v);
        visit(Measurement {
            pts,
            score,
            difference,
            mean: match frame.mean {
                [Some(y), Some(u), Some(v)] => Some([y, u, v]),
                _ => None,
            },
        })
    };
    lines(reader, |line| {
        if line.starts_with("frame:") {
            if pending.pts.is_some() {
                deliver(std::mem::take(&mut pending))?;
            }
            let pts = frame_pts_us(line)?;
            if let Some(check) = &mut local_header {
                check(pts)?;
            }
            pending.pts = Some(pts);
        } else if let Some((key, value)) = line.split_once('=') {
            let field = match key {
                "lavfi.scd.score" => &mut pending.score,
                "lavfi.signalstats.YAVG" if local_header.is_some() => &mut pending.mean[0],
                "lavfi.signalstats.UAVG" if local_header.is_some() => &mut pending.mean[1],
                "lavfi.signalstats.VAVG" if local_header.is_some() => &mut pending.mean[2],
                "lavfi.signalstats.YDIF" => &mut pending.y,
                "lavfi.signalstats.UDIF" => &mut pending.u,
                "lavfi.signalstats.VDIF" => &mut pending.v,
                _ => return Ok(()),
            };
            if pending.pts.is_none() || field.is_some() {
                return Err(Error::Message("Ambiguous spatial scene evidence".into()));
            }
            *field = Some(number(Some(value), "scene metadata")?);
        }
        Ok(())
    })?;
    deliver(pending)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn observe(rows: &[(i64, f64, f64)]) -> Result<Vec<(i64, bool, Option<i64>)>> {
        let mut input = String::new();
        for (pts, score, y) in rows {
            input.push_str(&format!(
                "frame:0 pts:{pts} pts_time:0\nlavfi.scd.score={score}\n\
                 lavfi.signalstats.YDIF={y}\nlavfi.signalstats.UDIF=0\nlavfi.signalstats.VDIF=0\n"
            ));
        }
        let mut collected = Vec::new();
        read(input.as_bytes(), |pts, full, extra| {
            collected.push((pts, full, extra));
            Ok(())
        })?;
        Ok(collected)
    }

    #[test]
    fn delayed_peak_uses_original_pts_and_requires_both_future_neighbors() {
        let rows = [
            (5_000_000, 0., 0.),
            (5_040_000, 0., 2.56),
            (5_120_000, 0., 12.8),
            (5_160_000, 0., 2.56),
            (5_280_000, 10., 2.56),
        ];
        assert_eq!(
            observe(&rows).unwrap().last(),
            Some(&(5_280_000, true, Some(5_120_000)))
        );
        assert!(
            observe(&rows[..4])
                .unwrap()
                .iter()
                .all(|(_, _, p)| p.is_none())
        );
        let mut repeated = rows;
        repeated[3].0 = repeated[2].0;
        assert!(
            observe(&repeated)
                .unwrap()
                .iter()
                .all(|(_, _, p)| p.is_none())
        );
        let mut flare = rows;
        flare[3].2 = flare[2].2;
        assert!(observe(&flare).unwrap().iter().all(|(_, _, p)| p.is_none()));
    }

    #[test]
    fn incomplete_or_repeated_metadata_fails_the_scan() {
        for text in [
            "",
            "frame:0 pts:53 pts_time:0\nlavfi.scd.score=10\n",
            "frame:0 pts:53 pts_time:0\nlavfi.scd.score=10\nlavfi.scd.score=10\n",
        ] {
            assert!(read(text.as_bytes(), |_, _, _| Ok(())).is_err());
        }
    }
}
