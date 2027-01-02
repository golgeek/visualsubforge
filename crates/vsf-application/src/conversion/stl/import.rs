//! Detached editable cues plus immutable, source-specific evidence for STL review.
use super::{
    ConversionReport, FRAME_MS, GSI, Severity, StlPlacement, StlRow, StlSettings, TTI, cct00, gsi,
    layout, lines,
};
use crate::stl_check::{italic_toggle as attribute, row_span};
use crate::{Result, stl_check};
use std::sync::{Arc, atomic::AtomicBool};
use subtitle_core::{Cue, CueId, Document, Milliseconds};
use subtitle_formats::{Parsed, Source, srt};

#[derive(Debug)]
pub struct StlImport {
    pub parsed: Parsed,
    pub origin: StlOrigin,
}

#[derive(Clone, Debug)]
pub struct StlOrigin {
    pub settings: StlSettings,
    pub open_attributes: u32,
    // The exported settings can be edited. Never use them as the baseline for
    // deciding if source bytes still represent an accepted cue.
    original: Arc<Original>,
    // Imported cue IDs initially match TTI ordinals. Text companions allocate
    // new IDs when reopened; never match a newly inserted cue by accident.
    mapping: Option<Vec<Option<u32>>>,
    normalize: bool,
}

#[derive(Debug)]
struct Original {
    header: Vec<u8>,
    group: u8,
    first_number: u16,
    records: Vec<Record>,
}

#[derive(Debug)]
struct Record {
    text: String,
    placement: StlPlacement,
    field: Vec<u8>,
}

impl Record {
    // Check the *original* cue, not the user's new text. A normal edit is not
    // a loss if this writer can reproduce the imported layout byte for byte.
    fn reproducible(&self, cue: &Cue, source: &Source, report: &ConversionReport) -> bool {
        let Ok(original) = Cue::new(cue.id(), cue.start(), cue.end(), self.text.clone()) else {
            return false;
        };
        let mut probe = ConversionReport {
            source: report.source,
            options: report.options,
            cues: 1,
            output_bytes: None,
            issues: Vec::new(),
        };
        layout::text_field(
            &original,
            source,
            Some(&self.placement),
            None,
            &mut probe,
            None,
        )
        .is_some_and(|(vp, align, field)| {
            Some(vp) == self.placement.row && align == self.placement.align && field == self.field
        })
    }

    // Called only for a validated field with at most two visible lines.
    fn breaks(&self) -> [u8; 2] {
        let mut lines = self
            .field
            .split(|&b| b == 0x8a)
            .enumerate()
            .filter(|(_, row)| !row_span(row, self.placement.align).is_empty())
            .map(|(index, _)| index as u8);
        let first = lines.next().unwrap_or_default();
        [first, lines.next().map_or(1, |second| second - first)]
    }
}

impl StlOrigin {
    pub fn record_for(&self, id: u64) -> Option<u32> {
        let index = usize::try_from(id).ok()?.checked_sub(1)?;
        match &self.mapping {
            Some(ids) => *ids.get(index)?,
            None => self.original.records.get(index).map(|_| id as u32),
        }
    }

    /// Rebind a freshly imported, verified master to the saved working order.
    pub fn rebind(mut self, ids: &[Option<u32>]) -> Option<Self> {
        let mut used = std::collections::BTreeSet::new();
        let mut placements = Vec::new();
        for (index, id) in ids.iter().enumerate() {
            let Some(id) = id else { continue };
            if !used.insert(*id) {
                return None;
            }
            let mut p = self
                .original
                .records
                .get(id.checked_sub(1)? as usize)?
                .placement
                .clone();
            p.cue_id = (index + 1).to_string();
            placements.push(p);
        }
        self.settings.placements = placements;
        self.mapping = Some(ids.to_vec());
        Some(self)
    }
    /// A separate review choice; neither the detached document nor the captured
    /// master changes. The resulting proposal still needs the ordinary QC pass.
    pub fn normalize_open_attributes(&self) -> StlOrigin {
        Self {
            normalize: true,
            open_attributes: 0,
            ..self.clone()
        }
    }

    pub(super) fn header(
        &self,
        bytes: &mut Vec<u8>,
        settings: &StlSettings,
        count: usize,
    ) -> (u8, u16) {
        let source = &self.original;
        gsi::merge(
            bytes,
            &source.header,
            settings,
            source.records.len() != count,
        );
        (source.group, source.first_number)
    }

