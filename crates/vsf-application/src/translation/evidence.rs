//! Explicit speaker metadata for either side of a translation. Never guess a
//! speaker from dialogue punctuation, a style, a nearby cue or a matching time.
use super::{Cue, Format, MAX_READING_BYTES, Result};
use crate::subtitle_markup::webvtt;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

/// Cue-level evidence, not attribution of every word to a single person.
/// An empty list means unknown. Keep distinct fields and repeated voices in
/// order, even when they disagree. Never return a partial list on failure.
pub fn speakers(cue: &Cue, format: Format) -> Result<Vec<Speaker<'_>>> {
    let mut speakers = Vec::new();
    match format {
        Format::Ass | Format::Ssa => {
            if let Some(fields) = cue.metadata() {
                for (field, origin) in [
                    ("Name", SpeakerOrigin::Name),
                    ("Actor", SpeakerOrigin::Actor),
                ] {
                    if let Some(value) = fields
                        .get(field)
                        .map(|name| name.trim_start_matches([' ', '\t']))
                        .filter(|v| !v.is_empty())
                    {
                        speakers.push(Speaker { origin, value });
                    }
                }
            }
        }
        Format::WebVtt => {
            let text = cue.text();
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
            if summary.ambiguous.is_some() {
                return Err("Cannot reliably identify voices in ambiguous WebVTT markup".into());
            }
        }
        Format::Srt => {}
    }
    Ok(speakers)
}
