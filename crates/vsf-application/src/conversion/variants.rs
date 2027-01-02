//! One immutable release plan per review. Stage every output before publishing
//! any. A late race is reported for each affected file, never overwritten.
mod destination;
mod substitution;
use super::{
    ConversionFormat, ConversionIssue, ConversionOptions, ConversionPrecision, ConversionSeverity,
    release::{self, SrtFlavor},
};
use crate::{
    Result,
    encoding::{Codec, LEGACY},
    new_output, subtitle_file,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};
use subtitle_core::{Cue, Document, Role};
use subtitle_formats::{Format, Source};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ReleaseScope {
    All,
    Speech,
    SignsAndSongs,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseVariant {
    pub enabled: bool,
    pub pattern: String,
    pub codec: Codec,
    // None selects ASS.
    pub srt: Option<SrtFlavor>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseRecipe {
    pub files: Vec<ReleaseVariant>,
    pub precision: ConversionPrecision,
    pub scope: ReleaseScope,
}

fn filename(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    !stem.is_empty()
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !matches!(
            stem.as_bytes(),
            [b'C', b'O', b'M', b'0'..=b'9'] | [b'L', b'P', b'T', b'0'..=b'9']
        )
        && name.len() <= 255
        && !name.ends_with(['.', ' '])
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
}
impl ReleaseRecipe {
    pub fn validate(&self) -> Result<()> {
        if !(1..=4).contains(&self.files.len()) || !self.files.iter().any(|f| f.enabled) {
            return Err("Select one to four outputs.".into());
        }
        for f in &self.files {
            if f.codec != Codec::Utf8 && !LEGACY.contains(&f.codec) {
                return Err("Choose UTF-8 or a supported legacy encoding.".into());
            }
            if !filename(&f.pattern)
                || f.pattern.matches("{episode}").count() != 1
                || f.pattern.replace("{episode}", "").contains(['{', '}'])
                || !f
                    .pattern
                    .to_ascii_lowercase()
                    .ends_with(if f.srt.is_some() { ".srt" } else { ".ass" })
            {
                return Err(
                    "Use one {episode} and a matching extension in each filename pattern.".into(),
                );
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseChange {
    pub all: bool,
    pub index: u32,
    pub cue_id: String,
    pub original: String,
    pub before: String,
    pub replacement: String,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReleaseFile {
    pub index: u32,
    pub name: String,
    pub path: String,
    pub existing: Option<String>,
    pub cues: u32,
    pub sample: Option<String>,
    pub issues: Vec<ConversionIssue>,
    pub errors: Vec<String>,
    pub loss_count: u32,
    pub losses: Vec<String>,
    pub proposal: Option<ReleaseChange>,
    pub changes: Vec<String>,
    pub bytes: u32,
}
impl ReleaseFile {
    fn blocked(&self) -> bool {
        !self.errors.is_empty()
            || self.loss_count > 0
            || self
                .issues
                .iter()
                .any(|i| i.severity == ConversionSeverity::Blocked)
    }
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReleaseSummary {
    pub blocked: bool,
    pub omitted: u32,
    pub omitted_ids: Vec<String>,
    pub files: Vec<ReleaseFile>,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReleaseWrite {
    pub index: u32,
    pub name: String,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReleaseRequest {
    pub folder: String,
    pub episode: String,
    pub recipe: ReleaseRecipe,
    pub sample_id: String,
    pub loss_offset: u32,
    #[serde(default)]
    pub changes: Vec<ReleaseChange>,
    #[serde(default)]
    pub approvals: Vec<String>,
}

pub struct Plan {
    pub summary: ReleaseSummary,
    outputs: Vec<(PathBuf, Vec<u8>)>,
    protected: Vec<PathBuf>,
}
pub struct Staged(Vec<(u32, String, destination::Target)>);
impl Staged {
    pub fn publish(self) -> Vec<ReleaseWrite> {
        self.0
            .into_iter()
            .map(|(index, name, file)| ReleaseWrite {
                index,
                name,
                error: file.commit().err(),
            })
            .collect()
    }
}
impl Plan {
    pub fn stage(self, mut check: impl FnMut() -> Result<()>) -> Result<Staged> {
        if self.summary.blocked || self.outputs.len() != self.summary.files.len() {
            return Err("Fix blocked outputs and review again.".into());
        }
        let mut files = Vec::new();
        for ((path, data), view) in self.outputs.into_iter().zip(self.summary.files) {
            check()?;
            let file = destination::Target::stage(path, view.existing, &data, &mut check)?;
            files.push((view.index, view.name, file));
        }
        // Verify all replacements after staging and before the document lock.
        for (_, _, file) in &mut files {
            check()?;
            file.verify(&self.protected)?;
        }
        Ok(Staged(files))
    }
}

// Scan only failed encodings. Keep a bounded, pageable list with line numbers,
// source cue IDs and Unicode scalars, including losses outside Dialogue rows.
fn encoding_losses(
    view: &mut ReleaseFile,
    codec: Codec,
    text: &str,
    parsed: &subtitle_formats::Parsed,
    ids: &[subtitle_core::CueId],
    offset: u32,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<()> {
    let mut cues = HashMap::new();
    if let Some(script) = parsed.source.ass() {
        for (cue, id) in parsed.document.cues().iter().zip(ids) {
            if let Some(line) = script.event_line(cue.id()) {
                cues.insert(line, id.0);
            }
        }
    }
    let mut cache = HashMap::new();
    let mut index = 0;
    for (row, line) in text.lines().enumerate() {
        check()?;
        let source_id = if parsed.source.ass().is_some() {
            cues.get(&(row + 1)).copied()
        } else {
            ids.get(index).map(|id| id.0)
        };
        if line.is_empty() {
            index += 1;
        }
        for (at, c) in line.char_indices() {
            if c.is_ascii() {
                continue;
            }
            if cache.len() > 4096 {
                cache.clear()
            }
            if !*cache
                .entry(c)
                .or_insert_with(|| codec.unsupported(c.encode_utf8(&mut [0; 4])).is_some())
            {
                continue;
            }
            view.loss_count += 1;
            if view.loss_count > offset && view.losses.len() < 40 {
                let start = line[..at]
                    .char_indices()
                    .rev()
                    .nth(20)
                    .map_or(0, |(i, _)| i);
                let context: String = line[start..].chars().take(50).collect();
                let id = source_id.map(|n| format!("#{n} ")).unwrap_or_default();
                view.losses.push(format!(
                    "{id}L{} · U+{:04X} {c} · {context}",
                    row + 1,
                    c as u32
                ));
            }
        }
    }
    Ok(())
}

fn make_file(
    view: &mut ReleaseFile,
    source: &Source,
    doc: &Document,
    request: &ReleaseRequest,
    variant: &ReleaseVariant,
    check: &mut impl FnMut() -> Result<()>,
) -> Result<Vec<u8>> {
    let mut ids: Vec<_> = doc.cues().iter().map(Cue::id).collect();
    let (text, ext) = if let Some(mode) = variant.srt {
        let record = release::project(doc, source, mode, &mut *check)?;
        ids = record.document.cues().iter().map(Cue::id).collect();
        view.issues = record.report.issues;
        (record.output, "srt")
    } else if source.format() == Format::Ass {
        let release = subtitle_formats::ass::release_events(&source.serialize(doc)?)?;
        if release.reordered {
            view.issues.push(ConversionIssue {
                code: "ass_columns".into(),
                message: "Events use standard ASS column order. Listed custom columns are omitted."
                    .into(),
                count: release.omitted.len().max(1) as u32,
                severity: if release.omitted.is_empty() {
                    ConversionSeverity::Notice
                } else {
                    ConversionSeverity::Loss
                },
                examples: release
                    .omitted
                    .into_iter()
                    .take(8)
                    .map(|name| super::ConversionExample {
                        cue_id: None,
                        detail: name.chars().take(240).collect(),
                    })
                    .collect(),
            });
        }
        (Some(release.text), "ass")
    } else {
        let record = super::propose(
            doc,
            source,
            ConversionOptions {
                target: ConversionFormat::Ass,
                precision: request.recipe.precision,
            },
            &mut *check,
        )?;
        view.issues = record.report.issues;
        let text = match record.output {
            Some(super::Payload::Text(text)) => Some(text),
            Some(super::Payload::Binary(_)) => return Err("Expected an ASS text export.".into()),
            None => None,
        };
        (text, "ass")
    };
    view.cues = ids.len() as u32;
    let Some(text) = text else { return Ok(vec![]) };
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let mut parsed = subtitle_file::parse_document(text.as_bytes(), Some(ext))?;
    if parsed.document.cues().len() != ids.len() {
        return Err("Release changed the number of cues.".into());
    }
    if ext == "ass"
        && source.format() == Format::Ass
        && doc
            .cues()
            .iter()
            .zip(parsed.document.cues())
            .any(|(a, b)| a.start() != b.start() || a.end() != b.end() || a.text() != b.text())
    {
        return Err("The ASS release changed source text or timing.".into());
    }
    let edited = substitution::apply(
        view,
        &mut parsed,
        &ids,
        variant.codec,
        &request.changes,
        check,
    )?;
    let text = edited.as_deref().unwrap_or(text);
    view.sample = ids
        .iter()
        .position(|id| id.0.to_string() == request.sample_id)
        .map(|i| {
            let cue = &parsed.document.cues()[i];
            let clipped: String = cue.text().chars().take(300).collect();
            format!("{}–{} ms · {clipped}", cue.start().get(), cue.end().get())
        });
    let bytes = match variant.codec.encode_checked(text) {
        Ok(bytes) => bytes,
        Err(crate::encoding::EncodeError::TooLarge(_)) => return Err("tooLarge".into()),
        Err(crate::encoding::EncodeError::Unrepresentable) => {
            substitution::suggest(view, &parsed, &ids, variant.codec, check)?;
            encoding_losses(
                view,
                variant.codec,
                text,
                &parsed,
                &ids,
                request.loss_offset,
                check,
            )?;
            return Err("encoding".into());
        }
    };
    check()?;
    let (reopened, _) = subtitle_file::import_document(&bytes, Some(ext), Some(variant.codec))?;
    if reopened.document != parsed.document {
        return Err("Reopened release does not match the reviewed cues.".into());
    }
    view.bytes = bytes.len() as u32;
    Ok(bytes)
}

pub fn prepare(
    document: &Document,
    source: &Source,
    request: &ReleaseRequest,
    protected: &[PathBuf],
    mut check: impl FnMut() -> Result<()>,
) -> Result<Plan> {
    check()?;
    if request.changes.len() > 128 {
        return Err("substitution".into());
    }
    request.recipe.validate().map_err(|_| "pattern")?;
    if source.format() == Format::WebVtt
        || !filename(&request.episode)
        || request.episode.contains(['{', '}'])
        || request.sample_id.len() > 20
    {
        return Err("episode".into());
    }
    if !Path::new(&request.folder).is_absolute() {
        return Err("folder".into());
    }
    let mut omitted = 0;
    let mut omitted_ids = vec![];
    let filtered;
    let doc = if request.recipe.scope == ReleaseScope::All {
        document
    } else {
        filtered = Document::new(
            document
                .cues()
                .iter()
                .filter(|cue| {
                    let speech = cue.assignment().is_none_or(|a| a.role == Role::Speech);
                    let keep = speech == (request.recipe.scope == ReleaseScope::Speech);
                    if !keep {
                        omitted += 1;
                        if omitted_ids.len() < 40 {
                            omitted_ids.push(cue.id().0.to_string())
                        }
                    }
                    keep
                })
                .cloned()
                .collect(),
        )?;
        &filtered
    };
    if doc.cues().is_empty() {
        return Err("empty".into());
    }
    let mut files = vec![];
    let mut outputs: Vec<(PathBuf, Vec<u8>)> = vec![];
    for (index, variant) in request
        .recipe
        .files
        .iter()
        .enumerate()
        .filter(|(_, f)| f.enabled)
    {
        check()?;
        let name = variant.pattern.replace("{episode}", &request.episode);
        if !filename(&name) {
            return Err("pattern".into());
        }
        let mut view = ReleaseFile {
            index: index as u32,
            name,
            path: String::new(),
            existing: None,
            cues: 0,
            sample: None,
            issues: vec![],
            errors: vec![],
            loss_count: 0,
            losses: vec![],
            bytes: 0,
            proposal: None,
            changes: vec![],
        };
        let raw = Path::new(&request.folder).join(&view.name);
        let path = match new_output::location(&raw) {
            Ok(path) => path,
            Err(_) => {
                view.errors.push("folder".into());
                raw
            }
        };
        view.path = path.display().to_string();
        if view.errors.is_empty() {
            match destination::inspect(&path, protected) {
                Ok(Some(id)) => {
                    if !request.approvals.contains(&id) {
                        view.errors.push("exists".into());
                    }
                    view.existing = Some(id);
                }
                Ok(None) => {}
                Err(error) => view.errors.push(error),
            }
        }
        if outputs
            .iter()
            .any(|(target, _)| new_output::equivalent_name(target, &path))
        {
            view.errors.push("duplicate".into())
        }
        let bytes =
            make_file(&mut view, source, doc, request, variant, &mut check).unwrap_or_else(|e| {
                view.errors.push(match e.as_str() {
                    "substitution" | "encoding" | "tooLarge" => e,
                    _ => "invalidOutput".into(),
                });
                vec![]
            });
        check()?;
        outputs.push((path, bytes));
        files.push(view);
    }
    if request.approvals.len() > 4
        || request
            .approvals
            .iter()
            .any(|id| !files.iter().any(|f| f.existing.as_ref() == Some(id)))
    {
        return Err("changed".into());
    }
    let blocked = files.iter().any(ReleaseFile::blocked);
    if blocked {
        outputs.clear()
    }
    Ok(Plan {
        summary: ReleaseSummary {
            blocked,
            omitted,
            omitted_ids,
            files,
        },
        outputs,
        protected: protected.to_vec(),
    })
}
