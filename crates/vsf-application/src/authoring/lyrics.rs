//! Karaoke durations use native ASS centiseconds. An empty segment is a
//! deliberate rest. Plain text and simple timing blocks are the only inputs.
use crate::{Result, subtitle_markup::MAX_CUE_BYTES};
use serde::{Deserialize, Serialize};
use subtitle_core::Cue;
use subtitle_formats::Format;
use unicode_segmentation::UnicodeSegmentation;

const MAX_SEGMENTS: usize = 512;
const COMPLEX: &str = "complex";
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LyricSegment {
    pub text: String,
    pub cs: u32,
    pub sweep: bool,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct LyricView {
    pub segments: Vec<LyricSegment>,
    pub text: String,
}
fn parse(text: &str, duration: u32) -> Result<Vec<LyricSegment>> {
    if text.len() > MAX_CUE_BYTES || text.contains(['\n', '\r', '\0']) {
        return Err(COMPLEX.into());
    }
    if !text.contains(['{', '}']) {
        return Ok(vec![LyricSegment {
            text: text.to_owned(),
            cs: duration,
            sweep: false,
        }]);
    }
    let mut rest = text;
    let mut parts = Vec::new();
    while !rest.is_empty() {
        if parts.len() >= MAX_SEGMENTS {
            return Err(COMPLEX.into());
        }
        let (tag, remaining) = rest
            .strip_prefix(r"{\k")
            .and_then(|s| s.split_once('}'))
            .ok_or(COMPLEX)?;
        let digits = tag.strip_prefix('f').unwrap_or(tag);
        if digits.is_empty() || !digits.bytes().all(|n| n.is_ascii_digit()) {
            return Err(COMPLEX.into());
        }
        let cs = digits.parse().map_err(|_| COMPLEX)?;
        let (value, next) = remaining.split_at(remaining.find('{').unwrap_or(remaining.len()));
        if value.contains('}') {
            return Err(COMPLEX.into());
        }
        parts.push(LyricSegment {
            text: value.to_owned(),
            cs,
            sweep: digits != tag,
        });
        rest = next;
    }
    Ok(parts)
}

fn encode(parts: &[LyricSegment]) -> Result<String> {
    if parts.is_empty() || parts.len() > MAX_SEGMENTS {
        return Err("segments".into());
    }
    let mut text = String::new();
    let mut plain = String::new();
    let mut boundaries = Vec::new();
    let mut total = 0u32;
    for part in parts {
        if part.text.contains(['{', '}', '\r', '\n', '\0'])
            || part.text.ends_with('\\')
            || part.text.len() > MAX_CUE_BYTES
        {
            return Err(COMPLEX.into());
        }
        total = total.checked_add(part.cs).ok_or("duration")?;
        if total > i32::MAX as u32 / 10 {
            return Err("duration".into());
        }
        text.push_str(&format!(
            "{{\\k{}{}}}",
            if part.sweep { "f" } else { "" },
            part.cs
        ));
        text.push_str(&part.text);
        if text.len() > MAX_CUE_BYTES {
            return Err("segments".into());
        }
        boundaries.push(plain.len());
        plain.push_str(&part.text);
    }
    let mut starts = plain
        .grapheme_indices(true)
        .map(|(i, _)| i)
        .chain([plain.len()])
        .peekable();
    for at in boundaries {
        while starts.next_if(|i| *i < at).is_some() {}
        if starts.peek() != Some(&at) {
            return Err("grapheme".into());
        }
    }
    Ok(text)
}

pub fn review(cue: &Cue, format: Format, draft: Option<Vec<LyricSegment>>) -> Result<LyricView> {
    if format != Format::Ass {
        return Err(COMPLEX.into());
    }
    let duration = (cue.end().get() - cue.start().get()) / 10;
    let original = parse(cue.text(), duration.try_into().map_err(|_| "duration")?)?;
    let Some(segments) = draft else {
        encode(&original)?;
        return Ok(LyricView {
            segments: original,
            text: cue.text().into(),
        });
    };
    if cue.timing_locked()
        && (segments.len() != original.len()
            || segments.iter().zip(&original).any(|(s, o)| s.cs != o.cs))
    {
        return Err("locked".into());
    }
    let text = if original == segments && cue.text().contains('{') {
        cue.text().into()
    } else {
        encode(&segments)?
    };
    if parse(&text, 0)? != segments {
        return Err(COMPLEX.into());
    }
    Ok(LyricView { segments, text })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conversion::release::{SrtFlavor, project};
    use subtitle_core::{Assignment, Edit, Editor, Role};
    const STATION: &str = include_str!("../../../../tests/fixtures/subtitles/station.ass");
    #[test]
    fn rests_unicode_separate_sweeps_and_single_clean_line_survive_history() {
        let p = subtitle_formats::parse(STATION, None).unwrap();
        let mut editor = Editor::with_properties(p.document, p.source);
        let cue = &editor.document().cues()[5];
        let mut parts = review(cue, Format::Ass, None).unwrap().segments;
        assert_eq!(parts[1].cs, 150);
        assert!(parts[1].sweep);
        parts[0].text = "東".into();
        parts[1].text = "京".into();
        parts[1].cs = 125;
        parts.insert(
            1,
            LyricSegment {
                cs: 25,
                sweep: false,
                text: String::new(),
            },
        );
        let change = review(cue, Format::Ass, Some(parts.clone())).unwrap();
        assert_eq!(change.text, r"{\k50}東{\k25}{\kf125}京");
        let edit = Edit::Text {
            id: cue.id(),
            start: cue.start(),
            end: cue.end(),
            text: change.text,
        };
        editor
            .apply_edit_with_properties(0, edit, crate::subtitle_file::validate_document)
            .unwrap();
        let text = editor.properties().serialize(editor.document()).unwrap();
        let reopened = subtitle_formats::parse(&text, None).unwrap();
        assert_eq!(
            review(&reopened.document.cues()[5], Format::Ass, None)
                .unwrap()
                .segments,
            parts
        );
        let plain = project(
            editor.document(),
            editor.properties(),
            SrtFlavor::Plain,
            || Ok(()),
        )
        .unwrap();
        assert_eq!(plain.document.cues().last().unwrap().text(), "東京");
        assert!(editor.undo(1).unwrap());
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            STATION
        );
    }
    #[test]
    fn refuse_composite_or_unsupported_commands_and_broken_graphemes() {
        for value in [
            r"{\ko50}a",
            r"{\K20}a",
            r"{\k20\i1}a",
            r"{\i1}a",
            r"prefix{\kf40}b",
            r"{\k}b",
            r"{\k9}a{bad}",
        ] {
            assert!(parse(value, 100).is_err());
        }
        let parts = parse("{\\k50}e{\\kf100}\u{301}", 100).unwrap();
        assert!(encode(&parts).is_err());
    }
    #[test]
    fn locked_timings_and_spelling_survive_review() {
        let input = STATION.replace(r"{\k50}", r"{\k0050}");
        let p = subtitle_formats::parse(&input, None).unwrap();
        let cue = p.document.cues()[5]
            .clone()
            .with_assignment(Some(Assignment {
                group: 1.try_into().unwrap(),
                role: Role::Lyric,
                locked: true,
            }));
        let mut parts = review(&cue, Format::Ass, None).unwrap().segments;
        assert_eq!(
            review(&cue, Format::Ass, Some(parts.clone())).unwrap().text,
            cue.text()
        );
        parts[0].cs += 1;
        assert!(review(&cue, Format::Ass, Some(parts)).is_err());
    }
}
