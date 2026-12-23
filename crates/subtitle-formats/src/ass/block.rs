//! Typed access to a contiguous slice of imported Dialogue and Comment events.
//! Work with a freshly parsed source, including the active Format at each row.
use super::{Result, Source, Variant, values};
use std::collections::BTreeMap;

pub struct BlockEvent {
    pub comment: bool,
    fields: BTreeMap<String, String>,
}

fn key(name: &str) -> String {
    if name.eq_ignore_ascii_case("Actor") {
        "name".into()
    } else {
        name.to_ascii_lowercase()
    }
}

impl BlockEvent {
    pub fn get(&self, name: &str) -> &str {
        self.fields.get(&key(name)).map_or("", String::as_str)
    }
    pub fn set(&mut self, name: &str, value: String) -> Result<()> {
        if value.contains(['\n', '\r', '\0'])
            || (!name.eq_ignore_ascii_case("Text") && value.contains(','))
        {
            return Err("Invalid event field".into());
        }
        self.fields.insert(key(name), value);
        Ok(())
    }
}

impl Source {
    /// One-based, inclusive event indices. Opaque Comment records outside
    /// the requested interval do not prevent importing unrelated rows.
    pub fn block_events(&self, first: usize, last: usize) -> Result<Vec<BlockEvent>> {
        if self.variant() != Variant::Ass || first == 0 || last < first || last - first >= 1000 {
            return Err("Select between 1 and 1000 ASS events".into());
        }
        let mut rows = Vec::new();
        let mut columns = &[][..];
        let mut number = 0;
        for line in &self.0.lines[self.0.events_start..self.0.events_end] {
            if let Some(format) = &line.format {
                columns = format;
                continue;
            }
            let Some((kind, body)) = line.raw.trim_end_matches(['\r', '\n']).split_once(':') else {
                continue;
            };
            let comment = kind.trim().eq_ignore_ascii_case("Comment");
            if !comment && line.event.is_none() {
                continue;
            }
            number += 1;
            if number < first {
                continue;
            }
            if columns.is_empty() || columns.len() > 64 {
                return Err("Unsupported event columns".into());
            }
            let parts = values(body, columns, true)?;
            let fields: BTreeMap<_, _> = columns.iter().map(|n| key(n)).zip(parts).collect();
            if fields.len() != columns.len() {
                return Err("Ambiguous Name and Actor fields".into());
            }
            rows.push(BlockEvent { comment, fields });
            if number == last {
                return Ok(rows);
            }
        }
        Err(format!(
            "Source contains {number} Dialogue and Comment events"
        ))
    }
}

/// Append after the last original event, before trailing private or attachment
/// sections. Reuse the final destination schema and refuse any field loss.
pub fn append_events(mut text: String, events: &[BlockEvent]) -> Result<String> {
    let parsed = super::parse(&text)?;
    let source = &parsed.source.0;
    let columns: Vec<_> = source.format.iter().map(|n| key(n)).collect();
    let names: std::collections::HashSet<_> = columns.iter().collect();
    if source.variant != Variant::Ass || columns.len() > 64 || names.len() != columns.len() {
        return Err("Ambiguous or unsupported destination event columns".into());
    }
    let at = source.lines[..source.events_end]
        .iter()
        .map(|l| l.raw.len())
        .sum::<usize>()
        + usize::from(source.has_bom) * 3;
    let mut extra = String::new();
    if !text[..at].ends_with('\n') {
        extra.push_str(source.newline)
    }
    for event in events {
        for (name, value) in &event.fields {
            if !names.contains(name)
                && !value.trim().is_empty()
                && !(name == "layer" && value == "0")
            {
                return Err(format!("Destination Format lacks event field {name}"));
            }
        }
        extra.push_str(if event.comment {
            "Comment:"
        } else {
            "Dialogue:"
        });
        for (i, column) in columns.iter().enumerate() {
            if i > 0 {
                extra.push(',')
            }
            let default = match column.as_str() {
                "marginl" | "marginr" | "marginv" | "layer" => "0",
                _ => "",
            };
            extra.push_str(event.fields.get(column).map_or(default, String::as_str));
        }
        extra.push_str(source.newline);
    }
    text.insert_str(at, &extra);
    Ok(text)
}
