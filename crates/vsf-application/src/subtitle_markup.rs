//! Editable source mapping, deliberately separate from historical quality counting.
use std::ops::Range;
mod resync;
pub(crate) mod webvtt;

pub(crate) const MAX_CUE_BYTES: usize = 64 * 1024;

/// ASS soft line breaks must agree between the editor and export.
pub(crate) fn split_soft_lines(script: Option<&subtitle_formats::ass::Source>) -> bool {
    script
        .and_then(|s| {
            s.script_info()
                .iter()
                .rfind(|(key, _)| key.eq_ignore_ascii_case("WrapStyle"))
        })
        .is_some_and(|(_, value)| value.trim().parse::<i32>() == Ok(2))
}

pub(crate) fn split_soft_override(value: &str, default: bool) -> Option<bool> {
    match value.trim() {
        "" => Some(default),
        number => match number.parse::<i32>().ok()? {
            mode @ 0..=3 => Some(mode == 2),
            _ => None,
        },
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MarkupWarning {
    UnbalancedHtml,
    IncompleteAss,
    UnsupportedHtml,
    ComplexOverrides,
    UnsupportedWebVtt,
    UnbalancedWebVtt,
    NestedWebVtt,
}
impl MarkupWarning {
    pub(crate) fn description(self) -> &'static str {
        match self {
            Self::UnbalancedHtml => "Unbalanced HTML formatting needs manual review.",
            Self::IncompleteAss => "An incomplete ASS override needs manual review.",
            Self::UnsupportedHtml => "Unsupported HTML syntax needs manual review.",
            Self::ComplexOverrides => {
                "Karaoke, drawings, transforms or unknown overrides need manual review."
            }
            Self::UnsupportedWebVtt => {
                "Unsupported or malformed WebVTT markup needs manual review."
            }
            Self::UnbalancedWebVtt => "Unbalanced WebVTT markup needs manual review.",
            Self::NestedWebVtt => {
                "WebVTT nesting exceeds the 64-level text-tool limit; review manually."
            }
        }
    }
}

/// Timing changes cannot safely reinterpret cue-relative effects or unknown tags.
pub(crate) fn retiming_is_ambiguous(
    cue: &subtitle_core::Cue,
    format: subtitle_formats::Format,
) -> bool {
    check_retiming(cue, format, None)
}

/// Only for the reviewed second pass of Spirit's SRT action.
pub(crate) fn resync_retiming_is_ambiguous(cue: &subtitle_core::Cue, index: usize) -> bool {
    check_retiming(cue, subtitle_formats::Format::Srt, Some(index))
}

fn check_retiming(
    cue: &subtitle_core::Cue,
    format: subtitle_formats::Format,
    resync_index: Option<usize>,
) -> bool {
    let source = cue.text();
    if cue
        .metadata()
        .and_then(|m| m.get("Effect"))
        .is_some_and(|v| !v.trim().is_empty())
    {
        return true;
    }
    if source.len() > MAX_CUE_BYTES {
        return true;
    }
    let body = match resync_index {
        Some(index) => resync::body(source, index),
        None => source,
    };
    let projection = Projection::for_format(body, format);
    projection.timed || projection.ambiguous.is_some()
}

#[derive(Debug)]
pub(super) struct Unit {
    pub visible: Range<usize>,
    pub source: Range<usize>,
}
pub(super) struct Projection {
    pub visible: String,
    pub units: Vec<Unit>,
    pub protected: Vec<Range<usize>>,
    pub ambiguous: Option<MarkupWarning>,
    pub layout: bool,
    pub escapes: bool,
    pub timed: bool,
    pub drawing: bool,
    pub implicit_voice_end: bool,
    pub ass_document: bool,
    pub format: subtitle_formats::Format,
    unbalanced: bool,
}

#[cfg(test)]
thread_local! { pub(crate) static PROJECTED_BYTES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }

impl Projection {
    pub fn new(source: &str) -> Self {
        let mut result = Self::parse::<false>(source, true, false);
        if result.unbalanced {
            result = Self::parse::<false>(source, false, false);
            result.ambiguous = Some(MarkupWarning::UnbalancedHtml);
        }
        result
    }
    pub fn for_ass_document(source: &str) -> Self {
        Self::parse::<false>(source, false, true)
    }
    pub fn for_format(source: &str, format: subtitle_formats::Format) -> Self {
        #[cfg(test)]
        PROJECTED_BYTES.set(PROJECTED_BYTES.get() + source.len());
        match format {
            subtitle_formats::Format::Srt => Self::new(source),
            subtitle_formats::Format::Ass | subtitle_formats::Format::Ssa => {
                Self::for_ass_document(source)
            }
            subtitle_formats::Format::WebVtt => Self::for_webvtt(source),
        }
    }
    pub fn for_webvtt(source: &str) -> Self {
        let mut result = Self {
            visible: String::new(),
            units: vec![],
            protected: vec![],
            ambiguous: None,
            layout: false,
            escapes: false,
            timed: false,
            drawing: false,
            implicit_voice_end: false,
            ass_document: false,
            format: subtitle_formats::Format::WebVtt,
            unbalanced: false,
        };
        let summary = webvtt::walk(source, |event| -> Result<(), std::convert::Infallible> {
            match event {
                webvtt::Event::Visible(c, range) => result.push(c, range),
                webvtt::Event::Protected(range) => result.protected.push(range),
            }
            Ok(())
        });
        let summary = match summary {
            Ok(summary) => summary,
            Err(never) => match never {},
        };
        result.ambiguous = summary.ambiguous;
        result.layout = summary.layout;
        result.timed = summary.timed;
        result.implicit_voice_end = summary.implicit_voice_end;
        result
    }
    /// Only requested by reading tools. Do not relax protection for search,
    /// timing or automatic edits when a cue contains drawings or karaoke.
    pub fn readable(source: &str, format: subtitle_formats::Format) -> Self {
        use subtitle_formats::Format;
        let mut result = match format {
            Format::WebVtt => return Self::for_webvtt(source),
            Format::Srt => Self::parse::<true>(source, true, false),
            Format::Ass | Format::Ssa => Self::parse::<true>(source, false, true),
        };
        if result.unbalanced {
            result = Self::parse::<true>(source, false, false);
            result.ambiguous = Some(MarkupWarning::UnbalancedHtml);
        }
        result.format = format;
        result
    }

    fn parse<const READING: bool>(source: &str, hide_html: bool, ass_document: bool) -> Self {
        let mut result = Self {
            visible: String::new(),
            units: vec![],
            protected: vec![],
            ambiguous: None,
            layout: false,
            escapes: false,
            timed: false,
            drawing: false,
            implicit_voice_end: false,
            ass_document,
            format: if ass_document {
                subtitle_formats::Format::Ass
            } else {
                subtitle_formats::Format::Srt
            },
            unbalanced: false,
        };
        let mut at = 0;
        let mut styles = vec![];
        let ass = ass_document || crate::subtitle_text::has_markup(source);
        let mut no_angle_closer = false;
        let mut drawing = false;
        while at < source.len() {
            let rest = &source[at..];
            if rest.starts_with("{\\") || (ass_document && rest.starts_with('{')) {
                match crate::subtitle_text::override_end(rest) {
                    Ok(end) => {
                        let block = &rest[..=end];
                        result.inspect_override::<READING>(block, &mut drawing);
                        result.protected.push(at..at + end + 1);
                        at += end + 1;
                    }
                    Err(length) => {
                        result.ambiguous = Some(MarkupWarning::IncompleteAss);
                        for (offset, c) in rest[..length].char_indices() {
                            result.push(c, at + offset..at + offset + c.len_utf8());
                        }
                        at += length;
                    }
                }
                continue;
            }
            if READING && drawing {
                result.drawing = true;
                let next = rest.find('{').unwrap_or(rest.len()).max(1);
                result.protected.push(at..at + next);
                at += next;
                continue;
            }
            if hide_html && let Some((length, style, closing)) = html(rest) {
                if closing {
                    if styles.pop() != Some(style) {
                        result.ambiguous = Some(MarkupWarning::UnbalancedHtml);
                        result.unbalanced = true;
                    }
                } else {
                    styles.push(style);
                }
                result.protected.push(at..at + length);
                at += length;
                continue;
            }
            // Unknown HTML is visible in preview, but edits must not alter its syntax.
            if !ass_document && rest.starts_with('<') && !no_angle_closer {
                if let Some(end) = rest.find('>') {
                    if READING
                        && hide_html
                        && let Some(closing) = srt_font(&rest[1..end])
                    {
                        if closing {
                            if styles.pop() != Some('f') {
                                result.unbalanced = true;
                            }
                        } else {
                            styles.push('f');
                        }
                        result.protected.push(at..at + end + 1);
                        at += end + 1;
                        continue;
                    }
                    result.ambiguous = Some(MarkupWarning::UnsupportedHtml);
                    result.protected.push(at..at + end + 1);
                    for (offset, c) in rest[..=end].char_indices() {
                        result.push(c, at + offset..at + offset + c.len_utf8());
                    }
                    at += end + 1;
                    continue;
                } else {
                    no_angle_closer = true;
                }
            }
            let c = rest.chars().next().expect("in bounds");
            let mut length = c.len_utf8();
            let mut visible = c;
            if c == '\\'
                && let Some(next) = rest.chars().nth(1)
            {
                // Escaped braces must not become accidental override openers,
                // including in otherwise ordinary SRT text.
                if next == '{' || (ass && matches!(next, 'N' | 'n' | 'h' | '}')) {
                    length += next.len_utf8();
                    if ass {
                        visible = match next {
                            'N' | 'n' => '\n',
                            'h' => '\u{a0}',
                            _ => next,
                        };
                        result.escapes = true;
                    } else {
                        result.push(c, at..at + 1);
                        visible = next;
                    }
                    result.protected.push(at..at + length);
                }
            }
            result.push(visible, at..at + length);
            at += length;
        }
        if !styles.is_empty() {
            result.ambiguous = Some(MarkupWarning::UnbalancedHtml);
            result.unbalanced = true;
        }
        result
    }
    fn push(&mut self, c: char, source: Range<usize>) {
        let start = self.visible.len();
        self.visible.push(c);
        self.units.push(Unit {
            visible: start..self.visible.len(),
            source,
        });
    }
    fn inspect_override<const READING: bool>(&mut self, block: &str, drawing: &mut bool) {
        for command in override_commands(block) {
            let name = command
                .trim_start_matches(['1', '2', '3', '4'])
                .chars()
                .take_while(|c| c.is_ascii_alphabetic())
                .collect::<String>();
            self.timed |= matches!(
                name.as_str(),
                "t" | "k" | "K" | "kf" | "ko" | "kt" | "move" | "fad" | "fade"
            );
            if READING {
                if command.starts_with('r') {
                    *drawing = false;
                }
                if name == "p" || matches!(name.as_str(), "k" | "K" | "kf" | "ko" | "kt") {
                    let argument = command.strip_prefix(&name).unwrap_or("").trim();
                    match argument.parse::<u32>() {
                        Ok(scale) if name == "p" => *drawing = scale != 0,
                        Ok(_) => {}
                        Err(_) => self.ambiguous = Some(MarkupWarning::ComplexOverrides),
                    }
                    continue;
                }
            }
            match name.as_str() {
                "b" | "i" | "u" | "s" | "fs" | "fscx" | "fscy" | "fsp" | "c" | "a" | "alpha"
                | "bord" | "xbord" | "ybord" | "shad" | "xshad" | "yshad" | "blur" | "be" | "r" => {
                }
                // Font and named reset arguments have no delimiter after the tag name.
                _ if command.starts_with("fn") || command.starts_with('r') => {}
                "an" | "pos" | "move" | "org" | "clip" | "iclip" | "frx" | "fry" | "frz" | "fr"
                | "fax" | "fay" | "fad" | "fade" | "q" => {
                    self.layout = true;
                }
                _ => self.ambiguous = Some(MarkupWarning::ComplexOverrides),
            }
            // SSA alignment is layout, even though \1a is alpha.
            if command.starts_with('a') && name == "a" {
                self.layout = true;
            }
        }
    }
    pub fn source_range(&self, range: Range<usize>) -> Range<usize> {
        let first = self.units.partition_point(|u| u.visible.end <= range.start);
        let last = self.units.partition_point(|u| u.visible.start < range.end);
        self.units[first].source.start..self.units[last - 1].source.end
    }
    pub fn safe_range(&self, source: &str, range: Range<usize>) -> bool {
        let next = self.protected.partition_point(|p| p.end <= range.start);
        source.is_char_boundary(range.start)
            && source.is_char_boundary(range.end)
            && self
                .protected
                .get(next)
                .is_none_or(|p| p.start >= range.end)
    }
}
/// A native ASS block may start with a comment before its first command.
pub(super) fn override_commands(block: &str) -> impl Iterator<Item = &str> {
    block
        .strip_prefix('{')
        .and_then(|s| s.strip_suffix('}'))
        .into_iter()
        .flat_map(|body| body.split('\\').skip(1))
}

// Recognize conventional SubRip font attributes only in the readable view.
// Unexpected attributes and malformed quotes remain visible and uncertain.
fn srt_font(tag: &str) -> Option<bool> {
    if tag.eq_ignore_ascii_case("/font") {
        return Some(true);
    }
    let mut tail = tag.get(4..)?;
    if !tag[..4].eq_ignore_ascii_case("font") {
        return None;
    }
    while !tail.is_empty() {
        let attr = tail.trim_start();
        if attr.is_empty() {
            break;
        }
        if attr.len() == tail.len() {
            return None;
        }
        let (key, value) = attr.split_once('=')?;
        if !["color", "face", "size"]
            .iter()
            .any(|k| key.trim_end().eq_ignore_ascii_case(k))
        {
            return None;
        }
        let value = value.trim_start();
        tail = match value.chars().next()? {
            q @ ('\'' | '"') => value[1..].split_once(q)?.1,
            _ => &value[value.find(char::is_whitespace).unwrap_or(value.len())..],
        };
    }
    Some(false)
}

pub(super) fn html(rest: &str) -> Option<(usize, char, bool)> {
    let bytes = rest.as_bytes();
    if bytes.first() != Some(&b'<') {
        return None;
    }
    let closing = bytes.get(1) == Some(&b'/');
    let at = if closing { 2 } else { 1 };
    let style = bytes.get(at)?.to_ascii_lowercase();
    (b"biu".contains(&style) && bytes.get(at + 1) == Some(&b'>')).then_some((
        at + 2,
        char::from(style),
        closing,
    ))
}
