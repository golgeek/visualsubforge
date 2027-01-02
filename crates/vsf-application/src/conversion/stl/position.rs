//! Static extended SRT placement, using the editor's canvas and anchors.
use super::{StlPlacement, lines::Line};
use crate::placement::{SRT_CANVAS, extract};
use subtitle_core::Cue;
use subtitle_formats::Format;
use unicode_normalization::UnicodeNormalization;

pub(super) struct Position {
    anchor: u8,
    point: Option<[f64; 2]>,
}

pub(super) fn read(text: &str) -> Option<Position> {
    let (_, anchor, point) = extract(text, Format::Srt).ok()?;
    if anchor.is_none() && point.is_none() {
        return None;
    }
    Some(Position {
        anchor: anchor.unwrap_or(2),
        point,
    })
}

impl Position {
    pub(super) fn grid(self, cue: &Cue, lines: &[Line]) -> StlPlacement {
        let cue_id = cue.id().0.to_string();
        let horizontal = (self.anchor - 1) % 3;
        let vertical = (self.anchor - 1) / 3;
        // VP is one-based. The bottom anchor is just below the last row.
        let height = 2 * lines.len() as u8;
        let bottom = 24 - height;
        let Some([x, y]) = self.point else {
            let row = match vertical {
                0 => bottom,
                1 => bottom.div_ceil(2),
                _ => 1,
            };
            return StlPlacement {
                cue_id,
                inherited: false,
                row: Some(row),
                align: horizontal + 1,
                offsets: vec![],
            };
        };
        let [w, h] = SRT_CANVAS.map(f64::from);
        let top = y * 23. / h - f64::from(2 - vertical) * f64::from(height) / 2.;
        let row = (1. + top.round()).clamp(1., f64::from(bottom)) as u8;
        // Clip the shared anchor, not each line. Otherwise the shorter line
        // slides off-centre when the longer one hits the control cells.
        let spans: Vec<_> = lines
            .iter()
            .map(|line| {
                let width = line.text.nfc().count();
                let controls = 3 + usize::from(line.color.is_some());
                let before = controls as f64 + f64::from(horizontal) * width as f64 / 2.;
                let slack = 40_usize.saturating_sub(width + controls) as f64;
                (before, slack)
            })
            .collect();
        let minimum = spans.iter().map(|&(before, _)| before).fold(0., f64::max);
        let maximum = spans
            .iter()
            .map(|&(before, slack)| before + slack)
            .fold(40., f64::min);
        // If no common anchor fits, keep each margin legal; the encoder
        // still rejects oversized lines, never truncates them.
        let anchor = (x * 40. / w).max(minimum).min(maximum);
        let offsets = spans
            .into_iter()
            .map(|(before, slack)| (anchor - before).round().clamp(0., slack) as u8)
            .collect();
        StlPlacement {
            cue_id,
            inherited: false,
            row: Some(row),
            align: 0,
            offsets,
        }
    }
}
