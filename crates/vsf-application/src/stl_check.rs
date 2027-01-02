//! Read-only checks on the original EBU STL bytes (Tech 3264-E, §§4–5).
//! Never decode as a text subtitle, or round-trip through a writer.
mod gsi;
pub mod profile;
mod text;
mod tti;

pub(crate) use text::{italic_toggle, row_span};

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};

const GSI: usize = 1024;
const TTI: usize = 128;

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Serialize)]
pub struct Diagnostic {
    pub code: &'static str,
    pub field: &'static str,
    /// Zero-based byte offset in the file; may be EOF for missing bytes.
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub offset: usize,
    /// One-based physical TTI block, independent of the stored subtitle number.
    #[cfg_attr(feature = "specta", specta(type = Option<u32>))]
    pub block: Option<usize>,
    pub message: String,
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    #[default]
    Passed,
    Failed,
    Incomplete,
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub schema_version: u32,
    pub status: Status,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub blocks: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub subtitles: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub groups: usize,
    pub fps: Option<u8>,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub max_row_bytes: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub max_row_characters: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub max_row_cells: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub max_rows: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub errors: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub unsupported: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub omitted: usize,
    pub diagnostics: Vec<Diagnostic>,
}

impl Report {
    fn error(
        &mut self,
        offset: usize,
        field: &'static str,
        code: &'static str,
        message: impl std::fmt::Display,
    ) {
        self.errors += 1;
        if self.status != Status::Incomplete {
            self.status = Status::Failed;
        }
        self.record(offset, field, code, message);
    }

    fn unsupported(&mut self, offset: usize, field: &'static str, message: impl std::fmt::Display) {
        self.unsupported += 1;
        self.status = Status::Incomplete;
        self.record(offset, field, "unsupported", message);
    }

    fn record(
        &mut self,
        offset: usize,
        field: &'static str,
        code: &'static str,
        message: impl std::fmt::Display,
    ) {
        // Continue checking and counting even after the output budget is full.
        if self.diagnostics.len() == 100 {
            self.omitted += 1;
            return;
        }
        self.diagnostics.push(Diagnostic {
            code,
            field,
            offset,
            block: offset.checked_sub(GSI).map(|pos| pos / TTI + 1),
            message: message.to_string(),
        });
    }
}

// Lexicographic HH:MM:SS:FF order is exact within one day at a fixed cadence.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Timecode([u8; 4]);

impl Timecode {
    fn checked(
        parts: [u8; 4],
        offset: usize,
        stride: usize,
        field: &'static str,
        report: &mut Report,
    ) -> Option<Self> {
        let limits = [24, 60, 60, report.fps?];
        for (i, limit) in limits.into_iter().enumerate() {
            if parts[i] >= limit {
                let unit = ["hours", "minutes", "seconds", "frames"][i];
                report.error(
                    offset + i * stride,
                    field,
                    "timecode_range",
                    format_args!("{} {unit}; expected less than {limit}", parts[i]),
                );
                return None;
            }
        }
        Some(Self(parts))
    }
}

/// Inspect a bounded input snapshot. Cancellation never returns a partial success.
pub fn check(bytes: &[u8], cancelled: &AtomicBool) -> Option<Report> {
    inspect(bytes, cancelled, None)
}

fn inspect(
    bytes: &[u8],
    cancelled: &AtomicBool,
    mut delivery: Option<&mut profile::Inspector<'_>>,
) -> Option<Report> {
    if cancelled.load(Ordering::Relaxed) {
        return None;
    }
    let mut report = Report {
        schema_version: 1,
        ..Report::default()
    };
    if bytes.len() < GSI {
        report.error(
            bytes.len(),
            "GSI",
            "short_gsi",
            "Expected a 1024-byte GSI header",
        );
        return Some(report);
    }
    let (header, data) = bytes.split_at(GSI);
    report.blocks = data.len() / TTI;
    if report.blocks > 99_999 {
        report.error(
            238,
            "TNB",
            "too_many_blocks",
            "More TTI blocks than the five-digit count can represent",
        );
        return Some(report);
    }
    if !data.len().is_multiple_of(TTI) {
        report.error(
            GSI + report.blocks * TTI,
            "TTI",
            "partial_tti",
            "Expected a complete 128-byte TTI block",
        );
    }
    if report.blocks == 0 {
        report.error(GSI, "TTI", "missing_tti", "No complete subtitle block");
    }
    let mut groups = [false; 256];
    let (blocks, _) = data.as_chunks::<TTI>();
    for block in blocks {
        groups[usize::from(block[0])] = true;
        if block[3] == 0xff {
            report.subtitles += 1;
        }
    }
    report.groups = groups.iter().filter(|&&used| used).count();
    let header = gsi::check(header, &mut report);
    if let Some(qc) = delivery.as_deref_mut() {
        qc.header(bytes, &report);
    }
    let mut sequence = tti::Sequence::default();
    for (index, block) in blocks.iter().enumerate() {
        if cancelled.load(Ordering::Relaxed) {
            return None;
        }
        sequence.check(
            block,
            GSI + index * TTI,
            &header,
            &mut report,
            delivery.as_deref_mut(),
        );
    }
    Some(report)
}
