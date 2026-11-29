//! Identify clipboard grammar at its leading record. Never sniff SRT captions.
use crate::{
    Result,
    ass_transfer::{self, AssTransferLoss},
    cue_transfer,
    quality::MAX_CUES,
    srt_limits,
    text::MAX_CUE_BYTES,
};
use std::collections::HashSet;
use subtitle_core::{Cue, CueId, CueMetadata, Document};
use subtitle_formats::{ass, srt::LineEnding};

const BARE_FORMAT: &str = "Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text";

pub struct ClipboardInput {
    pub document: Document,
    pub loss: Option<AssTransferLoss>,
}

pub fn read_clipboard(input: &str) -> Result<ClipboardInput> {
    srt_limits::validate_size(input.len())?;
    let stripped = input.strip_prefix('\u{feff}').unwrap_or(input);
    let first = stripped
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with(';'))
        .unwrap_or("");
    let key = first.split_once(':').map_or("", |(key, _)| key.trim());
    let fragment = first.eq_ignore_ascii_case("[Events]")
        || ["Format", "Dialogue", "Comment"]
            .iter()
            .any(|k| key.eq_ignore_ascii_case(k));
    let full = !fragment && first.starts_with('[') && first.ends_with(']');
    if !fragment && !full {
        return Ok(ClipboardInput {
            document: cue_transfer::read_srt_text(input)?,
            loss: None,
        });
    }
    let scan = scan_events(stripped, full)?;
    let transfer = if full {
        // The ordinary document parser owns script/variant, styles and source
        // metadata. The transfer preflight bounds records before it clones them.
        let script = ass::parse_clipboard_script(stripped)?;
        let loss = AssTransferLoss {
            comments: script
                .source
                .comment_count()
                .try_into()
                .map_err(|_| "Too many Comment records")?,
            ..AssTransferLoss::from_source(&script.source)
        };
        let events = script
            .document
            .cues()
            .iter()
            .enumerate()
            .map(|(index, cue)| {
                let location = script.source.event_line(cue.id()).map_or_else(
                    || format!("ASS/SSA event {}", index + 1),
                    |line| format!("ASS/SSA line {line}"),
                );
                (location, cue)
            });
        ass_transfer::map_events(events, loss, LineEnding::Lf)?
    } else {
        ass_transfer::map_events(
            scan.cues
                .iter()
                .map(|(line, cue)| (format!("ASS/SSA line {line}"), cue)),
            AssTransferLoss {
                comments: scan.comments,
                ..Default::default()
            },
            LineEnding::Lf,
        )?
    };
    Ok(ClipboardInput {
        document: transfer.document,
        loss: Some(transfer.loss),
    })
}

struct Schema {
    names: Vec<String>,
    start: usize,
    end: usize,
}

impl Schema {
    fn parse(value: &str) -> Result<Self> {
        let mut names = Vec::new();
        let mut seen = HashSet::new();
        for part in value.split(',') {
            let name = part.trim().to_ascii_lowercase();
            if name.is_empty() || !seen.insert(name.clone()) {
                return Err("Format has empty or duplicate columns".into());
            }
            names.push(name);
        }
        if names.last().is_none_or(|n| n != "text") {
            return Err("Text must be the last Format column".into());
        }
        if (seen.contains("name") && seen.contains("actor"))
            || (seen.contains("layer") && seen.contains("marked"))
        {
            return Err("Contradictory field aliases in Events Format".into());
        }
        let position = |key| {
            names
                .iter()
                .position(|n| n == key)
                .ok_or_else(|| format!("Format is missing {key}"))
        };
        Ok(Self {
            start: position("start")?,
            end: position("end")?,
            names,
        })
    }

