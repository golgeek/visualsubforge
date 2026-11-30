//! Pure SRT clipboard and combine operations over accepted cue data.
use crate::{Result, quality::MAX_CUES, srt_limits, subtitle_markup::MAX_CUE_BYTES};
use std::collections::HashSet;
use subtitle_core::{Cue, CueId, CueReplacement, Document, Edit, Milliseconds};
use subtitle_formats::srt::{self, LineEnding};

pub(crate) fn is_timing_line(line: &str) -> bool {
    line.split_once("-->").is_some_and(|(start, end)| {
        srt::parse_time(start.trim()).is_ok() && srt::parse_time(end.trim()).is_ok()
    })
}

/// Clipboard and stdin have no independent file boundaries. Check framing and
/// transfer budgets before the ordinary parser allocates cues and their text.
pub fn read_srt_text(input: &str) -> Result<Document> {
    srt_limits::validate_size(input.len())?;
    let mut normalized = String::with_capacity(input.len());
    let mut cue_count = 0;
    let mut block_lines = 0;
    let mut text_bytes = 0;
    for (i, raw) in input.split_inclusive('\n').enumerate() {
        let number = i + 1;
        let mut line = match raw.strip_suffix('\n') {
            Some(body) => body.strip_suffix('\r').unwrap_or(body),
            None => raw,
        };
        if line.contains(['\0', '\r']) {
            return Err(format!(
                "Line {number}: NUL or lone carriage return in transfer text"
            ));
        }
        if let Some(rest) = line.strip_prefix('\u{feff}') {
            let label = rest.trim();
            if i == 0
                || (block_lines == 0
                    && !label.is_empty()
                    && label.bytes().all(|b| b.is_ascii_digit()))
            {
                line = rest;
            }
        }
        if line.contains('\u{feff}') {
            return Err(format!("Line {number}: unexpected BOM in transfer text"));
        }
        if line.trim().is_empty() {
            block_lines = 0;
            text_bytes = 0;
        } else {
            match block_lines {
                0 => {
                    cue_count += 1;
                    if cue_count > MAX_CUES {
                        return Err(format!("Line {number}: transfer exceeds 100,000 cues"));
                    }
                }
                1 => {} // Timing belongs to srt::parse.
                _ => {
                    text_bytes += line.len() + usize::from(block_lines > 2);
                    if text_bytes > MAX_CUE_BYTES {
                        return Err(format!("Line {number}: cue text exceeds 64 KiB"));
                    }
                    if is_timing_line(line) {
                        return Err(format!(
                            "Line {number}: timing line inside cue text. Add a blank separator between cues or pass file paths to the CLI."
                        ));
                    }
                }
            }
            block_lines += 1;
        }
        normalized.push_str(line);
        if raw.ends_with('\n') {
            normalized.push('\n');
        }
    }
    if cue_count == 0 {
        return Err("Empty SRT transfer: expected at least one numbered cue".into());
    }
    Ok(srt::parse(&normalized)?.document)
}

/// Canonical numbering in the caller's order, with the exact output budget
/// checked by the same serializer before allocating the output string.
pub fn write_canonical(document: &Document, ending: LineEnding) -> Result<String> {
    let source = srt::Source::canonical(ending);
    srt_limits::validate_document(document, &source)?;
    Ok(srt::serialize(document, &source)?)
}

/// Clipboard framing is stricter than file output. Ignore document-local IDs
/// when comparing the newly numbered transfer with the original selection.
pub fn write_clipboard(document: &Document, ending: LineEnding) -> Result<String> {
    let text = write_canonical(document, ending)?;
    let parsed = read_srt_text(&text)?;
    fn payload(cue: &Cue) -> (Milliseconds, Milliseconds, &str) {
        (cue.start(), cue.end(), cue.text())
    }
    if !parsed
        .cues()
        .iter()
        .map(payload)
        .eq(document.cues().iter().map(payload))
    {
        return Err("Selected cues did not round-trip through the SRT transfer reader".into());
    }
    Ok(text)
}

