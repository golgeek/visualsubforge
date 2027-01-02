//! Latin teletext Text Field (Tech 3264-E §5, Appendix 2).
use super::{Report, gsi::Header};
use std::ops::Range;

pub(crate) fn italic_toggle(byte: &u8) -> bool {
    matches!(byte, 0x80 | 0x81)
}

// Keep the original indices for diagnostics. Italic toggles cannot turn
// justification padding into text, but JC=0 must keep every margin space.
pub(crate) fn row_span(row: &[u8], align: u8) -> Range<usize> {
    let justify = matches!(align, 1..=3);
    let content = |b: &u8| !italic_toggle(b) && !(justify && *b == b' ');
    let Some(first) = row.iter().position(content) else {
        return 0..0;
    };
    let last = row.iter().rposition(content).unwrap_or(first);
    first..last + 1
}

pub(super) fn check(
    block: &[u8],
    at: usize,
    h: &Header,
    report: &mut Report,
    mut delivery: Option<&mut super::profile::Inspector<'_>>,
) {
    let tf = &block[16..];
    let start = at + 16;
    let Some(end) = tf.iter().position(|&b| b == 0x8f) else {
        report.error(
            start + tf.len() - 1,
            "TF",
            "missing_terminator",
            "Last block must end in 8F",
        );
        return;
    };
    if let Some(pos) = tf[end..].iter().position(|&b| b != 0x8f) {
        report.error(
            start + end + pos,
            "TF",
            "tf_padding",
            "Only 8F padding may follow the terminator",
        );
    }
    if !h.level_one || !h.latin {
        return;
    }
    // Unboxed STL text may be boxed downstream. With explicit boxes, only
    // their contents are displayed; each row starts outside (EN 300 706, Table 26).
    let explicit_boxes = tf[..end].contains(&0x0b);
    let mut height = 0;
    let mut visible = false;
    let mut previous_double = false;
    let mut next = start;
    for raw in tf[..end].split(|&b| b == 0x8a) {
        let offset = next;
        next += raw.len() + 1;
        report.max_row_bytes = report.max_row_bytes.max(raw.len());
        let span = row_span(raw, block[14]);
        let pos = offset + span.start;
        let line = measure(
            raw,
            offset,
            span,
            explicit_boxes,
            report,
            delivery.as_deref_mut(),
        );
        // Both one and two CR/LFs occur between double-height lines (Tech 3360 p. 21).
        // Only a row empty after justification can stand for the lower half.
        if line.cells == 0 && previous_double {
            previous_double = false;
            continue;
        }
        if line.visible
            && let Some(qc) = delivery.as_deref_mut()
        {
            qc.end_line(pos, line.characters);
        }
        report.max_row_characters = report.max_row_characters.max(line.characters);
        report.max_row_cells = report.max_row_cells.max(line.cells);
        if let Some(max) = h.mnc
            && line.characters > max
        {
            report.error(
                offset,
                "TF",
                "mnc_exceeded",
                format_args!("{} characters exceed MNC {max}", line.characters),
            );
        }
        if line.cells > 40 {
            report.error(
                offset,
                "TF",
                "cell_limit",
                format_args!("{} teletext cells exceed 40", line.cells),
            );
        }
        height += if line.double { 2 } else { 1 };
        visible |= line.visible;
        previous_double = line.double;
    }
    if !visible {
        report.error(start, "TF", "empty_text", "Expected visible subtitle text");
    }
    report.max_rows = report.max_rows.max(height);
    if let Some(max) = h.mnr
        && height > max
    {
        report.error(
            at + 13,
            "VP",
            "mnr_exceeded",
            format_args!("{height} display rows exceed MNR {max}"),
        );
    }
    if usize::from(block[13]) + height > 24 {
        report.error(
            at + 13,
            "VP",
            "screen_height",
            format_args!(
                "{height} display rows starting at {} extend below row 23",
                block[13]
            ),
        );
    }
}

#[derive(Default)]
struct Line {
    characters: usize,
    cells: usize,
    visible: bool,
    double: bool,
}

