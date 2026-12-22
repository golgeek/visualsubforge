//! One linear ASS path and optional static transforms. Reject competing or
//! scoped overrides rather than flattening animation into a global command.
use crate::{
    Result, placement,
    subtitle_markup::{MAX_CUE_BYTES, MarkupWarning, Projection},
};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use subtitle_core::{Cue, CueId, CueText, Document, Edit};
use subtitle_formats::{Format, Source};
const CONFLICT: &str = "conflict";
const INVALID: &str = "invalid";
const LIMIT: i32 = 1_000_000;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Motion {
    pub start: Option<[f64; 2]>,
    pub end: Option<[f64; 2]>,
    pub bounds: Option<[u32; 2]>,
    pub rotation: Option<f64>,
    pub pitch: Option<f64>,
    pub yaw: Option<f64>,
    pub scale_x: Option<f64>,
    pub scale_y: Option<f64>,
    pub clip: Option<[i32; 4]>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct MotionView {
    pub motion: Motion,
    pub canvas: [u32; 2],
    pub assumed: bool,
    pub anchor: u8,
    pub label: String,
    pub layer: String,
}
fn once<T>(field: &mut Option<T>, value: T) -> Result<()> {
    if field.replace(value).is_some() {
        return Err(CONFLICT.into());
    }
    Ok(())
}
fn args(body: &str) -> Result<Vec<&str>> {
    let values = body
        .trim()
        .strip_prefix('(')
        .and_then(|s| s.strip_suffix(')'))
        .ok_or(CONFLICT)?;
    values.split(',').take(7).map(|p| Ok(p.trim())).collect()
}
fn parse<T: std::str::FromStr>(s: &str) -> Result<T> {
    s.parse().map_err(|_| CONFLICT.into())
}
fn take(command: &str, m: &mut Motion) -> Result<bool> {
    if command.starts_with("t(")
        || command.starts_with("t (")
        || command.starts_with("iclip")
        || command.starts_with("org")
    {
        return Err(CONFLICT.into());
    }
    if let Some(rest) = command.strip_prefix("pos") {
        let [x, y]: [&str; 2] = args(rest)?.try_into().map_err(|_| CONFLICT)?;
        once(&mut m.start, [parse(x)?, parse(y)?])?;
    } else if let Some(rest) = command.strip_prefix("move") {
        let parts = args(rest)?;
        if !matches!(parts.len(), 4 | 6) {
            return Err(CONFLICT.into());
        }
        once(&mut m.start, [parse(parts[0])?, parse(parts[1])?])?;
        m.end = Some([parse(parts[2])?, parse(parts[3])?]);
        if parts.len() == 6 {
            m.bounds = Some([parse(parts[4])?, parse(parts[5])?])
        }
    } else if let Some(rest) = command.strip_prefix("clip") {
        let [l, t, r, b]: [&str; 4] = args(rest)?.try_into().map_err(|_| CONFLICT)?;
        once(&mut m.clip, [parse(l)?, parse(t)?, parse(r)?, parse(b)?])?;
    } else {
        for (prefix, slot) in [
            ("frx", &mut m.pitch),
            ("fry", &mut m.yaw),
            ("frz", &mut m.rotation),
            ("fscx", &mut m.scale_x),
            ("fscy", &mut m.scale_y),
        ] {
            if let Some(value) = command.strip_prefix(prefix) {
                once(slot, value.trim().parse().map_err(|_| CONFLICT)?)?;
                return Ok(true);
            }
        }
        if let Some(value) = command.strip_prefix("fr") {
            once(&mut m.rotation, value.trim().parse().map_err(|_| CONFLICT)?)?;
        } else {
            return Ok(false);
        }
    }
    Ok(true)
}

fn extract(text: &str) -> Result<(Motion, String)> {
    if text.len() > MAX_CUE_BYTES {
        return Err(CONFLICT.into());
    }
    let view = Projection::readable(text, Format::Ass);
    if matches!(view.ambiguous, Some(MarkupWarning::IncompleteAss)) {
        return Err(CONFLICT.into());
    }
    let mut m = Motion::default();
    let mut cursor = 0;
    let mut clean = String::new();
    let mut first = true;
    for range in view.protected {
        let token = &text[range.clone()];
        let Some(block) = token.strip_prefix('{').and_then(|s| s.strip_suffix('}')) else {
            continue;
        };
        if block.contains('{') {
            return Err(CONFLICT.into());
        }
        first &= cursor == range.start;
        clean.push_str(&text[cursor..range.start]);
        cursor = range.end;
        let mut tokens = block.split('\\');
        let mut kept = tokens.next().unwrap_or_default().to_owned();
        let mut changed = false;
        for raw in tokens {
            if take(raw.trim(), &mut m)? {
                if !first {
                    return Err(CONFLICT.into());
                }
                changed = true;
            } else {
                kept.push('\\');
                kept.push_str(raw);
            }
        }
        if !changed {
            clean.push_str(token)
        } else if !kept.is_empty() {
            clean.push('{');
            clean.push_str(&kept);
            clean.push('}')
        }
    }
    clean.push_str(&text[cursor..]);
    Ok((m, clean))
}

fn render(m: &Motion, duration: u64) -> Result<String> {
    if m.start
        .iter()
        .flatten()
        .chain(m.end.iter().flatten())
        .any(|n| !n.is_finite() || n.abs() > f64::from(LIMIT))
        || m.clip
            .iter()
            .flatten()
            .any(|n| !(-LIMIT..=LIMIT).contains(n))
    {
        return Err(INVALID.into());
    }
    let mut tags = match (m.start, m.end, m.bounds) {
        (None, None, None) => String::new(),
        (Some([x, y]), None, None) => format!(r"\pos({x},{y})"),
        (Some([x, y]), Some([a, b]), None) => format!(r"\move({x},{y},{a},{b})"),
        (Some([x, y]), Some([a, b]), Some([s, e])) if s < e && u64::from(e) <= duration => {
            format!(r"\move({x},{y},{a},{b},{s},{e})")
        }
        _ => return Err(INVALID.into()),
    };
    for (tag, value) in [
        ("frz", m.rotation),
        ("frx", m.pitch),
        ("fry", m.yaw),
        ("fscx", m.scale_x),
        ("fscy", m.scale_y),
    ] {
        if let Some(v) = value {
            if !v.is_finite() || v.abs() > 10000. || (tag.starts_with("fsc") && v <= 0.) {
                return Err(INVALID.into());
            }
            tags.push_str(&format!("\\{tag}{v}"));
        }
    }
    if let Some([l, t, r, b]) = m.clip {
        if l >= r || t >= b {
            return Err(INVALID.into());
        }
        tags.push_str(&format!(r"\clip({l},{t},{r},{b})"));
    }
    if tags.is_empty() {
        Ok(tags)
    } else {
        Ok(format!("{{{tags}}}"))
    }
}
fn duration(cue: &Cue) -> u64 {
    cue.end().get() - cue.start().get()
}
pub fn inspect(source: &Source, cue: &Cue) -> Result<MotionView> {
    if source.format() != Format::Ass {
        return Err(CONFLICT.into());
    }
    let (motion, clean) = extract(cue.text())?;
    // A shortened cue can leave old bounds past its end. Expose those
    // values for correction without silently clamping authored timing.
    render(&motion, u32::MAX.into())?;
    let (_, anchor, _) = placement::extract(&clean, Format::Ass)?;
    let inherited = cue
        .metadata()
        .and_then(|m| m.style_name())
        .and_then(|n| source.ass()?.styles().iter().find(|style| style.name == n))
        .and_then(|s| {
            s.fields
                .iter()
                .find(|(k, _)| k.eq_ignore_ascii_case("Alignment"))
        })
        .and_then(|(_, v)| v.trim().parse::<u8>().ok())
        .filter(|n| (1..=9).contains(n))
        .unwrap_or(2);
    let (canvas, assumed) = placement::canvas(source);
    let label = Projection::readable(&clean, Format::Ass)
        .visible
        .chars()
        .take(128)
        .collect();
    let layer = cue
        .metadata()
        .and_then(|m| m.get("Layer"))
        .unwrap_or("0")
        .trim()
        .chars()
        .take(16)
        .collect();
    Ok(MotionView {
        motion,
        anchor: anchor.unwrap_or(inherited),
        canvas,
        assumed,
        label,
        layer,
    })
}

fn revised(cue: &Cue, old: Motion, new: &Motion, clean: &str) -> Result<String> {
    let tags = render(new, duration(cue))?;
    if old == *new {
        return Ok(cue.text().into());
    }
    if cue.timing_locked() && (old.bounds != new.bounds || old.end.is_some() != new.end.is_some()) {
        return Err("locked".into());
    }
    let text = tags + clean;
    if text.len() > MAX_CUE_BYTES {
        return Err(INVALID.into());
    }
    Ok(text)
}

/// Links last for one edit. Move related rows by the same trajectory, keeping
/// their own origin offset, style transforms, clip, layer and timing group.
pub fn edit(
    source: &Source,
    doc: &Document,
    id: CueId,
    next: Motion,
    links: &[CueId],
) -> Result<Edit> {
    if source.format() != Format::Ass || links.len() > 32 {
        return Err(INVALID.into());
    }
    let main = doc.cues().iter().find(|c| c.id() == id).ok_or("stale")?;
    let (old, clean) = extract(main.text())?;
    let updated = revised(main, old.clone(), &next, &clean)?;
    if links.is_empty() {
        return Ok(Edit::Text {
            id,
            start: main.start(),
            end: main.end(),
            text: updated,
        });
    }
    let Some(origin) = old.start else {
        return Err(CONFLICT.into());
    };
    let mut pending: HashSet<_> = links.iter().copied().collect();
    if pending.len() != links.len() || pending.contains(&id) {
        return Err(INVALID.into());
    }
    let mut texts = Vec::with_capacity(doc.cues().len());
    for cue in doc.cues() {
        let text = if cue.id() == id {
            updated.clone()
        } else if pending.remove(&cue.id()) {
            if cue.start() != main.start() || cue.end() != main.end() {
                return Err(CONFLICT.into());
            }
            let (before, base) = extract(cue.text())?;
            let start = before.start.ok_or(CONFLICT)?;
            let translate = |point: [f64; 2]| {
                let axis = |i: usize| start[i] + (point[i] - origin[i]);
                [axis(0), axis(1)]
            };
            let after = Motion {
                start: Some(translate(next.start.ok_or(INVALID)?)),
                end: next.end.map(translate),
                bounds: next.bounds,
                ..before.clone()
            };
            revised(cue, before, &after, &base)?
        } else {
            cue.text().into()
        };
        texts.push(CueText { id: cue.id(), text });
    }
    if !pending.is_empty() {
        return Err("stale".into());
    }
    Ok(Edit::TextBatch { texts })
}

#[cfg(test)]
mod tests {
    use super::*;
    use subtitle_core::Editor;
    const STATION: &str = include_str!("../../../../tests/fixtures/subtitles/station.ass");
    #[test]
    fn path_transforms_clip_and_linked_mask_leave_metadata_and_reset_intact() {
        let src = STATION
            .replace("0:00:09.00,0:00:07.00", "0:00:12.00,0:00:10.00")
            .replace(r"{\p1}", r"{\pos(140,32)\frz8\p1}");
        let p = subtitle_formats::parse(&src, None).unwrap();
        let mut editor = Editor::with_properties(p.document, p.source);
        let id = CueId(5);
        let mut motion = inspect(editor.properties(), &editor.document().cues()[4])
            .unwrap()
            .motion;
        assert_eq!(motion.bounds, Some([100, 1800]));
        motion.start = Some([160.25, 50.5]);
        motion.rotation = Some(12.5);
        motion.pitch = Some(20.);
        motion.yaw = Some(-5.);
        motion.scale_x = Some(90.);
        motion.scale_y = Some(105.);
        motion.clip = Some([100, 10, 430, 200]);
        let edit = edit(
            editor.properties(),
            editor.document(),
            id,
            motion.clone(),
            &[CueId(4)],
        )
        .unwrap();
        editor
            .apply_edit_with_properties(0, edit, crate::subtitle_file::validate_document)
            .unwrap();
        let bytes = editor.properties().serialize(editor.document()).unwrap();
        assert!(bytes.contains(r"{\move(150.25,42.5,430,32,100,1800)\frz8}{\p1}m 0 0"));
        assert!(bytes.contains(r"\clip(100,10,430,200)}東京{\rDefault} Tokyo"));
        let next = subtitle_formats::parse(&bytes, None).unwrap();
        assert_eq!(
            inspect(&next.source, &next.document.cues()[4])
                .unwrap()
                .motion,
            motion
        );
        assert!(editor.undo(1).unwrap());
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            src
        );
    }
    #[test]
    fn preserve_unrelated_tags_and_refuse_conflicts_and_out_of_range_times() {
        let (old, clean) = extract(r"{note\an7\pos(3,5)\i1}A{\i0}B").unwrap();
        assert_eq!(clean, r"{note\an7\i1}A{\i0}B");
        assert_eq!(old.start, Some([3., 5.]));
        let (m, _) = extract(r"{\pos(600,337.5)}X").unwrap();
        assert_eq!(render(&m, 1000).unwrap(), r"{\pos(600,337.5)}");
        assert_eq!(
            render(
                &Motion {
                    rotation: Some(15.),
                    ..Motion::default()
                },
                1000
            )
            .unwrap(),
            r"{\frz15}"
        );
        for tag in [
            r"{\move(0,0,1.2,3.4,0,10.5)}X",
            r"{\pos(1,2)\move(1,2,3,4)}A",
            r"{\t(\frz5)}A",
            r"A{\frx3}B",
            r"{\clip(m 1 2 l 3 4)}B",
            r"{\org(2,3)}A",
        ] {
            assert!(extract(tag).is_err(), "{tag}");
        }
        let (m, _) = extract(r"{\move(1,2,3,4,0,500)}A").unwrap();
        assert!(render(&m, 490).is_err());
        assert!(render(&m, 500).is_ok());
        let p = subtitle_formats::parse(STATION, None).unwrap();
        assert!(edit(&p.source, &p.document, CueId(1), m, &[CueId(2)]).is_err());
    }
}
