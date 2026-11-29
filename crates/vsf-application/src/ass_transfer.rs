//! Selected ASS/SSA dialogue as canonical, round-trippable fansub SRT.
use crate::{
    Result, conversion, cue_transfer, quality::MAX_CUES, srt_limits, subtitle_markup::MAX_CUE_BYTES,
};
use serde::Serialize;
use subtitle_core::{Cue, CueId, Document};
use subtitle_formats::{
    ass,
    srt::{self, LineEnding},
};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AssTransferLoss {
    pub styles: bool,
    pub script_info: bool,
    pub nonzero_wrap_style: bool,
    pub layers: u32,
    pub margins: u32,
    pub actors: u32,
    pub effects: u32,
    pub comments: u32,
    pub empty_events: u32,
    pub braced_comments: u32,
}

impl AssTransferLoss {
    fn event_fields(&mut self, cue: &Cue) {
        let Some(meta) = cue.metadata() else { return };
        let field = |key| meta.get(key).unwrap_or("").trim();
        let nonzero = |value: &str| !value.is_empty() && value.parse::<i64>() != Ok(0);
        self.styles |= !field("Style").is_empty();
        let marked = field("Marked").rsplit('=').next().unwrap_or("");
        self.layers += u32::from(nonzero(field("Layer")) || nonzero(marked));
        self.margins += u32::from(
            ["MarginL", "MarginR", "MarginV"]
                .iter()
                .any(|key| nonzero(field(key))),
        );
        self.actors += u32::from(!field("Actor").is_empty() || !field("Name").is_empty());
        self.effects += u32::from(!field("Effect").is_empty());
    }
}

pub struct AssTransfer {
    pub document: Document,
    pub text: String,
    pub loss: AssTransferLoss,
}

pub fn copy_as_srt(cues: &[Cue], source: &ass::Source, ending: LineEnding) -> Result<AssTransfer> {
    let loss = AssTransferLoss {
        styles: !source.styles().is_empty(),
        script_info: !source.script_info().is_empty(),
        nonzero_wrap_style: source.script_info().iter().any(|(key, value)| {
            key.eq_ignore_ascii_case("WrapStyle")
                && value.trim().parse::<i32>().is_ok_and(|v| v != 0)
        }),
        comments: source
            .comment_count()
            .try_into()
            .map_err(|_| "Too many Comment records")?,
        ..Default::default()
    };
    map_events(
        cues.iter().map(|cue| (source.event_line(cue.id()), cue)),
        loss,
        ending,
    )
}

pub(crate) fn map_events<'a>(
    events: impl Iterator<Item = (Option<usize>, &'a Cue)>,
    mut loss: AssTransferLoss,
    ending: LineEnding,
) -> Result<AssTransfer> {
    let mut cues = Vec::new();
    let mut payload_bytes = 0;
    for (index, (line, cue)) in events.enumerate() {
        let location = || {
            line.map_or_else(
                || format!("ASS/SSA cue {}", cue.id().0),
                |n| format!("ASS/SSA line {n}"),
            )
        };
        if index >= MAX_CUES {
            return Err(format!("{}: transfer exceeds 100,000 cues", location()));
        }
        if cue.text().len() > MAX_CUE_BYTES {
            return Err(format!("{}: cue text exceeds 64 KiB", location()));
        }
        let mut blocked = None;
        let text = conversion::ass_to_srt(cue.text(), |code, severity, message, _| {
            if severity == conversion::ConversionSeverity::Blocked {
                blocked = Some(message);
            }
            if code == "ass_comments" {
                loss.braced_comments += 1;
            }
        });
        if let Some(reason) = blocked {
            return Err(format!("{}: {reason}", location()));
        }
        if text.trim().is_empty() {
            loss.empty_events += 1;
            continue;
        }
        if text.len() > MAX_CUE_BYTES {
            return Err(format!("{}: converted cue text exceeds 64 KiB", location()));
        }
        srt::validate_text(&text).map_err(|error| format!("{}: {error}", location()))?;
        if text.lines().any(cue_transfer::is_timing_line) {
            return Err(format!(
                "{}: timing line inside cue text cannot be transferred as SRT",
                location()
            ));
        }
        if text.contains('\u{feff}') {
            return Err(format!("{}: unexpected BOM in cue text", location()));
        }
        payload_bytes += text.len();
        srt_limits::validate_size(payload_bytes).map_err(|e| format!("{}: {e}", location()))?;
        loss.event_fields(cue);
        cues.push(Cue::new(
            CueId(cues.len() as u64 + 1),
            cue.start(),
            cue.end(),
            text,
        )?);
    }
    if cues.is_empty() {
        return Err("No dialogue remains after skipping Comment and empty events".into());
    }
    let document = Document::new(cues)?;
    let text = cue_transfer::write_canonical(&document, ending)?;
    if cue_transfer::read_srt_text(&text)? != document {
        return Err(
            "Converted ASS/SSA dialogue did not round-trip through the SRT transfer reader".into(),
        );
    }
    Ok(AssTransfer {
        document,
        text,
        loss,
    })
}
