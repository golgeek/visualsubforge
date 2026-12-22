//! Some demuxers assume the standard event order even with a Format line.
//! Convert only event records in the separate release. Keep all other bytes.
use super::{Result, fields, lookup, section_header, values};

const STANDARD: [&str; 10] = [
    "Layer", "Start", "End", "Style", "Name", "MarginL", "MarginR", "MarginV", "Effect", "Text",
];

pub struct ReleaseEvents {
    pub text: String,
    pub reordered: bool,
    pub omitted: Vec<String>,
}

/// Input is a serialized ASS v4+ document. Never apply this to Save or SSA.
pub fn release_events(input: &str) -> Result<ReleaseEvents> {
    let mut out = ReleaseEvents {
        text: String::with_capacity(input.len()),
        reordered: false,
        omitted: Vec::new(),
    };
    let mut section = String::new();
    let mut columns = Vec::new();
    let mut reorder = false;
    for raw in input.split_inclusive('\n') {
        let line = raw.trim_end_matches(['\r', '\n']);
        let ending = &raw[line.len()..];
        let trimmed = line.trim_start_matches('\u{feff}').trim();
        if section_header(
            trimmed,
            matches!(section.as_str(), "[fonts]" | "[graphics]"),
        ) {
            section = trimmed.to_ascii_lowercase();
        }
        if section != "[events]" {
            out.text.push_str(raw);
            continue;
        }
        let Some((kind, body)) = line.split_once(':') else {
            out.text.push_str(raw);
            continue;
        };
        let name = kind.trim();
        if name.eq_ignore_ascii_case("Format") {
            columns = fields(body, true, true)?;
            reorder = !columns.iter().map(String::as_str).eq(STANDARD);
            if reorder {
                out.reordered = true;
                for field in &columns {
                    if !STANDARD.iter().any(|k| k.eq_ignore_ascii_case(field))
                        && !(field.eq_ignore_ascii_case("Actor")
                            && !columns.iter().any(|k| k.eq_ignore_ascii_case("Name")))
                    {
                        out.omitted.push(field.clone());
                    }
                }
                out.text.push_str("Format: ");
                out.text.push_str(&STANDARD.join(", "));
                out.text.push_str(ending);
                continue;
            }
        }
        if reorder
            && (name.eq_ignore_ascii_case("Dialogue") || name.eq_ignore_ascii_case("Comment"))
        {
            let Ok(parts) = values(body, &columns, true) else {
                // Opaque comments are retained as-is.
                if name.eq_ignore_ascii_case("Comment") {
                    out.text.push_str(raw);
                    continue;
                }
                return Err("Cannot normalize the event columns".into());
            };
            let get = |key| lookup(&columns, &parts, key);
            out.text.push_str(if name.eq_ignore_ascii_case("Comment") {
                "Comment: "
            } else {
                "Dialogue: "
            });
            for (index, key) in STANDARD.iter().enumerate() {
                if index > 0 {
                    out.text.push(',')
                }
                let value = match *key {
                    "Name" => get("Name").or_else(|| get("Actor")).unwrap_or(""),
                    "MarginL" | "MarginR" | "MarginV" | "Layer" => {
                        get(key).filter(|s| !s.trim().is_empty()).unwrap_or("0")
                    }
                    _ => get(key).unwrap_or(""),
                };
                out.text.push_str(if *key == "Text" {
                    value
                } else {
                    value.trim_start()
                });
            }
            out.text.push_str(ending);
        } else {
            out.text.push_str(raw)
        }
    }
    Ok(out)
}
