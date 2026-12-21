//! Immutable attachment inventory and reviewed font changes. Payload parsing is
//! pure; the desktop reads user-selected files on its bounded review worker.
use super::fonts::{self, FontInfo};
use crate::Result;
use serde::Serialize;
use sha2::{Digest, Sha256};
use subtitle_core::Document;
use subtitle_formats::{Source, ass::AttachmentKind};

const MAX_ATTACHMENTS: usize = 200;

pub const PREVIEW_HEADER_LIMIT: usize = 2 * 1024 * 1024;

/// Share the exact encoded-header decision between the proposal and the renderer.
pub fn preview_header(script: &subtitle_formats::ass::Source) -> (String, bool) {
    let header = script.preview_header();
    if header.len() > PREVIEW_HEADER_LIMIT {
        let without_fonts = script.preview_header_without_fonts();
        if without_fonts.len() <= PREVIEW_HEADER_LIMIT {
            return (without_fonts, true);
        }
    }
    (header, false)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AttachmentEntry {
    pub id: u32,
    pub name: String,
    pub kind: AttachmentType,
    pub encoded_bytes: u32,
    pub decoded_bytes: Option<u32>,
    pub sha256: Option<String>,
    pub font: Option<FontInfo>,
    pub problem: Option<String>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum AttachmentType {
    Font,
    Graphic,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInventory {
    pub entries: Vec<AttachmentEntry>,
    pub total: u32,
    pub complete: bool,
    /// Conservative decoded-size upper bound for the displayed font records.
    /// A partial inventory must never authorize a change.
    pub font_bytes_upper_bound: u32,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum AttachmentAction {
    Add,
    Replace,
    Remove,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct AttachmentSummary {
    pub action: AttachmentAction,
    pub before: Option<AttachmentEntry>,
    pub after: Option<AttachmentEntry>,
    pub document_bytes: u32,
    pub preview_size_exceeded: bool,
    pub preview_fonts_omitted: bool,
}
pub enum FontEdit<'a> {
    Put {
        replace: Option<u32>,
        name: &'a str,
        bytes: &'a [u8],
    },
    Remove {
        id: u32,
    },
}
pub struct Proposal {
    document: Document,
    source: Source,
    pub summary: AttachmentSummary,
    pub changed: bool,
}
impl Proposal {
    pub fn document(&self) -> &Document {
        &self.document
    }
    pub fn source(&self) -> &Source {
        &self.source
    }
    pub fn into_parts(self) -> (Document, Source) {
        (self.document, self.source)
    }
}

pub fn inspect(
    source: &Source,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<AttachmentInventory> {
    checkpoint()?;
    let script = source
        .ass()
        .ok_or("Attachment inspection requires ASS/SSA subtitles")?;
    let inventory = script.attachments(MAX_ATTACHMENTS);
    let mut result = AttachmentInventory {
        complete: inventory.total == inventory.entries.len(),
        total: number(inventory.total)?,
        entries: Vec::with_capacity(inventory.entries.len()),
        font_bytes_upper_bound: 0,
    };
    for item in inventory.entries {
        checkpoint()?;
        let mut entry = AttachmentEntry {
            id: number(item.id)?,
            name: item.name,
            kind: match item.kind {
                AttachmentKind::Font => AttachmentType::Font,
                AttachmentKind::Graphic => AttachmentType::Graphic,
            },
            encoded_bytes: number(item.encoded_bytes)?,
            decoded_bytes: None,
            sha256: None,
            font: None,
            problem: item.problem.map(str::to_owned),
        };
        if item.kind == AttachmentKind::Font {
            let upper = item
                .encoded_bytes
                .checked_mul(3)
                .ok_or("Font size accounting overflow")?;
            result.font_bytes_upper_bound = result
                .font_bytes_upper_bound
                .checked_add(number(upper / 4)?)
                .ok_or("Font size accounting overflow")?;
            if entry.problem.is_none() {
                // Record interpretation errors remain visible; cancellation stays
                // an operation failure rather than becoming an unsupported row.
                let decoded = parse_with_checkpoint(&mut checkpoint, |check| {
                    fonts::decode(script, item.id, check)
                })?;
                match decoded {
                    Ok(bytes) => {
                        entry.decoded_bytes = Some(number(bytes.len())?);
                        entry.sha256 = Some(format!("{:x}", Sha256::digest(&bytes)));
                        let info = parse_with_checkpoint(&mut checkpoint, |check| {
                            fonts::inspect(&bytes, check)
                        })?;
                        match info {
                            Ok(info) => entry.font = Some(info),
                            Err(error) => entry.problem = Some(error),
                        }
                    }
                    Err(error) => entry.problem = Some(error),
                }
            }
        } else {
            entry
                .problem
                .get_or_insert("Graphic attachments are preserved read-only".into());
        }
        result.entries.push(entry);
    }
    checkpoint()?;
    Ok(result)
}

pub fn propose(
    document: &Document,
    source: &Source,
    edit: FontEdit<'_>,
    checkpoint: impl FnMut() -> Result<()>,
) -> Result<Proposal> {
    propose_detailed(document, source, edit, checkpoint).map_err(|error| error.detail)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AttachmentProblem {
    TooManyCues { limit: u32 },
    TooManyRecords { limit: u32 },
    ReadOnly,
    InvalidFont,
    TotalSize { mib: u32 },
    Other,
}

#[derive(Debug)]
pub struct AttachmentFailure {
    pub problem: AttachmentProblem,
    pub detail: String,
}
impl AttachmentFailure {
    fn new(problem: AttachmentProblem, detail: impl Into<String>) -> Self {
        Self {
            problem,
            detail: detail.into(),
        }
    }
}
impl<T: Into<String>> From<T> for AttachmentFailure {
    fn from(detail: T) -> Self {
        Self::new(AttachmentProblem::Other, detail)
    }
}

/// Preserve the original diagnostic for callers and expose the reason to the UI.
pub fn propose_detailed(
    document: &Document,
    source: &Source,
    edit: FontEdit<'_>,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> std::result::Result<Proposal, AttachmentFailure> {
    checkpoint()?;
    const MAX_CUES: u32 = 100_000;
    if document.cues().len() > MAX_CUES as usize {
        return Err(AttachmentFailure::new(
            AttachmentProblem::TooManyCues { limit: MAX_CUES },
            "Font authoring supports at most 100,000 cues",
        ));
    }
    let script = source
        .ass()
        .ok_or("Font authoring requires ASS/SSA subtitles")?;
    let inventory = inspect(source, &mut checkpoint)?;
    if !inventory.complete {
        return Err(AttachmentFailure::new(
            AttachmentProblem::TooManyRecords {
                limit: MAX_ATTACHMENTS as u32,
            },
            "This document has more than 200 attachment records; its complete inventory cannot be reviewed for font management",
        ));
    }
    let selected = |id| {
        inventory.entries.iter().find(|e| e.id == id).ok_or_else(|| "Font attachment no longer exists".to_owned()).and_then(|entry| {
        if entry.kind != AttachmentType::Font || entry.font.is_none() || entry.problem.is_some() { return Err("This attachment is unsupported or malformed and remains preserved read-only".into()); }
        Ok(entry.clone())
    })
    };
    let (action, before, next, changed, expected_font) = match edit {
        FontEdit::Remove { id } => {
            let before = selected(id)?;
            (
                AttachmentAction::Remove,
                Some(before),
                script.without_font(id as usize)?,
                true,
                None,
            )
        }
        FontEdit::Put {
            replace,
            name,
            bytes,
        } => {
            if replace.is_none() && inventory.entries.len() >= MAX_ATTACHMENTS {
                return Err(AttachmentFailure::new(
                    AttachmentProblem::TooManyRecords {
                        limit: MAX_ATTACHMENTS as u32,
                    },
                    "Adding a font would exceed the limit of 200 attachment records",
                ));
            }
            if !name.rsplit_once('.').is_some_and(|(_, e)| {
                e.eq_ignore_ascii_case("ttf") || e.eq_ignore_ascii_case("otf")
            }) {
                return Err("Use a .ttf or .otf font attachment filename".into());
            }
            if inventory
                .entries
                .iter()
                .any(|entry| entry.kind == AttachmentType::Font && entry.problem.is_some())
            {
                return Err(AttachmentFailure::new(
                    AttachmentProblem::ReadOnly,
                    "Adding or replacing fonts requires a fully supported font inventory; unsupported font records remain preserved read-only",
                ));
            }
            fonts::inspect(bytes, &mut checkpoint)
                .map_err(|e| AttachmentFailure::new(AttachmentProblem::InvalidFont, e))?;
            let before = replace.map(selected).transpose()?;
            let old_upper = before
                .as_ref()
                .map_or(0, |b| (b.encoded_bytes as usize) * 3 / 4);
            if (inventory.font_bytes_upper_bound as usize)
                .saturating_sub(old_upper)
                .checked_add(bytes.len())
                .is_none_or(|total| total > fonts::MAX_TOTAL_FONT_BYTES)
            {
                return Err(AttachmentFailure::new(
                    AttachmentProblem::TotalSize {
                        mib: (fonts::MAX_TOTAL_FONT_BYTES / 1024 / 1024) as u32,
                    },
                    "Font management limits aggregate decoded font data to 8 MiB",
                ));
            }
            let hash = format!("{:x}", Sha256::digest(bytes));
            let changed = before
                .as_ref()
                .is_none_or(|b| b.name != name || b.sha256.as_ref() != Some(&hash));
            let next = if changed {
                let encoded = fonts::encode(bytes, &mut checkpoint)?;
                script.with_font(replace.map(|id| id as usize), name, &encoded)?
            } else {
                script.clone()
            };
            (
                if replace.is_some() {
                    AttachmentAction::Replace
                } else {
                    AttachmentAction::Add
                },
                before,
                next,
                changed,
                Some((name, hash)),
            )
        }
    };
    let (_, preview_fonts_omitted) = preview_header(&next);
    let next = Source::Ass(next);
    crate::subtitle_file::validate_document(document, &next)?;
    let after = if let Some((name, hash)) = expected_font {
        let inspected = inspect(&next, &mut checkpoint)?;
        if !inspected.complete {
            return Err("The edited attachment inventory is incomplete".into());
        }
        let entry = inspected
            .entries
            .into_iter()
            .find(|entry| {
                entry.kind == AttachmentType::Font
                    && entry.name == name
                    && entry.sha256.as_ref() == Some(&hash)
                    && entry.problem.is_none()
                    && before.as_ref().is_none_or(|prior| entry.id == prior.id)
            })
            .ok_or("The edited font is missing from the complete attachment inventory")?;
        Some(entry)
    } else {
        None
    };
    checkpoint()?;
    let length = next.serialized_len(document)?;
    Ok(Proposal {
        document: document.clone(),
        source: next,
        changed,
        summary: AttachmentSummary {
            action,
            before,
            after,
            document_bytes: number(length)?,
            preview_size_exceeded: length > 4 * 1024 * 1024,
            preview_fonts_omitted,
        },
    })
}
fn number(value: usize) -> Result<u32> {
    value
        .try_into()
        .map_err(|_| "Attachment metadata exceeds supported limits".into())
}

// Font parse errors belong in the inventory; cancellation/deadline errors must
// abort the operation even if a caller supplies a nonpersistent checkpoint.
fn parse_with_checkpoint<T>(
    checkpoint: &mut impl FnMut() -> Result<()>,
    parse: impl FnOnce(&mut dyn FnMut() -> Result<()>) -> Result<T>,
) -> Result<Result<T>> {
    let mut interrupted = None;
    let parsed = parse(&mut || {
        let result = checkpoint();
        if let Err(error) = &result {
            interrupted = Some(error.clone());
        }
        result
    });
    match interrupted {
        Some(error) => Err(error),
        None => Ok(parsed),
    }
}
