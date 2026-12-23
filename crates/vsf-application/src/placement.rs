//! One static position per cue. The UI always uses modern alignment numbers.
//! Conversion to the original dialect happens only at the source boundary.
use crate::{
    Result,
    subtitle_markup::{MAX_CUE_BYTES, Projection},
};
use serde::{Deserialize, Serialize};
use subtitle_core::{Cue, CueMetadata, Edit};
use subtitle_formats::{Format, Source};

const LEGACY: [u8; 9] = [1, 2, 3, 9, 10, 11, 5, 6, 7];
const CONFLICT: &str = "Conflicting, animated or malformed placement. Review the source.";

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Placement {
    pub anchor: Option<u8>,
    pub point: Option<[f64; 2]>,
    pub margins: [Option<u32>; 3],
    pub layer: Option<i32>,
    pub extended: bool,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PlacementView {
    pub placement: Placement,
    pub canvas: [u32; 2],
    pub assumed: bool,
    pub inherited: u8,
    pub rectangle: Option<String>,
    pub label: String,
}

pub fn modern(value: u8, legacy: bool) -> Option<u8> {
    if legacy {
        LEGACY.iter().position(|&n| n == value).map(|n| n as u8 + 1)
    } else {
        (1..=9).contains(&value).then_some(value)
    }
}

fn anchor(part: &str, legacy: bool) -> Result<u8> {
    part.trim()
        .parse::<u8>()
        .ok()
        .and_then(|n| modern(n, legacy))
        .ok_or_else(|| CONFLICT.into())
}

fn coord(value: &str) -> Result<f64> {
    value
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite() && n.abs() <= 1_000_000.)
        .ok_or_else(|| CONFLICT.into())
}

pub const SRT_CANVAS: [u32; 2] = [384, 288];

pub fn canvas(source: &Source) -> ([u32; 2], bool) {
    if source.format() == Format::Srt {
        return (SRT_CANVAS, false);
    }
    let read = |name: &str| {
        source
            .ass()?
            .script_info()
            .iter()
            .find(|f| f.0.eq_ignore_ascii_case(name))?
            .1
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|n| (1..=100_000).contains(n))
    };
    match (read("PlayResX"), read("PlayResY")) {
        (Some(w), Some(h)) => ([w, h], false),
        (Some(w), None) => ([w, if w == 1280 { 1024 } else { (w * 3 / 4).max(1) }], true),
        (None, Some(h)) => ([if h == 1024 { 1280 } else { h * 4 / 3 }, h], true),
        _ => ([384, 288], true),
    }
}

/// Remove only layout commands, retaining comments and the exact spelling of
/// adjacent overrides. A second position is ambiguous even if it is identical.
pub fn extract(text: &str, format: Format) -> Result<(String, Option<u8>, Option<[f64; 2]>)> {
    if text.len() > MAX_CUE_BYTES || format == Format::WebVtt {
        return Err(CONFLICT.into());
    }
    let projection = Projection::readable(text, format);
    let mut alignment = None;
    let mut point = None;
    let mut clean = String::with_capacity(text.len());
    let mut cursor = 0;
    for range in projection.protected {
        let token = &text[range.clone()];
        let Some(body) = token.strip_prefix('{').and_then(|s| s.strip_suffix('}')) else {
            continue;
        };
        if body.contains('{') {
            return Err(CONFLICT.into());
        }
        let mut parts = body.split('\\');
        let mut retained = parts.next().unwrap_or_default().to_owned();
        let mut changed = false;
        for raw in parts {
            let part = raw.trim();
            if part.starts_with("move") || part.starts_with("t(") || part.starts_with("t (") {
                return Err(CONFLICT.into());
            }
            if let Some(value) = part.strip_prefix("pos") {
                let (x, y) = value
                    .trim()
                    .strip_prefix('(')
                    .and_then(|s| s.strip_suffix(')'))
                    .and_then(|s| s.split_once(','))
                    .ok_or(CONFLICT)?;
                if point.replace([coord(x)?, coord(y)?]).is_some() {
                    return Err(CONFLICT.into());
                }
            } else if let Some(value) = part.strip_prefix("an") {
                if alignment.replace(anchor(value, false)?).is_some() {
                    return Err(CONFLICT.into());
                }
            } else if let Some(value) = part.strip_prefix('a')
                && !value.starts_with("lpha")
            {
                if alignment.replace(anchor(value, true)?).is_some() {
                    return Err(CONFLICT.into());
                }
            } else {
                retained.push('\\');
                retained.push_str(raw);
                continue;
            }
            changed = true;
        }
        if changed {
            clean.push_str(&text[cursor..range.start]);
            if !retained.is_empty() {
                clean.push('{');
                clean.push_str(&retained);
                clean.push('}')
            }
            cursor = range.end;
        }
    }
    if matches!(
        projection.ambiguous,
        Some(crate::subtitle_markup::MarkupWarning::IncompleteAss)
    ) {
        return Err(CONFLICT.into());
    }
    clean.push_str(&text[cursor..]);
    Ok((clean, alignment, point))
}

