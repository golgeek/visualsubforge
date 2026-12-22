//! Release projections are independent of Save and tag-preserving Export As.
//! Retain source IDs until serialization so review can compare the same cue.
use super::{
    ConversionFormat, ConversionOptions, ConversionPrecision, ConversionReport, ConversionSeverity,
    script,
};
use crate::{
    Result, placement,
    subtitle_markup::{MAX_CUE_BYTES, Projection, html, override_commands},
    text::reading::Overrides,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use subtitle_core::{Cue, CueMetadata, Document};
use subtitle_formats::{Format, Source, srt};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SrtFlavor {
    Extended,
    Basic,
    Plain,
}

pub struct SrtProjection {
    pub document: Document,
    pub report: ConversionReport,
    pub output: Option<String>,
}

#[derive(Default, Clone, Copy)]
struct Style {
    emphasis: [bool; 3],
    alignment: Option<u8>,
}
type Styles<'a> = HashMap<&'a str, Option<Style>>;
fn styles(source: &Source) -> Styles<'_> {
    let mut result = HashMap::new();
    if let Some(script) = source.ass() {
        for style in script.styles() {
            let field = |key: &str| {
                style
                    .fields
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(key))
                    .map(|(_, v)| v.trim())
            };
            let emphasis = ["Bold", "Italic", "Underline"].map(|k| {
                field(k)
                    .and_then(|v| v.parse::<i32>().ok())
                    .is_some_and(|n| n != 0)
            });
            let alignment = field("Alignment")
                .and_then(|v| v.parse().ok())
                .and_then(|n| placement::modern(n, source.format() == Format::Ssa));
            result
                .entry(style.name.as_str())
                .and_modify(|slot| *slot = None)
                .or_insert(Some(Style {
                    emphasis,
                    alignment,
                }));
        }
    }
    result
}
fn loss(report: &mut ConversionReport, cue: &Cue, code: &str, message: &str) {
    report.issue(
        code,
        ConversionSeverity::Loss,
        message,
        1,
        Some(cue),
        cue.text(),
    );
}

const OPEN: [&str; 3] = ["<b>", "<i>", "<u>"];
const CLOSE: [&str; 3] = ["</b>", "</i>", "</u>"];
// Close from the first changed depth, then re-open the remaining emphasis.
// This keeps partially overlapping overrides valid HTML.
fn transition(out: &mut String, active: &mut [bool; 3], next: [bool; 3]) {
    if let Some(first) = (0..3).find(|&i| active[i] != next[i]) {
        for i in (first..3).rev() {
            if active[i] {
                out.push_str(CLOSE[i])
            }
        }
        for i in first..3 {
            if next[i] {
                out.push_str(OPEN[i])
            }
        }
        *active = next;
    }
}

fn emphasis(state: Overrides<'_>, base: Style) -> [bool; 3] {
    let [b, i, u] = base.emphasis;
    [
        state.bold.unwrap_or(b),
        state.italic.unwrap_or(i),
        state.underline.unwrap_or(u),
    ]
}

fn extra_html(raw: &str) -> bool {
    let tag = raw.trim_matches(['<', '>']).trim().to_ascii_lowercase();
    matches!(
        tag.as_str(),
        "font" | "/font" | "s" | "/s" | "strike" | "/strike"
    ) || tag.starts_with("font ")
}

