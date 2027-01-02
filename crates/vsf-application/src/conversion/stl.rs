//! Export-only EBU Tech 3264-E (§4). GSI is decimal text, TTI times are binary.
mod cct00;
mod lines;
use super::{
    ConversionPrecision, ConversionReport, ConversionSeverity as Severity, Payload, Proposal,
};
use crate::Result;
use subtitle_core::{Cue, Document};
use subtitle_formats::Source;

const GSI: usize = 1024;
const TTI: usize = 128;
const FRAME_MS: u64 = 40;
const DAY_MS: u64 = 86_400_000;

pub(super) fn propose(
    document: &Document,
    source: &Source,
    mut report: ConversionReport,
    checkpoint: &mut impl FnMut() -> Result<()>,
) -> Result<Proposal> {
    let count = document.cues().len();
    if !(1..=usize::from(u16::MAX)).contains(&count) {
        report.issue(
            "stl_count",
            Severity::Blocked,
            "This profile requires 1 to 65,535 subtitles.",
            1,
            None,
            &count.to_string(),
        );
        return Ok(Proposal {
            report,
            output: None,
        });
    }
    report.issue("stl_profile",Severity::Notice,"STL25.01, teletext level 1, CCT 00. Language unspecified, program timecode zero, no editorial metadata. Review with the recipient.",1,None,"");
    if source.ass().is_some() {
        report.issue("stl_script",Severity::Loss,"Script metadata, attachments, styles (including their colors), layers, margins and actor names are omitted. Unmarked lines use white.",1,None,"");
        super::script::omitted_records(document, source, &mut report, checkpoint)?;
    }
    let mut bytes = vec![b' '; GSI];
    bytes[..16].copy_from_slice(b"850STL25.0110000");
    bytes[238..264].copy_from_slice(format!("{count:05}{count:05}0014023100000000").as_bytes());
    bytes[272..274].copy_from_slice(b"11");
    let mut previous_end = 0;
    for (index, cue) in document.cues().iter().enumerate() {
        checkpoint()?;
        if let Source::Srt(srt) = source
            && let Some(rect) = srt.rectangle(cue.id())
        {
            report.issue(
                "srt_rectangle",
                Severity::Loss,
                "The timestamp rectangle has no reference resolution and will be omitted.",
                1,
                Some(cue),
                rect.suffix(),
            );
        }
        let times = endpoints(cue, previous_end, &mut report);
        previous_end = previous_end.max(cue.end().get());
        let field = text_field(cue, source, &mut report);
        let (Some([start, end]), Some((vp, field))) = (times, field) else {
            continue;
        };
        if index == 0 {
            let [h, m, s, f] = start;
            bytes[264..272].copy_from_slice(format!("{h:02}{m:02}{s:02}{f:02}").as_bytes());
        }
        let mut block = [0x8f; TTI];
        let [lo, hi] = ((index + 1) as u16).to_le_bytes();
        block[..5].copy_from_slice(&[0, lo, hi, 0xff, 0]);
        block[5..9].copy_from_slice(&start);
        block[9..13].copy_from_slice(&end);
        block[13..16].copy_from_slice(&[vp, 2, 0]);
        block[16..16 + field.len()].copy_from_slice(&field);
        bytes.extend_from_slice(&block);
    }
    checkpoint()?;
    let output = (!report.blocked()).then(|| {
        report.output_bytes = Some(bytes.len() as u32);
        Payload::Binary(bytes)
    });
    Ok(Proposal { report, output })
}

