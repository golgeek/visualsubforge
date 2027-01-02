//! Observe the structural parser's displayed glyphs, not raw padding or control cells.
use super::{COLOURS, Inspector, Row};
use unicode_normalization::char::compose;

// CCT 00 non-spacing modifiers from Tech 3264-E, Appendix 2. Only called for
// combinations already accepted by the structural checker.
fn accented(mark: u8, base: u8) -> Option<char> {
    let combining = match mark {
        0xc1 => '\u{300}',
        0xc2 => '\u{301}',
        0xc3 => '\u{302}',
        0xc4 => '\u{303}',
        0xc5 => '\u{304}',
        0xc6 => '\u{306}',
        0xc7 => '\u{307}',
        0xc8 => '\u{308}',
        0xca => '\u{30a}',
        0xcb => '\u{327}',
        0xcd => '\u{30b}',
        0xce => '\u{328}',
        0xcf => '\u{30c}',
        _ => return None,
    };
    compose(char::from(base), combining)
}

pub(super) fn validate_accents(allowed: &str) -> Result<(), String> {
    use std::collections::BTreeSet;
    let mut supported = BTreeSet::new();
    for mark in 0xc1..=0xcf {
        for base in b'A'..=b'z' {
            if super::super::text::accent(mark, base)
                && let Some(c) = accented(mark, base)
            {
                supported.insert(c);
            }
        }
    }
    if allowed.chars().all(|c| supported.remove(&c)) {
        Ok(())
    } else {
        Err("Expected unique, precomposed CCT 00 accented letters in allowed_accents".into())
    }
}

impl Inspector<'_> {
    pub(in super::super) fn glyph(&mut self, at: usize, bytes: &[u8], colour: u8, double: bool) {
        let rules = self.rules;
        let index = usize::from(colour);
        if !self.row.colours[index] {
            self.row.colours[index] = true;
            self.delivery.colour_lines[index] += 1;
            let name = COLOURS[index];
            if let Some(allowed) = &rules.allowed_colours
                && !allowed.iter().any(|s| s == name)
            {
                self.error(
                    at,
                    "TF",
                    "colour",
                    format_args!("{name} text is outside the selected palette"),
                );
            }
        }
        if rules.require_double_height && !double && !self.row.height_error {
            self.row.height_error = true;
            self.error(at, "TF", "height", "Expected double-height text");
        }
        match bytes[0] {
            mark @ 0xc1..=0xcf => {
                if let Some(allowed) = &rules.allowed_accents {
                    match accented(mark, bytes[1]) {
                        Some(c) if allowed.contains(c) => (),
                        Some(c) => self.error(
                            at,
                            "TF",
                            "accent",
                            format_args!("{c} is outside the allowed accented letters"),
                        ),
                        None => self.error(at, "TF", "accent", "Unlisted accent combination"),
                    }
                }
            }
            b'<' if rules.reject_markup && !self.row.markup && tag(&bytes[1..]) => {
                self.row.markup = true;
                self.error(
                    at,
                    "TF",
                    "markup",
                    "Possible literal subtitle formatting tag",
                );
            }
            0xa9 | 0xb9 | 0xaa | 0xba if rules.warn_typographic_quotes && !self.row.quote => {
                self.row.quote = true;
                self.warning(
                    at,
                    "TF",
                    "typographic_quote",
                    "Review typographic quotation mark on target decoder",
                );
            }
            _ => (),
        }
    }

    pub(in super::super) fn end_line(&mut self, at: usize, characters: usize) {
        if let Some(limit) = self.rules.max_characters
            && characters > limit
        {
            self.error(
                at,
                "TF",
                "line_length",
                format_args!("{characters} displayed characters exceed {limit}"),
            );
        }
        if let Some(limit) = self.rules.max_lines
            && self.cue.lines == limit
        {
            self.error(
                at,
                "TF",
                "line_count",
                format_args!("More than {limit} lines of text"),
            );
        }
        self.cue.characters += characters;
        self.cue.lines += 1;
        self.delivery.max_text_lines = self.delivery.max_text_lines.max(self.cue.lines);
        self.row = Row::default();
    }
}

// Deliberately limited to common subtitle tags, not arbitrary angle brackets.
fn tag(after_lt: &[u8]) -> bool {
    let name = after_lt.strip_prefix(b"/").unwrap_or(after_lt);
    // A closing angle bracket outside this box (or in the next one) is unrelated.
    let Some(end) = name
        .iter()
        .take_while(|&&b| !matches!(b, 0x0a | 0x0b))
        .position(|&b| b == b'>')
    else {
        return false;
    };
    let word = name[..end]
        .split(|b| b.is_ascii_whitespace() || *b == b'/')
        .next()
        .unwrap_or_default();
    [b"i".as_slice(), b"b", b"u", b"s", b"font", b"br", b"span"]
        .iter()
        .any(|tag| word.eq_ignore_ascii_case(tag))
}