fn render(
    cue: &Cue,
    source: &Source,
    canvas: ([u32; 2], bool),
    styles: &Styles<'_>,
    flavor: SrtFlavor,
    report: &mut ConversionReport,
) -> Result<String> {
    let input = cue.text();
    let format = source.format();
    let projection = Projection::readable(input, format);
    let initial = cue.metadata().and_then(CueMetadata::style_name);
    let mut missing = false;
    let mut resolve = |name: Option<&str>| {
        if format == Format::Srt {
            return Style::default();
        }
        let found = name.and_then(|n| styles.get(n)).copied().flatten();
        missing |= found.is_none();
        found.unwrap_or_default()
    };
    let original = resolve(initial);
    let mut base = original;
    let mut result = String::new();
    if projection.ambiguous.is_some() {
        loss(
            report,
            cue,
            "ambiguous_text",
            "Review unrecognized or incomplete markup and literal text.",
        );
    }
    if projection.drawing {
        loss(report, cue, "drawing_removed", "Vector paths are omitted.");
    }
    if projection.timed {
        loss(
            report,
            cue,
            "timed_removed",
            "Motion, transforms and karaoke timing are omitted. Lyrics remain.",
        );
    }
    if flavor == SrtFlavor::Extended {
        match placement::extract(input, format) {
            Ok((_, explicit, point)) => {
                let anchor = explicit.or(original.alignment.filter(|&n| n != 2 || point.is_some()));
                if point.is_some() || anchor.is_some() {
                    // Extended SRT carries no PlayRes. Use the same fixed reference
                    // as Place and the preview, including on non-4:3 scripts.
                    let ([width, height], estimated) = canvas;
                    let mapped = if format == Format::Srt {
                        point
                    } else {
                        point.map(|[x, y]| {
                            let scale = |value: f64, from: u32, to: u32| {
                                (value * f64::from(to) * 1000. / f64::from(from)).round() / 1000.
                            };
                            let [w, h] = placement::SRT_CANVAS;
                            [scale(x, width, w), scale(y, height, h)]
                        })
                    };
                    if estimated && point.is_some() {
                        report.issue(
                            "estimated_canvas",
                            ConversionSeverity::Notice,
                            "Estimated script resolution. Check the mapped SRT coordinates.",
                            1,
                            Some(cue),
                            &format!("{width} × {height}"),
                        );
                    }
                    result = placement::prefix(Format::Srt, anchor, mapped)?;
                    report.issue(
                        "extended_position",
                        ConversionSeverity::Notice,
                        "Coordinates and alignment depend on the player and its reference canvas.",
                        1,
                        Some(cue),
                        &result,
                    );
                }
            }
            Err(_) if projection.layout || projection.ambiguous.is_some() => {
                loss(
                    report,
                    cue,
                    "placement_conflict",
                    "Animated, repeated or malformed positioning is omitted.",
                );
            }
            Err(_) => {}
        }
    } else if projection.layout || original.alignment.is_some_and(|a| a != 2) {
        loss(
            report,
            cue,
            "placement_removed",
            "Alignment, position and layout commands are omitted.",
        );
    }
    let mut visible = false;
    let mut flags = [false; 3];
    let mut local = Overrides::default();
    let mut nest = [0usize; 3];
    let mut skip = 0;
    let mut effects = false;
    // SRT uses blank lines as cue separators. Defer a break until the
    // next nonempty line so leading, repeated and final gaps cannot split a cue.
    let mut lines = projection.visible.split('\n');
    let mut blank = lines.next().is_none_or(|line| line.trim().is_empty());
    let mut removed = blank;
    let mut pending_break = false;
    let mut tokens = projection.protected.iter().peekable();
    for unit in &projection.units {
        while let Some(range) = tokens.next_if(|r| r.start <= unit.source.start) {
            let raw = &input[range.clone()];
            if format == Format::Srt
                && let Some((_, key, close)) = html(raw)
            {
                // Unbalanced source tags also have visible source units.
                // Consume each tag exactly once while rebuilding the nesting.
                skip = range.end;
                let index = match key {
                    'b' => 0,
                    'i' => 1,
                    _ => 2,
                };
                if close {
                    nest[index] = nest[index].saturating_sub(1)
                } else {
                    nest[index] += 1
                }
                let value = Some(nest[index] > 0);
                match key {
                    'b' => local.bold = value,
                    'i' => local.italic = value,
                    _ => local.underline = value,
                }
            } else if format == Format::Srt && raw.starts_with('<') && extra_html(raw) {
                skip = range.end;
                effects = true;
            } else if raw.starts_with('{') && raw.ends_with('}') {
                let mut seen = false;
                for command in override_commands(raw) {
                    seen = true;
                    let command = command.trim();
                    // Nested commands belong to the transform, never to the
                    // subsequent static text. Discard the rest conservatively.
                    if command.starts_with("t(") || command.starts_with("t (") {
                        effects = true;
                        break;
                    }
                    local.apply(command);
                    if command.starts_with('r') {
                        base = resolve(local.style.or(initial));
                    } else if !matches!(
                        command.as_bytes(),
                        [b'b' | b'i' | b'u', b'0'..=b'9' | b'-', ..]
                    ) && !command.starts_with("an")
                        && !command.starts_with("pos(")
                    {
                        effects = true;
                    }
                }
                effects |= !seen;
            }
        }
        if unit.source.start < skip {
            continue;
        }
        let value = &projection.visible[unit.visible.clone()];
        if value == "\n" {
            if !blank && flavor != SrtFlavor::Plain {
                transition(&mut result, &mut flags, emphasis(local, base));
            }
            pending_break = visible;
            blank = lines.next().is_none_or(|line| line.trim().is_empty());
            removed |= blank;
            continue;
        }
        if blank {
            continue;
        }
        if pending_break {
            result.push('\n');
            pending_break = false;
        }
        visible |= !value.trim().is_empty();
        if flavor != SrtFlavor::Plain {
            transition(&mut result, &mut flags, emphasis(local, base));
        }
        result.push_str(value);
    }
    transition(&mut result, &mut flags, [false; 3]);
    if removed && visible {
        loss(
            report,
            cue,
            "blank_lines_removed",
            "Blank lines cannot be retained inside a SubRip cue.",
        );
    }
    if missing {
        loss(
            report,
            cue,
            "missing_style",
            "An unresolved style or reset uses basic defaults.",
        )
    }
    if effects {
        loss(
            report,
            cue,
            "inline_removed",
            "Unsupported inline styling or effect commands are omitted.",
        )
    }
    if !visible {
        return Ok(String::new());
    }
    Ok(result)
}

