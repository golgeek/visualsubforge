//! Apply a primary color to one logical line of the source draft.
use super::{Formatted, MAX_CUE_BYTES, Projection};
use crate::quality::{Error, Result};
use crate::subtitle_markup::override_commands;
use std::ops::Range;
use subtitle_formats::{Format, ass};

// Fold only primary command names in a length-preserving parsing copy. Always
// splice the original source; even unrelated tag casing and comments survive.
fn project(source: &str, format: Format) -> Result<Projection> {
    let normalized = source.replace(r"\1C", r"\1c").replace(r"\C", r"\c");
    let p = Projection::for_format(&normalized, format);
    if let Some(reason) = p.ambiguous {
        return Err(Error::Invalid(reason.description().into()));
    }
    if p.timed {
        return Err(Error::Invalid(
            "Timed overrides need manual editing.".into(),
        ));
    }
    Ok(p)
}

fn primary(value: &str) -> Result<Option<&str>> {
    if value.is_empty() {
        return Ok(None);
    }
    value
        .strip_prefix("&H")
        .or_else(|| value.strip_prefix("&h"))
        .and_then(|hex| hex.strip_suffix('&'))
        .filter(|hex| hex.len() == 6 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(Some)
        .ok_or_else(|| {
            Error::Invalid("Unrecognized primary color; edit the override manually.".into())
        })
}

/// Locate a leading local primary command to replace (if any) and the
/// restoration needed after the last visible character. An existing trailing
/// override remains authoritative, even if it sets the next line's color.
fn boundaries(
    source: &str,
    p: &Projection,
    line: &Range<usize>,
    span: &Range<usize>,
) -> Result<(Option<Range<usize>>, String)> {
    let mut leading = None;
    let mut active = None;
    let mut trailing = false;
    for token in &p.protected {
        let block = &source[token.clone()];
        let mut at = token.start + block.find('\\').unwrap_or(0);
        let mut seen = false;
        for command in override_commands(block) {
            let range = at + 1..at + 1 + command.len();
            at = range.end;
            // Uppercase aliases belong to the extended-SRT convention. In a
            // native script libass ignores them: never replace one or rely on
            // it to restore the next line's primary color.
            if p.ass_document && (command.starts_with("1C") || command.starts_with('C')) {
                continue;
            }
            let reset = command.starts_with('r');
            let value = if reset {
                None
            } else if let Some(value) = command
                .strip_prefix("1c")
                .or_else(|| command.strip_prefix("1C"))
                .or_else(|| {
                    command
                        .strip_prefix(['c', 'C'])
                        .filter(|_| !command.starts_with("clip"))
                })
            {
                if seen {
                    return Err(Error::Invalid(
                        "Conflicting primary colors in one override.".into(),
                    ));
                }
                seen = true;
                primary(value)?
            } else {
                continue;
            };
            if token.end <= span.start {
                active = value;
                if token.start >= line.start {
                    leading = (!reset).then_some(range);
                }
            } else if token.start < span.end {
                return Err(Error::Invalid(
                    "This line contains color changes or style resets; edit them manually.".into(),
                ));
            } else if token.end <= line.end {
                trailing = true;
            }
        }
    }
    let close = if trailing {
        String::new()
    } else if let Some(hex) = active {
        format!(r"{{\1c&H{}&}}", hex.to_ascii_uppercase())
    } else {
        r"{\1c}".into()
    };
    Ok((leading, close))
}

// The shared reading projection treats both ASS break escapes alike. Only
// line formatting needs to distinguish a soft break from a displayed space.
fn current_line(
    source: &str,
    p: &Projection,
    caret: usize,
    script: Option<&ass::Source>,
) -> Result<Range<usize>> {
    let default_wrap = script
        .and_then(|script| {
            script
                .script_info()
                .iter()
                .rfind(|(key, _)| key == "WrapStyle")
        })
        .is_some_and(|(_, value)| value.parse::<i32>() == Ok(2));
    let mut split_soft = default_wrap;
    let mut tokens = p.protected.iter().peekable();
    let mut line = 0..source.len();
    for unit in &p.units {
        if &p.visible[unit.visible.clone()] != "\n" {
            continue;
        }
        if &source[unit.source.clone()] == r"\n" {
            // A local \q takes effect in source order. \r resets style, not wrapping.
            while let Some(token) = tokens.next_if(|t| t.start < unit.source.start) {
                for command in override_commands(&source[token.clone()]) {
                    if let Some(value) = command.strip_prefix('q') {
                        split_soft = match value.trim() {
                            "" => default_wrap,
                            number => match number.parse::<i32>() {
                                Ok(mode @ 0..=3) => mode == 2,
                                Ok(_) => default_wrap,
                                Err(_) => {
                                    return Err(Error::Invalid(
                                        "Unrecognized wrap mode; edit the override manually."
                                            .into(),
                                    ));
                                }
                            },
                        };
                    }
                }
            }
            if !split_soft {
                continue;
            }
        }
        if unit.source.end <= caret {
            line.start = unit.source.end;
        } else {
            line.end = unit.source.start;
            break;
        }
    }
    Ok(line)
}

pub(super) fn apply(
    source: &str,
    selection: Range<usize>,
    format: Format,
    script: Option<&ass::Source>,
    [r, g, b]: [u8; 3],
    extended: bool,
) -> Result<Formatted> {
    if format == Format::WebVtt || (format == Format::Srt && !extended) {
        return Err(Error::Invalid(
            "Line color requires extended SRT or ASS/SSA.".into(),
        ));
    }
    let p = project(source, format)?;
    let line = current_line(source, &p, selection.start, script)?;
    if selection.start > selection.end || selection.end > line.end {
        return Err(Error::Invalid(
            "Place the caret on one subtitle line.".into(),
        ));
    }
    let units = &p.units[p.units.partition_point(|u| u.source.start < line.start)
        ..p.units.partition_point(|u| u.source.end <= line.end)];
    let (Some(first), Some(last)) = (units.first(), units.last()) else {
        return Err(Error::Invalid("Choose a non-empty line.".into()));
    };
    if p.visible[first.visible.start..last.visible.end]
        .trim()
        .is_empty()
    {
        return Err(Error::Invalid("Choose a non-empty line.".into()));
    }
    let span = first.source.start..last.source.end;
    let (leading, close) = boundaries(source, &p, &line, &span)?;
    let command = format!("1c&H{b:02X}{g:02X}{r:02X}&");
    let (range, open) = match leading {
        Some(range) => (range, command),
        None => (span.start..span.start, format!(r"{{\{command}}}")),
    };
    let mut text = source.to_owned();
    text.insert_str(span.end, &close);
    text.replace_range(range.clone(), &open);
    if text.len() > MAX_CUE_BYTES {
        return Err(Error::Invalid(
            "Formatted text would exceed the 64 KiB cue limit.".into(),
        ));
    }
    // Extended SRT enables \N, \h and brace escapes for the entire cue.
    // Re-project *all* lines so even a change before/after this line fails.
    let after = project(&text, format)?;
    if p.visible != after.visible {
        return Err(Error::Invalid(
            "Color would change visible text or line breaks.".into(),
        ));
    }
    let offset = |at: usize| {
        (source[..at.clamp(span.start, span.end)]
            .encode_utf16()
            .count()
            + open.len()
            - range.len()) as u32
    };
    Ok(Formatted {
        start: offset(selection.start),
        end: offset(selection.end),
        text,
    })
}
