//! Pure text/time calculations. No IO, native media, Tauri or frontend state.
use super::Result;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "status", rename_all = "snake_case", deny_unknown_fields)]
pub enum Rate {
    Finite { value: f64 },
    Unavailable { reason: Unavailable },
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Unavailable {
    EmptyText,
    InvalidDuration,
    ReadingAllowance,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Rating {
    TooSlow,
    SlowAcceptable,
    ABitSlow,
    GoodSlow,
    Perfect,
    GoodFast,
    ABitFast,
    FastAcceptable,
    TooFast,
}

impl Rating {
    pub const ALL: [Self; 9] = [
        Self::TooSlow,
        Self::SlowAcceptable,
        Self::ABitSlow,
        Self::GoodSlow,
        Self::Perfect,
        Self::GoodFast,
        Self::ABitFast,
        Self::FastAcceptable,
        Self::TooFast,
    ];
    pub fn label(self) -> &'static str {
        match self {
            Self::TooSlow => "TOO SLOW",
            Self::SlowAcceptable => "Slow, acceptable",
            Self::ABitSlow => "A bit slow",
            Self::GoodSlow => "Good (slow side)",
            Self::Perfect => "Perfect",
            Self::GoodFast => "Good (fast side)",
            Self::ABitFast => "A bit fast",
            Self::FastAcceptable => "Fast, acceptable",
            Self::TooFast => "TOO FAST",
        }
    }
}
impl Rate {
    pub fn value(&self) -> Option<f64> {
        match self {
            Self::Finite { value } => Some(*value),
            Self::Unavailable { .. } => None,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextMetrics {
    pub count: u32,
    pub lines: Vec<u32>,
    pub empty: bool,
    pub(crate) uncertain: bool,
    pub(crate) graphic_only: bool,
}

/// WebVTT counts decoded caption text, excluding voice/language/class labels and
/// ruby annotations. Literal ASS-looking braces remain text. No source map is
/// allocated, so a large cue does not multiply memory by its character count.
pub fn text_for_format(
    source: &str,
    format: subtitle_formats::Format,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<TextMetrics> {
    if format != subtitle_formats::Format::WebVtt {
        return text(source, checkpoint);
    }
    if source.len() > super::MAX_TEXT_BYTES {
        return Err(super::Error::Limit("Quality text exceeds 16 MiB".into()));
    }
    use crate::subtitle_markup::webvtt::{Event, walk};
    let mut result = TextMetrics {
        count: 0,
        lines: vec![0],
        empty: true,
        uncertain: false,
        graphic_only: false,
    };
    let mut checked = 0;
    let mut cr = false;
    walk(source, |event| {
        let at = match &event {
            Event::Visible(_, range) | Event::Protected(range) => range.start,
        };
        if at >= checked {
            checkpoint()?;
            checked = at.saturating_add(4096);
        }
        if let Event::Visible(c, _) = event {
            if c == '\r' || c == '\n' {
                if c != '\n' || !cr {
                    result.count += 2;
                    result.lines.push(0);
                }
            } else {
                let units = c.len_utf16() as u32;
                result.count += units;
                *result.lines.last_mut().expect("initial line") += units;
                result.empty &= c.is_whitespace();
            }
            cr = c == '\r';
        }
        Ok(())
    })?;
    checkpoint()?;
    Ok(result)
}

/// Independently implemented from the pinned host behavior described in the
/// contract. A retained newline counts as CRLF for speed and zero within a line.
/// Cancellation is checked at least every 4096 input bytes, including inside tags.
pub fn text(text: &str, mut checkpoint: impl FnMut() -> Result<()>) -> Result<TextMetrics> {
    if text.len() > super::MAX_TEXT_BYTES {
        return Err(super::Error::Limit("Quality text exceeds 16 MiB".into()));
    }
    let bytes = text.as_bytes();
    let mut stripped = String::with_capacity(text.len());
    let mut at = 0;
    let mut checked = 0;
    while at < bytes.len() {
        if at >= checked {
            checkpoint()?;
            checked = at.saturating_add(4096);
        }
        let closer = if bytes[at] == b'<' {
            Some(b'>')
        } else if bytes[at..].starts_with(b"{\\") && text[at..].encode_utf16().take(4).count() == 4
        {
            Some(b'}')
        } else {
            None
        };
        if let Some(closer) = closer {
            let mut end = at + 1;
            while end < bytes.len() && bytes[end] != closer {
                if end >= checked {
                    checkpoint()?;
                    checked = end.saturating_add(4096);
                }
                end += 1;
            }
            if end < bytes.len() {
                at = end + 1;
                continue;
            }
            // The legacy host preserves the entire tail after an unmatched opener.
            stripped.push_str(&text[at..]);
            break;
        }
        // Walk UTF-8 boundaries; ASCII tag delimiters cannot split a code point.
        let c = text[at..].chars().next().expect("at is inside UTF-8 input");
        stripped.push(c);
        at += c.len_utf8();
    }
    count_units(&stripped, checkpoint)
}

/// Count the projected text directly. Running the historical stripper here
/// would consume literal angle brackets and escaped source a second time.
pub(crate) fn for_algorithm(
    source: &str,
    format: subtitle_formats::Format,
    algorithm: super::profile::TextAlgorithm,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<TextMetrics> {
    use super::profile::TextAlgorithm;
    if algorithm == TextAlgorithm::VssUtf16V1 || format == subtitle_formats::Format::WebVtt {
        return text_for_format(source, format, checkpoint);
    }
    if source.len() > super::MAX_TEXT_BYTES {
        return Err(super::Error::Limit("Quality text exceeds 16 MiB".into()));
    }
    checkpoint()?;
    // Most speech has no markup. Avoid allocating a source map for it.
    if !source.contains(['<', '{', '\\']) {
        return count_units(source, checkpoint);
    }
    let Some(view) = crate::text::reading::Reading::new(source, format) else {
        return Ok(TextMetrics {
            count: 0,
            lines: vec![0],
            empty: true,
            uncertain: true,
            graphic_only: false,
        });
    };
    let mut result = count_units(view.visible(), checkpoint)?;
    result.uncertain = view.warning().is_some();
    result.graphic_only = result.empty && view.has_drawing();
    Ok(result)
}

fn count_units(stripped: &str, mut checkpoint: impl FnMut() -> Result<()>) -> Result<TextMetrics> {
    let mut count = 0u32;
    let mut lines = vec![0u32];
    let mut empty = true;
    let mut chars = stripped.char_indices().peekable();
    let mut checked = 0;
    while let Some((at, c)) = chars.next() {
        if at >= checked {
            checkpoint()?;
            checked = at.saturating_add(4096);
        }
        if c == '\r' || c == '\n' {
            if c == '\r' && chars.peek().is_some_and(|(_, next)| *next == '\n') {
                chars.next();
            }
            count += 2;
            lines.push(0);
        } else {
            let units = c.len_utf16() as u32;
            count += units;
            *lines.last_mut().expect("one initial line") += units;
            empty &= c.is_whitespace();
        }
    }
    Ok(TextMetrics {
        count,
        lines,
        empty,
        uncertain: false,
        graphic_only: false,
    })
}

pub fn rates(count: u32, duration_ms: u64, empty: bool) -> (Rate, Rate, Option<Rating>) {
    if empty {
        return (
            Rate::Unavailable {
                reason: Unavailable::EmptyText,
            },
            Rate::Unavailable {
                reason: Unavailable::EmptyText,
            },
            None,
        );
    }
    if duration_ms == 0 {
        return (
            Rate::Unavailable {
                reason: Unavailable::InvalidDuration,
            },
            Rate::Unavailable {
                reason: Unavailable::InvalidDuration,
            },
            None,
        );
    }
    let numerator = u64::from(count) * 1000;
    let cps = Rate::Finite {
        value: numerator as f64 / duration_ms as f64,
    };
    if duration_ms <= 500 {
        return (
            cps,
            Rate::Unavailable {
                reason: Unavailable::ReadingAllowance,
            },
            None,
        );
    }
    let denominator = duration_ms - 500;
    let rating = [
        (5, Rating::TooSlow),
        (10, Rating::SlowAcceptable),
        (13, Rating::ABitSlow),
        (15, Rating::GoodSlow),
        (23, Rating::Perfect),
        (27, Rating::GoodFast),
        (31, Rating::ABitFast),
        (35, Rating::FastAcceptable),
    ]
    .into_iter()
    .find(|(limit, _)| u128::from(numerator) < (*limit as u128) * u128::from(denominator))
    .map_or(Rating::TooFast, |(_, r)| r);
    (
        cps,
        Rate::Finite {
            value: numerator as f64 / denominator as f64,
        },
        Some(rating),
    )
}

/// ceil(N*1000/34.95 + 500), using exact integer arithmetic (34.95 = 699/20).
pub fn reading_duration(count: u32) -> u64 {
    (u64::from(count) * 20_000).div_ceil(699) + 500
}

/// Prior chronological cue data after any accepted proposal-local timing changes.
#[derive(Clone, Copy)]
pub(super) struct ReadingPrior {
    pub start: u64,
    pub end: u64,
    pub count: u32,
}

/// Reading start before clamping to the current end. The unclamped floor lets
/// endpoint repairs find a finite reading interval even when the old end is too
/// early. The checker clamps it to the actual end when reporting unavailable rates.
pub(super) fn reading_floor(
    basis: super::profile::SpeedBasis,
    start: u64,
    prior: Option<ReadingPrior>,
) -> u64 {
    if basis == super::profile::SpeedBasis::VssOverlapV1
        && let Some(prior) = prior
        && prior.end > start
    {
        (prior.start + reading_duration(prior.count))
            .min(prior.end)
            .max(start)
    } else {
        start
    }
}

#[cfg(test)]
mod visible_tests {
    use super::*;
    use crate::quality::{Error, profile::TextAlgorithm};
    use subtitle_formats::Format;

    fn visible(s: &str, format: Format) -> TextMetrics {
        for_algorithm(s, format, TextAlgorithm::VisibleUtf16V1, || Ok(())).unwrap()
    }

    #[test]
    fn drawing_ends_and_markup_is_interpreted_once_in_the_source_dialect() {
        let text = visible(r"{\p1}m 2 0 l 3 4{\p0}{comment}é😀\N{\k5}猫", Format::Ass);
        assert_eq!((text.count, text.lines), (6, vec![3, 1]));
        assert!(!text.uncertain && !text.graphic_only);
        assert_eq!(visible(r"<i>abc</i>", Format::Ass).count, 10);
        assert_eq!(visible(r"<i>abc</i>", Format::Srt).count, 3);
        let font = visible(
            r#"<FONT face="A B" color='red' size=12><i>Hi</i></FONT>"#,
            Format::Srt,
        );
        assert_eq!(font.count, 2);
        assert!(!font.uncertain);
        assert!(visible("<font color='red'>Hi", Format::Srt).uncertain);
        assert!(visible("<font extra=1>Hi</font>", Format::Srt).uncertain);
        assert_eq!(visible(r"C:\New", Format::Srt).lines, [6]);
        assert_eq!(visible(r"{\an8}a\Nb", Format::Srt).lines, [1, 1]);
        assert_eq!(visible(r"{\an8}a\Nb", Format::WebVtt).lines, [10]);
        assert!(visible(r"{\p1}m 0 0", Format::Ass).graphic_only);
        assert!(!visible("{comment}", Format::Ass).graphic_only);
        assert!(visible(r"{\unsupported}Text", Format::Ass).uncertain);
        assert!(visible(r"{\p?", Format::Ass).uncertain);
    }

    #[test]
    fn over_limit_markup_is_uncertain_and_cancellation_propagates() {
        assert!(visible(&r"{\b1}".repeat(15000), Format::Ass).uncertain);
        assert_eq!(
            for_algorithm(
                r"{\p1}m 0 0",
                Format::Ass,
                TextAlgorithm::VisibleUtf16V1,
                || Err(Error::Cancelled)
            ),
            Err(Error::Cancelled)
        );
    }
}