pub fn prefix(format: Format, anchor: Option<u8>, point: Option<[f64; 2]>) -> Result<String> {
    let mut result = String::new();
    if let Some(a) = anchor {
        let n = modern(a, false).ok_or(CONFLICT)?;
        if format == Format::Ssa {
            result.push_str(&format!("{{\\a{}}}", LEGACY[n as usize - 1]));
        } else {
            result.push_str(&format!("{{\\an{n}}}"))
        }
    }
    if let Some([x, y]) = point {
        if ![x, y]
            .into_iter()
            .all(|n| n.is_finite() && n.abs() <= 1_000_000.)
        {
            return Err(CONFLICT.into());
        }
        result.push_str(&format!("{{\\pos({x},{y})}}"));
    }
    Ok(result)
}

const MARGINS: [&str; 3] = ["MarginL", "MarginR", "MarginV"];
pub fn inspect(source: &Source, cue: &Cue) -> Result<PlacementView> {
    let format = source.format();
    let (_, alignment, point) = extract(cue.text(), format)?;
    let fields = cue.metadata();
    let get = |name: &str| fields?.get(name).map(str::trim);
    let mut margins = [None; 3];
    for (i, key) in MARGINS.iter().enumerate() {
        margins[i] = get(key)
            .map(|s| s.parse::<u32>().map_err(|_| CONFLICT))
            .transpose()?;
    }
    let layer = if format == Format::Ass {
        get("Layer")
            .map(|s| s.parse::<i32>().map_err(|_| CONFLICT))
            .transpose()?
    } else {
        None
    };
    let inherited = source
        .ass()
        .and_then(|ass| {
            ass.styles()
                .iter()
                .find(|s| Some(s.name.as_str()) == fields.and_then(CueMetadata::style_name))
        })
        .and_then(|style| {
            style
                .fields
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("Alignment"))
        })
        .and_then(|(_, v)| anchor(v, format == Format::Ssa).ok())
        .unwrap_or(2);
    let (canvas, assumed) = canvas(source);
    let rectangle = if let Source::Srt(srt) = source {
        srt.rectangle(cue.id()).map(|r| r.suffix().into())
    } else {
        None
    };
    let label = Projection::readable(cue.text(), format)
        .visible
        .chars()
        .take(240)
        .collect();
    Ok(PlacementView {
        placement: Placement {
            anchor: alignment,
            point,
            margins,
            layer,
            extended: false,
        },
        inherited,
        canvas,
        assumed,
        rectangle,
        label,
    })
}

