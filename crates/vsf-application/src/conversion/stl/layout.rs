//! Derive display coordinates and counts from the exact row bytes we write.
use super::{ConversionReport, Severity, StlPlacement, StlRow, TTI, cct00, lines};
use subtitle_core::Cue;
use subtitle_formats::Source;
use unicode_normalization::UnicodeNormalization;

pub(super) fn invalid(report: &mut ConversionReport, cue: Option<&Cue>, detail: &str) {
    report.issue(
        "stl_placement",
        Severity::Blocked,
        "Correct the STL cue placements before export.",
        1,
        cue,
        detail,
    );
}

pub(super) fn text_field(
    cue: &Cue,
    source: &Source,
    placement: Option<&StlPlacement>,
    breaks: Option<[u8; 2]>,
    report: &mut ConversionReport,
    mut frame: Option<&mut super::StlFrame>,
) -> Option<(u8, u8, Vec<u8>)> {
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
    let (lines, inferred) = lines::project(cue, source, report)?;
    if !(1..=2).contains(&lines.len()) || lines.iter().any(|line| line.text.trim().is_empty()) {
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
    // Import provides the original blank rows only when the placement is
    // inherited unchanged. A new SRT anchor supersedes both, not later edits.
    let (placement, breaks) = if inferred.is_some() && breaks.is_some() {
        (None, None)
    } else {
        (placement, breaks)
    };
    if let Some(mapped) = &inferred {
        if placement.is_some() {
            report.issue(
                "stl_srt_override",
                Severity::Notice,
                "The explicit STL placement overrides the extended SRT position.",
                1,
                Some(cue),
                text,
            );
        } else {
            report.issue(
                "stl_srt_position",
                Severity::Notice,
                "Extended SRT placement was fitted to the teletext grid. Check the preview.",
                1,
                Some(cue),
                text,
            );
            if let Some(frame) = frame.as_deref_mut() {
                frame.inferred = Some(mapped.clone());
            }
        }
    }
    let placement = placement.or(inferred.as_ref());
    let mut field = Vec::with_capacity(112);
    // Keep imported blank display rows separate from editable SRT line breaks.
    let breaks = breaks.unwrap_or([0, 1]);
    let starts = [breaks[0], breaks[0] + breaks[1].max(2)];
    let bottom = 22_u8.saturating_sub(starts[lines.len() - 1]);
    let vp = placement.and_then(|p| p.row).unwrap_or(bottom);
    let align = placement.map_or(2, |p| p.align);
    let offsets = placement.map_or(&[][..], |p| &p.offsets);
    if !(1..=bottom).contains(&vp) {
        invalid(
            report,
            Some(cue),
            &format!("VP {vp}: start double-height text on row 1 to {bottom}."),
        );
        return None;
    }
    if align > 3
        || (align == 0 && offsets.len() != lines.len())
        || (align != 0 && !offsets.is_empty())
    {
        invalid(
            report,
            Some(cue),
            "Use JC 0 with one margin per line or JC 1–3 without margins.",
        );
        return None;
    }
    let mut fits = true;
    for (row, projected) in lines.into_iter().enumerate() {
        let line = projected.text;
        field.extend(std::iter::repeat_n(0x8a, usize::from(breaks[row])));
        let from = field.len();
        let margin = offsets.get(row).copied().unwrap_or_default();
        field.extend(std::iter::repeat_n(b' ', usize::from(margin)));
        field.push(0x0d);
        field.extend(projected.color);
        field.extend_from_slice(&[0x0b, 0x0b]);
        let prefix = field.len() - from;
        let visible = match cct00::encode(&line, &mut field) {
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
        let cells = prefix + visible;
        // Automatic justification strips trailing spaces at the right edge; the box would
        // then be unterminated on decoders which trim before measuring.
        if cells > 40 || (align != 0 && cells == 40 && line.ends_with(' ')) {
            report.issue("stl_width",Severity::Blocked,"Shorten the line or remove trailing spaces. The 40 teletext cells include controls.",1,Some(cue),&format!("#{}: {visible} + {prefix} = {cells}/40 · {} B",row+1,field.len()-from));
            fits = false;
        }
        // Tech 3360 §1.4: a full row ends the box without extra cells.
        let closing = 40_usize.saturating_sub(cells).min(2);
        field.extend(std::iter::repeat_n(0x0a, closing));
        if let Some(frame) = frame.as_deref_mut() {
            let cells = cells + closing;

            frame.rows.push(StlRow {
                row: vp + starts[row],
                column: column(align, cells, prefix),
                text: if line.is_ascii() {
                    line
                } else {
                    line.nfc().collect()
                },
                color: projected.color.unwrap_or(7),
                characters: visible as u32,
                bytes: (field.len() - from) as u32,
                cells: cells as u32,
            });
        }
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
    fits.then_some((vp, align, field))
}
pub(super) fn column(align: u8, cells: usize, prefix: usize) -> u8 {
    let remaining = 40_usize.saturating_sub(cells);
    let shift = match align {
        2 => remaining / 2,
        3 => remaining,
        _ => 0,
    };
    // Only an invalid, overflowing margin can exceed u8.
    u8::try_from(shift + prefix).unwrap_or(u8::MAX)
}
