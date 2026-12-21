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
    if !supported || frames.is_empty() {
        return Ok(None);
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
) -> Result<Option<bool>> {
    let mut command = ToolLaunch::SceneScan.command(&tools.ffmpeg);
    let duration = candidate.end - candidate.begin;
    command
        .args(["-v", "error", "-nostdin", "-threads", "2", "-ss"])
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
        candidate_score(BufReader::new(reader), candidate)
    })
}

fn candidate_score(mut reader: impl BufRead, candidate: &Candidate) -> Result<Option<bool>> {
    let mut previous = [f64::NAN; 2];
    let mut matches = 0;
    let mut verified = None;
    let result = scores(&mut reader, |time, score| {
        if (time - candidate.pts).abs() <= 0.000001 {
            matches += 1;
            if previous
                .iter()
                .zip(candidate.predecessors)
                .all(|(actual, expected)| (actual - expected).abs() <= 0.000001)
            {
                verified = Some(score >= 5.);
            }
        }
        previous = [previous[1], time];
        Ok(())
    });
    match result {
        Ok(()) if matches == 1 => Ok(verified),
        Ok(()) => Ok(None),
        Err(Error::Message(_)) => {
            // Missing or malformed metadata cannot verify this candidate.
            // Drain the pipe so the supervisor can observe the actual exit status.
            std::io::copy(&mut reader, &mut std::io::sink())?;
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

pub(super) fn detect(
    tools: &Tools,
    source: &Source,
    cancellation: &Cancellation,
    timeout: Duration,
    budget: ScanBudget,
    publish: &mut (impl FnMut(Update) + Send),
) -> Result<Option<(Vec<f64>, usize)>> {
    if source.codec.as_deref() != Some("h264") {
        return Ok(None);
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
        return Ok(None);
    };
    let mut command = ToolLaunch::SceneScan.command(&tools.ffmpeg);
    command
        .args(["-v", "info", "-nostats", "-nostdin", "-copyts", "-i"])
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
        return Ok(None);
    };
    let total = candidates(&frames, source.origin).count();
    if total == 0 {
        return Ok(Some((Vec::new(), 0)));
    }
    publish(Update {
        phase: Phase::Verifying,
        quick_supported: None,
        progress: 0.,
        cuts: Some(vec![]),
        unverified_candidates: 0,
    });
    // The immutable index is bound to the probed stream and this invocation.
    // Claim a seven-picture window once. Only workers and the bounded channel
    // retain candidates, including on inputs above the old preview limit.
    let next = Mutex::new(candidates(&frames, source.origin));
    let workers = budget.quick_workers.min(total);
    let (send, receive) = sync_channel(workers);
    let mut cuts = Vec::new();
    let mut unverifiable = 0;
    let verifiers = cancellation.child();
    std::thread::scope(|scope| -> Result<()> {
        for _ in 0..workers {
            let send = send.clone();
            let next = &next;
            let cancellation = &verifiers;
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
        let mut last = Instant::now();
        for (time, result) in receive {
            match result.inspect_err(|_| verifiers.cancel())? {
                Some(true) => insert(&mut cuts, time).inspect_err(|_| verifiers.cancel())?,
                Some(false) => {}
                None => unverifiable += 1,
            }
            count += 1;
            let preview =
                count <= budget.preview_candidates && started.elapsed() < budget.preview_timeout;
            if preview || last.elapsed() >= budget.progress_interval {
                publish(Update {
                    phase: Phase::Verifying,
                    quick_supported: None,
                    progress: count as f64 / total as f64,
                    cuts: preview.then(|| cuts.clone()),
                    unverified_candidates: 0,
                });
                last = Instant::now();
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
    Ok(Some((cuts, unverifiable)))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_score_requires_a_unique_target_and_both_predecessors() {
        let candidate = Candidate {
            pts: 1.,
            predecessors: [0.5, 0.75],
            begin: 0.,
            end: 1.25,
        };
        let score = |times: &[i64], value| {
            let data = times
                .iter()
                .map(|pts| format!("frame:0 pts:{pts}\nlavfi.scd.score={value}\n"))
                .collect::<String>();
            candidate_score(data.as_bytes(), &candidate).unwrap()
        };
        let context = [500_000, 750_000, 1_000_000];
        assert_eq!(score(&context, 5), Some(true));
        assert_eq!(score(&context, 4), Some(false));
        assert_eq!(score(&context[..2], 9), None);
        assert_eq!(score(&context[1..], 9), None);
        assert_eq!(score(&[500_000, 750_000, 1_000_000, 1_000_000], 9), None);
        let truncated = b"frame:0 pts:1000000\n";
        assert_eq!(
            candidate_score(truncated.as_slice(), &candidate).unwrap(),
            None
        );
    }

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
        assert!(packets(b"".as_slice(), 1.).unwrap().is_none());
    }
}
