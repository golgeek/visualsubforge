//! Supported SRT: UTF-8 (optional BOM), numbered cues, comma-millisecond times,
//! plain or markup-bearing text preserved literally, LF or CRLF. Serialization
//! preserves cue labels, text, BOM/newline style; normalizes separator whitespace
//! and timestamp padding. Unsupported timing suffixes are rejected, never dropped.
use crate::{Error, Result};
use std::collections::HashMap;
use subtitle_core::{Cue, CueId, Document, Milliseconds};

pub fn parse_time(text: &str) -> Result<Milliseconds> {
    let (clock, milliseconds) = text
        .split_once(',')
        .ok_or_else(|| Error::InvalidSrtTimestamp { text: text.into() })?;
    let mut parts: Vec<_> = clock.split(':').collect();
    parts.push(milliseconds);
    if parts.len() != 4
        || !(2..=4).contains(&parts[0].len())
        || parts[1].len() != 2
        || parts[2].len() != 2
        || parts[3].len() != 3
        || parts.iter().any(|p| !p.bytes().all(|b| b.is_ascii_digit()))
    {
        return Err(Error::InvalidSrtTimestamp { text: text.into() });
    }
    let value: Vec<u64> = parts
        .iter()
        .map(|p| p.parse::<u64>().map_err(|_| Error::InvalidTimestampNumber))
        .collect::<Result<_>>()?;
    if value[1] >= 60 || value[2] >= 60 {
        return Err(Error::SrtTimestampComponent { text: text.into() });
    }
    Milliseconds::new(value[0] * 3_600_000 + value[1] * 60_000 + value[2] * 1000 + value[3])
        .map_err(Error::Domain)
}
pub fn format_time(time: Milliseconds) -> String {
    let t = time.get();
    format!(
        "{:02}:{:02}:{:02},{:03}",
        t / 3_600_000,
        (t / 60_000) % 60,
        (t / 1000) % 60,
        t % 1000
    )
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Source {
    labels: Vec<(CueId, String)>,
    rectangles: HashMap<CueId, Rectangle>,
    crlf: bool,
    bom: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LineEnding {
    Lf,
    Crlf,
}

/// Legacy timestamp coordinates have no declared resolution. Retain the
/// exact suffix, including spacing, separately from any inline overrides.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rectangle {
    pub x1: u32,
    pub x2: u32,
    pub y1: u32,
    pub y2: u32,
    raw: String,
}

impl Rectangle {
    pub fn suffix(&self) -> &str {
        &self.raw
    }
    fn parse(suffix: &str) -> Option<Self> {
        let mut words = suffix.split_ascii_whitespace();
        let mut field = |key: &str| {
            let value = words.next()?.strip_prefix(key)?;
            if !value.bytes().all(|c| c.is_ascii_digit()) {
                return None;
            }
            value.parse::<u32>().ok()
        };
        let (x1, x2, y1, y2) = (field("X1:")?, field("X2:")?, field("Y1:")?, field("Y2:")?);
        (x1 <= x2 && y1 <= y2 && words.next().is_none()).then(|| Self {
            x1,
            x2,
            y1,
            y2,
            raw: suffix.into(),
        })
    }
}
impl Source {
    /// File labels only apply while cue identity and order still match the
    /// imported document. Structural edits use one-based positions instead.
    pub fn preserved_labels(&self, cues: &[Cue]) -> Option<&[(CueId, String)]> {
        (cues.len() == self.labels.len()
            && cues
                .iter()
                .zip(&self.labels)
                .all(|(cue, (id, _))| cue.id() == *id))
        .then_some(&self.labels)
    }

    pub fn rectangle(&self, id: CueId) -> Option<&Rectangle> {
        self.rectangles.get(&id)
    }

    /// Renumber surviving cues but keep their optional timestamp coordinates.
    pub fn renumbered(&self, ending: LineEnding) -> Self {
        Self {
            rectangles: self.rectangles.clone(),
            ..Self::canonical(ending)
        }
    }

    /// Renumber all cues and omit the BOM, independently of any imported source.
    pub fn canonical(ending: LineEnding) -> Self {
        Self {
            labels: Vec::new(),
            rectangles: HashMap::new(),
            crlf: ending == LineEnding::Crlf,
            bom: false,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Parsed {
    pub document: Document,
    pub source: Source,
}

pub fn validate_text(text: &str) -> Result<()> {
    if !text.is_empty() && text.split('\n').any(|line| line.trim().is_empty()) {
        return Err(Error::SrtBlankLine);
    }
    Ok(())
}
pub fn parse(input: &str) -> Result<Parsed> {
    parse_with_ids(input, |i| CueId(i as u64 + 1))
}
pub(super) fn parse_with_ids(input: &str, id_at: impl Fn(usize) -> CueId) -> Result<Parsed> {
    if input.contains('\0') {
        return Err(Error::SrtNul);
    }
    let bom = input.starts_with('\u{feff}');
    let input = input.strip_prefix('\u{feff}').unwrap_or(input);
    let crlf = input.contains("\r\n");
    let normalized = input.replace("\r\n", "\n");
    if normalized.contains('\r') {
        return Err(Error::SrtLoneCarriageReturn);
    }
    // Choosing one output convention for mixed endings would silently change
    // source metadata. Ask for an explicitly normalized file instead.
    if crlf && input.replace("\r\n", "").contains('\n') {
        return Err(Error::SrtMixedLineEndings);
    }
    let mut cues = Vec::new();
    let mut labels = Vec::new();
    let mut rectangles = HashMap::new();
    let mut block = Vec::new();
    let mut block_line = 1;
    for (line_index, line) in normalized.lines().chain(std::iter::once("")).enumerate() {
        if line.trim().is_empty() {
            if !block.is_empty() {
                let parsed =
                    parse_block(&block, id_at(cues.len())).map_err(|e| Error::SrtLine {
                        line: block_line,
                        source: Box::new(e),
                    })?;
                if let Some(rectangle) = parsed.2 {
                    rectangles.insert(parsed.0.id(), rectangle);
                }
                labels.push((parsed.0.id(), parsed.1));
                cues.push(parsed.0);
                block.clear();
            }
        } else {
            if block.is_empty() {
                block_line = line_index + 1;
            }
            block.push(line);
        }
    }
    Ok(Parsed {
        document: Document::new(cues)?,
        source: Source {
            labels,
            rectangles,
            crlf,
            bom,
        },
    })
}
fn parse_block(lines: &[&str], id: CueId) -> Result<(Cue, String, Option<Rectangle>)> {
    if lines.len() < 2 {
        return Err(Error::SrtMissingTiming);
    }
    let label = lines[0].trim();
    if label.is_empty() || !label.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Error::SrtInvalidLabel);
    }
    let (start, end) = lines[1].split_once("-->").ok_or(Error::SrtMissingArrow)?;
    let start = parse_time(start.trim())?;
    let end = end.trim_start();
    let boundary = end.find(char::is_whitespace).unwrap_or(end.len());
    let suffix = &end[boundary..];
    let rectangle = if suffix.trim().is_empty() {
        None
    } else {
        Some(
            Rectangle::parse(suffix)
                .ok_or_else(|| Error::InvalidSrtTimestamp { text: end.into() })?,
        )
    };
    let end = parse_time(&end[..boundary])?;
    let text = lines[2..].join("\n");
    validate_text(&text)?;
    Ok((Cue::new(id, start, end, text)?, label.into(), rectangle))
}
pub fn serialize(document: &Document, source: &Source) -> Result<String> {
    let mut text = String::new();
    write_srt(document, source, |part| text.push_str(part))?;
    Ok(text)
}

/// Exact UTF-8 output size without allocating a second copy of cue text.
/// Uses the same writer as serialization, including labels, BOM and line endings.
pub fn serialized_len(document: &Document, source: &Source) -> Result<usize> {
    let mut length = 0_usize;
    write_srt(document, source, |part| {
        length = length.saturating_add(part.len())
    })?;
    Ok(length)
}

fn write_srt(document: &Document, source: &Source, mut write: impl FnMut(&str)) -> Result<()> {
    // Structural edits renumber labels; Undo restores imported identity/order.
    let labels = source.preserved_labels(document.cues());
    let newline = if source.crlf { "\r\n" } else { "\n" };
    if source.bom {
        write("\u{feff}");
    }
    for (index, cue) in document.cues().iter().enumerate() {
        if cue.metadata().is_some() {
            return Err(Error::SrtEventMetadata);
        }
        validate_text(cue.text())?;
        if let Some(labels) = labels {
            write(&labels[index].1);
        } else {
            write(&(index + 1).to_string());
        }
        write(newline);
        write(&format_time(cue.start()));
        write(" --> ");
        write(&format_time(cue.end()));
        if let Some(rectangle) = source.rectangle(cue.id()) {
            write(rectangle.suffix())
        }
        write(newline);
        for (line, text) in cue.text().split('\n').enumerate() {
            if line > 0 {
                write(newline);
            }
            write(text);
        }
        write(newline);
        write(newline);
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_markup_labels_and_format_round_trip() {
        let input =
            "\u{feff}007\r\n00:00:01,250 --> 00:00:02,999\r\n <i>Héllo</i> \r\n世界\r\n\r\n";
        let doc = parse(input).unwrap();
        assert_eq!(serialize(&doc.document, &doc.source).unwrap(), input);
        assert_eq!(
            serialized_len(&doc.document, &doc.source).unwrap(),
            input.len()
        );
        assert_eq!(
            parse(&serialize(&doc.document, &doc.source).unwrap()).unwrap(),
            doc
        );
        let dup =
            parse("1\n00:00:01,000 --> 00:00:03,000\nA\n\n1\n00:00:02,000 --> 00:00:04,000\nB\n")
                .unwrap();
        assert_ne!(dup.document.cues()[0].id(), dup.document.cues()[1].id()); // overlaps and repeated source labels are allowed
    }
    #[test]
    fn structural_edits_renumber_and_undo_restores_source_labels() {
        use subtitle_core::Editor;
        let input = "\u{feff}007\r\n00:00:01,000 --> 00:00:03,000\r\n 日本語 \r\n\r\n002\r\n00:00:04,000 --> 00:00:05,000\r\nB\r\n\r\n";
        let parsed = parse(input).unwrap();
        let mut editor = Editor::new(parsed.document);
        let right = editor
            .split(0, CueId(1), Milliseconds::new(2000).unwrap())
            .unwrap();
        let output = serialize(editor.document(), &parsed.source).unwrap();
        assert_eq!(
            serialized_len(editor.document(), &parsed.source).unwrap(),
            output.len()
        );
        assert!(output.starts_with("\u{feff}1\r\n"));
        assert!(output.contains("\r\n\r\n2\r\n00:00:02,000"));
        assert!(output.contains("\r\n\r\n3\r\n00:00:04,000"));
        let reopened = parse(&output).unwrap();
        for (actual, expected) in reopened
            .document
            .cues()
            .iter()
            .zip(editor.document().cues())
        {
            assert_eq!(
                (actual.start(), actual.end(), actual.text()),
                (expected.start(), expected.end(), expected.text())
            );
        }
        editor.undo(1).unwrap();
        assert_eq!(serialize(editor.document(), &parsed.source).unwrap(), input);
        assert_eq!(
            serialized_len(editor.document(), &parsed.source).unwrap(),
            input.len()
        );
        editor.redo(2).unwrap();
        assert_eq!(
            serialize(editor.document(), &parsed.source).unwrap(),
            output
        );
        editor.merge(3, CueId(1), right).unwrap();
        // Original order/IDs survive merge-back, so imported labels apply again.
        assert!(
            serialize(editor.document(), &parsed.source)
                .unwrap()
                .starts_with("\u{feff}007\r\n")
        );
        editor.delete(4, CueId(1)).unwrap();
        editor.delete(5, CueId(2)).unwrap();
        assert_eq!(
            serialize(editor.document(), &parsed.source).unwrap(),
            "\u{feff}"
        );
        assert!(parse("\u{feff}").unwrap().document.cues().is_empty());
    }

    #[test]
    fn malformed_or_unsupported_content_is_not_silently_dropped() {
        for input in [
            "text",
            "1\n00:00:02,000 --> 00:00:01,000\nA",
            "1\n00:00:01,000 --> 00:00:02,000 X1:0\nA",
            "1\r\n00:00:01,000 --> 00:00:02,000\nA",
        ] {
            assert!(parse(input).is_err(), "{input}");
        }
        for time in [
            "-1:00:00,000",
            "00:60:00,000",
            "00:00:60,000",
            "00:00:01.000",
            "00,00:01:000",
            "00:00,01,000",
            "00:00:01,00",
            "10000:00:00,000",
        ] {
            assert!(parse_time(time).is_err(), "{time}");
        }
    }
    #[test]
    fn time_boundaries_and_empty_cues_round_trip() {
        for value in [
            0,
            1,
            999,
            1000,
            59_999,
            60_000,
            3_600_000,
            Milliseconds::MAX,
        ] {
            let time = Milliseconds::new(value).unwrap();
            assert_eq!(parse_time(&format_time(time)).unwrap(), time);
        }
        assert!(Milliseconds::new(Milliseconds::MAX + 1).is_err());
        let doc = parse("1\n00:00:00,000 --> 00:00:01,000\n\n").unwrap();
        assert_eq!(
            parse(&serialize(&doc.document, &doc.source).unwrap()).unwrap(),
            doc
        );
    }
    #[test]
    fn editing_fixture_preserves_numeric_dialogue_and_has_explicit_import_limits() {
        let text = include_str!("../../../tests/fixtures/editing.srt");
        let parsed = parse(text).unwrap();
        assert_eq!(parsed.document.cues().len(), 4);
        assert!(parsed.document.cues()[2].text().ends_with("\n123"));
        assert_eq!(serialize(&parsed.document, &parsed.source).unwrap(), text);
        for unsupported in [
            "00:00:01,000 --> 00:00:02,000\nUnnumbered",
            "1\n00:00:01.000 --> 00:00:02.000\nDot times",
            "1\n00:00:01,000 --> 00:00:02,000\nText\n\n2",
        ] {
            assert!(parse(unsupported).is_err());
        }
    }
}

#[test]
fn legacy_rectangles_are_exact_and_follow_the_original_identity() {
    let suffix = "  X1:048 X2:144\tY1:36 Y2:108 ";
    let make = |suffix: &str| {
        format!(
            "09\n00:00:00,000 --> 00:00:01,000{suffix}\n{{\\a3}}West\n\n10\n00:00:01,000 --> 00:00:02,000\nGate\n\n"
        )
    };
    let input = make(suffix);
    let parsed = parse(&input).unwrap();
    let rect = parsed.source.rectangle(CueId(1)).unwrap();
    assert_eq!((rect.x1, rect.x2, rect.y1, rect.y2), (48, 144, 36, 108));
    assert_eq!(rect.suffix(), suffix);
    assert_eq!(serialize(&parsed.document, &parsed.source).unwrap(), input);
    assert_eq!(
        serialized_len(&parsed.document, &parsed.source).unwrap(),
        input.len()
    );
    let mut editor = subtitle_core::Editor::new(parsed.document);
    editor.delete(0, CueId(1)).unwrap();
    assert!(
        !serialize(editor.document(), &parsed.source)
            .unwrap()
            .contains("X1:")
    );
    editor.undo(1).unwrap();
    assert_eq!(serialize(editor.document(), &parsed.source).unwrap(), input);
    for bad in [
        " X1:0",
        " X1:1 X2:0 Y1:2 Y2:2",
        " X1:1 X2:2 Y1:3 Y2:2",
        " X1:-1 X2:3 Y1:2 Y2:9",
        " X1:1 X2:2 Y1:3 Y2:4 extra",
    ] {
        assert!(parse(&make(bad)).is_err())
    }
}