pub fn edit(source: &Source, cue: &Cue, next: Placement) -> Result<Edit> {
    let view = inspect(source, cue)?;
    let format = source.format();
    let old = view.placement;
    if view.rectangle.is_some() || (format == Format::Srt && !next.extended) {
        return Err("Review the SRT position before placing this cue.".into());
    }
    let text = if old.anchor == next.anchor && old.point == next.point {
        cue.text().to_owned()
    } else {
        let mut result = prefix(format, next.anchor, next.point)?;
        result.push_str(&extract(cue.text(), format)?.0);
        if result.len() > MAX_CUE_BYTES
            || Projection::readable(&result, format).visible
                != Projection::readable(cue.text(), format).visible
        {
            return Err("Placement would change how text escapes are read.".into());
        }
        result
    };
    let mut metadata = cue.metadata().cloned();
    if old.margins != next.margins || old.layer != next.layer {
        let mut fields = metadata.as_ref().ok_or(CONFLICT)?.fields().to_vec();
        let mut replace = |name: &str, value: String| -> Result<()> {
            let (_, raw) = fields
                .iter_mut()
                .find(|(k, _)| k.eq_ignore_ascii_case(name))
                .ok_or(CONFLICT)?;
            let start = raw.len() - raw.trim_start().len();
            raw.replace_range(start..raw.trim_end().len(), &value);
            Ok(())
        };
        for (i, name) in MARGINS.iter().enumerate() {
            if old.margins[i] != next.margins[i] {
                replace(
                    name,
                    next.margins[i]
                        .filter(|n| *n <= 99999)
                        .ok_or(CONFLICT)?
                        .to_string(),
                )?;
            }
        }
        if old.layer != next.layer {
            if old.layer.is_none() {
                return Err(CONFLICT.into());
            }
            replace("Layer", next.layer.ok_or(CONFLICT)?.to_string())?;
        }
        metadata = Some(CueMetadata::new(fields)?);
    }
    Ok(Edit::Event {
        id: cue.id(),
        text,
        metadata,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use subtitle_core::Editor;
    const STATION: &str = include_str!("../../../tests/fixtures/subtitles/station.ass");
    #[test]
    fn nine_anchors_in_both_dialects() {
        for (i, legacy) in [1, 2, 3, 9, 10, 11, 5, 6, 7].into_iter().enumerate() {
            let modern = i as u8 + 1;
            for (format, tag) in [
                (Format::Ssa, format!("{{\\a{legacy}}}")),
                (Format::Ass, format!("{{\\an{modern}}}")),
            ] {
                assert_eq!(prefix(format, Some(modern), None).unwrap(), tag);
                assert_eq!(
                    extract(&tag, Format::Srt).unwrap(),
                    (String::new(), Some(modern), None)
                );
            }
        }
        let current = r"{\an3\pos(360,270)\i1}West{\i0} Gate";
        let (body, a, p) = extract(current, Format::Srt).unwrap();
        assert_eq!(
            prefix(Format::Srt, a, p).unwrap() + &body,
            r"{\an3}{\pos(360,270)}{\i1}West{\i0} Gate"
        );
    }
    #[test]
    fn placement_is_one_event_edit_including_margins_and_layer() {
        let parsed = subtitle_formats::parse(STATION, None).unwrap();
        let cue = &parsed.document.cues()[0];
        let view = inspect(&parsed.source, cue).unwrap();
        assert_eq!(view.canvas, [640, 360]);
        assert!(!view.assumed);
        assert_eq!(view.inherited, 8);
        let mut next = view.placement;
        next.anchor = Some(3);
        next.point = Some([600., 337.5]);
        next.margins[2] = Some(14);
        next.layer = Some(4);
        let change = edit(&parsed.source, cue, next).unwrap();
        let mut editor = Editor::with_properties(parsed.document, parsed.source);
        editor
            .apply_edit_with_properties(0, change, crate::subtitle_file::validate_document)
            .unwrap();
        let output = editor.properties().serialize(editor.document()).unwrap();
        assert_eq!(
            output,
            STATION.replace(
                r"2,,0,0,0,,retain,{\an8\pos(320,40)}",
                r"4,,0,0,14,,retain,{\an3}{\pos(600,337.5)}"
            )
        );
        let reopened = subtitle_formats::parse(&output, None).unwrap();
        assert_eq!(
            inspect(&reopened.source, &reopened.document.cues()[0])
                .unwrap()
                .placement,
            next
        );
        editor.undo(1).unwrap();
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            STATION
        );
    }
    #[test]
    fn srt_requires_opt_in_and_does_not_change_literal_escapes() {
        for (body, allowed) in [
            ("West Gate", true),
            (r"C:\News", false),
            ("<i>West</i>\nGate", true),
            (r"{\a3}West", true),
        ] {
            let input = format!("1\n00:00:00,000 --> 00:00:01,000\n{body}\n\n");
            let parsed = subtitle_formats::parse(&input, None).unwrap();
            let cue = &parsed.document.cues()[0];
            let mut next = inspect(&parsed.source, cue).unwrap().placement;
            next.anchor = Some(3);
            next.point = Some([360., 270.]);
            assert!(edit(&parsed.source, cue, next).is_err());
            next.extended = true;
            let changed = edit(&parsed.source, cue, next);
            assert_eq!(changed.is_ok(), allowed, "{body}");
            if let Ok(Edit::Event { text, .. }) = changed {
                assert_eq!(
                    text,
                    format!(
                        "{{\\an3}}{{\\pos(360,270)}}{}",
                        body.trim_start_matches(r"{\a3}")
                    )
                );
            }
            assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), input);
        }
    }
    #[test]
    fn moving_malformed_and_duplicate_coordinates_are_not_guessed() {
        for text in [
            r"{\move(1,2,3,4)}A",
            r"{\pos(3,4)}{\pos(1,2)}B",
            r"{\an1\a1}C",
            r"{\an10}E",
            r"{\pos(NaN,1)}F",
            r"{\an2",
            r"{\t(\an1)}G",
        ] {
            assert!(extract(text, Format::Ass).is_err(), "{text}")
        }
        assert_eq!(
            extract(r"{note\an3\alpha&H80&\vendor}A", Format::Ass)
                .unwrap()
                .0,
            r"{note\alpha&H80&\vendor}A"
        );
    }
}
