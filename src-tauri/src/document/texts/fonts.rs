//! Font inspection and proposals share the text/style review worker. Captured
//! bytes become immutable source properties; acceptance never rereads the file.
use super::*;
use crate::font_review::{FontOperation, FontProblem, FontReview};
use std::{fs, io::Read};
use vsf_application::authoring::{attachments as fonts, fonts::MAX_FONT_BYTES};

fn failure(problem: FontProblem, detail: impl ToString) -> WorkerFailure {
    WorkerFailure {
        reason: WorkerReason::Font(problem),
        detail: detail.to_string(),
    }
}

pub(super) enum PreparedFont {
    Inventory(fonts::AttachmentInventory),
    Audit(crate::font_audit::FontAudit),
    VideoFonts(Vec<media_analysis::subtitle_tracks::FontAttachment>),
    Edit(Box<fonts::Proposal>),
}
impl Documents {
    pub(crate) fn font_start(
        &self,
        generation: u64,
        revision: u64,
        operation: FontOperation,
    ) -> Result<u64> {
        if let FontOperation::Add { path }
        | FontOperation::Replace { path, .. }
        | FontOperation::Audit { video: Some(path) }
        | FontOperation::VideoFonts { path }
        | FontOperation::EmbedVideoFont { path, .. } = &operation
            && (path.is_empty() || path.len() > 32_768)
        {
            return Err("Choose a font file with a supported path length".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        if !key.loaded || key.generation.get() != generation || key.revision.get() != revision {
            return Err("Subtitles changed before font review; try again".into());
        }
        store.texts.ensure_idle()?;
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        if loaded.source().ass().is_none() {
            return Err("Font attachments require ASS/SSA subtitles".into());
        }
        // Inspection needs no cue clone. Proposal captures stay inside the same
        // admission boundary, so a rejected concurrent start allocates none.
        let document = (!matches!(operation, FontOperation::Inspect))
            .then(|| loaded.editor.document().clone());
        let source = loaded.source().clone();
        let profile = store.quality.context().profile;
        let request = operation.clone();
        store
            .texts
            .launch_detailed(key, Request::Font(operation), profile, move |cancel| {
                let start = Instant::now();
                let mut checkpoint = || {
                    if cancel.load(Ordering::Relaxed) {
                        return Err("Font review cancelled".into());
                    }
                    if start.elapsed() > Duration::from_secs(10) {
                        return Err("Font review exceeded its 10 second deadline".into());
                    }
                    Ok(())
                };
                if matches!(request, FontOperation::Inspect) {
                    return fonts::inspect(&source, checkpoint)
                        .map(PreparedFont::Inventory)
                        .map(Prepared::Font)
                        .map_err(WorkerFailure::from);
                }
                let token = media_analysis::Cancellation::from_flag(cancel.clone());
                if let FontOperation::Audit { video } = &request {
                    return crate::font_audit::scan(
                        document.as_ref().ok_or("Missing document")?,
                        &source,
                        video.as_deref(),
                        &token,
                        checkpoint,
                    )
                    .map(PreparedFont::Audit)
                    .map(Prepared::Font)
                    .map_err(WorkerFailure::from);
                }
                if let FontOperation::VideoFonts { path } = &request {
                    let listing = media_analysis::subtitle_tracks::list(
                        &media_analysis::Tools::discover()
                            .map_err(|e| failure(FontProblem::Tools, e))?,
                        Path::new(path),
                        &token,
                        Duration::from_secs(10),
                    )
                    .map_err(|e| failure(FontProblem::Video, e))?;
                    checkpoint()?;
                    return Ok(Prepared::Font(PreparedFont::VideoFonts(listing.fonts)));
                }
                let data;
                let edit = match &request {
                    FontOperation::Add { path } | FontOperation::Replace { path, .. } => {
                        data = read_font(Path::new(path), &mut checkpoint)?;
                        fonts::FontEdit::Put {
                            replace: if let FontOperation::Replace { id, .. } = request {
                                Some(id)
                            } else {
                                None
                            },
                            name: &data.0,
                            bytes: &data.1,
                        }
                    }
                    FontOperation::EmbedVideoFont { path, index } => {
                        let bytes = media_analysis::subtitle_tracks::extract_font(
                            &media_analysis::Tools::discover()
                                .map_err(|e| failure(FontProblem::Tools, e))?,
                            Path::new(path),
                            *index,
                            &token,
                            Duration::from_secs(10),
                        )
                        .map_err(|e| failure(FontProblem::Extraction, e))?;
                        checkpoint()?;
                        let extension = if bytes.starts_with(b"OTTO") {
                            "otf"
                        } else {
                            "ttf"
                        };
                        data = (format!("video-font-{index}.{extension}"), bytes);
                        fonts::FontEdit::Put {
                            replace: None,
                            name: &data.0,
                            bytes: &data.1,
                        }
                    }
                    FontOperation::VideoFonts { .. } => {
                        return Err("Font listing was already handled".into());
                    }
                    FontOperation::Remove { id } => fonts::FontEdit::Remove { id: *id },
                    FontOperation::Inspect | FontOperation::Audit { .. } => {
                        return Err("Font inspection was already handled".into());
                    }
                };
                fonts::propose_detailed(
                    document
                        .as_ref()
                        .ok_or("Font proposal capture is unavailable")?,
                    &source,
                    edit,
                    checkpoint,
                )
                .map_err(|e| failure(FontProblem::Attachment { reason: e.problem }, e.detail))
                .map(Box::new)
                .map(PreparedFont::Edit)
                .map(Prepared::Font)
            })
    }
    pub(crate) fn font_view(&self, id: u64) -> Result<FontReview> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        let closed = store.texts.closed;
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id)
            .ok_or("Font review was replaced")?;
        let Request::Font(operation) = &job.operation else {
            return Err("This proposal belongs to another document review".into());
        };
        let operation = operation.clone();
        job.refresh();
        let (inventory, proposal) = match &job.proposal {
            Some(Prepared::Font(PreparedFont::Inventory(list))) => (Some(list.clone()), None),
            Some(Prepared::Font(PreparedFont::Edit(proposal))) => (None, Some(proposal)),
            _ => (None, None),
        };
        Ok(FontReview {
            id: id.try_into()?,
            key: job.key,
            phase: phase(job, closed),
            operation,
            inventory,
            audit: match &job.proposal {
                Some(Prepared::Font(PreparedFont::Audit(audit))) => Some(audit.clone()),
                _ => None,
            },
            video_fonts: match &job.proposal {
                Some(Prepared::Font(PreparedFont::VideoFonts(fonts))) => Some(fonts.clone()),
                _ => None,
            },
            summary: proposal.map(|p| p.summary.clone()),
            changed: proposal.is_some_and(|p| p.changed),
            error: job.diagnostic(),
            problem: job.error.as_ref().and_then(|e| match e.reason {
                WorkerReason::Font(problem) => Some(problem),
                _ => None,
            }),
        })
    }
    pub(crate) fn font_cancel(&self, id: u64) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id && matches!(j.operation, Request::Font(_)))
        {
            job.cancel();
        }
        Ok(())
    }
    pub(crate) fn font_accept(&self, id: u64) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        if store.texts.closed {
            return Err("Document review is shutting down".into());
        }
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id && matches!(j.operation, Request::Font(_)))
            .ok_or("Font proposal was replaced")?;
        job.refresh();
        if job.key != key || job.stale || job.cancel.load(Ordering::Relaxed) || job.accepted {
            return Err("Font proposal is no longer current; create a new preview".into());
        }
        if !matches!(&job.proposal, Some(Prepared::Font(PreparedFont::Edit(_)))) {
            return Err(
                "Wait for a completed font change preview; inspection alone cannot be accepted"
                    .into(),
            );
        }
        let Some(Prepared::Font(PreparedFont::Edit(proposal))) = job.proposal.take() else {
            unreachable!("proposal kind checked above")
        };
        let (document, source) = proposal.into_parts();
        if let Err(error) = store.loaded_mut()?.editor.apply_document(
            key.revision.get(),
            document,
            source,
            vsf_application::subtitle_file::validate_document,
        ) {
            let error = error.to_string();
            if let Some(job) = &mut store.texts.job {
                job.error = Some(error.clone().into());
            }
            return Err(error);
        }
        if let Some(job) = &mut store.texts.job {
            job.accepted = true;
        }
        store.invalidate_checks();
        Ok(store.snapshot())
    }
}