pub fn project(
    document: &Document,
    source: &Source,
    flavor: SrtFlavor,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<SrtProjection> {
    checkpoint()?;
    crate::subtitle_file::validate_document(document, source)?;
    let mut report = ConversionReport {
        source: source.format().try_into()?,
        options: ConversionOptions {
            target: ConversionFormat::Srt,
            precision: ConversionPrecision::Exact,
        },
        cues: 0,
        output_bytes: None,
        issues: Vec::new(),
    };
    if source.ass().is_some() {
        script::header(
            document,
            source,
            ConversionFormat::Srt,
            &mut report,
            &mut checkpoint,
        )?;
    }
    let styles = styles(source);
    let canvas = placement::canvas(source);
    let mut cues = Vec::with_capacity(document.cues().len());
    let mut budget = 0;
    for cue in document.cues() {
        checkpoint()?;
        if cue.text().len() > MAX_CUE_BYTES {
            report.issue(
                "cue_limit",
                ConversionSeverity::Blocked,
                "A cue exceeds the 64 KiB release limit.",
                1,
                Some(cue),
                cue.text(),
            );
            continue;
        }
        script::discard_metadata(cue, &mut report);
        if flavor != SrtFlavor::Extended
            && let Source::Srt(srt) = source
            && srt.rectangle(cue.id()).is_some()
        {
            loss(
                &mut report,
                cue,
                "srt_rectangle",
                "Timestamp coordinates are omitted.",
            );
        }
        let text = render(cue, source, canvas, &styles, flavor, &mut report)?;
        if text.is_empty() {
            loss(
                &mut report,
                cue,
                "empty_omitted",
                "Cues without readable text are omitted.",
            );
            continue;
        }
        if let Err(error) = srt::validate_text(&text) {
            report.issue(
                "srt_text",
                ConversionSeverity::Blocked,
                "This text cannot be represented as one SRT cue.",
                1,
                Some(cue),
                &error.to_string(),
            );
            continue;
        }
        budget += text.len();
        crate::srt_limits::validate_size(budget)?;
        cues.push(Cue::new(cue.id(), cue.start(), cue.end(), text)?);
    }
    // A running end catches speech nested entirely inside a long sign.
    let mut ordered: Vec<_> = cues.iter().collect();
    ordered.sort_by_key(|cue| cue.start());
    let mut end = 0;
    for cue in ordered {
        if cue.start().get() < end {
            loss(
                &mut report,
                cue,
                "overlap",
                "Simultaneous cues may collide or disappear in the destination player.",
            );
        }
        end = end.max(cue.end().get());
    }
    if cues.is_empty() {
        report.issue(
            "empty_release",
            ConversionSeverity::Blocked,
            "No readable cues remain.",
            1,
            None,
            "",
        );
    }
    report.cues = cues.len() as u32;
    let document = Document::new(cues)?;
    checkpoint()?;
    let output = if report.blocked() {
        None
    } else {
        let destination = Source::Srt(match (source, flavor) {
            (Source::Srt(s), SrtFlavor::Extended) => s.renumbered(srt::LineEnding::Lf),
            _ => srt::Source::canonical(srt::LineEnding::Lf),
        });
        crate::subtitle_file::validate_document(&document, &destination)?;
        let text = destination.serialize(&document)?;
        report.output_bytes = Some(text.len() as u32);
        Some(text)
    };
    Ok(SrtProjection {
        document,
        report,
        output,
    })
}
