//! An on-demand view for the inspector and export. The source remains borrowed,
//! never reconstructed from visible text. Offsets in this module are UTF-8 bytes.
use crate::subtitle_markup::{MarkupWarning, Projection, html, override_commands};
use std::ops::Range;
use subtitle_formats::Format;
use unicode_segmentation::UnicodeSegmentation;

pub struct Reading<'a> {
    source: &'a str,
    pub(super) projection: Projection,
}

/// Local overrides at a visible boundary. Unset values inherit from the
/// indicated style (the cue style until a named reset).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Overrides<'a> {
    pub style: Option<&'a str>,
    pub font: Option<&'a str>,
    pub size: Option<&'a str>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub primary_color: Option<&'a str>,
    pub primary_alpha: Option<&'a str>,
}

impl<'a> Overrides<'a> {
    pub(super) fn apply(&mut self, command: &'a str) {
        let value = |s: &'a str| (!s.is_empty()).then_some(s);
        if let Some((&name, rest)) = command.as_bytes().split_first()
            && matches!(name, b'b' | b'i' | b'u')
            && rest.first().is_none_or(|b| !b.is_ascii_alphabetic())
        {
            let enabled = command[1..].trim().parse::<i32>().ok().map(|n| n != 0);
            match name {
                b'b' => self.bold = enabled,
                b'i' => self.italic = enabled,
                _ => self.underline = enabled,
            }
        } else if let Some(style) = command.strip_prefix('r') {
            *self = Self {
                style: value(style),
                ..Self::default()
            };
        } else if let Some(font) = command.strip_prefix("fn") {
            self.font = value(font);
        } else if let Some(size) = command.strip_prefix("fs")
            && !size.starts_with(['c', 'p'])
        {
            self.size = value(size);
        } else if let Some(color) = command
            .strip_prefix("1c")
            .or_else(|| command.strip_prefix('c'))
            && !color.starts_with("lip")
        {
            self.primary_color = value(color);
        } else if let Some(alpha) = command
            .strip_prefix("1a")
            .or_else(|| command.strip_prefix("alpha"))
        {
            self.primary_alpha = value(alpha);
        }
    }
}

impl<'a> Reading<'a> {
    pub fn new(source: &'a str, format: Format) -> Option<Self> {
        (source.len() <= super::MAX_CUE_BYTES).then(|| Self {
            source,
            projection: Projection::readable(source, format),
        })
    }

    pub fn visible(&self) -> &str {
        &self.projection.visible
    }

    pub fn warning(&self) -> Option<MarkupWarning> {
        self.projection.ambiguous
    }

    pub fn has_drawing(&self) -> bool {
        self.projection.drawing
    }

    pub fn timed(&self) -> bool {
        self.projection.timed
    }

    /// The envelope may contain protected tags. Use editable_range for edits.
    pub fn source_range(&self, visible: Range<usize>) -> Option<Range<usize>> {
        if visible.is_empty() || !whole_graphemes(self.visible(), &visible) {
            return None;
        }
        Some(self.projection.source_range(visible))
    }

    pub fn editable_range(&self, visible: Range<usize>) -> Option<Range<usize>> {
        let range = self.source_range(visible)?;
        (self.warning().is_none()
            && !self.timed()
            && self.projection.safe_range(self.source, range.clone()))
        .then_some(range)
    }

    /// Return the effective local settings before and after the selected
    /// characters, excluding tags immediately following the selection.
    pub fn boundaries(&self, visible: Range<usize>) -> Option<(Overrides<'a>, Overrides<'a>)> {
        let range = self.source_range(visible)?;
        if self.warning().is_some() || self.timed() || self.projection.format == Format::WebVtt {
            return None;
        }
        let mut state = Overrides::default();
        let mut left = None;
        let mut depth = [0usize; 3];
        for token in &self.projection.protected {
            if token.start >= range.end {
                break;
            }
            if token.start >= range.start {
                left.get_or_insert(state);
            }
            let raw = &self.source[token.clone()];
            if self.projection.format == Format::Srt
                && let Some((_, name, close)) = html(raw)
            {
                let (index, field) = match name {
                    'b' => (0, &mut state.bold),
                    'i' => (1, &mut state.italic),
                    _ => (2, &mut state.underline),
                };
                if close {
                    depth[index] = depth[index].checked_sub(1)?;
                } else {
                    depth[index] += 1;
                }
                *field = Some(depth[index] != 0);
            }
            for command in override_commands(raw) {
                state.apply(command);
            }
        }
        Some((left.unwrap_or(state), state))
    }
}