    pub(super) fn text_field(
        &self,
        cue: &Cue,
        source: &Source,
        placement: Option<&StlPlacement>,
        report: &mut ConversionReport,
        frame: Option<&mut super::StlFrame>,
    ) -> Result<Option<(u8, u8, Vec<u8>)>> {
        // Import IDs are one-based ordinals, not the file's (possibly zero-based) SN.
        let record = self
            .record_for(cue.id().0)
            .and_then(|id| self.original.records.get((id - 1) as usize));
        let rebuild = |breaks, report: &mut ConversionReport, frame| {
            Ok(layout::text_field(
                cue, source, placement, breaks, report, frame,
            ))
        };
        let Some(record) = record else {
            return rebuild(None, report, frame);
        };
        let same_position = placement.is_some_and(|p| {
            p.row == record.placement.row
                && p.align == record.placement.align
                && p.offsets == record.placement.offsets
        });
        let unchanged = record.text == cue.text() && same_position;
        let attributes = record.field.iter().filter(|b| attribute(b)).count();
        if attributes > 0 {
            if self.normalize {
                report.issue(
                    "stl_normalized",
                    Severity::Loss,
                    "Open-subtitle attributes (80/81) were explicitly removed.",
                    attributes as u32,
                    Some(cue),
                    "80/81",
                );
            } else if !unchanged {
                report.issue(
                    "stl_attributes",
                    Severity::Blocked,
                    "Normalize open-subtitle attributes explicitly before rebuilding this cue.",
                    1,
                    Some(cue),
                    "80/81",
                );
                return Ok(None);
            }
        }
        if !unchanged {
            if !record.reproducible(cue, source, report) {
                report.issue("stl_reencoded", Severity::Loss, "The standard layout cannot reproduce the original teletext field exactly. Review spacing and controls.", 1, Some(cue), cue.text());
            }
            let breaks =
                (same_position && placement.is_some_and(|p| p.inherited)).then(|| record.breaks());
            return rebuild(breaks, report, frame);
        }
        let mut field = record.field.clone();
        if self.normalize {
            field.retain(|b| !attribute(b));
        }
        let p = &record.placement;
        let vp = p.row.ok_or("Missing source VP")?;
        let rows = display(&field, vp, p.align)?.0;
        if let Some(frame) = frame {
            frame.rows = rows;
        }
        Ok(Some((vp, p.align, field)))
    }
}

/// Import one timed group of single-block, double-height Latin teletext.
/// Structural QC is independent of the text projection. Only 80/81 can be
/// retained as nonconforming bytes, never silently accepted for publication.
pub fn import_stl(bytes: &[u8]) -> Result<StlImport> {
    if !(GSI + TTI..=GSI + TTI * usize::from(u16::MAX)).contains(&bytes.len())
        || !(bytes.len() - GSI).is_multiple_of(TTI)
    {
        return Err("Expected a 1024-byte GSI and 1 to 65,535 complete TTI blocks".into());
    }
    if &bytes[..14] != b"850STL25.01100" {
        return Err("STL import requires CP850, STL25.01, DSC 1 and CCT 00".into());
    }
    let (header, data) = bytes.split_at(GSI);
    let qc = stl_check::check(bytes, &AtomicBool::new(false)).ok_or("STL check cancelled")?;
    if let Some(issue) = qc
        .diagnostics
        .iter()
        .find(|i| i.code != "open_attribute" || !attribute(&bytes[i.offset]))
    {
        return Err(format!(
            "STL {} at byte {}: {}",
            issue.field, issue.offset, issue.message
        ));
    }
    if qc.omitted != 0 || qc.unsupported != 0 {
        return Err("STL import requires complete structural diagnostics".into());
    }
    let mut settings = gsi::settings(header);
    let source = Source::Srt(srt::Source::canonical(srt::LineEnding::Lf));
    let mut cues = Vec::with_capacity(qc.blocks);
    let mut records = Vec::with_capacity(qc.blocks);
    for (index, block) in data.as_chunks::<TTI>().0.iter().enumerate() {
        let id = CueId(index as u64 + 1);
        let end = block[16..]
            .iter()
            .position(|&b| b == 0x8f)
            .ok_or("Missing TF terminator")?;
        let field = &block[16..16 + end];
        let (rows, offsets) = display(field, block[13], block[14])
            .map_err(|why| format!("STL block {}: {why}", index + 1))?;
        let cue = Cue::new(
            id,
            timestamp(&block[5..9])?,
            timestamp(&block[9..13])?,
            lines::editable(&rows),
        )?;
        if !lines::unchanged(&cue, &source, &rows) {
            return Err(format!(
                "STL block {}: literal text would be interpreted as markup or escapes",
                index + 1
            ));
        }
        let placement = StlPlacement {
            cue_id: id.0.to_string(),
            inherited: true,
            row: Some(block[13]),
            align: block[14],
            offsets,
        };
        settings.placements.push(placement.clone());
        records.push(Record {
            text: cue.text().into(),
            placement,
            field: field.to_vec(),
        });
        cues.push(cue);
    }
    let document = Document::new(cues)?;
    crate::subtitle_file::validate_document(&document, &source)?;
    Ok(StlImport {
        parsed: Parsed { document, source },
        origin: StlOrigin {
            settings,
            open_attributes: qc.errors as u32,
            normalize: false,
            mapping: None,
            original: Arc::new(Original {
                header: header.to_vec(),
                group: data[0],
                first_number: u16::from_le_bytes([data[1], data[2]]),
                records,
            }),
        },
    })
}

