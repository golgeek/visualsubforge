//! Explicit speaker metadata for either side of a translation. Never guess a
//! speaker from dialogue punctuation, a style, a nearby cue or a matching time.
use super::{Format, MAX_READING_BYTES, Parsed, Reference, Result};
use crate::subtitle_markup::webvtt;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SpeakerOrigin {
    Name,
    Actor,
    Voice,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Speaker<'a> {
    pub origin: SpeakerOrigin,
    pub value: &'a str,
}

/// Cue-level hints, not attribution of every word to one person.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SpeakerEvidence<'a> {
    /// SRT or an ASS/SSA event without speaker fields.
    Unavailable,
    /// Supported fields are blank or no WebVTT voice is present.
    Absent,
    Present(Vec<Speaker<'a>>),
}

impl Reference {
    pub fn speakers(&self, source_index: usize) -> Result<SpeakerEvidence<'_>> {
        speakers(&self.0.parsed, source_index)
    }
}

/// Inspect one cue in a captured document, using its own source format.
/// A malformed cue fails locally. Never publish a partial list of voices.
pub fn speakers(snapshot: &Parsed, index: usize) -> Result<SpeakerEvidence<'_>> {
    let cue = snapshot
        .document
        .cues()
        .get(index)
        .ok_or("Speaker cue no longer exists")?;
    let mut speakers = Vec::new();
    match snapshot.source.format() {
        Format::Ass | Format::Ssa => {
            let Some(fields) = cue.metadata() else {
                return Ok(SpeakerEvidence::Unavailable);
            };
            let mut declared = false;
            for (field, origin) in [
                ("Name", SpeakerOrigin::Name),
                ("Actor", SpeakerOrigin::Actor),
            ] {
                if let Some(value) = fields.get(field) {
                    declared = true;
                    let value = value.trim_start_matches([' ', '\t']);
                    if !value.is_empty() {
                        speakers.push(Speaker { origin, value });
                    }
                }
            }
            if !declared {
                return Ok(SpeakerEvidence::Unavailable);
            }
        }
        Format::WebVtt => speakers = webvtt_speakers(cue.text())?,
        Format::Srt => return Ok(SpeakerEvidence::Unavailable),
    }
    Ok(if speakers.is_empty() {
        SpeakerEvidence::Absent
    } else {
        SpeakerEvidence::Present(speakers)
    })
}

/// Use the same tag walk for live evidence and saved WebVTT quotations.
pub(crate) fn webvtt_speakers(text: &str) -> Result<Vec<Speaker<'_>>> {
    let mut speakers = Vec::new();
    if text.len() > MAX_READING_BYTES {
        return Err("WebVTT cue exceeds the 64 KiB speaker inspection limit".into());
    }
    let summary = webvtt::walk(text, |event| -> Result<()> {
        if let webvtt::Event::Protected(range) = event
            && let Some(value) = webvtt::voice(&text[range])
        {
            speakers.push(Speaker {
                origin: SpeakerOrigin::Voice,
                value,
            });
        }
        Ok(())
    })?;
    if summary.ambiguous_tags {
        return Err("Cannot reliably identify voices in ambiguous WebVTT markup".into());
    }
    Ok(speakers)
}
