//! Binary EBU Tech 3264-E (§4). GSI is decimal text, TTI times are binary.
mod cct00;
mod gsi;
mod import;
pub use import::{StlImport, StlOrigin, import_stl};
mod layout;
mod lines;
mod position;
use super::{
    ConversionPrecision, ConversionReport, ConversionSeverity as Severity, Payload, Proposal,
};
use crate::Result;
pub use lines::{stl_cue_layout, stl_line_count};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use subtitle_core::{Cue, Document};
use subtitle_formats::Source;

/// Empty fields preserve the original STL25 export defaults.
#[derive(Default, Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StlSettings {
    pub language: String,
    pub original_title: String,
    #[serde(default)]
    pub episode_title: String,
    pub translated_title: String,
    pub translator: String,
    pub publisher: String,
    pub country: String,
    pub creation_date: String,
    pub revision_date: String,
    pub revision_number: String,
    /// Absolute HH:MM:SS:FF, not an offset to apply to the cues.
    pub programme_start: String,
    pub placements: Vec<StlPlacement>,
}

#[derive(Default, Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StlPlacement {
    pub cue_id: String,
    /// Only a placement supplied by the imported master yields to an SRT anchor.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inherited: bool,
    /// First double-height row (one-based); omit for bottom placement.
    pub row: Option<u8>,
    /// JC: manual (0), left (1), centre (2) or right (3).
    pub align: u8,
    /// Spaces before the controls on each manually placed line.
    pub offsets: Vec<u8>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StlFrame {
    pub cue_id: String,
    pub rows: Vec<StlRow>,
    /// Effective extended-SRT placement when no explicit STL override was set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inferred: Option<StlPlacement>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StlRow {
    pub row: u8,
    /// Zero-based start of the displayed text, after margins and controls.
    pub column: u8,
    pub text: String,
    pub color: u8,
    pub characters: u32,
    /// Includes margins and closing controls; excludes 8A and 8F.
    pub bytes: u32,
    pub cells: u32,
}

const GSI: usize = 1024;
const TTI: usize = 128;
const FRAME_MS: u64 = 40;
const DAY_MS: u64 = 86_400_000;

pub(super) fn propose(
    document: &Document,
    source: &Source,
    mut report: ConversionReport,
    settings: &StlSettings,
    origin: Option<&StlOrigin>,
    mut frames: Option<&mut Vec<StlFrame>>,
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

    let mut bytes = gsi::header(count, settings, &mut report);
    let (group, first_number) = origin.map_or((0, 1), |o| o.header(&mut bytes, settings, count));
    if source.ass().is_some() {
        report.issue("stl_script",Severity::Loss,"Script metadata, attachments, styles (including their colors), layers, margins and actor names are omitted. Unmarked lines use white.",1,None,"");
        super::script::omitted_records(document, source, &mut report, checkpoint)?;
    }
    // Bound the index by the STL cue limit. Borrow exact IDs; numeric aliases
    // (e.g. "01" for "1") must not silently match a different review.
    if settings.placements.len() > usize::from(u16::MAX) {
        layout::invalid(&mut report, None, "More than 65,535 placements.");
        return Ok(Proposal {
            report,
            output: None,
        });
    }
    let mut placements = BTreeMap::new();
    for placement in &settings.placements {
        checkpoint()?;
        let id = placement.cue_id.as_str();
        if id.len() > 20 {
            layout::invalid(&mut report, None, "Cue ID too long.");
        } else if placements.insert(id, placement).is_some() {
            layout::invalid(
                &mut report,
                None,
                &format!("Duplicate placement for cue {id}."),
            );
        }
    }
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
        let id = cue.id().0.to_string();
        let placement = placements.remove(id.as_str());
        let mut frame = frames.as_ref().map(|_| StlFrame {
            cue_id: id,
            rows: Vec::new(),
            inferred: None,
        });
        let field = match origin {
            Some(o) => o.text_field(cue, source, placement, &mut report, frame.as_mut())?,
            None => layout::text_field(cue, source, placement, None, &mut report, frame.as_mut()),
        };
        if let (Some(frames), Some(frame)) = (frames.as_deref_mut(), frame) {
            frames.push(frame);
        }
        let Some([start, end]) = times else {
            continue;
        };
        if index == 0 {
            gsi::first_in(&mut bytes, start, &mut report);
        }
        let Some((vp, align, field)) = field else {
            continue;
        };
        let mut block = [0x8f; TTI];
        let Some(number) = first_number.checked_add(index as u16) else {
            report.issue(
                "stl_number",
                Severity::Blocked,
                "Subtitle numbering exceeds 65,535.",
                1,
                Some(cue),
                &first_number.to_string(),
            );
            continue;
        };
        let [lo, hi] = number.to_le_bytes();
        block[..5].copy_from_slice(&[group, lo, hi, 0xff, 0]);
        block[5..9].copy_from_slice(&start);
        block[9..13].copy_from_slice(&end);
        block[13..16].copy_from_slice(&[vp, align, 0]);
        block[16..16 + field.len()].copy_from_slice(&field);
        bytes.extend_from_slice(&block);
    }
    for id in placements.keys() {
        checkpoint()?;
        layout::invalid(&mut report, None, &format!("Unknown cue ID: {id}."));
    }
    checkpoint()?;
    let output = (!report.blocked()).then(|| {
        report.output_bytes = Some(bytes.len() as u32);
        Payload::Binary(bytes)
    });
    Ok(Proposal { report, output })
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