fn timestamp(parts: &[u8]) -> Result<Milliseconds> {
    let seconds = (u64::from(parts[0]) * 60 + u64::from(parts[1])) * 60 + u64::from(parts[2]);
    Ok(Milliseconds::new(
        seconds * 1000 + u64::from(parts[3]) * FRAME_MS,
    )?)
}

fn display(field: &[u8], mut vp: u8, align: u8) -> Result<(Vec<StlRow>, Vec<u8>)> {
    let boxed = field.contains(&0x0b);
    let mut rows = Vec::new();
    let mut offsets = Vec::new();
    let mut lower_half = false;
    for raw in field.split(|&b| b == 0x8a) {
        let row = &raw[row_span(raw, align)];
        if row.is_empty() {
            // Some writers emit a second break for the lower half. Further
            // empty rows advance VP but must not split an editable SRT cue.
            if !lower_half {
                vp += 1;
            }
            lower_half = false;
            continue;
        }
        if rows.len() == 2 {
            return Err("More than two visible lines".into());
        }
        let visible: Vec<_> = row.iter().copied().filter(|b| !attribute(b)).collect();
        let (mut line, margin) = decode_row(&visible, vp, align, boxed)?;
        line.bytes = raw.len() as u32;
        if align == 0 {
            offsets.push(margin);
        }
        rows.push(line);
        vp += 2;
        lower_half = true;
    }
    Ok((rows, offsets))
}

fn decode_row(row: &[u8], vp: u8, align: u8, boxed: bool) -> Result<(StlRow, u8)> {
    let mut body = skip_spaces(row);
    let mut margin = row.len() - body.len();
    body = body.strip_prefix(&[0x0d]).ok_or("Expected double height")?;
    let color = match body.first().copied() {
        Some(code @ 1..=7) => {
            body = &body[1..];
            code
        }
        _ => 7,
    };
    if boxed {
        let trimmed = skip_spaces(body);
        margin += body.len() - trimmed.len();
        body = trimmed
            .strip_prefix(&[0x0b, 0x0b])
            .ok_or("Unsupported box layout")?;
    }
    let prefix = row.len() - body.len();
    if boxed {
        while let Some(rest) = body.strip_suffix(&[0x0a]) {
            body = rest;
        }
    }
    let controls = row.len() - body.len();
    let text = cct00::decode(body).ok_or("Unsupported controls or CCT 00 character")?;
    if text.trim().is_empty() {
        return Err("Empty text line".into());
    }
    let characters = text.chars().count();
    let cells = controls + characters;

    Ok((
        StlRow {
            row: vp,
            column: layout::column(align, cells, prefix),
            color,
            text,
            characters: characters as u32,
            bytes: row.len() as u32,
            cells: cells as u32,
        },
        margin as u8,
    ))
}

fn skip_spaces(mut bytes: &[u8]) -> &[u8] {
    while let Some(rest) = bytes.strip_prefix(b" ") {
        bytes = rest;
    }
    bytes
}
