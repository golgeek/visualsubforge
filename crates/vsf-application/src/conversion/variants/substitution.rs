//! A correction applies to the first unsupported visible run in one projected
//! cue. Replay from the original projection on every review, in user order.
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

pub(super) fn apply(
    view: &mut ReleaseFile,
    parsed: &mut Parsed,
    ids: &[CueId],
    codec: Codec,
    changes: &[ReleaseChange],
) -> Result<Option<String>> {
    let mut edits = changes.iter().filter(|c| c.index == view.index).peekable();
    if edits.peek().is_none() {
        return Ok(None);
    }
    let mut cues = parsed.document.cues().to_vec();
    for change in edits {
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
        let cue = &mut cues[ids.iter().position(|c| c.0 == id).ok_or(INVALID)?];
        let mut text = cue.text().to_owned();
        let range = first(&text, parsed.source.format(), codec).ok_or(INVALID)?;
        if text[range.clone()] != change.original || context(&text, range.clone()) != change.before
        {
            return Err(INVALID.into());
        }
        let start = range.start;
        text.replace_range(range, replace);
        if text.len() > MAX_CUE_BYTES {
            return Err(INVALID.into());
        }
        let after = context(&text, start..start + replace.len());
        view.changes
            .push(format!("#{id} · {} → {after}", change.before));
        let mut updated =
            Cue::new(cue.id(), cue.start(), cue.end(), text)?.with_assignment(cue.assignment());
        if let Some(meta) = cue.metadata() {
            updated = updated.with_metadata(meta.clone());
        }
        *cue = updated;
    }
    parsed.document = Document::new(cues)?;
    Ok(Some(parsed.source.serialize(&parsed.document)?))
}
