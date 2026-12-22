//! Build a reviewed ASS sequence without changing either accepted document.
//! The editor allocates identities for appended cues only at acceptance.
use crate::{
    Result,
    placement::canvas,
    subtitle_file,
    subtitle_markup::{MAX_CUE_BYTES, Projection, override_commands},
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use subtitle_core::{CueReplacement, Document, Editor, Milliseconds, ass_style_name};
use subtitle_formats::{Format, Source, ass};

#[derive(Clone, Debug, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BlockRequest {
    pub first: u32,
    pub last: u32,
    pub reference_ms: u32,
    pub destination_ms: u32,
    pub layer_offset: i32,
    pub reuse_styles: bool,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BlockSummary {
    pub rows: Vec<BlockEventSummary>,
    pub styles: Vec<BlockStyle>,
    pub fonts: Vec<String>,
    pub source_canvas: [u32; 2],
    pub destination_canvas: [u32; 2],
    pub confirm_coordinates: bool,
    pub attachments: u32,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BlockStyle {
    pub name: String,
    pub target: String,
    pub conflict: bool,
    pub copied: bool,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct BlockEventSummary {
    pub comment: bool,
    pub start_ms: u32,
    pub end_ms: u32,
    pub layer: i32,
    pub style: String,
    pub sample: String,
}

pub struct Proposal {
    pub summary: BlockSummary,
    serialized: String,
    cues: Vec<CueReplacement>,
}
impl Proposal {
    pub fn accept(
        self,
        editor: &mut Editor<Source>,
        revision: u64,
        keep_coordinates: bool,
    ) -> Result<bool> {
        if self.summary.confirm_coordinates && !keep_coordinates {
            return Err("Review the coordinate system before importing".into());
        }
        Ok(editor.replace_document(revision, self.cues, |document| {
            let source = Source::bind_to_document(&self.serialized, Format::Ass, document)?;
            subtitle_file::validate_document(document, &source)?;
            Ok(source)
        })?)
    }
}

fn shifted(time: &str, delta: i64) -> Result<u32> {
    let time = ass::parse_time(time)?.get() as i64 + delta;
    u32::try_from(time).map_err(|_| "Shift produces a negative or unsupported time".into())
}
fn mapped_styles(
    incoming: &ass::Source,
    destination: &mut ass::Source,
    required: BTreeSet<String>,
    reuse: bool,
    fonts: &mut BTreeSet<String>,
) -> Result<BTreeMap<String, BlockStyle>> {
    if required.len() > 128 {
        return Err("Select a block with at most 128 styles".into());
    }
    let mut reserved: BTreeSet<_> = destination
        .styles()
        .iter()
        .chain(incoming.styles())
        .map(|s| s.name.to_lowercase())
        .collect();
    let mut mappings = BTreeMap::new();
    for name in required {
        let original = incoming
            .styles()
            .iter()
            .find(|s| s.name == name)
            .ok_or_else(|| format!("Missing source style {name:?}"))?;
        let existing = destination.styles().iter().find(|s| s.name == name);
        let conflict = existing.is_some_and(|s| s != original);
        let copied = existing.is_none() || (conflict && !reuse);
        let mut target = name.clone();
        let style = if copied {
            if conflict {
                let mut n = 1;
                loop {
                    target = format!("{name} - import {n}");
                    if reserved.insert(target.to_lowercase()) {
                        break;
                    }
                    n += 1;
                }
            }
            let style = original.with_field("Name", &target)?;
            *destination = destination.with_style(None, style.clone())?;
            style
        } else {
            existing.ok_or("Style is missing")?.clone()
        };
        if let Some((_, font)) = style
            .fields
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("Fontname"))
        {
            fonts.insert(font.trim().to_owned());
        }
        mappings.insert(
            name.clone(),
            BlockStyle {
                name,
                target,
                conflict,
                copied,
            },
        );
    }
    Ok(mappings)
}

pub fn propose(
    doc: &Document,
    source: &Source,
    bytes: &[u8],
    request: &BlockRequest,
    mut check: impl FnMut() -> Result<()>,
) -> Result<Proposal> {
    check()?;
    if source.format() != Format::Ass
        || !request.reference_ms.is_multiple_of(10)
        || !request.destination_ms.is_multiple_of(10)
    {
        return Err("Use ASS and centisecond reference times".into());
    }
    let input = subtitle_file::parse_document(bytes, Some("ass"))?;
    let incoming = input.source.ass().ok_or("Choose an ASS source")?;
    let mut dest = source.ass().ok_or("Open an ASS destination")?.clone();
    let mut events = incoming.block_events(request.first as usize, request.last as usize)?;
    let delta = i64::from(request.destination_ms) - i64::from(request.reference_ms);
    let mut required = BTreeSet::new();
    let mut fonts = BTreeSet::new();
    for event in &events {
        check()?;
        required.insert(ass_style_name(event.get("Style")).to_owned());
        let text = event.get("Text");
        if text.len() > MAX_CUE_BYTES {
            return Err("Imported event exceeds 64 KiB".into());
        }
        for range in super::styles::named_resets(text, None)? {
            required.insert(text[range].to_owned());
        }
        for range in Projection::readable(text, Format::Ass).protected {
            for cmd in override_commands(&text[range]) {
                if let Some(name) = cmd.trim().strip_prefix("fn").filter(|s| !s.is_empty()) {
                    if name.len() > 256 || fonts.len() >= 256 {
                        return Err("Too many or oversized inline font names".into());
                    }
                    fonts.insert(name.to_owned());
                }
            }
        }
    }
    let styles = mapped_styles(
        incoming,
        &mut dest,
        required,
        request.reuse_styles,
        &mut fonts,
    )?;
    let mut rows = Vec::new();
    for event in &mut events {
        check()?;
        let start_ms = shifted(event.get("Start"), delta)?;
        let end_ms = shifted(event.get("End"), delta)?;
        if end_ms < start_ms {
            return Err("Event ends before its start".into());
        }
        let layer = match event.get("Layer").trim() {
            "" => 0,
            value => value.parse::<i32>().map_err(|_| "Invalid event layer")?,
        }
        .checked_add(request.layer_offset)
        .ok_or("Layer outside the supported range")?;
        let style = styles[ass_style_name(event.get("Style"))].target.clone();
        let old = event.get("Text");
        let mut text = String::new();
        let mut cursor = 0;
        for range in super::styles::named_resets(old, None)? {
            text.push_str(&old[cursor..range.start]);
            cursor = range.end;
            text.push_str(&styles[&old[range]].target);
            if text.len() > MAX_CUE_BYTES {
                return Err("Expanded reset names exceed 64 KiB".into());
            }
        }
        text.push_str(&old[cursor..]);
        if text.len() > MAX_CUE_BYTES {
            return Err("Expanded event exceeds 64 KiB".into());
        }
        let sample = text.chars().take(100).collect();
        event.set(
            "Start",
            ass::format_time(Milliseconds::new(start_ms.into())?)?,
        )?;
        event.set("End", ass::format_time(Milliseconds::new(end_ms.into())?)?)?;
        event.set("Layer", layer.to_string())?;
        event.set("Style", style.clone())?;
        event.set("Text", text)?;
        rows.push(BlockEventSummary {
            comment: event.comment,
            start_ms,
            end_ms,
            layer,
            style,
            sample,
        });
    }
    check()?;
    let (source_canvas, src_guess) = canvas(&input.source);
    let (destination_canvas, dst_guess) = canvas(source);
    let summary = BlockSummary {
        rows,
        styles: styles.into_values().collect(),
        fonts: fonts.into_iter().collect(),
        source_canvas,
        destination_canvas,
        confirm_coordinates: src_guess || dst_guess || source_canvas != destination_canvas,
        attachments: incoming.attachments(0).total as u32,
    };
    let serialized = ass::append_events(ass::serialize(doc, &dest)?, &events)?;
    let parsed = subtitle_file::parse_document(serialized.as_bytes(), Some("ass"))?;
    if parsed.document.cues().len()
        != doc.cues().len() + events.iter().filter(|e| !e.comment).count()
    {
        return Err("Imported events did not round-trip".into());
    }
    let mut cues = Vec::new();
    for (i, cue) in parsed.document.cues().iter().enumerate() {
        let existing = doc.cues().get(i);
        if existing.is_some_and(|c| {
            c.start() != cue.start()
                || c.end() != cue.end()
                || c.text() != cue.text()
                || c.metadata() != cue.metadata()
        }) {
            return Err("Import would alter existing cues".into());
        }
        cues.push(CueReplacement {
            id: existing.map(|c| c.id()),
            start: cue.start(),
            end: cue.end(),
            text: cue.text().to_owned(),
            metadata: cue.metadata().cloned(),
        });
    }
    check()?;
    Ok(Proposal {
        summary,
        serialized,
        cues,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use subtitle_core::{Assignment, Role};
    const SOURCE: &str = include_str!("../../../../tests/fixtures/subtitles/embedded-font.ass");
    const STATION: &str = include_str!("../../../../tests/fixtures/subtitles/station.ass");
    fn proposal(request: &BlockRequest, src: &str) -> Result<Proposal> {
        let p = subtitle_file::parse_document(STATION.as_bytes(), None)?;
        propose(&p.document, &p.source, src.as_bytes(), request, || Ok(()))
    }
    fn request() -> BlockRequest {
        BlockRequest {
            first: 1,
            last: 3,
            reference_ms: 1000,
            destination_ms: 17000,
            layer_offset: 3,
            reuse_styles: false,
        }
    }
    #[test]
    fn shift_and_remap_without_moving_target_ids_or_copying_attachments() {
        let text = format!("\u{feff}{}", STATION.replace('\n', "\r\n"));
        let p = subtitle_file::parse_document(text.as_bytes(), None).unwrap();
        let mut editor = Editor::with_properties(p.document, p.source);
        let lock = Assignment {
            role: Role::Sign,
            group: 1.try_into().unwrap(),
            locked: true,
        };
        let assignments = editor
            .document()
            .cues()
            .iter()
            .map(|c| (c.id(), Some(lock)))
            .collect::<Vec<_>>();
        editor.set_assignments(0, &assignments).unwrap();
        let original = editor.document().clone();
        let imported = SOURCE
            .replace("retain,AB", r"retain,{\move(1,2,3,4,0,500)\rDefault}AB")
            .replace("Keep this comment", r"{\rTitle}Keep this comment")
            .replace("actor,0000,0000,0000,,", "actor,0050,0040,0080,Scroll up,");
        let preview = propose(
            editor.document(),
            editor.properties(),
            imported.as_bytes(),
            &request(),
            || Ok(()),
        )
        .unwrap();
        assert_eq!(preview.summary.attachments, 1);
        assert!(preview.summary.rows[0].comment);
        assert_eq!(preview.summary.rows[1].start_ms, 17000);
        assert_eq!(preview.summary.rows[1].layer, 5);
        assert_eq!(preview.summary.fonts, ["VSF Fixture Font"]);
        assert!(preview.accept(&mut editor, 1, false).unwrap());
        let serialized = editor.properties().serialize(editor.document()).unwrap();
        assert!(serialized.contains(r"Comment:Default - import 1,0:00:18.00,0:00:17.00,3,comment,0,0,0,,opaque,{\rTitle - import 1}Keep this comment"));
        assert!(serialized.contains(
            r"5,actor,0050,0040,0080,Scroll up,retain,{\move(1,2,3,4,0,500)\rDefault - import 1}AB"
        ));
        assert!(!serialized.contains("[Fonts]"));
        assert!(serialized.ends_with("[Private]\r\nStation: unchanged\r\n"));
        assert_eq!(&editor.document().cues()[..6], original.cues());
        assert_eq!(editor.document().cues()[6].assignment(), None);
        let reopened = subtitle_file::parse_document(serialized.as_bytes(), None).unwrap();
        assert_eq!(reopened.document.cues().len(), 8);
        assert_eq!(
            reopened.source.serialize(&reopened.document).unwrap(),
            serialized
        );
        assert!(editor.undo(2).unwrap());
        assert_eq!(editor.document(), &original);
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            text
        );
        assert!(editor.redo(3).unwrap());
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            serialized
        );
    }
    #[test]
    fn cancellation_stale_coordinates_and_invalid_ranges_cannot_mutate() {
        let p = subtitle_file::parse_document(STATION.as_bytes(), None).unwrap();
        let src = SOURCE.replace("PlayResY: 360", "PlayResY: 480");
        let mut editor = Editor::with_properties(p.document, p.source);
        assert!(
            propose(
                editor.document(),
                editor.properties(),
                src.as_bytes(),
                &request(),
                || Err("stop".into())
            )
            .is_err()
        );
        let preview = proposal(&request(), &src).unwrap();
        assert!(preview.summary.confirm_coordinates);
        assert!(preview.accept(&mut editor, 0, false).is_err());
        assert!(
            proposal(&request(), &src)
                .unwrap()
                .accept(&mut editor, 1, true)
                .is_err()
        );
        assert!(
            proposal(
                &BlockRequest {
                    destination_ms: 0,
                    reference_ms: 5000,
                    ..request()
                },
                SOURCE
            )
            .is_err()
        );
        assert!(
            proposal(
                &BlockRequest {
                    last: 4,
                    ..request()
                },
                SOURCE
            )
            .is_err()
        );
        assert!(
            proposal(
                &request(),
                &SOURCE.replace("retain,AB", r"retain,{\rUnknown}B")
            )
            .is_err()
        );
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            STATION
        );
    }
    #[test]
    fn explicit_reuse_keeps_destination_fonts_and_only_selected_rows() {
        let p = proposal(
            &BlockRequest {
                reuse_styles: true,
                first: 2,
                last: 2,
                ..request()
            },
            SOURCE,
        )
        .unwrap();
        assert_eq!(p.summary.rows.len(), 1);
        assert_eq!(p.summary.fonts, ["sans-serif"]);
        assert!(p.summary.styles[0].conflict && !p.summary.styles[0].copied);
        assert!(!p.serialized.contains("Keep this comment"));
        assert!(!p.serialized.contains("VSF Fixture Font"));
    }
}
