//! One review slot owns preparation and subsequent new-file publication. IO runs
//! off the document lock; the no-clobber commit and final identity check serialize
//! with document operations. Publication never adopts a document or marks saved.
use super::*;
use crate::conversion_review::{ConversionPhase, ConversionReview, StlProof, StlRequest};
use vsf_application::{conversion as engine, new_output, save_lease};

struct Studio {
    request: StlRequest,
    proof: StlProof,
}

fn prepare_studio(
    request: StlRequest,
    proposal: &engine::Proposal,
    frames: Vec<engine::StlFrame>,
    cancel: &AtomicBool,
) -> Result<Studio> {
    use vsf_application::stl_check::{Status, profile::Profile};
    let mut profile = Profile::parse(request.profile.as_bytes())?;
    if !request.last_picture.is_empty() {
        profile = profile.with_last_picture(&request.last_picture)?;
    }
    let quality = proposal
        .bytes()
        .map(|bytes| profile.check(bytes, cancel).ok_or("STL check cancelled"))
        .transpose()?;
    let passed = quality.as_ref().is_some_and(|q| q.status == Status::Passed);
    Ok(Studio {
        request,
        proof: StlProof {
            passed,
            frames,
            quality,
        },
    })
}

#[derive(Clone)]
pub(super) struct PreparedConversion {
    proposal: Arc<engine::Proposal>,
    studio: Option<Arc<Studio>>,
    source_path: Option<PathBuf>,
}
impl Documents {
    pub(crate) fn conversion_start(
        &self,
        generation: u64,
        revision: u64,
        options: engine::ConversionOptions,
        studio: Option<StlRequest>,
    ) -> Result<u64> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        if !key.loaded || key.generation.get() != generation || key.revision.get() != revision {
            return Err("Subtitles changed before conversion review; try again".into());
        }
        store.texts.ensure_idle()?;
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        if Some(loaded.source().format()) == options.target.format() {
            return Err("Choose a different format; use Save As for a same-format copy".into());
        }
        let document = loaded.editor.document().clone();
        let source = loaded.source().clone();
        let source_path = loaded.path.clone();
        let origin = loaded.stl.as_ref().map(|master| Arc::clone(&master.origin));
        let profile = store.quality.context().profile;
        store
            .texts
            .launch(key, Request::Conversion(options), profile, move |cancel| {
                let start = Instant::now();
                let (proposal, studio) = if options.target == engine::ConversionFormat::Stl25 {
                    let request = studio.unwrap_or_else(|| StlRequest {
                        settings: origin
                            .as_ref()
                            .map(|o| o.settings.clone())
                            .unwrap_or_default(),
                        normalize_open_attributes: false,
                        profile: r#"{"schema_version":1,"fps":25}"#.to_owned(),
                        last_picture: String::new(),
                    });
                    let stop = || checkpoint(&cancel, start);
                    let (proposal, frames) = if let Some(original) = origin.as_deref() {
                        let normalized;
                        let selected = if request.normalize_open_attributes {
                            normalized = original.normalize_open_attributes();
                            &normalized
                        } else {
                            original
                        };
                        engine::repropose_stl(
                            &document,
                            &source,
                            options,
                            &request.settings,
                            selected,
                            stop,
                        )?
                    } else {
                        if request.normalize_open_attributes {
                            return Err("No STL master to normalize".into());
                        }
                        engine::propose_stl(&document, &source, options, &request.settings, stop)?
                    };
                    let studio = prepare_studio(request, &proposal, frames, &cancel)?;
                    checkpoint(&cancel, start)?;
                    (proposal, Some(Arc::new(studio)))
                } else {
                    if studio.is_some() {
                        return Err("STL settings require an STL target".into());
                    }
                    (
                        engine::propose(&document, &source, options, || {
                            checkpoint(&cancel, start)
                        })?,
                        None,
                    )
                };
                Ok(Prepared::Conversion(PreparedConversion {
                    proposal: Arc::new(proposal),
                    studio,
                    source_path,
                }))
            })
    }

    // Only keep the lock for identity checks and the final atomic no-replace operation.
    fn current_studio<T>(
        &self,
        id: u64,
        path: Option<&std::path::Path>,
        run: impl FnOnce(&Arc<Studio>, &engine::Proposal) -> Result<T>,
    ) -> Result<T> {
        let store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        let job = store
            .texts
            .job
            .as_ref()
            .filter(|j| {
                !store.texts.closed
                    && j.id == id
                    && j.key == key
                    && !j.stale
                    && !j.cancel.load(Ordering::Relaxed)
                    && !j.publishing
            })
            .ok_or("STL review is no longer current")?;
        let Some(Prepared::Conversion(prepared)) = &job.proposal else {
            return Err("STL review missing".into());
        };
        if prepared.source_path != loaded.path {
            return Err("Document path changed".into());
        }
        if let Some(path) = path {
            if let Some(source) = &loaded.path {
                new_output::protect_source(path, source).map_err(|e| e.to_string())?;
            }
            if let Some(master) = &loaded.stl {
                new_output::protect_source(path, &master.path).map_err(|e| e.to_string())?;
            }
            if let Some(origin) = &loaded.extracted_from {
                new_output::protect_source(path, &origin.media_path).map_err(|e| e.to_string())?;
            }
            loaded
                .translation
                .protect(path)
                .map_err(|e| e.to_string())?;
            loaded
                .review
                .reference
                .protect(path)
                .map_err(|e| e.to_string())?;
        }
        run(
            prepared.studio.as_ref().ok_or("No STL review")?,
            &prepared.proposal,
        )
    }
    pub(crate) fn stl_proof(&self, id: u64) -> Result<StlProof> {
        self.current_studio(id, None, |s, _| Ok(s.proof.clone()))
    }
    pub(crate) fn stl_save(&self, id: u64, path: &std::path::Path) -> Result<()> {
        if !path
            .extension()
            .is_some_and(|s| s.eq_ignore_ascii_case("json"))
            || !path.is_absolute()
        {
            return Err("Choose a new JSON filename".into());
        }
        let path = new_output::resolve(path).map_err(|e| e.to_string())?;
        new_output::require_absent(&path).map_err(|e| e.to_string())?;
        let (studio, conversion) =
            self.current_studio(id, Some(&path), |s, p| Ok((s.clone(), p.report().clone())))?;
        #[derive(serde::Serialize)]
        struct Report<'a> {
            schema_version: u8,
            request: &'a StlRequest,
            conversion: &'a engine::ConversionReport,
            proof: &'a StlProof,
        }
        let data = serde_json::to_vec_pretty(&Report {
            schema_version: 1,
            request: &studio.request,
            conversion: &conversion,
            proof: &studio.proof,
        })
        .map_err(|e| e.to_string())?;
        let pending = vsf_application::atomic_file::prepare_private(&path, &data)?;
        if new_output::resolve(&path).map_err(|e| e.to_string())? != path {
            return Err("Report directory changed".into());
        }
        self.current_studio(id, Some(&path), |_, _| pending.commit_new())
    }

    pub(crate) fn conversion_view(&self, id: u64) -> Result<ConversionReview> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        let source_path = store.loaded.as_ref().and_then(|d| d.path.clone());
        let closed = store.texts.closed;
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id)
            .ok_or("Conversion review was replaced")?;
        let Request::Conversion(options) = job.operation else {
            return Err("This proposal belongs to another document review".into());
        };
        job.refresh();
        if !job.accepted
            && matches!(&job.proposal, Some(Prepared::Conversion(p)) if p.source_path != source_path)
        {
            job.stale = true;
            job.cancel();
        }
        Ok(ConversionReview {
            id: id.try_into()?,
            key: job.key,
            options,
            phase: match phase(job, closed) {
                Phase::Accepted => ConversionPhase::Published,
                Phase::Closed => ConversionPhase::Closed,
                Phase::Stale => ConversionPhase::Stale,
                Phase::Cancelled => ConversionPhase::Cancelled,
                Phase::Cancelling => ConversionPhase::Cancelling,
                Phase::Failed => ConversionPhase::Failed,
                _ if job.publishing => ConversionPhase::Publishing,
                Phase::Reviewing => ConversionPhase::Reviewing,
                _ => ConversionPhase::Preparing,
            },
            report: match &job.proposal {
                Some(Prepared::Conversion(p)) => Some(p.proposal.report().clone()),
                _ => None,
            },
            output_path: job.published_path.clone(),
            error: job.diagnostic(),
            export_failure: job.error.as_ref().and_then(|e| match e.reason {
                WorkerReason::Export(code) => Some(code),
                _ => None,
            }),
        })
    }
    pub(crate) fn conversion_cancel(&self, id: u64) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) =
            store.texts.job.as_mut().filter(|j| {
                j.id == id && matches!(j.operation, Request::Conversion(_)) && !j.accepted
            })
        {
            job.cancel();
        }
        Ok(())
    }
    pub(crate) fn conversion_publish(&self, id: u64, path: &str) -> Result<()> {
        self.publish_conversion(id, path, || Ok(()))
    }
    // Test hooks model a delayed filesystem boundary without changing guards or
    // adding a production IPC escape hatch. The same final check always runs.
    fn publish_conversion(
        &self,
        id: u64,
        path: &str,
        prepared_hook: impl FnOnce() -> Result<()> + Send + 'static,
    ) -> Result<()> {
        if path.is_empty() || path.len() > 32_768 {
            return Err("Choose an output filename with a supported path length".into());
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        store.texts.invalidate(key);
        let source_path = store.loaded.as_ref().and_then(|d| d.path.clone());
        if store.texts.closed {
            return Err("Document review is shutting down".into());
        }
        let job = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id && matches!(j.operation, Request::Conversion(_)))
            .ok_or("Conversion review was replaced")?;
        job.refresh();
        if job.key != key || job.stale || job.cancel.load(Ordering::Relaxed) || job.accepted {
            return Err("Conversion is no longer current; create a new review".into());
        }
        if job.worker.is_some() {
            return Err("Wait for the current conversion operation to finish".into());
        }
        let Some(Prepared::Conversion(prepared)) = &job.proposal else {
            return Err("Wait for a complete conversion review".into());
        };
        if prepared.source_path != source_path {
            return Err("The subtitle path changed; review conversion again".into());
        }
        if prepared.studio.as_ref().is_some_and(|s| !s.proof.passed) {
            return Err("STL delivery check failed or incomplete".into());
        }
        if prepared.proposal.bytes().is_none() {
            return Err("Resolve the blocking conversion findings before export".into());
        }
        let prepared = prepared.clone();
        // Store owns this worker, so a strong capture would form a lifetime cycle.
        let documents = Arc::downgrade(&self.0);
        let cancel = job.cancel.clone();
        let path = PathBuf::from(path);
        let worker = std::thread::Builder::new()
            .name("document-export".into())
            .spawn(move || {
                let start = Instant::now();
                checkpoint(&cancel, start)?;
                let path = new_output::resolve(&path).map_err(destination_error)?;
                let extension = prepared.proposal.report().options.target.extension();
                if !path
                    .extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case(extension))
                {
                    return Err(WorkerFailure::export(
                        ExportFailure::Extension,
                        format!("Converted output must use .{extension}"),
                    ));
                }
                if let Some(source) = &prepared.source_path {
                    new_output::protect_source(&path, source).map_err(protected_error)?;
                }
                checkpoint(&cancel, start)?;
                let _lease = save_lease::acquire_detailed(&path, Duration::ZERO).map_err(
                    |error| match error {
                        save_lease::AcquireError::Busy => WorkerFailure::export(
                            ExportFailure::Busy,
                            "File is being saved by another instance; retry when it finishes",
                        ),
                        save_lease::AcquireError::Other(detail) => write_error(detail),
                    },
                )?;
                new_output::require_absent(&path).map_err(destination_error)?;
                let pending = vsf_application::atomic_file::prepare_with_checkpoint(
                    &path,
                    prepared
                        .proposal
                        .bytes()
                        .ok_or("Conversion has no publishable output")?,
                    || checkpoint(&cancel, start),
                )
                .map_err(write_error)?;
                prepared_hook()?;
                checkpoint(&cancel, start)?;
                // Recheck namespace/provenance after temporary IO. The final
                // no-clobber commit remains authoritative if a writer races it.
                if new_output::resolve(&path).map_err(destination_error)? != path {
                    return Err(WorkerFailure::export(
                        ExportFailure::Directory,
                        "Output directory changed during export; choose it again",
                    ));
                }
                if let Some(source) = &prepared.source_path {
                    new_output::protect_source(&path, source).map_err(protected_error)?;
                }
                // The worker can only commit the still-current review. Shutdown and
                // document changes acquire this same lock; joins happen outside it.
                let documents = documents
                    .upgrade()
                    .ok_or("Document owner closed during export")?;
                let mut store = documents.lock().map_err(|_| "Document state unavailable")?;
                let current = store.quality_key()?;
                store.texts.invalidate(current);
                if store.texts.closed
                    || current != key
                    || store.loaded.as_ref().and_then(|d| d.path.as_ref())
                        != prepared.source_path.as_ref()
                {
                    return Err(
                        "Subtitles or their path changed during export; review conversion again"
                            .into(),
                    );
                }
                if let Some(loaded) = &store.loaded {
                    if let Some(master) = &loaded.stl {
                        new_output::protect_source(&path, &master.path).map_err(protected_error)?;
                    }
                    loaded.translation.protect(&path).map_err(protected_error)?;
                    if let Some(origin) = &loaded.extracted_from {
                        vsf_application::new_output::protect_source(&path, &origin.media_path)
                            .map_err(protected_error)?;
                    }
                    loaded
                        .review
                        .reference
                        .protect(&path)
                        .map_err(protected_error)?;
                }
                let job = store
                    .texts
                    .job
                    .as_mut()
                    .filter(|j| j.id == id && matches!(j.operation, Request::Conversion(_)))
                    .ok_or("Conversion review was replaced")?;
                if job.accepted || job.stale {
                    return Err("Conversion is no longer current".into());
                }
                checkpoint(&cancel, start)?;
                // Once commit succeeds, late cancellation cannot undo publication.
                pending.commit_new().map_err(write_error)?;
                job.accepted = true;
                job.published_path = Some(path.to_string_lossy().into_owned());
                drop(store);
                Ok(Prepared::Conversion(prepared))
            })
            .map_err(|e| format!("Cannot start conversion export: {e}"))?;
        job.error = None;
        job.publishing = true;
        job.worker = Some(worker);
        Ok(())
    }
}
fn destination_error(error: new_output::Error) -> WorkerFailure {
    let code = match error {
        new_output::Error::InvalidInput(_) => ExportFailure::Destination,
        new_output::Error::Io(_) => ExportFailure::Directory,
    };
    WorkerFailure::export(code, error)
}
fn protected_error(error: impl ToString) -> WorkerFailure {
    WorkerFailure::export(ExportFailure::Protected, error)
}
fn write_error(error: String) -> WorkerFailure {
    WorkerFailure::export(ExportFailure::Write, error)
}
fn checkpoint(cancel: &AtomicBool, start: Instant) -> Result<()> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Conversion cancelled".into());
    }
    if start.elapsed() > Duration::from_secs(10) {
        return Err("Conversion exceeded its 10 second deadline".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::ipc_samples;
