//! One reference worker, no queue. Workers own immutable captures and never lock
//! Store; only guarded adoption changes the loaded target's translation context.
use super::*;
use crate::ipc_number::{SafeI64, SafeU64};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::JoinHandle,
    time::{Duration, Instant},
};
use vsf_application::{
    encoding::{self, Codec, Decoding, EncodingSample},
    translation as engine,
};

pub(super) mod context;
mod memory;
mod project;
use context::ReferenceFile;
pub(crate) use context::{Context, Stored};
pub(crate) use project::{ProjectContext, ReferenceIssue, ReferenceOverride};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Key {
    generation: SafeU64,
    revision: SafeU64,
    epoch: SafeU64,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceInfo {
    decoding: Decoding,
    path: String,
    format: String,
    sha256: String,
    cues: u32,
    offset_ms: SafeI64,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TranslationSummary {
    #[serde(skip_serializing_if = "Option::is_none")]
    memory_path: Option<String>,
    languages: engine::TranslationLanguages,
    epoch: SafeU64,
    dirty: bool,
    reference: Option<ReferenceInfo>,
}
#[derive(Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    Status,
    Load {
        key: Key,
        path: String,
        copy: bool,
    },
    CreateMemory {
        key: Key,
        path: String,
    },
    LoadMemory {
        key: Key,
        path: String,
        relocate: bool,
    },
    DetachMemory {
        key: Key,
    },
    Encodings {
        key: Key,
    },
    Recode {
        key: Key,
        id: SafeU64,
        codec: Codec,
    },
    Query {
        key: Key,
        target_cue_id: Option<SafeU64>,
        offset: u32,
        limit: u32,
        selected: Option<u32>,
    },
    View {
        id: SafeU64,
    },
    Cancel {
        id: SafeU64,
    },
    Accept {
        id: SafeU64,
        discard: bool,
    },
    SetLanguages {
        key: Key,
        languages: engine::TranslationLanguages,
    },
    SetOffset {
        key: Key,
        offset_ms: SafeI64,
    },
    Detach {
        key: Key,
    },
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
enum ReadingWarning {
    Markup(engine::MarkupWarning),
    TooLong(u32),
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    index: u32,
    start_ms: SafeI64,
    end_ms: SafeI64,
    overlap_ms: Option<SafeU64>,
    raw: String,
    reading: Option<String>,
    warning: Option<ReadingWarning>,
    timed: bool,
    layout: bool,
    truncated: bool,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    total: u32,
    offset: u32,
    rows: Vec<Row>,
    selected: Option<Row>,
}
#[derive(Clone, Copy, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
enum Phase {
    Working,
    Ready,
    Accepting,
    Accepted,
    Cancelling,
    Cancelled,
    Stale,
    Failed,
    Closed,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    samples: Option<Vec<EncodingSample>>,
    id: SafeU64,
    key: Key,
    copy: bool,
    phase: Phase,
    reference: Option<ReferenceInfo>,
    page: Option<Page>,
    error: Option<String>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    key: Key,
    context: Option<TranslationSummary>,
    job: Option<JobView>,
    document: Option<Snapshot>,
}

enum Prepared {
    CreateMemory(Box<memory::Creation>),
    Memory(memory::Link),
    Reference {
        file: ReferenceFile,
        samples: Option<Vec<EncodingSample>>,
        // Only confirming the current reading preserves its language.
        keep_source: bool,
    },
    Page(Page),
}
struct Job {
    id: u64,
    key: Key,
    copy: bool,
    cancel: Arc<AtomicBool>,
    worker: Option<JoinHandle<Result<Prepared>>>,
    result: Option<Prepared>,
    error: Option<String>,
    stale: bool,
    accepting: bool,
    // A one-shot lifetime channel lets shutdown await off-lock acceptance IO as
    // well as the owned worker. Dropping its sender signals every return path.
    acceptance_done: Option<std::sync::mpsc::Receiver<()>>,
    accepted: bool,
}
impl Job {
    fn cancel(&mut self) {
        if !self.accepted {
            self.cancel.store(true, Ordering::Release);
            self.result = None;
        }
    }
    fn refresh(&mut self) {
        if let Some(worker) = self.worker.take_if(|w| w.is_finished()) {
            let result = worker
                .join()
                .unwrap_or_else(|_| Err("Reference worker stopped unexpectedly".into()));
            if !self.cancel.load(Ordering::Acquire) {
                match result {
                    Ok(value) => self.result = Some(value),
                    Err(error) => self.error = Some(error),
                }
            }
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release);
        // Fallback only; normal shutdown takes and joins the handle off-lock.
        // This worker never owns/upgrades Store and therefore cannot join itself.
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
#[derive(Default)]
pub(super) struct State {
    pub(super) epoch: u64,
    next_id: u64,
    closed: bool,
    job: Option<Job>,
}
impl State {
    pub(super) fn next_epoch(&self) -> Result<u64> {
        next(self.epoch, "Reference context")
    }
    pub(super) fn invalidate(&mut self, key: Key) {
        if let Some(job) = &mut self.job
            && job.key != key
            && !job.accepted
        {
            job.stale = true;
            job.cancel();
        }
    }
    fn launch(
        &mut self,
        key: Key,
        copy: bool,
        run: impl FnOnce(Arc<AtomicBool>) -> Result<Prepared> + Send + 'static,
    ) -> Result<()> {
        if let Some(job) = &mut self.job {
            job.refresh();
        }
        if self.closed {
            return Err("Reference worker is shutting down".into());
        }
        if self
            .job
            .as_ref()
            .is_some_and(|j| j.worker.is_some() || j.accepting)
        {
            return Err("Wait for the current reference operation to finish or cancel".into());
        }
        let id = next(self.next_id, "Reference operation")?;
        let cancel = Arc::new(AtomicBool::new(false));
        let token = cancel.clone();
        let worker = std::thread::Builder::new()
            .name("translation-reference".into())
            .spawn(move || run(token))
            .map_err(|e| format!("Cannot start reference worker: {e}"))?;
        self.job = Some(Job {
            id,
            key,
            copy,
            cancel,
            worker: Some(worker),
            result: None,
            error: None,
            stale: false,
            accepting: false,
            acceptance_done: None,
            accepted: false,
        });
        self.next_id = id;
        Ok(())
    }
}
fn next(value: u64, name: &str) -> Result<u64> {
    value
        .checked_add(1)
        .filter(|&n| n <= crate::ipc_number::MAX_SAFE_INTEGER)
        .ok_or_else(|| format!("{name} identities exhausted"))
}
fn checkpoint(cancel: &AtomicBool, start: Instant) -> Result<()> {
    if cancel.load(Ordering::Acquire) {
        return Err("Reference operation cancelled".into());
    }
    if start.elapsed() > Duration::from_secs(10) {
        return Err("Reference operation exceeded ten seconds".into());
    }
    Ok(())
}
impl Store {
    pub(super) fn translation_key(&self) -> Result<Key> {
        Ok(Key {
            generation: self.generation.try_into()?,
            revision: self.revision().try_into()?,
            epoch: self.translation.epoch.try_into()?,
        })
    }
    fn check_translation_key(&self, key: Key) -> Result<()> {
        if self.translation.closed {
            return Err("Reference worker is shutting down".into());
        }
        if self.translation_key()? != key {
            return Err("Target or reference changed; refresh and try again".into());
        }
        Ok(())
    }
    pub(super) fn translation_summary(&self) -> Option<TranslationSummary> {
        let context = &self.loaded.as_ref()?.translation;
        if context.is_empty() && self.translation.epoch == 0 {
            return None;
        }
        Some(TranslationSummary {
            memory_path: context.memory.as_ref().map(memory::Link::path),
            epoch: self.translation.epoch.try_into().ok()?,
            languages: context.languages.clone(),
            dirty: context.dirty,
            reference: context.reference.as_ref().and_then(|r| r.metadata().ok()),
        })
    }
    fn translation_reply(&mut self, document: Option<Snapshot>) -> Result<Reply> {
        let key = self.translation_key()?;
        self.translation.invalidate(key);
        let closed = self.translation.closed;
        let job = self
            .translation
            .job
            .as_mut()
            .map(|job| -> Result<JobView> {
                job.refresh();
                let phase = if job.accepted {
                    Phase::Accepted
                } else if closed {
                    Phase::Closed
                } else if job.stale {
                    Phase::Stale
                } else if job.cancel.load(Ordering::Acquire) {
                    if job.worker.is_some() || job.accepting {
                        Phase::Cancelling
                    } else {
                        Phase::Cancelled
                    }
                } else if job.accepting {
                    Phase::Accepting
                } else if job.worker.is_some() {
                    Phase::Working
                } else if job.error.is_some() {
                    Phase::Failed
                } else {
                    Phase::Ready
                };
                Ok(JobView {
                    id: job.id.try_into()?,
                    key: job.key,
                    copy: job.copy,
                    phase,
                    samples: match &job.result {
                        Some(Prepared::Reference { samples, .. }) => samples.clone(),
                        _ => None,
                    },
                    reference: match &job.result {
                        Some(Prepared::Reference { file, .. }) => Some(file.metadata()?),
                        _ => None,
                    },
                    page: match &job.result {
                        Some(Prepared::Page(p)) => Some(p.clone()),
                        _ => None,
                    },
                    error: job.error.clone(),
                })
            })
            .transpose()?;
        Ok(Reply {
            key,
            context: self.translation_summary(),
            job,
            document,
        })
    }
}
impl Documents {
    pub(crate) fn translation_action(&self, action: Action) -> Result<Reply> {
        if let Action::Accept { id, discard } = action {
            return self.accept_load(id.get(), discard);
        }
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        match action {
            Action::Status => {}
            Action::View { id } => {
                if store
                    .translation
                    .job
                    .as_ref()
                    .is_none_or(|j| j.id != id.get())
                {
                    return Err("Reference operation was replaced".into());
                }
            }
            Action::Cancel { id } => {
                if let Some(job) = store.translation.job.as_mut().filter(|j| j.id == id.get()) {
                    job.cancel();
                }
            }
            Action::Load { key, path, copy } => {
                store.check_translation_key(key)?;
                if !copy && store.loaded.is_none() {
                    return Err("Open target subtitles first, or start a translation copy".into());
                }
                let choice = store.loaded.as_ref().and_then(Loaded::project_encoding);
                store.translation.launch(key, copy, move |cancel| {
                    let start = Instant::now();
                    let file = ReferenceFile::load_with(Path::new(&path), choice.as_ref(), || {
                        checkpoint(&cancel, start)
                    })?;
                    let samples = file
                        .reference
                        .decoding()
                        .guessed()
                        .then(|| encoding::samples(file.reference.original_bytes()));
                    checkpoint(&cancel, start)?;
                    Ok(Prepared::Reference {
                        file,
                        samples,
                        keep_source: false,
                    })
                })?;
            }
            Action::CreateMemory { key, path } => {
                store.check_translation_key(key)?;
                let capture = store.checkpoint_key();
                let protected = store.loaded_mut()?.memory_sources();
                store.translation.launch(key, false, move |cancel| {
                    let start = Instant::now();
                    let creation = memory::Creation::prepare(path, capture, protected)?;
                    checkpoint(&cancel, start)?;
                    Ok(Prepared::CreateMemory(Box::new(creation)))
                })?;
            }
            Action::LoadMemory {
                key,
                path,
                relocate,
            } => {
                store.check_translation_key(key)?;
                let context = &store.loaded_mut()?.translation;
                let expected = if relocate {
                    Some(
                        context
                            .memory
                            .as_ref()
                            .ok_or("Attach a translation memory first")?
                            .memory_id
                            .clone(),
                    )
                } else {
                    None
                };
                store.translation.launch(key, false, move |cancel| {
                    let start = Instant::now();
                    memory::Link::load(Path::new(&path), expected.as_deref(), || {
                        checkpoint(&cancel, start)
                    })
                    .map(Prepared::Memory)
                })?;
            }
            Action::DetachMemory { key } => {
                store.check_translation_key(key)?;
                let epoch = store.translation.next_epoch()?;
                let context = &mut store.loaded_mut()?.translation;
                if context.memory.take().is_some() {
                    context.dirty = true;
                    store.translation.epoch = epoch;
                }
            }
            Action::Encodings { key } => {
                store.check_translation_key(key)?;
                let file = store
                    .loaded
                    .as_ref()
                    .and_then(|loaded| loaded.translation.reference.clone())
                    .ok_or("Attach a reference first")?;
                store.translation.launch(key, false, move |cancel| {
                    let start = Instant::now();
                    let samples = encoding::samples(file.reference.original_bytes());
                    checkpoint(&cancel, start)?;
                    Ok(Prepared::Reference {
                        file,
                        samples: Some(samples),
                        keep_source: true,
                    })
                })?;
            }
            Action::Recode { key, id, codec } => {
                store.check_translation_key(key)?;
                let job = store
                    .translation
                    .job
                    .as_ref()
                    .filter(|j| {
                        j.id == id.get()
                            && j.key == key
                            && !j.stale
                            && !j.accepting
                            && !j.accepted
                            && !j.cancel.load(Ordering::Acquire)
                    })
                    .ok_or("Reference operation was replaced")?;
                let Some(Prepared::Reference {
                    file,
                    samples: Some(samples),
                    keep_source,
                }) = &job.result
                else {
                    return Err("Review the available encodings first".into());
                };
                if !samples.iter().any(|sample| sample.codec == codec) {
                    return Err("Invalid reference encoding".into());
                }
                let keep_source = *keep_source && codec == file.reference.decoding().codec;
                let mut file = file.clone();
                let copy = job.copy;
                store.translation.launch(key, copy, move |cancel| {
                    let start = Instant::now();
                    file.reference = engine::Reference::parse_with(
                        file.reference.original_bytes().to_vec(),
                        Some(file.reference.format().extension()),
                        Some(codec),
                        || checkpoint(&cancel, start),
                    )?;
                    checkpoint(&cancel, start)?;
                    Ok(Prepared::Reference {
                        file,
                        samples: None,
                        keep_source,
                    })
                })?;
            }
            Action::Query {
                key,
                target_cue_id,
                offset,
                limit,
                selected,
            } => {
                store.check_translation_key(key)?;
                if !(1..=engine::MAX_PAGE_ROWS as u32).contains(&limit) {
                    return Err("Reference pages require 1–200 rows".into());
                }
                let loaded = store.loaded.as_ref().ok_or("Open target subtitles first")?;
                let reference = loaded
                    .translation
                    .reference
                    .clone()
                    .ok_or("Attach a reference first")?;
                let interval = target_cue_id
                    .map(|id| {
                        loaded
                            .editor
                            .document()
                            .cues()
                            .iter()
                            .find(|c| c.id().0 == id.get())
                            .map(|c| (c.start(), c.end()))
                            .ok_or_else(|| "Target cue no longer exists".to_owned())
                    })
                    .transpose()?;
                store.translation.launch(key, false, move |cancel| {
                    let start = Instant::now();
                    query(&reference, interval, offset, limit, selected, || {
                        checkpoint(&cancel, start)
                    })
                    .map(Prepared::Page)
                })?;
            }
            Action::SetLanguages { key, languages } => {
                store.check_translation_key(key)?;
                let epoch = store.translation.next_epoch()?;
                let context = &mut store.loaded_mut()?.translation;
                if languages.source.is_some() && context.reference.is_none() {
                    return Err("Attach a reference before setting its language".into());
                }
                if context.languages != languages {
                    context.languages = languages;
                    context.dirty = true;
                    store.translation.epoch = epoch;
                }
            }
            Action::SetOffset { key, offset_ms } => {
                store.check_translation_key(key)?;
                let offset = engine::Offset::new(offset_ms.get())?;
                let epoch = store.translation.next_epoch()?;
                let context = &mut store.loaded_mut()?.translation;
                let reference = context
                    .reference
                    .as_mut()
                    .ok_or("Attach a reference first")?;
                if reference.offset != offset {
                    reference.offset = offset;
                    context.dirty = true;
                    store.translation.epoch = epoch;
                }
            }
            Action::Detach { key } => {
                store.check_translation_key(key)?;
                let epoch = store.translation.next_epoch()?;
                let context = &mut store.loaded_mut()?.translation;
                if context.reference.take().is_some() {
                    context.languages.source = None;
                    context.dirty = true;
                    store.translation.epoch = epoch;
                }
            }
            Action::Accept { .. } => unreachable!(),
        }
        store.translation_reply(None)
    }
    fn accept_load(&self, id: u64, discard: bool) -> Result<Reply> {
        self.accept_load_with(id, discard, || Ok(()))
    }
    // A test boundary models changes during off-lock IO; final production guards
    // are identical and there is no IPC hook or alternate acceptance path.
    fn accept_load_with(
        &self,
        id: u64,
        discard: bool,
        prepared_hook: impl FnOnce() -> Result<()>,
    ) -> Result<Reply> {
        enum Candidate {
            CreateMemory(Box<memory::Creation>),
            Reference(ReferenceFile),
            Memory(memory::Link),
        }
        let (key, candidate, copy, cancel, _completion) = {
            let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
            let key = store.translation_key()?;
            store.translation.invalidate(key);
            if store.translation.closed {
                return Err("Reference worker is shutting down".into());
            }
            let job = store
                .translation
                .job
                .as_mut()
                .filter(|j| j.id == id)
                .ok_or("Reference operation was replaced")?;
            job.refresh();
            if job.worker.is_some()
                || job.accepting
                || job.accepted
                || job.stale
                || job.cancel.load(Ordering::Acquire)
            {
                return Err("Wait for a current complete reference load".into());
            }
            let candidate = match &job.result {
                Some(Prepared::Reference {
                    file,
                    samples: None,
                    ..
                }) => Candidate::Reference(file.clone()),
                Some(Prepared::Memory(link)) => Candidate::Memory(link.clone()),
                Some(Prepared::CreateMemory(request)) => Candidate::CreateMemory(request.clone()),
                _ => return Err("This operation has no reference or memory to attach".into()),
            };
            let (completion, done) = std::sync::mpsc::channel::<()>();
            let capture = (key, candidate, job.copy, job.cancel.clone(), completion);
            job.accepting = true;
            job.acceptance_done = Some(done);
            capture
        };
        if let Candidate::CreateMemory(request) = candidate {
            let result = request.publish(self, id, key, &cancel, prepared_hook);
            if result.is_err() {
                let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
                if let Some(job) = store.translation.job.as_mut().filter(|j| j.id == id) {
                    job.accepting = false;
                    job.cancel();
                }
            }
            return result;
        }
        // No document lock for IO, parsing or copying the independently editable target.
        let start = Instant::now();
        let prepared = (|| {
            let target = match &candidate {
                Candidate::Reference(reference) => {
                    reference.verify(|| checkpoint(&cancel, start))?;
                    copy.then(|| reference.reference.copy_target())
                }
                Candidate::CreateMemory(_) => unreachable!(),
                Candidate::Memory(link) => {
                    link.verify(|| checkpoint(&cancel, start))?;
                    None
                }
            };
            prepared_hook()?;
            checkpoint(&cancel, start)?;
            Ok::<_, String>(target)
        })();
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if let Some(job) = store.translation.job.as_mut().filter(|j| j.id == id) {
            job.accepting = false;
        }
        let target = prepared?;
        store.check_translation_key(key)?;
        checkpoint(&cancel, start)?;
        let job = store
            .translation
            .job
            .as_ref()
            .filter(|j| j.id == id && !j.accepted && !j.stale)
            .ok_or("Reference operation was replaced")?;
        if job.cancel.load(Ordering::Acquire) {
            return Err("Reference operation cancelled".into());
        }
        let keep_source = matches!(
            job.result,
            Some(Prepared::Reference {
                keep_source: true,
                ..
            })
        );
        let epoch = store.translation.next_epoch()?;
        match candidate {
            Candidate::CreateMemory(_) => unreachable!(),
            Candidate::Memory(link) => {
                let loaded = store.loaded_mut()?;
                if let Some(path) = &loaded.path {
                    link.origin.protect(path)?;
                }
                loaded.translation.memory = Some(link);
                loaded.translation.dirty = true;
            }
            Candidate::Reference(reference) => {
                if let Some(target) = target {
                    store.check_discard(discard)?;
                    let generation = next(store.generation, "Subtitle document")?;
                    let origin = reference.origin.clone();
                    // An untitled target uses a Unicode baseline. The reference owns the exact disk bytes.
                    let saved_bytes = target.source.serialize(&target.document)?.into_bytes();
                    store.loaded = Some(Loaded {
                        decoding: None,
                        groups: Default::default(),
                        stl: None,
                        extracted_from: None,
                        editor: Editor::with_properties(target.document, target.source),
                        path: None,
                        saved_bytes,
                        recovered: false,
                        resynced: false,
                        review: super::review::Context::default(),
                        translation: Context {
                            memory: None,
                            languages: Default::default(),
                            reference: Some(reference),
                            copied_from: Some(origin),
                            dirty: true,
                        },
                    });
                    store.generation = generation;
                } else {
                    let loaded = store.loaded_mut()?;
                    if let Some(path) = &loaded.path {
                        reference.origin.protect(path)?;
                    }
                    if !keep_source {
                        loaded.translation.languages.source = None;
                    }
                    loaded.translation.reference = Some(reference);
                    loaded.translation.dirty = true;
                }
            }
        }
        store.translation.epoch = epoch;
        if let Some(job) = store.translation.job.as_mut() {
            job.accepted = true;
            job.result = None;
        }
        store.invalidate_checks();
        let snapshot = copy.then(|| store.snapshot());
        store.translation_reply(snapshot)
    }
    pub(crate) fn shutdown_translation(&self) -> Result<()> {
        let (worker, acceptance_done) = {
            let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
            store.translation.closed = true;
            store.translation.job.as_mut().map_or((None, None), |job| {
                job.cancel();
                (job.worker.take(), job.acceptance_done.take())
            })
        };
        if let Some(worker) = worker {
            let _ = worker
                .join()
                .map_err(|_| "Reference worker shutdown failed")?;
        }
        if let Some(done) = acceptance_done {
            // The channel intentionally has no message. Sender destruction means
            // acceptance has returned, including after cancellation or failure.
            let _ = done.recv();
        }
        Ok(())
    }
}
fn truncated(text: &str, limit: usize) -> (String, bool) {
    let mut end = text.len().min(limit);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    (text[..end].into(), end != text.len())
}
fn row(file: &ReferenceFile, index: usize, overlap: Option<u64>, limit: usize) -> Result<Row> {
    let cue = file
        .reference
        .cues()
        .get(index)
        .ok_or("Reference cue no longer exists")?;
    let (raw, raw_cut) = truncated(cue.text(), limit);
    let (reading, warning, timed, layout, reading_cut) = match file.reference.reading(index) {
        Ok(reading) => {
            let (text, cut) = truncated(&reading.text, limit);
            (
                Some(text),
                reading.warning.map(ReadingWarning::Markup),
                reading.timed,
                reading.layout,
                cut,
            )
        }
        Err(_) if cue.text().len() > engine::MAX_READING_BYTES => (
            None,
            Some(ReadingWarning::TooLong(
                (engine::MAX_READING_BYTES / 1024) as u32,
            )),
            false,
            false,
            false,
        ),
        Err(error) => return Err(error),
    };
    Ok(Row {
        index: index
            .try_into()
            .map_err(|_| "Reference index exceeds range")?,
        start_ms: file.offset.map(cue.start()).try_into()?,
        end_ms: file.offset.map(cue.end()).try_into()?,
        overlap_ms: overlap.map(SafeU64::try_from).transpose()?,
        raw,
        reading,
        warning,
        timed,
        layout,
        truncated: raw_cut || reading_cut,
    })
}
fn query(
    file: &ReferenceFile,
    interval: Option<(Milliseconds, Milliseconds)>,
    offset: u32,
    limit: u32,
    selected: Option<u32>,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<Page> {
    let request = engine::PageRequest {
        offset: offset as usize,
        limit: limit as usize,
    };
    let page = match interval {
        Some((start, end)) => {
            file.reference
                .matches(start, end, file.offset, request, &mut checkpoint)?
        }
        None => file
            .reference
            .browse(file.offset, request, &mut checkpoint)?,
    };
    let mut rows = Vec::with_capacity(page.rows.len());
    for item in page.rows {
        checkpoint()?;
        rows.push(row(file, item.source_index, item.overlap_ms, 1024)?);
    }
    let selected = selected
        .map(|index| row(file, index as usize, None, 65_536))
        .transpose()?;
    checkpoint()?;
    Ok(Page {
        total: page
            .total
            .try_into()
            .map_err(|_| "Reference count exceeds range")?,
        offset,
        rows,
        selected,
    })
}
#[tauri::command]
#[specta::specta]
pub async fn translation_action(
    documents: tauri::State<'_, Documents>,
    action: Action,
) -> Result<Reply> {
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || documents.translation_action(action))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests;

#[cfg(test)]
pub(crate) fn ipc_samples() -> Vec<(&'static str, &'static str, serde_json::Value)> {
    let key = Key {
        generation: 1.try_into().unwrap(),
        revision: 2.try_into().unwrap(),
        epoch: 3.try_into().unwrap(),
    };
    let reference = ReferenceInfo {
        decoding: Decoding::confirmed(Codec::Utf8),
        path: "/example/reference.srt".into(),
        format: "srt".into(),
        sha256: "a".repeat(64),
        cues: 1,
        offset_ms: (-1500).try_into().unwrap(),
    };
    let row = Row {
        index: 0,
        start_ms: (-500).try_into().unwrap(),
        end_ms: 500.try_into().unwrap(),
        overlap_ms: Some(500.try_into().unwrap()),
        raw: "{\\an8}<i>Été 世界</i>".into(),
        reading: Some("Été 世界".into()),
        warning: None,
        timed: false,
        layout: true,
        truncated: false,
    };
    let reply = Reply {
        key,
        context: Some(TranslationSummary {
            memory_path: Some("/example/series.vsftm".into()),
            epoch: key.epoch,
            languages: engine::TranslationLanguages {
                source: Some("en-US".parse().unwrap()),
                target: Some("fr-CA".parse().unwrap()),
            },
            dirty: true,
            reference: Some(reference),
        }),
        job: Some(JobView {
            samples: None,
            id: 7.try_into().unwrap(),
            key,
            copy: false,
            phase: Phase::Ready,
            reference: None,
            page: Some(Page {
                total: 1,
                offset: 0,
                rows: vec![row.clone()],
                selected: Some(row),
            }),
            error: None,
        }),
        document: None,
    };
    let actions = serde_json::json!([
        {"kind":"status"}, {"kind":"load","key":key,"path":"/example/reference.srt","copy":true},
        {"kind":"createMemory","key":key,"path":"/example/new.vsftm"},
        {"kind":"loadMemory","key":key,"path":"/example/series.vsftm","relocate":true},
        {"kind":"detachMemory","key":key},
        {"kind":"encodings","key":key}, {"kind":"recode","key":key,"id":7,"codec":"windows-1250"},
        {"kind":"query","key":key,"targetCueId":1,"offset":0,"limit":200,"selected":0},
        {"kind":"view","id":7}, {"kind":"cancel","id":7}, {"kind":"accept","id":7,"discard":false},
        {"kind":"setLanguages","key":key,"languages":{"source":null,"target":"fr-CA"}},
        {"kind":"setOffset","key":key,"offsetMs":-1500}, {"kind":"detach","key":key}
    ]);
    for action in actions.as_array().unwrap() {
        serde_json::from_value::<Action>(action.clone()).unwrap();
    }
    vec![
        (
            "translationReply",
            "TranslationReply",
            serde_json::to_value(reply).unwrap(),
        ),
        ("translationActions", "TranslationAction[]", actions),
    ]
}
