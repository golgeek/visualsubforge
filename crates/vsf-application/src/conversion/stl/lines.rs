//! Interpret the primary override in accepted source order, not by line index.
use super::{ConversionReport, Severity, StlPlacement, position};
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
    let index = PALETTE
        .iter()
        .position(|v| v.eq_ignore_ascii_case(bgr))
        .ok_or(Problem::Color)?;
    Ok(Some(index as u8 + 1))
}

const PALETTE: [&str; 7] = [
    "0000FF", "00FF00", "00FFFF", "FF0000", "FF00FF", "FFFF00", "FFFFFF",
];

pub(super) fn editable(rows: &[super::StlRow]) -> String {
    let mut text = String::new();
    let mut previous = 7;
    for row in rows {
        if !text.is_empty() {
            text.push('\n');
        }
        if previous != row.color {
            if row.color == 7 {
                text.push_str(r"{\1c}");
            } else {
                text.push_str(&format!(
                    r"{{\1c&H{}&}}",
                    PALETTE[usize::from(row.color - 1)]
                ));
            }
            previous = row.color;
        }
        text.push_str(&row.text);
    }
    text
}

// A literal STL tag or escape must never turn into formatting in the editor.
pub(super) fn unchanged(cue: &Cue, source: &Source, rows: &[super::StlRow]) -> bool {
    parse(cue, source).is_ok_and(
        |Parsed {
             lines,
             styled,
             inferred,
         }| {
            !styled
                && inferred.is_none()
                && lines.len() == rows.len()
                && lines.iter().zip(rows).all(|(line, row)| {
                    line.text == row.text && line.color.unwrap_or(7) == row.color
                })
        },
    )
}

/// Count the rows used by manual placement with exactly the export parser.
/// Zero means there is no usable projection; review reports the reason.
pub fn stl_line_count(cue: &Cue, source: &Source) -> u32 {
    stl_cue_layout(cue, source).0
}

/// The settings panel must start from the same grid placement as export.
pub fn stl_cue_layout(cue: &Cue, source: &Source) -> (u32, Option<StlPlacement>) {
    parse(cue, source).map_or((0, None), |parsed| {
        (parsed.lines.len() as u32, parsed.inferred)
    })
}

pub(super) fn project(
    cue: &Cue,
    source: &Source,
    report: &mut ConversionReport,
) -> Option<(Vec<Line>, Option<StlPlacement>)> {
    let text = cue.text();
    match parse(cue, source) {
        Ok(Parsed {
            lines,
            styled,
            inferred,
        }) => {
            if styled {
                report.issue(
                    "stl_style",
                    Severity::Loss,
                    "Unsupported formatting, positioning or comments were removed.",
                    1,
                    Some(cue),
                    text,
                );
            }
            return Some((lines, inferred));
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

struct Parsed {
    lines: Vec<Line>,
    styled: bool,
    inferred: Option<StlPlacement>,
}

struct State {
    positioned: bool,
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
            // Only ignore layout commands after the Place parser has validated
            // the complete cue. Other overrides still report their own loss.
            if self.positioned && (command.starts_with("pos") || command.starts_with('a')) {
                continue;
            }
            self.styled = true;
            if command.starts_with('r') {
                self.active = None;
            }
            if let Some(wrap) = command.strip_prefix('q') {
                self.split_soft =
                    crate::subtitle_markup::split_soft_override(wrap, self.default_wrap)
                        .ok_or(Problem::Markup)?;
            }
        }
        Ok(())
    }
}

fn parse(cue: &Cue, source: &Source) -> Result<Parsed, Problem> {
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
    let default_wrap = crate::subtitle_markup::split_soft_lines(source.ass());
    let position = (p.layout && matches!(source, Source::Srt(_)))
        .then(|| position::read(text))
        .flatten();
    let mut state = State {
        positioned: position.is_some(),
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
    let inferred = position
        .filter(|_| lines.len() <= 2)
        .map(|pos| pos.grid(cue, &lines));
    Ok(Parsed {
        lines,
        styled: state.styled,
        inferred,
    })
}
