//! Interpret the primary override in accepted source order, not by line index.
use super::{ConversionReport, Severity};
use crate::subtitle_markup::{Projection, override_commands};
use subtitle_core::Cue;
use subtitle_formats::Source;

#[derive(Default)]
pub(super) struct Line {
    pub text: String,
    pub color: Option<u8>,
}

enum Problem {
    Color,
    Markup,
}

fn primary(value: &str) -> Result<Option<u8>, Problem> {
    if value.is_empty() {
        return Ok(None);
    }
    let bgr = value
        .strip_prefix("&H")
        .or_else(|| value.strip_prefix("&h"))
        .and_then(|hex| hex.strip_suffix('&'))
        .filter(|hex| hex.len() == 6 && hex.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or(Problem::Color)?;
    let code = match bgr.to_ascii_uppercase().as_str() {
        "0000FF" => 1,
        "00FF00" => 2,
        "00FFFF" => 3,
        "FF0000" => 4,
        "FF00FF" => 5,
        "FFFF00" => 6,
        "FFFFFF" => 7,
        _ => return Err(Problem::Color),
    };
    Ok(Some(code))
}

/// Count the rows used by manual placement with exactly the export parser.
/// Zero means there is no usable projection; review reports the reason.
pub fn stl_line_count(cue: &Cue, source: &Source) -> u32 {
    parse(cue, source).map_or(0, |(lines, _)| {
        u32::try_from(lines.len()).unwrap_or(u32::MAX)
    })
}

pub(super) fn project(
    cue: &Cue,
    source: &Source,
    report: &mut ConversionReport,
) -> Option<Vec<Line>> {
    let text = cue.text();
    match parse(cue, source) {
        Ok((lines, styled)) => {
            if styled {
                report.issue("stl_style", Severity::Loss, "Formatting, positioning or comments were removed. Only explicit line colors are retained.",1,Some(cue),text);
            }
            return Some(lines);
        }
        Err(Problem::Color) => report.issue(
            "stl_color",
            Severity::Blocked,
            "Use one supported teletext foreground color per line.",
            1,
            Some(cue),
            text,
        ),
        Err(Problem::Markup) => report.issue(
            "stl_markup",
            Severity::Blocked,
            "Resolve ambiguous markup, effects, drawings or hidden text before STL export.",
            1,
            Some(cue),
            text,
        ),
    }
    None
}

struct State {
    active: Option<u8>,
    default_wrap: bool,
    split_soft: bool,
    styled: bool,
}

impl State {
    fn token(&mut self, token: &str, native: bool) -> Result<(), Problem> {
        if token.starts_with('\\') {
            return Ok(());
        }
        if !token.starts_with(r"{\") {
            self.styled = true;
        }
        let mut primary_seen = false;
        for command in override_commands(token) {
            if native && (command.starts_with("1C") || command.starts_with('C')) {
                // Uppercase aliases are not primary colors in native ASS/SSA.
                self.styled = true;
                continue;
            }
            if command.starts_with("clip")
                || command.starts_with("iclip")
                || command.starts_with("alpha")
                || command.starts_with("1a")
            {
                return Err(Problem::Markup);
            }
            if let Some(value) = command
                .strip_prefix("1c")
                .or_else(|| command.strip_prefix("1C"))
                .or_else(|| command.strip_prefix(['c', 'C']))
            {
                if primary_seen {
                    return Err(Problem::Color);
                }
                primary_seen = true;
                self.active = primary(value)?;
                continue;
            }
            self.styled = true;
            if command.starts_with('r') {
                self.active = None;
            }
            if let Some(wrap) = command.strip_prefix('q') {
                self.split_soft = match wrap.trim() {
                    "" => self.default_wrap,
                    "2" => true,
                    "0" | "1" | "3" => false,
                    _ => return Err(Problem::Markup),
                };
            }
        }
        Ok(())
    }
}

fn parse(cue: &Cue, source: &Source) -> Result<(Vec<Line>, bool), Problem> {
    let text = cue.text();
    // Fold only for classification. Use original ranges for literal case, color
    // commands and escape semantics (an escaped NBSP also takes two UTF-8 bytes).
    let normalized = text.replace(r"\1C", r"\1c").replace(r"\C", r"\c");
    let p = Projection::for_format(&normalized, source.format());
    if p.ambiguous.is_some()
        || p.timed
        || p.drawing
        || cue
            .metadata()
            .and_then(|m| m.get("Effect"))
            .is_some_and(|s| !s.trim().is_empty())
    {
        return Err(Problem::Markup);
    }
    let default_wrap = source
        .ass()
        .and_then(|s| {
            s.script_info()
                .iter()
                .rfind(|(k, _)| k.eq_ignore_ascii_case("WrapStyle"))
        })
        .is_some_and(|(_, v)| v.trim() == "2");
    let mut state = State {
        active: None,
        default_wrap,
        split_soft: default_wrap,
        styled: false,
    };
    let mut tokens = p.protected.iter().peekable();
    let mut line = Line::default();
    let mut lines = Vec::new();
    for unit in &p.units {
        while let Some(range) = tokens.next_if(|r| r.start < unit.source.start) {
            state.token(&text[range.clone()], p.ass_document)?;
        }
        let raw = &text[unit.source.clone()];
        let glyph = if raw == r"\n" && !state.split_soft {
            " "
        } else if raw != &normalized[unit.source.clone()] {
            raw
        } else {
            &p.visible[unit.visible.clone()]
        };
        if glyph == "\n" {
            lines.push(std::mem::take(&mut line));
            if lines.len() == 2 {
                break;
            }
        } else {
            if line.text.is_empty() {
                line.color = state.active;
            } else if line.color != state.active {
                return Err(Problem::Color);
            }
            line.text.push_str(glyph);
        }
    }
    for range in tokens {
        state.token(&text[range.clone()], p.ass_document)?;
    }
    lines.push(line);
    Ok((lines, state.styled))
}
