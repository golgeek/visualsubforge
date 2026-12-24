//! Rendering properties beside the cue diff. Only aligned cues have a counterpart.
use super::{Comparison, Options, compare};
use crate::Result;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
};
use subtitle_core::Cue;
use subtitle_formats::{Source, ass, webvtt};

/// Declaration order is the serialized and displayed order of a notice.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum RenderingCategory {
    StyleDefinitions,
    ScriptInfo,
    CueLayers,
    CueMargins,
    CueEffects,
    StyleBlocks,
    RegionBlocks,
    CueLayout,
}

impl RenderingCategory {
    fn label(&self) -> &'static str {
        match self {
            Self::StyleDefinitions => "style definitions",
            Self::ScriptInfo => "Script Info",
            Self::CueLayers => "cue layers",
            Self::CueMargins => "cue margins",
            Self::CueEffects => "cue effects",
            Self::StyleBlocks => "STYLE blocks",
            Self::RegionBlocks => "REGION blocks",
            Self::CueLayout => "cue layout",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RenderingNotice {
    Changed {
        categories: BTreeSet<RenderingCategory>,
    },
    AcrossFormats,
}

impl fmt::Display for RenderingNotice {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Changed { categories } => {
                let labels: Vec<_> = categories.iter().map(RenderingCategory::label).collect();
                write!(f, "Rendering changed: {}", labels.join(", "))
            }
            Self::AcrossFormats => {
                f.write_str("Rendering properties aren't compared across formats.")
            }
        }
    }
}

/// Full comparison for callers with parsed source properties.
pub fn compare_sources(
    original: &[Cue],
    original_source: &Source,
    revised: &[Cue],
    revised_source: &Source,
    options: Options,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<Comparison> {
    let mut result = compare(
        original,
        original_source.format(),
        revised,
        revised_source.format(),
        options,
        &mut checkpoint,
    )?;
    // Attach display labels after alignment. Imported identifiers can repeat
    // and may contain leading zeroes, so never parse them as navigation IDs.
    for (cues, source, revised_side) in [
        (original, original_source, false),
        (revised, revised_source, true),
    ] {
        let Source::Srt(srt) = source else { continue };
        let Some(labels) = srt.preserved_labels(cues) else {
            continue;
        };
        for change in &mut result.changes {
            checkpoint()?;
            let group = if revised_side {
                &mut change.revised
            } else {
                &mut change.original
            };
            for cue in group {
                cue.srt_label = Some(labels[cue.source_index as usize].1.clone());
            }
        }
    }
    result.rendering_notice = rendering_notice(
        original,
        original_source,
        revised,
        revised_source,
        &result,
        checkpoint,
    )?;
    Ok(result)
}

pub fn rendering_notice(
    original: &[Cue],
    original_source: &Source,
    revised: &[Cue],
    revised_source: &Source,
    comparison: &Comparison,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<Option<RenderingNotice>> {
    checkpoint()?;
    if original_source.format() != revised_source.format() {
        return Ok(Some(RenderingNotice::AcrossFormats));
    }
    let mut categories = BTreeSet::new();
    // For splits and merges, compare each part to the single cue. An addition
    // or removal has no pair, even if its layout differs from nearby cues.
    let pairs = comparison
        .changes
        .iter()
        .flat_map(|group| {
            group.original.iter().flat_map(|a| {
                group
                    .revised
                    .iter()
                    .map(move |b| (a.source_index, b.source_index))
            })
        })
        .map(|(a, b)| {
            checkpoint()?;
            original
                .get(a as usize)
                .zip(revised.get(b as usize))
                .ok_or_else(|| "Rendering comparison refers to a missing cue".to_owned())
        });
    match (original_source, revised_source) {
        (Source::Ass(a), Source::Ass(b)) => {
            if a.styles() != b.styles() && styles(a) != styles(b) {
                categories.insert(RenderingCategory::StyleDefinitions);
            }
            if SCRIPT_KEYS
                .iter()
                .any(|key| script_values(a, key).ne(script_values(b, key)))
            {
                categories.insert(RenderingCategory::ScriptInfo);
            }
            let (mut layer, mut margins, mut effect) = (false, false, false);
            for pair in pairs {
                let (a, b) = pair?;
                layer |= !same_number(a, b, "Layer");
                margins |= ["MarginL", "MarginR", "MarginV"]
                    .iter()
                    .any(|key| !same_number(a, b, key));
                effect |= field(a, "Effect") != field(b, "Effect");
            }
            for (changed, category) in [
                (layer, RenderingCategory::CueLayers),
                (margins, RenderingCategory::CueMargins),
                (effect, RenderingCategory::CueEffects),
            ] {
                if changed {
                    categories.insert(category);
                }
            }
        }
        (Source::WebVtt(a), Source::WebVtt(b)) => {
            for (kind, category) in [
                (webvtt::BlockKind::Style, RenderingCategory::StyleBlocks),
                (webvtt::BlockKind::Region, RenderingCategory::RegionBlocks),
            ] {
                if a.blocks(kind)
                    .map(block_contents)
                    .ne(b.blocks(kind).map(block_contents))
                {
                    categories.insert(category);
                }
            }
            for pair in pairs {
                let (a, b) = pair?;
                let (a, b) = (webvtt::metadata(a)?.settings, webvtt::metadata(b)?.settings);
                if a != b && settings(a) != settings(b) {
                    categories.insert(RenderingCategory::CueLayout);
                    break;
                }
            }
        }
        _ => {}
    }
    checkpoint()?;
    Ok((!categories.is_empty()).then_some(RenderingNotice::Changed { categories }))
}

const SCRIPT_KEYS: [&str; 7] = [
    "PlayResX",
    "PlayResY",
    "LayoutResX",
    "LayoutResY",
    "WrapStyle",
    "ScaledBorderAndShadow",
    "YCbCr Matrix",
];

fn script_values<'a>(source: &'a ass::Source, key: &'a str) -> impl Iterator<Item = &'a str> {
    source
        .script_info()
        .iter()
        .filter(move |(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.as_str())
}

fn styles(source: &ass::Source) -> BTreeMap<&str, BTreeMap<String, &str>> {
    source
        .styles()
        .iter()
        .map(|style| {
            (
                style.name.as_str(),
                style
                    .fields
                    .iter()
                    .map(|(name, value)| (name.to_ascii_lowercase(), value.trim()))
                    .collect(),
            )
        })
        .collect()
}

fn field<'a>(cue: &'a Cue, key: &str) -> &'a str {
    cue.metadata()
        .and_then(|m| m.get(key))
        .unwrap_or_default()
        .trim()
}

fn same_number(a: &Cue, b: &Cue, key: &str) -> bool {
    let (a, b) = (field(a, key), field(b, key));
    a == b || matches!((a.parse::<i64>(), b.parse::<i64>()), (Ok(x), Ok(y)) if x == y)
}

fn block_contents(block: &str) -> String {
    let normalized = block.replace("\r\n", "\n").replace('\r', "\n");
    normalized
        .split_once('\n')
        .map_or("", |(_, body)| body.trim_end_matches('\n'))
        .to_owned()
}

fn settings(raw: &str) -> Vec<(&str, &str)> {
    let mut fields: Vec<_> = raw
        .split([' ', '\t'])
        .filter_map(|token| token.split_once(':'))
        .filter(|(k, _)| {
            matches!(
                *k,
                "line" | "position" | "size" | "align" | "vertical" | "region"
            )
        })
        .collect();
    // Distinct keys may move freely. Preserve precedence among repeated keys.
    fields.sort_by_key(|&(key, _)| key);
    fields
}

#[cfg(test)]
mod tests;