fn text_field(cue: &Cue, source: &Source, report: &mut ConversionReport) -> Option<(u8, Vec<u8>)> {
    let text = cue.text();
    if text.len() > crate::subtitle_markup::MAX_CUE_BYTES {
        report.issue(
            "cue_limit",
            Severity::Blocked,
            "Conversion supports cue text up to 64 KiB.",
            1,
            Some(cue),
            "Reduce this cue before converting.",
        );
        return None;
    }
    let mut field = Vec::with_capacity(112);
    let mut vp = 22;
    for (row, projected) in lines::project(cue, source, report)?.into_iter().enumerate() {
        let line = &projected.text;
        if row >= 2 || line.trim().is_empty() {
            report.issue(
                "stl_rows",
                Severity::Blocked,
                "Use one or two non-empty lines.",
                1,
                Some(cue),
                text,
            );
            return None;
        }
        if row == 1 {
            vp = 20;
            field.push(0x8a);
        }
        let from = field.len();
        field.push(0x0d);
        field.extend(projected.color);
        field.extend_from_slice(&[0x0b, 0x0b]);
        let controls = field.len() - from;
        let visible = match cct00::encode(line, &mut field) {
            Ok(n) => n,
            Err(c) => {
                report.issue(
                    "stl_character",
                    Severity::Blocked,
                    "A character cannot be represented in the supported CCT 00 repertoire.",
                    1,
                    Some(cue),
                    &format!("U+{:04X} · {line}", c as u32),
                );
                return None;
            }
        };
        let cells = controls + visible;
        // Centering strips trailing spaces at the right edge; the box would
        // then be unterminated on decoders which trim before measuring.
        if cells > 40 || (cells == 40 && line.ends_with(' ')) {
            report.issue("stl_width",Severity::Blocked,"Shorten the line or remove trailing spaces. The 40 teletext cells include controls.",1,Some(cue),&format!("#{}: {visible} + {controls} = {cells}/40 · {} B",row+1,field.len()-from));
            return None;
        }
        // Tech 3360 §1.4: a full row ends the box without extra cells.
        field.extend(std::iter::repeat_n(0x0a, (40 - cells).min(2)));
    }
    if field.len() >= TTI - 16 {
        report.issue(
            "stl_bytes",
            Severity::Blocked,
            "Text and controls exceed one TTI block (111 bytes plus terminator).",
            1,
            Some(cue),
            &format!("{} B / 111 B", field.len()),
        );
        return None;
    }
    Some((vp, field))
}

fn endpoints(cue: &Cue, previous_end: u64, report: &mut ConversionReport) -> Option<[[u8; 4]; 2]> {
    let times = [cue.start().get(), cue.end().get()];
    let detail = || format!("{} – {} ms", times[0], times[1]);
    // Test the accepted timeline too: rounding must not hide an overlap.
    if times[0] < previous_end {
        report.issue(
            "stl_overlap",
            Severity::Blocked,
            "Resolve overlapping or out-of-order cues before export.",
            1,
            Some(cue),
            &detail(),
        );
        return None;
    }
    let rounded = times.map(|ms| ms.saturating_add(FRAME_MS / 2) / FRAME_MS);
    if rounded[0] >= rounded[1] || rounded[1] >= DAY_MS / FRAME_MS {
        report.issue(
            "stl_time",
            Severity::Blocked,
            "STL cues must last at least one frame after rounding and end before 24:00:00:00.",
            1,
            Some(cue),
            &detail(),
        );
        return None;
    }
    if times.iter().any(|t| !t.is_multiple_of(FRAME_MS)) {
        if report.options.precision == ConversionPrecision::Exact {
            report.issue(
                "stl_precision",
                Severity::Blocked,
                "Choose frame rounding or align both endpoints to 40 ms.",
                1,
                Some(cue),
                &detail(),
            );
            return None;
        }
        report.issue(
            "stl_rounded",
            Severity::Loss,
            "Cue times were rounded to the nearest 25 fps frame, ties upward.",
            1,
            Some(cue),
            &format!(
                "{} → {} – {} ms",
                detail(),
                rounded[0] * FRAME_MS,
                rounded[1] * FRAME_MS
            ),
        );
    }
    Some(rounded.map(timecode))
}

fn timecode(frame: u64) -> [u8; 4] {
    let fps = 1000 / FRAME_MS;
    let seconds = frame / fps;
    [
        (seconds / 3600) as u8,
        (seconds / 60 % 60) as u8,
        (seconds % 60) as u8,
        (frame % fps) as u8,
    ]
}
