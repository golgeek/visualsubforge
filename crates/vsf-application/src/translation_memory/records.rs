//! Owned evidence for approved translations. Snapshot-local positions and cue
//! IDs describe past choices and are never handles into a live document.
use crate::{
    Result,
    encoding::Codec,
    translation::{LanguageTag, MAX_READING_BYTES, Offset, SpeakerOrigin},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use subtitle_core::{Cue, Milliseconds};
use subtitle_formats::Format;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Record {
    Pair(Pair),
    Term(Term),
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Direction {
    pub source: LanguageTag,
    pub target: LanguageTag,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Term {
    pub id: String,
    pub direction: Direction,
    pub source: String,
    pub preferred: String,
    pub note: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pair {
    pub id: String,
    pub direction: Direction,
    /// User-supplied episode or series label.
    pub episode: String,
    pub reference_sha256: String,
    pub reference_codec: Codec,
    pub offset_ms: i64,
    pub target_revision: u64,
    pub source: Group,
    pub target: Group,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    #[serde(with = "extension")]
    pub format: Format,
    pub cues: Vec<ApprovedCue>,
}

mod extension {
    use super::*;

    pub fn serialize<S: serde::Serializer>(
        format: &Format,
        serializer: S,
    ) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(format.extension())
    }

    pub fn deserialize<'de, D: serde::Deserializer<'de>>(
        d: D,
    ) -> std::result::Result<Format, D::Error> {
        Format::from_extension(&String::deserialize(d)?)
            .ok_or_else(|| serde::de::Error::custom("Unknown subtitle format"))
    }
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovedCue {
    pub index: u32,
    pub cue_id: u64,
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    /// None means unavailable. An empty list means checked and absent.
    pub speakers: Option<Vec<Speaker>>,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Speaker {
    pub origin: SpeakerOrigin,
    pub value: String,
}

pub(super) fn valid_id(id: &str) -> bool {
    id.len() == 32 && lower_hex(id) && id.bytes().any(|b| b != b'0')
}

fn lower_hex(value: &str) -> bool {
    value
        .bytes()
        .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn label(value: &str, limit: usize) -> bool {
    value.len() <= limit && !value.trim().is_empty() && !value.contains(['\r', '\0'])
}

impl Record {
    pub(super) fn validate(&self, ids: &mut HashSet<String>) -> Result<()> {
        let id = match self {
            Self::Pair(pair) => &pair.id,
            Self::Term(term) => &term.id,
        };
        if !valid_id(id) || !ids.insert(id.clone()) {
            return Err("Invalid or repeated memory record ID".into());
        }
        match self {
            Self::Pair(pair) => {
                if !label(&pair.episode, 1024)
                    || pair.reference_sha256.len() != 64
                    || !lower_hex(&pair.reference_sha256)
                    || (pair.source.format == Format::WebVtt && pair.reference_codec != Codec::Utf8)
                {
                    return Err("Invalid translation provenance".into());
                }
                Offset::new(pair.offset_ms)?;
                pair.source.validate()?;
                pair.target.validate()
            }
            Self::Term(term) => {
                if !label(&term.source, 4096)
                    || !label(&term.preferred, 4096)
                    || term.note.as_ref().is_some_and(|note| !label(note, 16384))
                {
                    return Err("Invalid glossary entry".into());
                }
                Ok(())
            }
        }
    }
}

impl Group {
    fn validate(&self) -> Result<()> {
        if !(1..=64).contains(&self.cues.len())
            || self.cues.windows(2).any(|w| w[0].index >= w[1].index)
        {
            return Err("Expected 1–64 approved cues in file order".into());
        }
        let mut ids = HashSet::new();
        let mut remaining = MAX_READING_BYTES;
        let mut has_text = false;
        for cue in &self.cues {
            if !ids.insert(cue.cue_id) {
                return Err("Repeated cue ID in approval group".into());
            }
            remaining = remaining
                .checked_sub(cue.text.len())
                .ok_or("Approved text exceeds 64 KiB")?;
            let time = |ms| Milliseconds::new(ms).map_err(|_| "Invalid approved cue time");
            Cue::validate(time(cue.start_ms)?, time(cue.end_ms)?, &cue.text)
                .map_err(|_| "Invalid approved cue")?;
            has_text |= !cue.text.trim().is_empty();
            if let Some(speakers) = &cue.speakers {
                validate_speakers(self.format, &cue.text, speakers)?;
                for speaker in speakers {
                    remaining = remaining
                        .checked_sub(speaker.value.len())
                        .ok_or("Approved text and speakers exceed 64 KiB")?;
                }
            }
        }
        if !has_text {
            return Err("Empty translation group".into());
        }
        Ok(())
    }
}

fn validate_speakers(format: Format, text: &str, speakers: &[Speaker]) -> Result<()> {
    use SpeakerOrigin::{Actor, Name};
    let valid = match format {
        Format::Srt => false,
        Format::Ass | Format::Ssa => matches!(
            speakers,
            [] | [Speaker {
                origin: Name | Actor,
                ..
            }] | [Speaker { origin: Name, .. }, Speaker { origin: Actor, .. }]
        ),
        Format::WebVtt => {
            speakers.len() <= 64
                && crate::translation::webvtt_speakers(text)?
                    .iter()
                    .map(|s| (s.origin, s.value))
                    .eq(speakers.iter().map(|s| (s.origin, s.value.as_str())))
        }
    };
    if !valid || speakers.iter().any(|s| !label(&s.value, 4096)) {
        return Err("Invalid speaker evidence for subtitle format".into());
    }
    Ok(())
}
