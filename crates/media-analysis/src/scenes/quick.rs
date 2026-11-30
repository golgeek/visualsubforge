//! One compressed-header index and one targeted verification per eligible PTS.
//! The preview borrows results from this job. It owns no decoder or score cache.
use super::*;
use std::sync::{Mutex, mpsc::sync_channel};

#[derive(Default)]
struct Packet {
    pts: i64,
    key: bool,
    kind: Option<u32>,
    starts: usize,
}

type Frames = Vec<(f64, bool)>;

fn finish_packet(packet: Packet, frames: &mut Frames, tb: f64) -> Result<bool> {
    if packet.starts != 1 || packet.kind.is_none() {
        return Ok(false);
    }
    // The same supported frame limit as the sequential score reader. Fail
    // closed on resource exhaustion. Candidate count never determines coverage.
    if frames.len() >= 2_000_000 {
        return Err(Error::Message("Scene frame count exceeds limit".into()));
    }
    frames.push((
        packet.pts as f64 * tb,
        !packet.key && packet.kind == Some(2),
    ));
    Ok(true)
}

fn packets(reader: impl BufRead, time_base: f64) -> Result<Option<Frames>> {
    let mut current: Option<Packet> = None;
    let mut frames = Vec::new();
    let mut supported = true;
    lines(reader, |line| {
        // Drain the entire pipe even on a known unsupported layout. A child
        // that fails later must still fail the job.
        let Some((_, text)) = line.split_once("] ") else {
            return Ok(());
        };
        if !supported {
            return Ok(());
        }
        if let Some(packet) = text.strip_prefix("Packet:") {
            if let Some(previous) = current.take() {
                supported = finish_packet(previous, &mut frames, time_base)?;
            }
            let pts = packet
                .split_once(", pts ")
                .and_then(|(_, s)| s.split(',').next())
                .and_then(|s| s.parse().ok());
            if let Some(pts) = pts {
                current = Some(Packet {
                    pts,
                    key: packet.contains("key frame"),
                    ..Packet::default()
                });
            } else {
                supported = false;
            }
        } else if let Some(packet) = &mut current {
            let field = text.split_whitespace().nth(1);
            if matches!(field, Some("first_mb_in_slice" | "slice_type")) {
                let Some(value) = text
                    .rsplit_once(" = ")
                    .and_then(|(_, s)| s.parse::<u32>().ok())
                else {
                    supported = false;
                    return Ok(());
                };
                if field == Some("first_mb_in_slice") {
                    packet.starts += usize::from(value == 0);
                } else {
                    let kind = value % 5;
                    supported =
                        value <= 9 && kind <= 2 && packet.kind.is_none_or(|old| old == kind);
                    packet.kind = Some(kind);
                }
            }
        }
        Ok(())
    })?;
    if supported && let Some(packet) = current {
        supported = finish_packet(packet, &mut frames, time_base)?;
    }
    if !supported {
        return Ok(None);
    }
    if frames.is_empty() {
        return Err(Error::Message("Missing H.264 packet headers".into()));
    }
    frames.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
    Ok((!frames.windows(2).any(|w| w[0].0 >= w[1].0)).then_some(frames))
}

struct Candidate {
    pts: f64,
    begin: f64,
    end: f64,
    predecessors: [f64; 2],
}

fn candidates(frames: &[(f64, bool)], origin: f64) -> impl Iterator<Item = Candidate> {
    frames.windows(7).filter_map(move |w| {
        let (pts, intra) = w[3];
        let begin = (w[0].0 - origin - 0.001).max(0.);
        let end = w[6].0 - origin + 0.001;
        (intra && pts > origin && end - begin <= 2.).then_some(Candidate {
            pts,
            begin,
            end,
            predecessors: [w[1].0, w[2].0],
        })
    })
}

fn verify(
    tools: &Tools,
    source: &Source,
    candidate: &Candidate,
    cancellation: &Cancellation,
    remaining: Duration,
) -> Result<bool> {
    let mut command = ToolLaunch::SceneScan.command(&tools.ffmpeg);
    let duration = candidate.end - candidate.begin;
    command
        .args(["-v", "error", "-xerror", "-nostdin", "-threads", "2", "-ss"])
        .arg(format!("{:.9}", candidate.begin))
        .args(["-t", &format!("{duration:.9}"), "-copyts", "-i"])
        .arg(&source.path)
        .args([
            "-map", &format!("0:{}", source.stream), "-an", "-sn", "-dn",
            "-filter_threads", "1", "-vf",
            "scale=320:-2,settb=expr=1/1000000,scdet=threshold=1,metadata=mode=print:key=lavfi.scd.score:file=-",
            "-fps_mode", "passthrough", "-f", "null", "-",
        ]);
    process::run(command, cancellation, remaining, |reader| {
        let mut previous = [f64::NAN; 2];
        let mut verified = None;
        scores(BufReader::new(reader), |time, score| {
            if (time - candidate.pts).abs() <= 0.000001 {
                if verified.is_some()
                    || !previous
                        .iter()
                        .zip(candidate.predecessors)
                        .all(|(actual, expected)| (actual - expected).abs() <= 0.000001)
                {
                    return Err(Error::Message(
                        "Ambiguous candidate or missing predecessor context".into(),
                    ));
                }
                verified = Some(score >= 5.);
            }
            previous = [previous[1], time];
            Ok(())
        })?;
        verified.ok_or_else(|| Error::Message("Missing candidate score".into()))
    })
}