/// Keep the encounter index so callers can identify the origin of a sorted row
/// even when IDs from independently parsed documents collide.
pub fn chronological_order<'a>(cues: impl IntoIterator<Item = &'a Cue>) -> Vec<(usize, &'a Cue)> {
    let mut ordered: Vec<_> = cues.into_iter().enumerate().collect();
    ordered.sort_by_key(|(_, cue)| (cue.start(), cue.end()));
    ordered
}

/// Shift a whole group without changing the caller's input, even on error.
pub fn shift_group(cues: &[Cue], cursor: Milliseconds) -> Result<Vec<Cue>> {
    let first = cues.first().ok_or("Cannot shift an empty cue group")?;
    // Milliseconds::MAX (four-digit hours) fits comfortably in i64.
    let offset = cursor.get() as i64 - first.start().get() as i64;
    let shift = |time: Milliseconds| {
        time.get()
            .checked_add_signed(offset)
            .and_then(|value| Milliseconds::new(value).ok())
            .ok_or("Shift would place a cue endpoint outside the supported time range")
    };
    cues.iter()
        .map(|cue| {
            let mut shifted = Cue::new(
                cue.id(),
                shift(cue.start())?,
                shift(cue.end())?,
                cue.text().into(),
            )?;
            if let Some(metadata) = cue.metadata() {
                shifted = shifted.with_metadata(metadata.clone());
            }
            Ok(shifted)
        })
        .collect()
}

/// The caller verifies the source format and validates the prospective serialized
/// document with its real source when applying this single undoable edit.
pub fn paste_plan(destination: &Document, incoming: &[Cue]) -> Result<Edit> {
    let existing = destination.cues();
    if incoming.is_empty() {
        return Err("Cannot paste an empty cue group".into());
    }
    if existing.len().saturating_add(incoming.len()) > MAX_CUES {
        return Err("Combined transfer exceeds 100,000 cues".into());
    }
    let all = existing.iter().chain(incoming);
    if all.clone().any(|cue| cue.metadata().is_some()) {
        return Err("SRT paste cannot carry event metadata".into());
    }
    let cues = chronological_order(all)
        .into_iter()
        .map(|(index, cue)| CueReplacement {
            id: (index < existing.len()).then_some(cue.id()),
            start: cue.start(),
            end: cue.end(),
            text: cue.text().into(),
            metadata: cue.metadata().cloned(),
        })
        .collect();
    Ok(Edit::ReplaceCues { cues })
}

pub fn inserted_ids(before: &Document, after: &Document) -> Vec<CueId> {
    let existing: HashSet<_> = before.cues().iter().map(Cue::id).collect();
    after
        .cues()
        .iter()
        .map(Cue::id)
        .filter(|id| !existing.contains(id))
        .collect()
}

/// Validate a part before retaining it alongside earlier inputs. The CLI can
/// attach its path to the error while using the same limits as combine.
pub fn combine_part_count(previous: usize, input: &Document) -> Result<usize> {
    let count = previous.saturating_add(input.cues().len());
    if count > MAX_CUES {
        return Err("Combined transfer exceeds 100,000 cues".into());
    }
    for cue in input.cues() {
        if cue.metadata().is_some() {
            return Err("SRT combine cannot carry event metadata".into());
        }
        if cue.text().len() > MAX_CUE_BYTES {
            return Err("Cue text exceeds 64 KiB".into());
        }
    }
    Ok(count)
}

/// Each input can have its own labels and IDs. The temporary output document
/// needs unique IDs only for serialization.
pub fn combine(inputs: &[Document]) -> Result<String> {
    let count = inputs.iter().try_fold(0, combine_part_count)?;
    if count == 0 {
        return Err("Cannot combine empty subtitle input".into());
    }
    let mut cues = Vec::with_capacity(count);
    let mut payload_bytes = 0;
    for (index, cue) in chronological_order(inputs.iter().flat_map(Document::cues)) {
        // Bound copied payloads even when the inputs are separate, valid files.
        // The writer budgets the final labels, timestamps and separators too.
        payload_bytes += cue.text().len();
        srt_limits::validate_size(payload_bytes)?;
        cues.push(Cue::new(
            CueId(index as u64 + 1),
            cue.start(),
            cue.end(),
            cue.text().into(),
        )?);
    }
    write_canonical(&Document::new(cues)?, LineEnding::Lf)
}
