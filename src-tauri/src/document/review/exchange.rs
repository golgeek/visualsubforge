//! File preparation is off-lock. Adoption checks the review epoch, both subtitle
//! identities and the inspected file digest before publishing one transaction.
use super::discussion::Discussion;
use super::*;
use subtitle_formats::Format;
use translation::context::Origin;
use vsf_application::review_package::{Package, Subtitle};

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub(super) struct PackageLink {
    pub path: String,
    pub sha256: String,
    pub original_name: String,
    pub revised_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    utf16_le: Option<bool>,
}
impl PackageLink {
    pub(super) fn validate(&self) -> Result<()> {
        if self.path.is_empty()
            || self.path.len() > 32768
            || self.path.contains('\0')
            || self.sha256.len() != 64
            || !self
                .sha256
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        {
            return Err("Invalid review package link".into());
        }
        for name in [&self.original_name, &self.revised_name] {
            let ext = name
                .rsplit_once('.')
                .map(|(_, e)| e)
                .ok_or("Invalid review filename")?;
            let format =
                subtitle_formats::Format::from_extension(ext).ok_or("Invalid review filename")?;
            if review_package::safe_name(name, format.extension()) != *name {
                return Err("Unsafe review filename".into());
            }
        }
        Ok(())
    }
}
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ImportCase {
    New,
    Same,
    Different,
}
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ImportChoice {
    Open,
    Merge,
    Keep,
    UseTheirs,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format_mismatch: Option<ReviewFormatMismatch>,
    pub case: ImportCase,
    pub digest: String,
    pub exported_by: String,
    pub exported_at_ms: SafeU64,
}
#[derive(Clone, Copy, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum OutputKind {
    Package,
    Report,
    Readable,
}
impl Loaded {
    fn working_bytes(&self) -> Result<Vec<u8>> {
        if !self.editor.dirty() && !self.recovered && !self.resynced {
            if let Some(le) = self
                .path
                .is_none()
                .then(|| self.review.package.as_ref()?.utf16_le)
                .flatten()
            {
                let text = std::str::from_utf8(&self.saved_bytes).map_err(|e| e.to_string())?;
                let mut bytes = if le { vec![255, 254] } else { vec![254, 255] };
                bytes.extend(
                    text.encode_utf16()
                        .flat_map(|u| if le { u.to_le_bytes() } else { u.to_be_bytes() }),
                );
                return Ok(bytes);
            }
            Ok(self.saved_bytes.clone())
        } else {
            Ok(self
                .source()
                .serialize(self.editor.document())?
                .into_bytes())
        }
    }
}
#[derive(Default)]
pub(super) struct ReportContent {
    pub include_unchanged: bool,
    pub reference_epoch: Option<SafeU64>,
}

impl Documents {
    fn inspect_revision(
        &self,
        key: ReviewKey,
        p: &Package,
        incoming: &subtitle_formats::Parsed,
        align_for_adoption: bool,
    ) -> Result<(ImportCase, Option<engine::Comparison>)> {
        let captured = {
            let store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(key)?;
            store
                .loaded
                .as_ref()
                .filter(|local| {
                    local.review.reference.reference.as_ref().is_some_and(|r| {
                        r.reference.fingerprint() == p.original.sha256
                            && r.reference.legacy_codec() == p.original.codec
                    })
                })
                .map(|local| (local.editor.document().clone(), local.source().clone()))
        };
        let Some((document, source)) = captured else {
            return Ok((ImportCase::New, None));
        };
        if source.format() != incoming.source.format() {
            return Ok((ImportCase::Different, None));
        }
        let local = source.serialize(&document)?;
        let peer = incoming.source.serialize(&incoming.document)?;
        if record_lines(&local).eq(record_lines(&peer)) {
            return Ok((ImportCase::Same, None));
        }
        if !align_for_adoption {
            return Ok((ImportCase::Different, None));
        }
        // Alignment supplies local cue IDs only when the user adopts the peer's content.
        let comparison = engine::compare_sources(
            document.cues(),
            &source,
            incoming.document.cues(),
            &incoming.source,
            engine::Options {
                tolerance_ms: 0,
                ignore_whitespace: false,
                ignore_tags: false,
                ignore_line_breaks: false,
            },
            || Ok(()),
        )?;
        Ok((ImportCase::Different, Some(comparison)))
    }
}

