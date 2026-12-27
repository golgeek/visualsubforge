//! Optional family-level cmap audit on the existing cancellable font worker.
//! The renderer still chooses faces, shapes text and supplies fallback fonts.
use media_analysis::{Cancellation, Tools, subtitle_tracks};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::Path,
    time::{Duration, Instant},
};
use subtitle_core::Document;
type Result<T> = std::result::Result<T, String>;
use subtitle_formats::Source;
use vsf_application::authoring::{
    font_use::{self, Usage},
    fonts,
};

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FontAudit {
    rows: Vec<FontCoverage>,
    uncertain: Vec<String>,
    incomplete: bool,
    preview_limit: Option<PreviewLimit>,
    video_checked: bool,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
enum PreviewLimit {
    InstalledFonts,
    TooLarge,
}

fn preview_limit(
    doc: &Document,
    script: &subtitle_formats::ass::Source,
) -> Result<Option<PreviewLimit>> {
    match vsf_application::ass_preview::document(doc, script) {
        Ok(Some(track)) if track.fonts_omitted => Ok(Some(PreviewLimit::InstalledFonts)),
        Ok(_) => Ok(None),
        Err(vsf_application::ass_preview::PacketError::Limit) => Ok(Some(PreviewLimit::TooLarge)),
        Err(error) => Err(error.to_string()),
    }
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
struct FontCoverage {
    name: String,
    styles: Vec<String>,
    embedded: bool,
    attached: bool,
    installed: bool,
    substitute: Option<String>,
    checked: bool,
    characters: u32,
    missing: u32,
    examples: Vec<String>,
    cue: Option<String>,
}

type Faces = BTreeMap<String, Vec<u8>>;
fn register(faces: &mut Faces, bytes: Vec<u8>, check: &mut impl FnMut() -> Result<()>) -> bool {
    let Ok(info) = fonts::inspect(&bytes, check) else {
        return false;
    };
    let Some(name) = info.family else {
        return false;
    };
    if faces.values().map(Vec::len).sum::<usize>() + bytes.len() > fonts::MAX_TOTAL_FONT_BYTES {
        return false;
    }
    if faces.contains_key(&name.to_lowercase()) {
        return false;
    }
    faces.insert(name.to_lowercase(), bytes);
    true
}

fn video_faces(
    path: &str,
    token: &Cancellation,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<(Faces, bool)> {
    let start = Instant::now();
    let remaining = || Duration::from_secs(8).saturating_sub(start.elapsed());
    let tools = Tools::discover().map_err(|e| e.to_string())?;
    let path = Path::new(path);
    let list =
        subtitle_tracks::list(&tools, path, token, remaining()).map_err(|e| e.to_string())?;
    let mut partial = list.font_count as usize != list.fonts.len() || list.fonts.len() > 8;
    let mut fonts = Faces::new();
    for entry in list.fonts.into_iter().take(8) {
        check()?;
        if remaining().is_zero() {
            partial = true;
            break;
        }
        match subtitle_tracks::extract_font(&tools, path, entry.index, token, remaining()) {
            Ok(data) => partial |= !register(&mut fonts, data, check),
            Err(_) => partial = true,
        }
    }
    Ok((fonts, partial))
}

fn coverage(
    row: &mut FontCoverage,
    usage: &Usage,
    data: &[u8],
    index: u32,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<()> {
    let Ok(face) = ttf_parser::Face::parse(data, index) else {
        return Ok(());
    };
    row.checked = true;
    for (n, (&c, id)) in usage.characters.iter().enumerate() {
        if n % 256 == 0 {
            check()?
        }
        if face.glyph_index(c).is_none() {
            if row.missing == 0 {
                row.cue = Some(id.0.to_string())
            }
            row.missing += 1;
            if row.examples.len() < 12 {
                row.examples.push(format!("U+{:04X} {c}", c as u32));
            }
        }
    }
    Ok(())
}

pub(crate) fn scan(
    doc: &Document,
    source: &Source,
    video: Option<&str>,
    token: &Cancellation,
    mut check: impl FnMut() -> Result<()>,
) -> Result<FontAudit> {
    let needs = font_use::collect(doc, source, &mut check)?;
    let script = source.ass().ok_or("ASS or SSA required")?;
    let inventory = script.attachments(200);
    let mut incomplete = needs.incomplete || inventory.total > inventory.entries.len();
    let mut embedded = Faces::new();
    for entry in inventory.entries {
        if entry.kind != subtitle_formats::ass::AttachmentKind::Font {
            continue;
        }
        check()?;
        if entry.problem.is_some() {
            incomplete = true;
            continue;
        }
        match fonts::decode(script, entry.id, &mut check) {
            Ok(bytes) => incomplete |= !register(&mut embedded, bytes, &mut check),
            Err(_) => incomplete = true,
        }
    }
    let (attached, partial) = match video {
        Some(path) => video_faces(path, token, &mut check)?,
        None => (Faces::new(), false),
    };
    incomplete |= partial;
    check()?;
    let db = crate::style_review::font_database();
    let mut local = BTreeMap::new();
    for face in db.faces() {
        for (family, _) in &face.families {
            local.entry(family.to_lowercase()).or_insert(face);
        }
    }
    let mut rows = Vec::new();
    let mut bytes_read = 0;
    for (name, usage) in needs.families {
        check()?;
        let key = name.trim_start_matches('@').to_lowercase();
        let exact = local.get(&key).copied();
        let fallback = match key.as_str() {
            "sans-serif" | "system-ui" => ["arial", "helvetica", "dejavu sans", "liberation sans"],
            "serif" => [
                "times new roman",
                "times",
                "dejavu serif",
                "liberation serif",
            ],
            "monospace" => ["consolas", "menlo", "dejavu sans mono", "liberation mono"],
            _ => [""; 4],
        };
        let face = exact.or_else(|| fallback.iter().find_map(|k| local.get(*k).copied()));
        let mut row = FontCoverage {
            name,
            styles: usage.styles.clone(),
            embedded: embedded.contains_key(&key),
            attached: attached.contains_key(&key),
            installed: exact.is_some(),
            substitute: face
                .filter(|_| exact.is_none())
                .and_then(|f| f.families.first())
                .map(|(n, _)| n.clone()),
            checked: false,
            characters: usage.characters.len() as u32,
            missing: 0,
            examples: Vec::new(),
            cue: usage
                .characters
                .values()
                .map(|id| id.0)
                .min()
                .map(|id| id.to_string()),
        };
        if let Some(bytes) = embedded.get(&key).or_else(|| attached.get(&key)) {
            coverage(&mut row, &usage, bytes, 0, &mut check)?;
        } else if let Some(face) = face {
            // The font database stores paths. Read a bounded regular file
            // without a memory map and drop the contents after each family.
            if let fontdb::Source::File(path) = &face.source
                && let Ok((file, metadata)) = vsf_application::regular_file::open_regular_file(path)
                && metadata.len() <= 32 * 1024 * 1024
                && bytes_read + metadata.len() <= 128 * 1024 * 1024
            {
                use std::io::Read;
                let mut bytes = Vec::new();
                if file.take(metadata.len()).read_to_end(&mut bytes).is_ok() {
                    bytes_read += bytes.len() as u64;
                    coverage(&mut row, &usage, &bytes, face.index, &mut check)?;
                }
            }
        }
        incomplete |= !row.checked;
        rows.push(row);
    }
    check()?;
    Ok(FontAudit {
        rows,
        incomplete,
        uncertain: needs
            .uncertain
            .into_iter()
            .map(|id| id.0.to_string())
            .collect(),
        preview_limit: preview_limit(doc, script)?,
        video_checked: video.is_some(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audit_distinguishes_an_installed_font_fallback_from_an_unavailable_track() {
        let base = include_str!("../../tests/fixtures/subtitles/embedded-font.ass");
        let check = |text: &str| {
            let parsed = subtitle_formats::parse(text, None).unwrap();
            preview_limit(&parsed.document, parsed.source.ass().unwrap()).unwrap()
        };
        assert!(check(base).is_none());
        let fonts = format!("{base}{}", format!("{}\n", "!".repeat(79)).repeat(27000));
        assert!(matches!(check(&fonts), Some(PreviewLimit::InstalledFonts)));
        let oversized = include_str!("../../tests/fixtures/subtitles/styles.ass").replace(
            "Red title",
            &"A".repeat(vsf_application::ass_preview::MAX_BYTES / 2),
        );
        assert!(matches!(check(&oversized), Some(PreviewLimit::TooLarge)));
    }

    #[test]
    fn embedded_character_map_catches_unplayed_missing_glyphs_without_mutation() {
        let source = include_str!("../../tests/fixtures/subtitles/embedded-font.ass")
            .replace("retain,BA", "retain,BA東京");
        let p = subtitle_formats::parse(&source, None).unwrap();
        let report = scan(
            &p.document,
            &p.source,
            None,
            &Cancellation::default(),
            || Ok(()),
        )
        .unwrap();
        let row = &report.rows[0];
        assert!(row.embedded && row.checked);
        assert_eq!(row.characters, 4);
        assert_eq!(row.missing, 2);
        assert_eq!(row.cue.as_deref(), Some("2"));
        assert_eq!(p.source.serialize(&p.document).unwrap(), source);
    }
}