fn read_font(
    path: &Path,
    checkpoint: &mut impl FnMut() -> Result<()>,
) -> std::result::Result<(String, Vec<u8>), WorkerFailure> {
    const MAX_FILENAME: u32 = 128;
    let filename = FontProblem::Filename {
        bytes: MAX_FILENAME,
    };
    let size = FontProblem::FileSize {
        mib: (MAX_FONT_BYTES / 1024 / 1024) as u32,
    };
    checkpoint()?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| failure(filename, "Font filename must be UTF-8"))?;
    if name.len() > MAX_FILENAME as usize
        || !path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("ttf") || e.eq_ignore_ascii_case("otf"))
    {
        return Err(failure(
            filename,
            "Choose a .ttf or .otf filename of at most 128 UTF-8 bytes",
        ));
    }
    let metadata = fs::metadata(path)
        .map_err(|e| failure(FontProblem::Read, format!("Cannot inspect font file: {e}")))?;
    if !metadata.is_file() || metadata.len() > MAX_FONT_BYTES as u64 {
        return Err(failure(
            size,
            "Choose a regular font file no larger than 4 MiB",
        ));
    }
    let mut file = fs::File::open(path)
        .map_err(|e| failure(FontProblem::Read, format!("Cannot open font file: {e}")))?;
    let metadata = file.metadata().map_err(|e| {
        failure(
            FontProblem::Read,
            format!("Cannot inspect opened font file: {e}"),
        )
    })?;
    if !metadata.is_file() || metadata.len() > MAX_FONT_BYTES as u64 {
        return Err(failure(
            size,
            "Opened font must be a regular file no larger than 4 MiB",
        ));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    let mut chunk = [0; 64 * 1024];
    loop {
        checkpoint()?;
        let count = file
            .read(&mut chunk)
            .map_err(|e| failure(FontProblem::Read, format!("Cannot read font file: {e}")))?;
        if count == 0 {
            break;
        }
        if bytes.len() + count > MAX_FONT_BYTES {
            return Err(failure(size, "Font file grew beyond the 4 MiB limit"));
        }
        bytes.extend_from_slice(&chunk[..count]);
    }
    checkpoint()?;
    Ok((name.into(), bytes))
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::ipc_samples;