    fn record<'a>(&self, value: &'a str, bare: bool) -> Result<Vec<&'a str>> {
        let fields: Vec<_> = value.splitn(self.names.len(), ',').collect();
        if fields.len() != self.names.len() {
            return Err("Dialogue does not match the Events Format".into());
        }
        if bare {
            let first = fields[0].trim();
            let layer = match first.split_once('=') {
                Some((key, n)) if key.eq_ignore_ascii_case("Marked") => n,
                _ => first,
            };
            if layer.parse::<i32>().is_err()
                || fields[5..8]
                    .iter()
                    .any(|v| v.trim().parse::<i32>().is_err())
            {
                return Err("Bare Dialogue requires an integer Layer or Marked=N and three integer margins; include Format for reordered fields".into());
            }
        }
        if fields.last().is_some_and(|s| s.len() > MAX_CUE_BYTES) {
            return Err("cue text exceeds 64 KiB".into());
        }
        Ok(fields)
    }

    fn cue(&self, fields: &[&str], id: CueId, bare: bool) -> Result<Cue> {
        let metadata = self
            .names
            .iter()
            .zip(fields)
            .filter(|(name, _)| !matches!(name.as_str(), "start" | "end" | "text"))
            .map(|(name, value)| {
                if bare && name == "layer" && value.contains('=') {
                    ("marked".to_string(), value.to_string())
                } else {
                    (name.clone(), value.to_string())
                }
            })
            .collect();
        Ok(Cue::new(
            id,
            ass::parse_time(fields[self.start])?,
            ass::parse_time(fields[self.end])?,
            fields.last().expect("validated terminal Text").to_string(),
        )?
        .with_metadata(CueMetadata::new(metadata)?))
    }
}

#[derive(Default)]
struct Scan {
    cues: Vec<(usize, Cue)>,
    comments: u32,
}

fn scan_events(input: &str, full: bool) -> Result<Scan> {
    let mut scan = Scan::default();
    let mut schema: Option<Schema> = None;
    let mut bare = false;
    let mut in_events = !full;
    let mut saw_header = false;
    let mut records = 0;
    for (i, raw) in input.split_inclusive('\n').enumerate() {
        let line = i + 1;
        let body = raw
            .strip_suffix("\r\n")
            .or_else(|| raw.strip_suffix('\n'))
            .unwrap_or(raw);
        let trimmed = body.trim();
        let at = |msg: &str| format!("ASS/SSA line {line}: {msg}");
        if body.contains(['\0', '\r', '\u{feff}']) {
            return Err(at("unexpected NUL, carriage return or BOM"));
        }
        if trimmed.is_empty() || trimmed.starts_with(';') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') {
            in_events = trimmed.eq_ignore_ascii_case("[Events]");
            if !full && (!in_events || saw_header || schema.is_some() || records > 0) {
                return Err(at("unexpected section in Events fragment"));
            }
            saw_header = true;
            continue;
        }
        if !in_events {
            continue;
        }
        let (kind, value) = body
            .split_once(':')
            .ok_or_else(|| at("expected an Events record"))?;
        let kind = kind.trim();
        if kind.eq_ignore_ascii_case("Format") {
            let next = Schema::parse(value).map_err(|e| at(&e))?;
            if bare || schema.as_ref().is_some_and(|old| old.names != next.names) {
                return Err(at("contradictory Events Format"));
            }
            schema = Some(next);
            continue;
        }
        let comment = kind.eq_ignore_ascii_case("Comment");
        if !comment && !kind.eq_ignore_ascii_case("Dialogue") {
            return Err(at(
                "expected Dialogue or Comment; mixed records are not supported",
            ));
        }
        records += 1;
        if records > MAX_CUES {
            return Err(at("transfer exceeds 100,000 events"));
        }
        if comment {
            let text = schema
                .as_ref()
                .and_then(|s| value.splitn(s.names.len(), ',').last())
                .unwrap_or(value);
            if text.len() > MAX_CUE_BYTES {
                return Err(at("comment text exceeds 64 KiB"));
            }
            scan.comments += 1;
            continue;
        }
        if schema.is_none() {
            if full || saw_header {
                return Err(at("Dialogue requires a preceding Events Format"));
            }
            schema = Some(Schema::parse(BARE_FORMAT)?);
            bare = true;
        }
        let schema = schema.as_ref().expect("installed Events schema");
        let fields = schema.record(value, bare).map_err(|e| at(&e))?;
        if !full {
            let cue = schema
                .cue(&fields, CueId(records as u64), bare)
                .map_err(|e| at(&e))?;
            scan.cues.push((line, cue));
        }
    }
    Ok(scan)
}