fn measure(
    row: &[u8],
    start: usize,
    span: Range<usize>,
    explicit_boxes: bool,
    report: &mut Report,
    mut delivery: Option<&mut super::profile::Inspector<'_>>,
) -> Line {
    let mut line = Line::default();
    let mut boxed = false;
    let mut colour = 7; // White at the start of each row (EN 300 706, Table 26).
    let mut i = 0;
    while i < row.len() {
        let offset = start + i;
        let code = row[i];
        i += 1;
        if matches!(code, 0x80..=0x85) {
            report.error(
                offset,
                "TF",
                "open_attribute",
                format_args!("{code:02X} is for open subtitling, not teletext"),
            );
            continue;
        }
        if !span.contains(&(i - 1)) {
            continue;
        }
        line.cells += 1;
        let displayed = !explicit_boxes || boxed;
        match code {
            0x01..=0x07 => colour = code, // alpha colour; one spacing control
            0x0c | 0x0d => {
                if line.visible && line.double != (code == 0x0d) {
                    report.unsupported(offset, "TF", "Mixed character heights within a line");
                }
                line.double = code == 0x0d;
            }
            0x0a | 0x0b => {
                let opening = code == 0x0b;
                let pair = row.get(i) == Some(&code);
                // At the right edge the row itself ends the box (Tech 3360 p. 17).
                let at_edge = !opening && i == span.end && line.cells == 40;
                if boxed == opening || !(pair || at_edge) {
                    report.error(
                        offset,
                        "TF",
                        "box_sequence",
                        "Expected paired start/end box controls",
                    );
                }
                boxed = opening;
                if pair {
                    i += 1;
                    line.cells += 1;
                }
            }
            0x1b | 0x7f | 0x86..=0x9f | 0xa6 | 0xa8 | 0xc0 | 0xc9 | 0xd8..=0xdb | 0xe5 => {
                report.error(
                    offset,
                    "TF",
                    "reserved_character",
                    format_args!("Unassigned byte {code:02X} in the Latin teletext table"),
                );
            }
            0x00..=0x1f | 0xcc => {
                report.unsupported(
                    offset,
                    "TF",
                    format_args!("Control or mark {code:02X} outside the checked teletext subset"),
                );
            }
            0xc1..=0xcf => {
                if row.get(i).is_some_and(|&base| accent(code, base)) {
                    i += 1;
                    if displayed {
                        line.characters += 1;
                        line.visible = true;
                        if let Some(qc) = delivery.as_deref_mut() {
                            qc.glyph(offset, &row[i - 2..span.end], colour, line.double);
                        }
                    }
                } else {
                    report.error(
                        offset,
                        "TF",
                        "diacritic",
                        format_args!("Missing or invalid base for floating accent {code:02X}"),
                    );
                }
            }
            _ if displayed => {
                line.characters += 1;
                if !matches!(code, b' ' | 0xa0 | 0xff) {
                    line.visible = true;
                    if let Some(qc) = delivery.as_deref_mut() {
                        qc.glyph(offset, &row[i - 1..span.end], colour, line.double);
                    }
                }
            }
            _ => (),
        }
    }
    if boxed && line.cells < 40 {
        report.error(
            start + span.end,
            "TF",
            "box_sequence",
            "Missing end box controls before column 40",
        );
    }
    line
}

// Supported non-spacing accent + letter combinations, not a byte-to-Unicode decoder.
pub(super) fn accent(mark: u8, base: u8) -> bool {
    let letters: &[u8] = match mark {
        0xc1 | 0xc5 => b"AEIOU",
        0xc2 => b"ACEILNORSUYZ",
        0xc3 => b"ACEGHIJOSUWY",
        0xc4 => b"AINOU",
        0xc6 => b"AGU",
        0xc7 => return b"CEGIZcegz".contains(&base),
        0xc8 => b"AEIOUY",
        0xca => b"AU",
        0xcb => b"CGKLNRST",
        0xcd => b"OU",
        0xce => b"AEIU",
        0xcf => b"CDELNRSTZ",
        _ => return false,
    };
    letters.contains(&base.to_ascii_uppercase())
}
