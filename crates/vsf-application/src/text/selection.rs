//! Single-property edits on visible ASS/SSA text. We splice commands into
//! the original string and never regenerate markup from the reading view.
use super::{
    Formatted, MAX_CUE_BYTES,
    reading::{Overrides, Reading},
};
use crate::subtitle_markup::override_commands;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use subtitle_formats::{Format, ass::Style};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Property {
    Font,
    Size,
    Fill,
    Opacity,
}

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SelectionView {
    pub visible: String,
    pub start: u32,
    pub end: u32,
    pub source_start: u32,
    pub source_end: u32,
    pub font: Option<String>,
    pub size: Option<String>,
    pub fill: Option<String>,
    pub opacity: Option<String>,
    pub result: Option<Formatted>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SelectionProblem {
    Range,
    Protected,
    UndefinedStyle,
    InvalidValue,
    Limit,
}

use SelectionProblem::*;
type Result<T> = std::result::Result<T, SelectionProblem>;

pub struct Selection<'a> {
    pub text: &'a str,
    pub start: u32,
    pub end: u32,
    pub visible: bool,
    pub change: Option<(Property, Option<&'a str>)>,
}

fn offset(s: &str, target: u32) -> Result<usize> {
    let mut units = 0;
    for (i, c) in s.char_indices() {
        if units == target {
            return Ok(i);
        }
        units += c.len_utf16() as u32;
    }
    (units == target).then_some(s.len()).ok_or(Range)
}

fn length(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

fn color(value: &str) -> Result<u32> {
    let s = value.trim();
    if let Some(hex) = s.strip_prefix("&H").or_else(|| s.strip_prefix("&h")) {
        let hex = hex.strip_suffix('&').unwrap_or(hex);
        if hex.len() <= 8 && hex.bytes().all(|c| c.is_ascii_hexdigit()) {
            return u32::from_str_radix(hex, 16).map_err(|_| InvalidValue);
        }
    }
    let n = s.parse::<i64>().map_err(|_| InvalidValue)?;
    if (i32::MIN as i64..=u32::MAX as i64).contains(&n) {
        Ok(n as u32)
    } else {
        Err(InvalidValue)
    }
}

fn rgb(n: u32) -> String {
    format!("#{:06X}", n.swap_bytes() >> 8)
}

#[derive(Debug, Clone)]
struct Values {
    font: String,
    size: String,
    fill: String,
    opacity: String,
}

impl Values {
    fn resolve(style: &Style, state: Overrides<'_>, ssa: bool) -> Result<Self> {
        let field = |key: &str| {
            style
                .fields
                .iter()
                .find(|f| f.0.eq_ignore_ascii_case(key))
                .map(|f| f.1.trim())
                .ok_or(UndefinedStyle)
        };
        let primary = color(field("PrimaryColour")?)?;
        let alpha = if ssa {
            0
        } else if let Some(alpha) = state.primary_alpha {
            u8::try_from(color(alpha)?).map_err(|_| InvalidValue)?
        } else {
            (primary >> 24) as u8
        };
        let values = Self {
            font: state.font.unwrap_or(field("Fontname")?).to_owned(),
            size: state.size.unwrap_or(field("Fontsize")?).to_owned(),
            fill: rgb(state
                .primary_color
                .map(color)
                .transpose()?
                .unwrap_or(primary)),
            opacity: (255 - alpha).to_string(),
        };
        command(Property::Font, &values.font, ssa)?;
        command(Property::Size, &values.size, ssa)?;
        Ok(values)
    }
    fn get(&self, property: Property) -> &str {
        match property {
            Property::Font => &self.font,
            Property::Size => &self.size,
            Property::Fill => &self.fill,
            Property::Opacity => &self.opacity,
        }
    }
}

fn command(property: Property, value: &str, ssa: bool) -> Result<String> {
    let tag = match property {
        Property::Font
            if !value.is_empty()
                && value.trim() == value
                && value.len() <= 256
                && !value.contains(['{', '}', '\\', ','])
                && !value.chars().any(char::is_control) =>
        {
            format!("fn{value}")
        }
        Property::Size
            if value.bytes().all(|c| c == b'.' || c.is_ascii_digit())
                && value.parse::<f64>().is_ok_and(|n| n > 0.0 && n <= 1000.0) =>
        {
            format!("fs{value}")
        }
        Property::Fill
            if value.len() == 7
                && value.starts_with('#')
                && value[1..].bytes().all(|c| c.is_ascii_hexdigit()) =>
        {
            let n = u32::from_str_radix(&value[1..], 16).map_err(|_| InvalidValue)?;
            format!(
                "{}&H{:06X}&",
                if ssa { "c" } else { "1c" },
                n.swap_bytes() >> 8
            )
        }
        Property::Opacity if !ssa => format!(
            "1a&H{:02X}&",
            255 - value.parse::<u8>().map_err(|_| InvalidValue)?
        ),
        _ => return Err(InvalidValue),
    };
    Ok(format!("{{\\{tag}}}"))
}

pub fn inspect(
    request: Selection<'_>,
    format: Format,
    assigned: &str,
    styles: &[Style],
) -> Result<SelectionView> {
    let source = request.text;
    if !matches!(format, Format::Ass | Format::Ssa) || source.contains(['\r', '\0']) {
        return Err(Protected);
    }
    let ssa = format == Format::Ssa;
    let reading = Reading::new(source, format).ok_or(Limit)?;
    if reading.warning().is_some() || reading.timed() || reading.has_drawing() {
        return Err(Protected);
    }
    let p = &reading.projection;
    let input = if request.visible {
        reading.visible()
    } else {
        source
    };
    let selected = offset(input, request.start)?..offset(input, request.end)?;
    if selected.is_empty() {
        return Err(Range);
    }
    let visible = if !request.visible && selected == (0..source.len()) && request.change.is_none() {
        0..reading.visible().len()
    } else if request.visible {
        selected
    } else {
        let first = p.units.partition_point(|u| u.source.end <= selected.start);
        let last = p.units.partition_point(|u| u.source.start < selected.end);
        if first >= last
            || p.units[first].source.start != selected.start
            || p.units[last - 1].source.end != selected.end
        {
            return Err(Range);
        }
        p.units[first].visible.start..p.units[last - 1].visible.end
    };
    let range = reading.source_range(visible.clone()).ok_or(Range)?;
    let mut index = BTreeMap::new();
    for style in styles {
        index
            .entry(style.name.as_str())
            .and_modify(|s| *s = None)
            .or_insert(Some(style));
    }
    let mut state = Overrides::default();
    let mut view = SelectionView {
        visible: reading.visible().to_owned(),
        start: length(&reading.visible()[..visible.start]),
        end: length(&reading.visible()[..visible.end]),
        source_start: length(&source[..range.start]),
        source_end: length(&source[..range.end]),
        font: None,
        size: None,
        fill: None,
        opacity: None,
        result: None,
    };
    let mut tokens = p.protected.iter().peekable();
    let mut output = String::new();
    let mut copied = 0;
    let mut inserted = 0;
    let mut restore = String::new();
    let mut first = true;

    // Visit text runs once. Reassert only the edited property following an
    // intervening command that changes it. All existing tags stay in place.
    for unit in p
        .units
        .iter()
        .skip_while(|u| u.source.start < range.start)
        .take_while(|u| u.source.end <= range.end)
    {
        let mut changed = false;
        let mut affected = false;
        while tokens.peek().is_some_and(|t| t.end <= unit.source.start) {
            let token = tokens.next().ok_or(Range)?;
            for part in override_commands(&source[token.clone()]) {
                if let Some((property, _)) = request.change {
                    affected |= part.starts_with('r')
                        || match property {
                            Property::Font => part.starts_with("fn"),
                            Property::Size => {
                                part.starts_with("fs")
                                    && !part.starts_with("fsc")
                                    && !part.starts_with("fsp")
                            }
                            Property::Fill => {
                                part.starts_with("1c")
                                    || (part.starts_with('c') && !part.starts_with("clip"))
                            }
                            Property::Opacity => {
                                part.starts_with("1a") || part.starts_with("alpha")
                            }
                        };
                }
                state.apply(part);
                changed = true;
            }
        }
        if !first && !changed {
            continue;
        }
        let style = index
            .get(state.style.unwrap_or(assigned))
            .copied()
            .flatten()
            .ok_or(UndefinedStyle)?;
        let effective = Values::resolve(style, state, ssa)?;
        for (slot, value) in [
            (&mut view.font, &effective.font),
            (&mut view.size, &effective.size),
            (&mut view.fill, &effective.fill),
            (&mut view.opacity, &effective.opacity),
        ] {
            if first {
                *slot = Some(value.clone())
            } else if slot.as_ref() != Some(value) {
                *slot = None
            }
        }
        if let Some((property, change)) = request.change {
            let base;
            let target = match change {
                Some(value) => value,
                None => {
                    base = Values::resolve(style, Overrides::default(), ssa)?;
                    base.get(property)
                }
            };
            let open = command(property, target, ssa)?;
            let original = effective.get(property);
            if (first || affected) && target != original {
                output.push_str(&source[copied..unit.source.start]);
                output.push_str(&open);
                copied = unit.source.start;
                if first {
                    inserted = length(&open)
                }
                if output.len() > MAX_CUE_BYTES {
                    return Err(Limit);
                }
            }
            restore = if target == original {
                String::new()
            } else {
                command(property, original, ssa)?
            };
        }
        first = false;
    }
    if request.change.is_some() {
        output.push_str(&source[copied..range.end]);
        let end = length(&output);
        output.push_str(&restore);
        output.push_str(&source[range.end..]);
        let updated = Reading::new(&output, format).ok_or(Limit)?;
        if updated.visible() != reading.visible() || updated.warning().is_some() {
            return Err(Protected);
        }
        view.result = Some(Formatted {
            text: output,
            start: view.source_start + inserted,
            end,
        });
    }
    Ok(view)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn styles() -> Vec<Style> {
        [
            ("Main", "Arial", "20", "&H80443322"),
            ("Sign", "Gothic", "32", "255"),
        ]
        .map(|(name, font, size, color)| Style {
            name: name.into(),
            fields: vec![
                ("Fontname".into(), font.into()),
                ("Fontsize".into(), size.into()),
                ("PrimaryColour".into(), color.into()),
            ],
        })
        .into()
    }
    fn edit(
        text: &str,
        start: u32,
        end: u32,
        property: Property,
        value: Option<&str>,
    ) -> Result<SelectionView> {
        inspect(
            Selection {
                text,
                start,
                end,
                visible: true,
                change: Some((property, value)),
            },
            Format::Ass,
            "Main",
            &styles(),
        )
    }
    #[test]
    fn west_leaves_gate_and_the_surrounding_tags_intact() {
        let text = r"{\an3\fnLocal\1c&H1100AA&\i1}West Gate{\i0}";
        let view = edit(text, 0, 4, Property::Fill, Some("#AB30EF")).unwrap();
        assert_eq!(view.fill.as_deref(), Some("#AA0011"));
        assert_eq!(view.opacity.as_deref(), Some("127"));
        let result = view.result.unwrap();
        assert_eq!(
            result.text,
            r"{\an3\fnLocal\1c&H1100AA&\i1}{\1c&HEF30AB&}West{\1c&H1100AA&} Gate{\i0}"
        );
        assert_eq!(
            &result.text[result.start as usize..result.end as usize],
            "West"
        );
        let cleared = edit(text, 0, 4, Property::Font, None)
            .unwrap()
            .result
            .unwrap();
        assert_eq!(
            cleared.text,
            r"{\an3\fnLocal\1c&H1100AA&\i1}{\fnArial}West{\fnLocal} Gate{\i0}"
        );
    }
    #[test]
    fn mixed_named_resets_repeated_tags_and_restore() {
        let text = r"W{\b1}e{\rSign}s{\fs32}t Gate";
        let view = edit(text, 0, 4, Property::Size, Some("40")).unwrap();
        assert_eq!(view.size, None);
        assert_eq!(view.font, None);
        assert_eq!(
            view.result.unwrap().text,
            r"{\fs40}W{\b1}e{\rSign}{\fs40}s{\fs32}{\fs40}t{\fs32} Gate"
        );
        let text = r"{\alpha&H80&}West Gate";
        assert_eq!(
            edit(text, 0, 4, Property::Opacity, Some("0"))
                .unwrap()
                .result
                .unwrap()
                .text,
            r"{\alpha&H80&}{\1a&HFF&}West{\1a&H80&} Gate"
        );
        assert_eq!(
            edit(text, 0, 4, Property::Opacity, Some("127"))
                .unwrap()
                .result
                .unwrap()
                .text,
            text
        );
    }
    #[test]
    fn whole_unicode_characters_in_both_views() {
        let text = "😀{\\b1}西e\u{301}門";
        let view = edit(text, 2, 5, Property::Font, Some("宋体")).unwrap();
        assert_eq!((view.source_start, view.source_end), (7, 10));
        let result = view.result.unwrap();
        let reread = inspect(
            Selection {
                text: &result.text,
                start: result.start,
                end: result.end,
                visible: false,
                change: None,
            },
            Format::Ass,
            "Main",
            &styles(),
        )
        .unwrap();
        assert_eq!((reread.start, reread.end), (2, 5));
        assert_eq!(reread.font.as_deref(), Some("宋体"));
        for (start, end) in [(0, 1), (3, 4), (4, 5), (5, 5), (5, 9)] {
            assert_eq!(
                edit(text, start, end, Property::Font, None).unwrap_err(),
                Range
            );
        }
    }
    #[test]
    fn reject_unsafe_tags_and_values() {
        for text in [
            r"{\fs+1}yes",
            r"{\t(\fs40)}yes",
            r"{\k20}yes",
            r"{\rMissing}yes",
            r"{\fnfoo",
            r"{\unknown}yes",
        ] {
            assert!(edit(text, 0, 2, Property::Size, Some("32")).is_err());
        }
        for font in ["", "bad\\i1", "a}b", "a\nb"] {
            assert!(edit("yes", 0, 2, Property::Font, Some(font)).is_err())
        }
        let ssa = |property, value| {
            inspect(
                Selection {
                    text: "yes",
                    start: 0,
                    end: 2,
                    visible: false,
                    change: Some((property, Some(value))),
                },
                Format::Ssa,
                "Main",
                &styles(),
            )
        };
        assert_eq!(ssa(Property::Opacity, "0").unwrap_err(), InvalidValue);
        assert_eq!(
            ssa(Property::Fill, "#00FFEE").unwrap().result.unwrap().text,
            r"{\c&HEEFF00&}ye{\c&H443322&}s"
        );
    }
}