fn whole_graphemes(text: &str, range: &Range<usize>) -> bool {
    if range.end > text.len() || range.start > range.end {
        return false;
    }
    let mut found = false;
    for (offset, _) in text.grapheme_indices(true) {
        found |= offset == range.start;
        if offset >= range.end {
            return found && offset == range.end;
        }
    }
    found && range.end == text.len()
}

/// Use the visible string so an intervening override cannot split a combining
/// sequence. The caller has already checked source and protected boundaries.
pub(super) fn selects_whole_graphemes(p: &Projection, source: Range<usize>) -> bool {
    let boundary = |at| p.units.partition_point(|unit| unit.source.end <= at);
    let first = boundary(source.start);
    let last = boundary(source.end);
    first < last
        && whole_graphemes(
            &p.visible,
            &(p.units[first].visible.start..p.units[last - 1].visible.end),
        )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::{Format as Emphasis, format_selection};

    #[test]
    fn read_through_graphics_and_lyrics_without_promoting_them_to_editable_text() {
        let source = r"{\p1}m 0 0 l 20 20{\p0}Go{\k10}ing\N{\kf40}home";
        let view = Reading::new(source, Format::Ass).unwrap();
        assert_eq!(view.visible(), "Going\nhome");
        assert!(view.timed());
        assert_eq!(view.warning(), None);
        assert_eq!(&source[view.source_range(0..5).unwrap()], r"Go{\k10}ing");
        assert!(view.editable_range(0..2).is_none());
        let reset = Reading::new(r"{\p1}m 1 1{\rTitle}word", Format::Ass).unwrap();
        assert_eq!(reset.visible(), "word");
        assert_eq!(reset.boundaries(0..4).unwrap().0.style, Some("Title"));
        assert!(
            Reading::new(r"{\p?}text", Format::Ass)
                .unwrap()
                .warning()
                .is_some()
        );
    }

    #[test]
    fn mixed_tags_keep_their_source_and_local_style_on_both_sides() {
        let source = r"{\fnOld\1c&HFF00AA&\1a&H30&}<i>West</i>{\rSign\fs24} Gate";
        let view = Reading::new(source, Format::Srt).unwrap();
        assert_eq!(view.visible(), "West Gate");
        assert_eq!(&source[view.editable_range(0..4).unwrap()], "West");
        assert_eq!(view.editable_range(0..9), None);
        let (left, right) = view.boundaries(0..9).unwrap();
        assert_eq!(left.italic, Some(true));
        assert_eq!(right.italic, None);
        assert_eq!(left.font, Some("Old"));
        assert_eq!(left.primary_color, Some("&HFF00AA&"));
        assert_eq!(left.primary_alpha, Some("&H30&"));
        assert_eq!(right.style, Some("Sign"));
        assert_eq!(right.font, None);
        assert_eq!(right.size, Some("24"));
    }

    #[test]
    fn paths_and_escaped_braces_do_not_opt_into_ass() {
        let plain = r"C:\New \{\an8} title";
        assert_eq!(Reading::new(plain, Format::Srt).unwrap().visible(), plain);
        let rich = Reading::new(r"{\an8}Café\N\{x\}\hA", Format::Srt).unwrap();
        assert_eq!(rich.visible(), "Café\n{x}\u{a0}A");
        assert!(rich.editable_range(5..6).is_none());
        assert!(
            Reading::new(r"{\unknown}x", Format::Ass)
                .unwrap()
                .editable_range(0..1)
                .is_none()
        );
    }

    #[test]
    fn local_emphasis_survives_nested_html_and_is_reset_by_ass() {
        let view = Reading::new(
            r"<i>one<i>two</i>three</i>{\b1\u1}four{\r}five",
            Format::Srt,
        )
        .unwrap();
        let (start, end) = view.boundaries(6..15).unwrap();
        assert_eq!(start.italic, Some(true));
        assert_eq!(end.italic, Some(false));
        assert_eq!((end.bold, end.underline), (Some(true), Some(true)));
        assert_eq!(view.boundaries(15..19).unwrap().0, Overrides::default());
    }

    #[test]
    fn edits_do_not_split_graphemes_across_hidden_tags() {
        for s in ["a\u{301}", "a<i>\u{301}</i>", "👩‍💻"] {
            let view = Reading::new(s, Format::Srt).unwrap();
            let first = s.chars().next().unwrap();
            assert!(view.source_range(0..first.len_utf8()).is_none());
            assert!(format_selection(s, 0, first.len_utf16() as u32, Emphasis::Bold).is_err());
            assert_eq!(view.source_range(0..0), None);
            assert_eq!(view.source_range(0..usize::MAX), None);
        }
        let text = "a\u{301}👩‍💻";
        assert!(format_selection(text, 0, 2, Emphasis::Bold).is_ok());
        assert!(format_selection(text, 2, 7, Emphasis::Italic).is_ok());
    }
}
