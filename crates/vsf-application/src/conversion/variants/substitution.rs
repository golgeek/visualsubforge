//! Each decision starts from a verified unsupported visible run. Replay the
//! decisions from the original projection on every review, in user order.
use super::{Codec, Cue, Document, ReleaseChange, ReleaseFile, Result};
use crate::subtitle_markup::{MAX_CUE_BYTES, Projection};
use std::ops::Range;
use subtitle_core::CueId;
use subtitle_formats::{Format, Parsed};

const INVALID: &str = "substitution";

fn first(text: &str, format: Format, codec: Codec) -> Option<Range<usize>> {
    if text.len() > MAX_CUE_BYTES || codec.unsupported(text).is_none() {
        return None;
    }
    let p = Projection::readable(text, format);
    if p.ambiguous.is_some() {
        return None;
    }
    let mut run: Option<Range<usize>> = None;
    for unit in p.units {
        let span = unit.source;
        let part = &text[span.clone()];
        if part == &p.visible[unit.visible] && codec.unsupported(part).is_some() {
            if let Some(current) = &mut run {
                if current.end != span.start || span.end - current.start > 256 {
                    break;
                }
                current.end = span.end;
            } else {
                run = Some(span);
            }
        } else if run.is_some() {
            break;
        }
    }
    run
}

fn context(text: &str, range: Range<usize>) -> String {
    let left = text[..range.start]
        .char_indices()
        .rev()
        .nth(24)
        .map_or(0, |(i, _)| i);
    let right = text[range.end..]
        .char_indices()
        .nth(24)
        .map_or(text.len(), |(i, _)| range.end + i);
    text[left..right].into()
}

pub(super) fn suggest(
    view: &mut ReleaseFile,
    parsed: &Parsed,
    ids: &[CueId],
    codec: Codec,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<()> {
    for (cue, id) in parsed.document.cues().iter().zip(ids) {
        check()?;
        if let Some(span) = first(cue.text(), parsed.source.format(), codec) {
            view.proposal = Some(ReleaseChange {
                all: false,
                index: view.index,
                cue_id: id.0.to_string(),
                original: cue.text()[span.clone()].into(),
                before: context(cue.text(), span),
                replacement: String::new(),
            });
            break;
        }
    }
    Ok(())
}

// Match only literal contiguous source bytes represented by the same visible
// text. Never search inside tags, across controls, or in ambiguous projections.
fn occurrences(text: &str, format: Format, needle: &str) -> Vec<Range<usize>> {
    if text.len() > MAX_CUE_BYTES || !text.contains(needle) {
        return vec![];
    }
    let p = Projection::readable(text, format);
    if p.ambiguous.is_some() {
        return vec![];
    }
    let mut visible = vec![false; text.len()];
    for unit in p.units {
        if text[unit.source.clone()] == p.visible[unit.visible] {
            visible[unit.source].fill(true);
        }
    }
    text.match_indices(needle)
        .map(|(i, _)| i..i + needle.len())
        .filter(|range| visible[range.clone()].iter().all(|v| *v))
        .collect()
}

pub(super) fn apply(
    view: &mut ReleaseFile,
    parsed: &mut Parsed,
    ids: &[CueId],
    codec: Codec,
    changes: &[ReleaseChange],
    check: &mut impl FnMut() -> Result<()>,
) -> Result<Option<String>> {
    let mut edits = changes.iter().filter(|c| c.index == view.index).peekable();
    if edits.peek().is_none() {
        return Ok(None);
    }
    let mut cues = parsed.document.cues().to_vec();
    let format = parsed.source.format();
    let mut total: usize = cues.iter().map(|cue| cue.text().len()).sum();
    for change in edits {
        check()?;
        let replace = &change.replacement;
        if replace.trim().is_empty()
            || replace.len() > 256
            || replace.contains(['{', '}', '<', '>', '\\', '&'])
            || replace.chars().any(char::is_control)
            || codec.unsupported(replace).is_some()
        {
            return Err(INVALID.into());
        }
        let id = change.cue_id.parse::<u64>().map_err(|_| INVALID)?;
        let anchor = ids.iter().position(|c| c.0 == id).ok_or(INVALID)?;
        let text = cues[anchor].text();
        let range = first(text, format, codec).ok_or(INVALID)?;
        if text[range.clone()] != change.original || context(text, range.clone()) != change.before {
            return Err(INVALID.into());
        }
        let mut count = 0;
        let mut after = None;
        let indices = if change.all {
            0..cues.len()
        } else {
            anchor..anchor + 1
        };
        for index in indices {
            check()?;
            let cue = &mut cues[index];
            let text = cue.text();
            let matches = if change.all {
                occurrences(text, format, &change.original)
            } else {
                vec![range.clone()]
            };
            if matches.is_empty() {
                continue;
            }
            let size =
                text.len() - matches.len() * change.original.len() + matches.len() * replace.len();
            total = total - text.len() + size;
            if size > MAX_CUE_BYTES || total > crate::srt_limits::MAX_BYTES {
                return Err("tooLarge".into());
            }
            // One allocation per affected cue even for a long repeated lyric.
            let mut output = String::with_capacity(size);
            let mut previous = 0;
            let mut sample = None;
            count += matches.len();
            for span in matches {
                output.push_str(&text[previous..span.start]);
                if index == anchor && span == range {
                    sample = Some(output.len()..output.len() + replace.len());
                }
                output.push_str(replace);
                previous = span.end;
            }
            output.push_str(&text[previous..]);
            if let Some(span) = sample {
                after = Some(context(&output, span));
            }
            let mut updated = Cue::new(cue.id(), cue.start(), cue.end(), output)?
                .with_assignment(cue.assignment());
            if let Some(meta) = cue.metadata() {
                updated = updated.with_metadata(meta.clone());
            }
            *cue = updated;
        }
        let after = after.ok_or(INVALID)?;
        let prefix = if change.all {
            format!("{count} × · ")
        } else {
            String::new()
        };
        view.changes
            .push(format!("{prefix}#{id} · {} → {after}", change.before));
    }
    parsed.document = Document::new(cues)?;
    Ok(Some(parsed.source.serialize(&parsed.document)?))
}