// Compare serialized content after decoding so format-specific records and
// their order participate. Preserve blank records and a missing final newline.
fn record_lines(text: &str) -> impl Iterator<Item = &str> {
    text.strip_prefix('\u{feff}')
        .unwrap_or(text)
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
}

pub(super) fn reference(path: &Path, sub: &Subtitle) -> Result<ReferenceFile> {
    let selected = std::path::absolute(path).map_err(|e| e.to_string())?;
    let path = selected.canonicalize().map_err(|e| e.to_string())?;
    let origin = Origin { selected, path };
    origin.validate()?;
    Ok(ReferenceFile {
        origin,
        reference: vsf_application::translation::Reference::from_embedded(sub)?,
        offset: Default::default(),
    })
}
impl Context {
    pub(crate) fn verify_source(&self) -> Result<()> {
        if let Some(link) = &self.package {
            let p = vsf_application::review_file::read(Path::new(&link.path))?;
            if p.original.sha256 != link.sha256
                || self
                    .reference
                    .reference
                    .as_ref()
                    .is_some_and(|r| r.reference.legacy_codec() != p.original.codec)
            {
                return Err("Review package original changed".into());
            }
            Ok(())
        } else {
            self.reference.verify_project_reference()
        }
    }
    pub(crate) fn suggestion(&self) -> Option<PathBuf> {
        let link = self.package.as_ref()?;
        Some(Path::new(&link.path).with_file_name(&link.revised_name))
    }
}
impl Documents {
    pub(super) fn import_review(
        &self,
        key: ReviewKey,
        path: &Path,
        accept: Option<(&str, ImportChoice, bool)>,
    ) -> Result<ReviewReply> {
        let (p, digest) = vsf_application::review_file::read_identified(path)?;
        let incoming = p.revised.parsed()?;
        let (case, comparison) = self.inspect_revision(
            key,
            &p,
            &incoming,
            matches!(accept, Some((_, ImportChoice::UseTheirs, _))),
        )?;
        let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
        store.check_review_key(key)?;
        let revised_format =
            Format::from_extension(&p.revised.format).ok_or("Unknown revised format")?;
        let format_mismatch = store.loaded.as_ref().and_then(|loaded| {
            ReviewFormatMismatch::between(loaded.source().format(), revised_format)
        });
        let Some((expected, choice, discard)) = accept else {
            let mut r = store.review_reply(None, 0, 0, None)?;
            r.inspection = Some(Inspection {
                format_mismatch,
                case,
                digest,
                exported_by: p.exported_by,
                exported_at_ms: p.exported_at_ms.try_into()?,
            });
            return Ok(r);
        };
        if digest != expected {
            return Err("Review package changed after inspection".into());
        }
        match (case, choice) {
            (ImportCase::New, ImportChoice::Open)
            | (ImportCase::Same, ImportChoice::Merge)
            | (ImportCase::Different, ImportChoice::Keep) => {}
            (ImportCase::Different, ImportChoice::UseTheirs) => {
                if let Some(mismatch) = format_mismatch {
                    return Err(ReviewSource::Package.reason(&mismatch));
                }
            }
            (ImportCase::Different, ImportChoice::Open) if format_mismatch.is_some() => {}
            _ => return Err("Review changed; inspect the package again".into()),
        }
        let checkpoint = store.checkpoint_key();
        let prior = if matches!(choice, ImportChoice::Open) {
            store.check_discard(discard)?;
            Discussion::default()
        } else {
            store.loaded_mut()?.review.discussion.clone()
        };
        drop(store);
        let threads = review_package::merge(&prior.threads, &p.threads)?;
        let before: usize = prior.threads.iter().map(|t| t.messages.len()).sum();
        let added = threads.iter().map(|t| t.messages.len()).sum::<usize>() - before;
        let resolved_before: std::collections::BTreeSet<_> = prior
            .threads
            .iter()
            .filter(|t| t.resolved())
            .map(|t| &t.id)
            .collect();
        let resolved = threads
            .iter()
            .filter(|t| t.resolved() && !resolved_before.contains(&t.id))
            .count();
        let mut exported = prior.exported;
        exported.extend(
            p.threads
                .iter()
                .flat_map(|t| t.messages.iter().map(|m| m.id.clone())),
        );
        let discussion = Discussion {
            threads,
            exported,
            round: prior.round.max(p.round),
        };
        let target =
            matches!(choice, ImportChoice::Open | ImportChoice::UseTheirs).then_some(incoming);
        let original = matches!(choice, ImportChoice::Open)
            .then(|| reference(path, &p.original))
            .transpose()?;
        let baseline = if original.is_some() {
            let bytes = p.revised.decode()?;
            let utf16_le = match bytes.get(..2) {
                Some([255, 254]) => Some(true),
                Some([254, 255]) => Some(false),
                _ => None,
            };
            Some((
                if p.revised.codec.is_some() {
                    bytes
                } else {
                    p.revised.text(&bytes)?.into_owned()
                },
                utf16_le,
            ))
        } else {
            None
        };
        let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
        store.check_review_key(key)?;
        if store.checkpoint_key() != checkpoint {
            return Err("Workspace changed while opening review".into());
        }
        if target.is_none() && store.loaded_mut()?.review.discussion == discussion {
            let snapshot = store.snapshot();
            let mut reply = store.review_reply(Some(snapshot), 0, 0, None)?;
            reply.notice = Some(ReviewImportCounts::default());
            return Ok(reply);
        }
        let anchors_changed =
            target.is_none() && !discussion.same_anchors(&store.loaded_mut()?.review.discussion);
        store.prospective_review_epoch()?;
        if let (Some(original), Some((saved_bytes, utf16_le))) = (original, baseline) {
            let parsed = target.ok_or("Missing embedded working document")?;
            let link = PackageLink {
                path: original.origin.path.to_string_lossy().into(),
                sha256: p.original.sha256,
                original_name: p.original.name,
                revised_name: p.revised.name,
                utf16_le,
            };
            store.loaded = Some(Loaded {
                decoding: p
                    .revised
                    .codec
                    .map(vsf_application::encoding::Decoding::confirmed),
                groups: Default::default(),
                editor: Editor::with_properties(parsed.document, parsed.source),
                path: None,
                saved_bytes,
                recovered: false,
                resynced: false,
                translation: Default::default(),
                stl: None,
                extracted_from: None,
                review: Context {
                    scenes: Default::default(),
                    baseline: None,
                    reference: translation::Context {
                        memory: None,
                        languages: Default::default(),
                        reference: Some(original),
                        dirty: true,
                        copied_from: None,
                    },
                    options: p.options,
                    discussion,
                    package: Some(link),
                },
            });
            store.generation += 1;
        } else {
            let l = store.loaded_mut()?;
            if let Some(parsed) = target {
                let mut ids = vec![None; parsed.document.cues().len()];
                for row in &comparison.ok_or("Missing review alignment")?.changes {
                    if let ([local], [incoming]) = (&row.original[..], &row.revised[..]) {
                        ids[incoming.source_index as usize] = Some(CueId(local.cue_id));
                    }
                }
                let cues = parsed
                    .document
                    .cues()
                    .iter()
                    .zip(ids)
                    .map(|(c, id)| subtitle_core::CueReplacement {
                        id,
                        start: c.start(),
                        end: c.end(),
                        text: c.text().into(),
                        metadata: c.metadata().cloned(),
                    })
                    .collect();
                let bytes = p.revised.decode()?;
                let text = p.revised.text(&bytes)?;
                let text = std::str::from_utf8(&text).map_err(|e| e.to_string())?;
                l.editor
                    .replace_document(key.revision.get(), cues, |document| {
                        let source = Source::bind_to_document(text, revised_format, document)?;
                        vsf_application::subtitle_file::validate_document(document, &source)?;
                        Ok(source)
                    })?;
            }
            l.review.discussion = discussion;
            l.review.reference.dirty = true;
        }
        if matches!(choice, ImportChoice::Open | ImportChoice::UseTheirs) {
            store.next_review_epoch()?;
            store.invalidate_checks()
        } else {
            store.advance_review_context(key, anchors_changed)?
        }
        let snapshot = store.snapshot();
        let mut r = store.review_reply(Some(snapshot), 0, 0, None)?;
        // A validated package is bounded to 100,000 messages in 10,000 threads.
        r.notice = Some(ReviewImportCounts {
            added: added as u32,
            resolved: resolved as u32,
        });
        Ok(r)
    }
    pub(super) fn publish_review(
        &self,
        key: ReviewKey,
        path: &Path,
        kind: OutputKind,
        author: &str,
        offset_minutes: i16,
        content: ReportContent,
    ) -> Result<ReviewReply> {
        let ReportContent {
            include_unchanged,
            reference_epoch,
        } = content;
        if matches!(kind, OutputKind::Package) && reference_epoch.is_some() {
            return Err("Translation context is available only in HTML".into());
        }
        let importable = !matches!(kind, OutputKind::Readable);
        let (checkpoint, comparison, p, scenes, line_limit, reference) = {
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(key)?;
            let c = if matches!(kind, OutputKind::Package) {
                None
            } else {
                Some(store.comparison(key)?.clone())
            };
            let l = store.loaded.as_ref().ok_or("Open subtitles")?;
            let r = &l.review;
            l.translation.protect(path)?;
            r.reference.protect(path)?;
            let orig = r.reference.reference.as_ref().ok_or("Attach an original")?;
            let original_name = r
                .package
                .as_ref()
                .map(|p| p.original_name.as_str())
                .or_else(|| orig.origin.path.file_name()?.to_str())
                .unwrap_or("Original");
            let revised_name = l
                .path
                .as_ref()
                .and_then(|p| p.file_name()?.to_str())
                .or_else(|| r.package.as_ref().map(|p| p.revised_name.as_str()))
                .unwrap_or("Untitled");
            let p = Package {
                format: "visualsubforge-review".into(),
                version: 1,
                round: if importable {
                    r.discussion
                        .round
                        .checked_add(1)
                        .ok_or("Review round exhausted")?
                } else {
                    r.discussion.round
                },
                exported_by: author.into(),
                exported_at_ms: now_ms()?,
                original: orig.reference.embedded(original_name),
                revised: Subtitle::capture(revised_name, l.source().format(), &l.working_bytes()?)
                    .with_codec(
                        l.decoding
                            .filter(|_| !l.editor.dirty() && !l.recovered && !l.resynced)
                            .map(|d| d.codec),
                    ),
                options: r.options.clone(),
                threads: r.discussion.threads.clone(),
            };
            (
                store.checkpoint_key(),
                c,
                p,
                r.scenes.clone(),
                store
                    .quality
                    .context()
                    .profile
                    .rules
                    .lines
                    .maximum_characters,
                reference_epoch
                    .map(|epoch| store.review_reference(epoch))
                    .transpose()?,
            )
        };
        let data = if let Some(c) = comparison {
            let mut sections = review_package::sections(
                &p,
                &c,
                matches!(kind, OutputKind::Report),
                offset_minutes,
            )?;
            sections.scene_cuts = scenes;
            sections.line_limit = Some(line_limit);
            if let Some(file) = reference {
                engine::ReferenceContext::new(&file.reference, file.offset).include_in_report(
                    &c,
                    include_unchanged,
                    &mut sections,
                )?;
            }
            engine::html(
                &c,
                &engine::ReportOptions {
                    original_name: &p.original.name,
                    revised_name: &p.revised.name,
                    original_format: Format::from_extension(&p.original.format)
                        .ok_or("Unknown original format")?,
                    revised_format: Format::from_extension(&p.revised.format)
                        .ok_or("Unknown revised format")?,
                    date: &review_package::report_date(p.exported_at_ms, offset_minutes)?,
                    include_unchanged,
                },
                &sections,
            )
            .into_bytes()
        } else {
            p.write()?
        };
        if !matches!(kind, OutputKind::Package) {
            review_package::check_report_size(data.len())?;
        }
        let path = vsf_application::new_output::resolve(path).map_err(|e| e.to_string())?;
        let prepared = vsf_application::atomic_file::prepare(&path, &data)?;
        let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
        store.check_review_key(key)?;
        if store.checkpoint_key() != checkpoint {
            return Err("Workspace changed while exporting".into());
        }
        if !importable {
            prepared.commit_new()?;
            return store.review_reply(None, 0, 0, None);
        }
        store.prospective_review_epoch()?;
        prepared.commit_new()?;
        let r = &mut store.loaded_mut()?.review;
        r.discussion.round = p.round;
        r.discussion.exported.extend(
            p.threads
                .iter()
                .flat_map(|t| t.messages.iter().map(|m| m.id.clone())),
        );
        r.reference.dirty = true;
        store.advance_review_context(key, false)?;
        store.review_reply(None, 0, 0, None)
    }
}
