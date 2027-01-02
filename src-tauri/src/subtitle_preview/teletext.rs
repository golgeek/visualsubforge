//! Synthetic timed ASS in the same native slot as accepted subtitles. The
//! export engine owns line breaking, control-cell accounting and placement.
use crate::media::{TeletextPreview, TeletextRow};
use vsf_application::ass_preview;

// 16:9 canvas with exact integer cells; a double-height box spans two rows.
const W: u32 = 46;
const H: u32 = 45;
const COLORS: [&str; 8] = [
    "000000", "0000FF", "00FF00", "00FFFF", "FF0000", "FF00FF", "FFFF00", "FFFFFF",
];

fn header() -> String {
    let face = if cfg!(target_os = "macos") {
        "Menlo"
    } else if cfg!(target_os = "windows") {
        "Consolas"
    } else {
        "DejaVu Sans Mono"
    };
    format!(
        "[Script Info]\nScriptType: v4.00+\nPlayResX: 1840\nPlayResY: 1035\nWrapStyle: 2\nScaledBorderAndShadow: yes\nYCbCr Matrix: None\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,{face},88,&H00FFFFFF,&H0000FFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
}

fn grid() -> String {
    let mut drawing = r"{\pos(0,0)\alpha&HA0&\p1}".to_owned();
    let width = W * 40;
    let height = H * 23;
    for i in 0..=40 {
        let x = (i * W).min(width - 2);
        let right = x + 2;
        drawing.push_str(&format!(
            "m {x} 0 l {right} 0 {right} {height} {x} {height} "
        ));
    }
    for i in 0..=23 {
        let y = (i * H).min(height - 2);
        let bottom = y + 2;
        drawing.push_str(&format!(
            "m 0 {y} l {width} {y} {width} {bottom} 0 {bottom} "
        ));
    }
    drawing
}

fn line(row: &TeletextRow) -> Vec<(u8, String)> {
    let x = row.column.min(40) * W;
    let y = (row.row - 1) * H;
    let available = (40 - row.column.min(40)) as usize;
    let width = row.characters.min(available as u32) * W;
    let height = 2 * H;
    let color = COLORS[row.color as usize];
    let mut layers = Vec::new();
    if width > 0 {
        // Even a literal ASS override or line break must remain ordinary text.
        let mut text = String::new();
        for c in row.text.chars().take(available) {
            match c {
                '\\' => text.push_str("\\\u{2060}"),
                '{' | '}' => {
                    text.push('\\');
                    text.push(c);
                }
                ' ' => text.push_str(r"\h"),
                _ => text.push(c),
            }
        }
        layers.push((
            1,
            format!(
                r"{{\pos({x},{y})\c&H000000&\p1}}m 0 0 l {width} 0 {width} {height} 0 {height}"
            ),
        ));
        layers.push((2, format!(r"{{\an4\pos({x},{})\c&H{color}&}}{text}", y + H)));
    }
    // The encoder counts control cells separately from visible characters.
    // Signal overflow even when all of the visible glyphs fit on screen.
    if row.cells > 40 || row.characters as usize > available || row.row == 23 {
        layers.push((
            3,
            format!(
                r"{{\pos({},{y})\c&H0000FF&\p1}}m 0 0 l 14 0 14 {height} 0 {height}",
                W * 40 - 14
            ),
        ));
    }
    layers
}

pub(super) fn serialize(
    document: &subtitle_core::Document,
    preview: &TeletextPreview,
    duration_ms: u64,
) -> Result<Option<Vec<u8>>, String> {
    let cues = document.cues();
    if cues.len() != preview.frames.len()
        || cues
            .iter()
            .zip(&preview.frames)
            .any(|(cue, frame)| cue.id().0.to_string() != frame.cue_id)
    {
        return Err("Teletext frames do not match this document".into());
    }
    for frame in &preview.frames {
        if frame.rows.len() > 23
            || frame.rows.iter().any(|r| {
                !(1..=23).contains(&r.row)
                    || !(1..=7).contains(&r.color)
                    || r.text.chars().any(char::is_control)
            })
        {
            return Err("Invalid teletext row".into());
        }
    }
    let grid = preview.grid.then(|| (0, duration_ms, 0, grid()));
    let mut ordered: Vec<_> = cues.iter().zip(&preview.frames).collect();
    ordered.sort_by_key(|(cue, _)| cue.start().get());
    let rows = ordered.into_iter().flat_map(|(cue, frame)| {
        frame
            .rows
            .iter()
            .flat_map(line)
            .map(move |(layer, text)| (cue.start().get(), cue.end().get(), layer, text))
    });
    let packets = grid
        .into_iter()
        .chain(rows)
        .enumerate()
        .map(|(i, (start, end, layer, text))| {
            Ok((start, end, format!("{i},{layer},Default,,0,0,0,,{text}")))
        });
    ass_preview::timed_packets(&header(), "S_TEXT/ASS", duration_ms, packets)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn teletext_grid_stays_visible_during_gaps_and_overflow_is_marked_not_wrapped() {
        let parsed = subtitle_formats::srt::parse(
            "1\n00:00:01,001 --> 00:00:02,999\nX\n\n2\n00:00:03,000 --> 00:00:05,000\nY\n",
        )
        .unwrap();
        let mut preview = sample();
        preview.grid = true;
        let row = &mut preview.frames[0].rows[0];
        row.cells = 41;
        row.text = r"{\an8}\N".into();
        row.characters = 8;
        let track = serialize(&parsed.document, &preview, 5000)
            .unwrap()
            .unwrap();
        let data = String::from_utf8_lossy(&track);
        assert_eq!(data.matches("m ").count(), 41 + 24 + 2);
        assert!(data.contains(r"\c&H0000FF&"));
        assert!(!data.contains(r"{\an8}") && !data.contains(r"\N"));
        assert!(track.windows(4).any(|w| w == [0x9b, 0x82, 0x13, 0x88]));
        preview.frames[0].rows[0].row = 0;
        assert!(serialize(&parsed.document, &preview, 5000).is_err());
    }

    fn sample() -> TeletextPreview {
        serde_json::from_value(serde_json::json!({
            "generation":3,"revision":5,"grid":false,"frames":[
                {"cueId":"1","rows":[{"row":22,"column":4,"text":"Été","color":3,"characters":3,"cells":7}]},
                {"cueId":"2","rows":[]}
            ]
        })).unwrap()
    }

    #[test]
    fn teletext_projects_engine_rows_at_accepted_milliseconds_without_original_text() {
        let parsed = subtitle_formats::srt::parse("1\n00:00:01,001 --> 00:00:02,999\nReplacement\n\n2\n00:00:03,000 --> 00:00:05,000\nHidden\n").unwrap();
        let mut preview = sample();
        let track = serialize(&parsed.document, &preview, 5000)
            .unwrap()
            .unwrap();
        let data = String::from_utf8_lossy(&track);
        assert!(data.contains(r"\pos(184,945)"));
        assert!(data.contains(r"\c&H000000&"));
        assert!(data.contains(r"l 138 0 138 90 0 90"));
        assert!(data.contains(r"\pos(184,990)\c&H00FFFF&}Été"));
        assert!(!data.contains("Replacement") && !data.contains("Hidden"));
        assert!(!data.contains("Grid"));
        // Matroska Timestamp = 1001 ms; BlockDuration = 1998 ms.
        for bytes in [[0xe7, 0x82, 0x03, 0xe9], [0x9b, 0x82, 0x07, 0xce]] {
            assert_eq!(track.windows(4).filter(|v| *v == bytes).count(), 2);
        }
        preview.frames.reverse();
        assert!(serialize(&parsed.document, &preview, 5000).is_err());
    }
}
