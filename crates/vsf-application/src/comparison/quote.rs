//! A quote contains only the supplied change and explicitly supplied context.
use super::{Change, CueSnapshot, ReferenceLine, span, timecode};
use crate::review_package::{Event, Thread};
use std::fmt::Write;
use subtitle_formats::Format;

fn side(out: &mut String, title: &str, cues: &[CueSnapshot]) {
    out.push_str(title);
    if cues.is_empty() {
        out.push_str(" —");
    }
    for cue in cues {
        let id = cue.srt_label.as_ref().map_or_else(
            || format!("Position {}", cue.source_index + 1),
            |label| format!("#{label}"),
        );
        let _ = write!(
            out,
            "\n{id}  {} → {}\n{}",
            timecode(cue.start_ms, Format::WebVtt),
            timecode(cue.end_ms, Format::WebVtt),
            cue.text
        );
    }
}

pub fn quote(change: &Change, discussion: &[Thread], reference: &[ReferenceLine]) -> String {
    let mut out = String::new();
    side(&mut out, "Original", &change.original);
    out.push_str("\n\n");
    side(&mut out, "Revised", &change.revised);
    if let (Some((a, b)), Some((x, y))) = (span(&change.original), span(&change.revised)) {
        let _ = write!(
            out,
            "\n\nIn {:+} ms · Out {:+} ms",
            i128::from(x) - i128::from(a),
            i128::from(y) - i128::from(b)
        );
    }
    for line in reference {
        let _ = write!(out, "\n\nReference #{}\n{}", line.number, line.text);
    }
    for thread in discussion {
        out.push_str("\n\nDiscussion");
        for msg in &thread.messages {
            let event = match msg.event {
                Event::Comment => "",
                Event::Resolve => " [resolved]",
                Event::Reopen => " [reopened]",
            };
            let _ = write!(out, "\n{}{event}", msg.author);
            if let Some(text) = &msg.text {
                let _ = write!(out, " — {text}");
            }
        }
    }
    out
}
