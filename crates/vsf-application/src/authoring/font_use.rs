//! Font requests for accepted visible text. No fonts are loaded by this pass.
use crate::{
    Result,
    subtitle_markup::{MAX_CUE_BYTES, Projection, override_commands},
    text::reading::Overrides,
};
use std::collections::{BTreeMap, HashMap};
use subtitle_core::{CueId, Document};
use subtitle_formats::Source;

#[derive(Default, Debug)]
pub struct Requirements {
    pub families: BTreeMap<String, Usage>,
    pub uncertain: Vec<CueId>,
    pub incomplete: bool,
}
#[derive(Default, Debug)]
pub struct Usage {
    pub styles: Vec<String>,
    pub characters: BTreeMap<char, CueId>,
}

const MAX_FAMILIES: usize = 256;
const MAX_CHARACTERS: usize = 131_072;
fn family<'a>(requirements: &'a mut Requirements, name: &str) -> Option<&'a mut Usage> {
    if name.is_empty()
        || name.len() > 256
        || (requirements.families.len() >= MAX_FAMILIES
            && !requirements.families.contains_key(name))
    {
        requirements.incomplete = true;
        return None;
    }
    Some(requirements.families.entry(name.into()).or_default())
}

pub fn collect(
    doc: &Document,
    source: &Source,
    mut check: impl FnMut() -> Result<()>,
) -> Result<Requirements> {
    let script = source.ass().ok_or("Font coverage requires ASS or SSA")?;
    let mut families = HashMap::new();
    let mut result = Requirements::default();
    for style in script.styles() {
        check()?;
        let name = style
            .fields
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("Fontname"))
            .map(|(_, v)| v.trim())
            .unwrap_or_default();
        if families.insert(style.name.as_str(), name).is_some() {
            result.incomplete = true;
        }
        if let Some(usage) = family(&mut result, name)
            && usage.styles.len() < 8
        {
            usage.styles.push(style.name.chars().take(100).collect());
        }
    }
    let mut total = 0;
    for cue in doc.cues() {
        check()?;
        let text = cue.text();
        let mut uncertain = text.len() > MAX_CUE_BYTES;
        if !uncertain {
            let view = Projection::readable(text, source.format());
            uncertain = view.ambiguous.is_some();
            let initial = cue.metadata().and_then(|m| m.style_name());
            let mut local = Overrides::default();
            let mut tags = view.protected.iter().peekable();
            let mut current = None;
            let mut usage = None;
            for unit in view.units {
                let mut changed = current.is_none();
                while let Some(range) = tags.next_if(|r| r.start <= unit.source.start) {
                    for command in override_commands(&text[range.clone()]) {
                        let cmd = command.trim();
                        if cmd.starts_with("t(") || cmd.starts_with("t (") {
                            uncertain = true;
                            break;
                        }
                        local.apply(cmd);
                        changed = true;
                    }
                }
                if changed {
                    let name = local
                        .font
                        .or_else(|| {
                            local
                                .style
                                .or(initial)
                                .and_then(|style| families.get(style).copied())
                        })
                        .unwrap_or_default()
                        .trim();
                    if name.is_empty() {
                        uncertain = true
                    }
                    if current != Some(name) {
                        current = Some(name);
                        usage = family(&mut result, name);
                    }
                }
                let Some(row) = usage.as_deref_mut() else {
                    continue;
                };
                let Some(c) = view.visible[unit.visible].chars().next() else {
                    continue;
                };
                if c.is_control() || c.is_whitespace() {
                    continue;
                }
                if let std::collections::btree_map::Entry::Vacant(slot) = row.characters.entry(c) {
                    if total == MAX_CHARACTERS {
                        result.incomplete = true;
                        return Ok(result);
                    }
                    slot.insert(cue.id());
                    total += 1;
                }
            }
        }
        if uncertain {
            result.incomplete = true;
            if result.uncertain.len() < 16 {
                result.uncertain.push(cue.id())
            }
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &str = include_str!("../../../../tests/fixtures/subtitles/embedded-font.ass");
    #[test]
    fn inline_fonts_and_resets_follow_visible_glyphs_only() {
        let text = FIXTURE
            .replace("Style: Title,VSF Fixture Font", "Style: Title,Signs")
            .replace(
                "retain,AB",
                r"retain,A{\fnCity}東京{\rDefault}Z{\p1}m 0 0 l 4 2{\p0}{\r}B",
            );
        let p = subtitle_formats::parse(&text, None).unwrap();
        let need = collect(&p.document, &p.source, || Ok(())).unwrap();
        assert!(!need.incomplete);
        assert_eq!(
            need.families["Signs"].characters.keys().collect::<String>(),
            "AB"
        );
        assert_eq!(need.families["City"].characters.len(), 2);
        let plain = &need.families["VSF Fixture Font"].characters;
        assert_eq!(plain[&'Z'], CueId(1));
        assert_eq!(plain[&'A'], CueId(2));
        assert!(!plain.contains_key(&'m'));
        assert!(collect(&p.document, &p.source, || Err("stop".into())).is_err());
    }
}