pub(super) fn detect(
    tools: &Tools,
    source: &Source,
    cancellation: &Cancellation,
    timeout: Duration,
    budget: ScanBudget,
    publish: &mut (impl FnMut(Update) + Send),
) -> Result<Vec<f64>> {
    if source.codec.as_deref() != Some("h264") {
        return Ok(Vec::new());
    }
    let started = Instant::now();
    let remaining = || timeout.checked_sub(started.elapsed()).ok_or(Error::Timeout);
    let Some(tb) = source
        .time_base
        .as_deref()
        .and_then(|s| s.split_once('/'))
        .and_then(|(n, d)| Some(n.parse::<f64>().ok()? / d.parse::<f64>().ok()?))
        .filter(|t| t.is_finite() && *t > 0.)
    else {
        return Ok(Vec::new());
    };
    let mut command = ToolLaunch::SceneScan.command(&tools.ffmpeg);
    command
        .args([
            "-v", "info", "-xerror", "-nostats", "-nostdin", "-copyts", "-i",
        ])
        .arg(&source.path)
        .args([
            "-map",
            &format!("0:{}", source.stream),
            "-c:v",
            "copy",
            "-copytb",
            "1",
            "-bsf:v",
            "trace_headers",
            "-f",
            "null",
            "-",
        ]);
    let Some(frames) = process::run_stderr(command, cancellation, remaining()?, |r| {
        packets(BufReader::new(r), tb)
    })?
    else {
        return Ok(Vec::new());
    };
    let total = candidates(&frames, source.origin).count();
    if total == 0 {
        return Ok(Vec::new());
    }
    publish(Update {
        phase: Phase::Verifying,
        progress: 0.,
        cuts: vec![],
        note: None,
    });
    // The immutable index is bound to the probed stream and this invocation.
    // Claim a seven-picture window once. Only workers and the bounded channel
    // retain candidates, including on inputs above the old preview limit.
    let next = Mutex::new(candidates(&frames, source.origin));
    let workers = budget.quick_workers.min(total);
    let (send, receive) = sync_channel(workers);
    let mut cuts = Vec::new();
    std::thread::scope(|scope| -> Result<()> {
        for _ in 0..workers {
            let send = send.clone();
            let next = &next;
            scope.spawn(move || {
                while !cancellation.is_cancelled() {
                    let candidate = next.lock().expect("candidate cursor").next();
                    let Some(candidate) = candidate else {
                        break;
                    };
                    let result = remaining()
                        .and_then(|time| verify(tools, source, &candidate, cancellation, time));
                    let failed = result.is_err();
                    if send.send((candidate.pts - source.origin, result)).is_err() || failed {
                        break;
                    }
                }
            });
        }
        drop(send);
        // Move the receiver inside this scope: an early error drops it before
        // joining workers, unblocking any pending send.
        let mut count = 0;
        for (time, result) in receive {
            if result? {
                insert(&mut cuts, time)?;
            }
            count += 1;
            if count <= budget.preview_candidates && started.elapsed() < budget.preview_timeout {
                publish(Update {
                    phase: Phase::Verifying,
                    progress: count as f64 / total as f64,
                    cuts: cuts.clone(),
                    note: None,
                });
            }
        }
        if cancellation.is_cancelled() {
            return Err(Error::Cancelled);
        }
        remaining()?;
        if count != total {
            return Err(Error::Message("Incomplete candidate verification".into()));
        }
        Ok(())
    })?;
    Ok(cuts)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn headers_use_presentation_order_and_reject_ambiguous_packets() {
        let text = "[trace_headers @ x] Packet: 5 bytes, key frame, pts 5, dts 3, duration 1.\n[trace_headers @ x] 8 first_mb_in_slice 1 = 0\n[trace_headers @ x] 9 slice_type 1 = 7\n[trace_headers @ x] Packet: 5 bytes, pts 7, dts 4, duration 1.\n[trace_headers @ x] 8 first_mb_in_slice 1 = 0\n[trace_headers @ x] 9 slice_type 1 = 7\n[trace_headers @ x] Packet: 5 bytes, pts 6, dts 5, duration 1.\n[trace_headers @ x] 8 first_mb_in_slice 1 = 0\n[trace_headers @ x] 9 slice_type 1 = 6\n";
        assert_eq!(
            packets(text.as_bytes(), 0.5).unwrap(),
            Some(vec![(2.5, false), (3., false), (3.5, true)])
        );
        assert!(
            packets(text.replace("pts 6", "pts 7").as_bytes(), 1.)
                .unwrap()
                .is_none()
        );
        assert!(
            packets(
                text.replace("slice_type 1 = 7", "slice_type 1 = 3")
                    .as_bytes(),
                1.
            )
            .unwrap()
            .is_none()
        );
        assert!(packets(b"".as_slice(), 1.).is_err());
    }
}
