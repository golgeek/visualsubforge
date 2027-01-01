//! Independent review slot. Workers retain immutable captures, never Store.
use super::translation::context::ReferenceFile;
use super::*;
pub(crate) mod copy;
mod discussion;
mod exchange;
use exchange::{ImportChoice, Inspection, OutputKind, PackageLink};
mod operations;
use operations::ReviewFilter;
mod presentation;
use crate::ipc_number::SafeU64;
use discussion::{CommentEdit, CommentFailure, Discussion, DiscussionPage, ThreadIndex};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread::JoinHandle,
};
use vsf_application::comparison as engine;
use vsf_application::encoding::{self, Codec, EncodingSample};
use vsf_application::review_package;

#[derive(Serialize, specta::Type)]
struct EncodingPreview {
    confirmed: bool,
    sha256: String,
    codec: Codec,
    samples: Vec<EncodingSample>,
}

impl EncodingPreview {
    fn for_file(file: &ReferenceFile) -> Option<Self> {
        let reference = &file.reference;
        let decoding = reference.decoding();
        let confirmed = decoding.evidence == encoding::Evidence::Confirmed;
        // Opening the other file can replace the document which owns this
        // confirmation. Carry its exact byte identity through role swaps.
        (confirmed || decoding.guessed()).then(|| Self {
            confirmed,
            sha256: reference.fingerprint().to_owned(),
            codec: decoding.codec,
            samples: if confirmed {
                Vec::new()
            } else {
                encoding::samples(reference.original_bytes())
            },
        })
    }
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ReviewFileFailure {
    SameFile,
    OriginalChanged,
    PackageChanged,
    SaveFirst,
    ReviewChanged,
    WrongExtension { detail: String },
}

/// Keep technical diagnostics as strings on the wire. Expected failures
/// identify the recovery action without parsing their prose.
#[derive(Debug, Serialize, specta::Type)]
#[serde(untagged)]
pub enum ReviewFailure {
    Comment(CommentFailure),
    File(ReviewFileFailure),
    Detail(String),
}
impl From<&str> for ReviewFailure {
    fn from(detail: &str) -> Self {
        Self::Detail(detail.into())
    }
}
impl From<String> for ReviewFailure {
    fn from(detail: String) -> Self {
        Self::Detail(detail)
    }
}

#[derive(Clone, Default, Debug)]
pub(crate) struct Context {
    // Session only. Never serialized into projects, recovery or review packages.
    scenes: engine::SceneCuts,
    baseline: Option<Arc<[subtitle_core::Cue]>>,
    pub(crate) reference: translation::Context,
    pub(crate) options: engine::Options,
    discussion: Discussion,
    package: Option<PackageLink>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Stored {
    reference: Option<translation::Stored>,
    options: engine::Options,
    #[serde(default, skip_serializing_if = "Discussion::empty")]
    discussion: Discussion,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    package: Option<PackageLink>,
}
impl Context {
    pub(super) fn reset_baseline(&mut self, cues: &[subtitle_core::Cue]) {
        self.baseline = self.reference.reference.as_ref().map(|_| cues.into());
    }

    fn same_original(&self, incoming: &ReferenceFile) -> bool {
        self.reference.reference.as_ref().is_some_and(|current| {
            current.origin.path == incoming.origin.path
                && current.reference.fingerprint() == incoming.reference.fingerprint()
                && current.reference.legacy_codec() == incoming.reference.legacy_codec()
        })
    }
    fn has_discussion(&self) -> bool {
        !self.discussion.empty() || self.package.is_some()
    }
    fn check_discard(&self, discard: bool) -> Result<()> {
        if !discard && (self.reference.dirty || self.has_discussion()) {
            return Err("Save or discard the current review before replacing it".into());
        }
        Ok(())
    }

    pub(crate) fn stored(&self) -> Result<Option<Stored>> {
        if self.reference.is_empty() {
            return Ok(None);
        }
        Ok(Some(Stored {
            reference: self.reference.stored()?,
            options: self.options.clone(),
            discussion: self.discussion.clone(),
            package: self.package.clone(),
        }))
    }
}
impl Stored {
    pub(crate) fn needs_v11(&self) -> bool {
        self.reference
            .as_ref()
            .is_some_and(translation::Stored::needs_v11)
    }
    pub(crate) fn has_discussion(&self) -> bool {
        !self.discussion.empty() || self.package.is_some()
    }
    pub(crate) fn restore(&self) -> Result<Context> {
        self.discussion.validate()?;
        if let Some(link) = &self.package {
            link.validate()?;
            if !Path::new(&link.path).is_absolute() {
                return Err("Expected absolute review package path in recovery".into());
            }
        }
        let context = Context {
            scenes: Default::default(),
            baseline: None,
            reference: self
                .reference
                .as_ref()
                .map(|r| r.restore())
                .transpose()?
                .unwrap_or_default(),
            options: self.options.clone(),
            discussion: self.discussion.clone(),
            package: self.package.clone(),
        };
        if context.reference.memory.is_some() {
            return Err("Review originals cannot store a translation memory".into());
        }
        if !context.reference.languages.is_empty() {
            return Err("Review originals cannot store translation languages".into());
        }
        if let Some(link) = &context.package
            && context.reference.reference.as_ref().is_none_or(|r| {
                r.reference.fingerprint() != link.sha256 || r.origin.path != Path::new(&link.path)
            })
        {
            return Err("Recovery package identity mismatch".into());
        }
        Ok(context)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewKey {
    generation: SafeU64,
    revision: SafeU64,
    epoch: SafeU64,
}
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NavigationStop {
    capture: ReviewKey,
    change_key: String,
    source_index: u32,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSummary {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scene_count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revert_mismatch: Option<ReviewFormatMismatch>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub has_discussion: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub round: Option<u32>,
    pub epoch: SafeU64,
    pub dirty: bool,
    pub path: Option<String>,
    pub options: engine::Options,
}
#[derive(Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ReviewAction {
    Status,
    Comment {
        key: ReviewKey,
        author: String,
        edit: CommentEdit,
    },
    Threads {
        key: ReviewKey,
        open: bool,
        offset: u32,
        limit: u32,
    },
    NavigateThread {
        key: ReviewKey,
        from: Option<String>,
        forward: bool,
    },
    RevertBlock {
        key: ReviewKey,
        first: u32,
    },
    Revert {
        key: ReviewKey,
        change_key: Option<String>,
        source_index: Option<u32>,
        filter: Option<ReviewFilter>,
    },
    InspectPackage {
        key: ReviewKey,
        path: String,
    },
    ImportPackage {
        key: ReviewKey,
        path: String,
        digest: String,
        choice: ImportChoice,
        discard: bool,
    },
    SceneChanges {
        key: ReviewKey,
        path: Option<String>,
    },
    ReferenceRows {
        key: ReviewKey,
        epoch: SafeU64,
        indices: Vec<u32>,
    },
    Export {
        #[serde(default)]
        reference_epoch: Option<SafeU64>,
        #[serde(default)]
        output: Option<OutputKind>,
        #[serde(default)]
        author: String,
        key: ReviewKey,
        path: String,
        include_unchanged: bool,
        #[serde(default)]
        utc_offset_minutes: i16,
    },
    ProjectRemovals {
        key: ReviewKey,
        indices: Vec<u32>,
    },
    Projection {
        key: ReviewKey,
        ids: Vec<SafeU64>,
        start_ms: SafeU64,
        end_ms: SafeU64,
    },
    Navigate {
        #[serde(default)]
        expanded: Vec<u32>,
        key: ReviewKey,
        from: Option<NavigationStop>,
        cue_id: Option<SafeU64>,
        forward: bool,
        filter: Option<ReviewFilter>,
    },
    Inspect {
        original: String,
        revised: Option<String>,
    },
    Attach {
        #[serde(default)]
        encoding: Option<codecs::SourceEncoding>,
        #[serde(default)]
        discard: bool,
        key: ReviewKey,
        path: String,
    },
    Start {
        key: ReviewKey,
        path: String,
        discard: bool,
    },
    Detach {
        #[serde(default)]
        discard: bool,
        key: ReviewKey,
    },
    Options {
        key: ReviewKey,
        options: engine::Options,
    },
    Query {
        #[serde(default)]
        presentation: bool,
        #[serde(default)]
        expanded: Vec<u32>,
        key: ReviewKey,
        offset: u32,
        limit: u32,
        filter: Option<ReviewFilter>,
    },
}
#[derive(Debug, Default, PartialEq, Eq, Serialize, specta::Type)]
pub struct ReviewImportCounts {
    added: u32,
    resolved: u32,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReviewReply {
    #[serde(skip_serializing_if = "Option::is_none")]
    visible_indices: Option<Vec<u32>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    context_rows: Vec<u32>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    scene_windows: Vec<engine::SceneWindow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    presentation: Option<presentation::Presentation>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    blocks: Vec<BlockRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    discussion: Option<DiscussionPage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thread_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    inspection: Option<Inspection>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notice: Option<ReviewImportCounts>,
    matched: u32,
    key: ReviewKey,
    context: Option<ReviewSummary>,
    document: Option<Snapshot>,
    working: bool,
    statistics: Option<engine::Statistics>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rendering_notice: Option<engine::RenderingNotice>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reference_rows: Option<Vec<Vec<engine::ReferenceLine>>>,
    rows: Vec<engine::Change>,
    total: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<u32>,
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    original_encoding: Option<EncodingPreview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    revised_encoding: Option<EncodingPreview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    same_original: Option<bool>,
    newer_original: Option<bool>,
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
struct BlockRow {
    row: u32,
    block: engine::ShiftBlock,
    first_cue: SafeU64,
    last_cue: SafeU64,
}
enum ComparisonInput {
    Retained(engine::Comparison),
    Cues(subtitle_formats::Source),
}
struct Job {
    key: ReviewKey,
    cancel: Arc<AtomicBool>,
    worker: Option<JoinHandle<Result<(engine::Comparison, ThreadIndex)>>>,
    threads: Option<ThreadIndex>,
    result: Option<engine::Comparison>,
    needs_reanchor: bool,
    error: Option<String>,
}
impl Job {
    fn refresh(&mut self) {
        if let Some(worker) = self.worker.take_if(|w| w.is_finished()) {
            match worker
                .join()
                .unwrap_or_else(|_| Err("Comparison worker stopped".into()))
            {
                Ok((result, threads)) if !self.cancel.load(Ordering::Acquire) => {
                    self.result = Some(result);
                    self.threads = (!self.needs_reanchor).then_some(threads)
                }
                Err(error) if !self.cancel.load(Ordering::Acquire) => self.error = Some(error),
                _ => {}
            }
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release);
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}
#[derive(Default)]
pub(super) struct State {
    pub(super) epoch: u64,
    job: Option<Job>,
    closed: bool,
}
enum ReviewSource {
    Original,
    Package,
}
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFormatMismatch {
    working: String,
    other: String,
    can_convert: bool,
}
impl ReviewFormatMismatch {
    fn between(working: subtitle_formats::Format, other: subtitle_formats::Format) -> Option<Self> {
        use subtitle_formats::Format;
        if working == other {
            return None;
        }
        let label = |format: Format| match format {
            Format::WebVtt => "WebVTT".to_owned(),
            _ => format.extension().to_ascii_uppercase(),
        };
        Some(Self {
            working: label(working),
            other: label(other),
            can_convert: working != Format::WebVtt && other != Format::WebVtt,
        })
    }
}
impl ReviewSource {
    fn reason(&self, mismatch: &ReviewFormatMismatch) -> String {
        let (action, source, retry) = match self {
            Self::Original => ("Revert", "original", "choose Compare with Original again"),
            Self::Package => (
                "Use Their Version",
                "revised file",
                "attach the original and open the package again",
            ),
        };
        let mut reason = format!(
            "{action} needs the working file and the {source} in the same format (working: {}, {source}: {}).",
            mismatch.working, mismatch.other
        );
        if mismatch.can_convert {
            reason.push_str(&format!(
                " Use File → Export Subtitles… to make a copy in {}, open it, then {retry}.",
                mismatch.other
            ));
        }
        reason
    }
}
impl Loaded {
    fn revert_mismatch(&self) -> Option<ReviewFormatMismatch> {
        let original = &self.review.reference.reference.as_ref()?.reference;
        ReviewFormatMismatch::between(self.source().format(), original.format())
    }
}
impl Store {
    pub(super) fn review_key(&self) -> Result<ReviewKey> {
        Ok(ReviewKey {
            generation: self.generation.try_into()?,
            revision: self.revision().try_into()?,
            epoch: self
                .loaded
                .as_ref()
                .map_or(0, |_| self.review.epoch)
                .try_into()?,
        })
    }
    fn review_reference(&self, epoch: SafeU64) -> Result<ReferenceFile> {
        if self.translation.epoch != epoch.get() {
            return Err("Translation reference changed".into());
        }
        self.loaded
            .as_ref()
            .and_then(|l| l.translation.reference.clone())
            .ok_or("Attach a translation reference".into())
    }
    fn check_review_key(&self, key: ReviewKey) -> Result<()> {
        if self.review.closed || key != self.review_key()? {
            Err("Review changed; refresh before continuing".into())
        } else {
            Ok(())
        }
    }
    pub(super) fn review_summary(&self) -> Option<ReviewSummary> {
        let loaded = self.loaded.as_ref()?;
        let context = &loaded.review;
        if context.reference.is_empty() && self.review.epoch == 0 {
            return None;
        }
        Some(ReviewSummary {
            scene_count: (!context.scenes.times().is_empty())
                .then_some(context.scenes.times().len() as u32),
            revert_mismatch: loaded.revert_mismatch(),
            has_discussion: context.has_discussion(),
            round: (context.discussion.round > 0).then_some(context.discussion.round),
            epoch: self.review.epoch.try_into().ok()?,
            dirty: context.reference.dirty,
            path: context
                .reference
                .reference
                .as_ref()
                .map(|r| r.origin.path.to_string_lossy().into_owned()),
            options: context.options.clone(),
        })
    }
    fn prospective_review_epoch(&self) -> Result<u64> {
        self.review
            .epoch
            .checked_add(1)
            .filter(|v| *v <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or_else(|| "Review epoch exhausted".into())
    }
    // Discussion and scene updates preserve cue matching. An index addresses threads
    // by their canonical positions, so only a change of thread IDs invalidates it.
    fn advance_review_context(&mut self, key: ReviewKey, anchors_changed: bool) -> Result<()> {
        self.review.epoch = self.prospective_review_epoch()?;
        if let Some(job) = self.review.job.as_mut().filter(|j| j.key == key) {
            job.key.epoch = self.review.epoch.try_into()?;
            if anchors_changed {
                job.needs_reanchor = true;
                job.threads = None;
            }
        }
        Ok(())
    }
    fn next_review_epoch(&mut self) -> Result<()> {
        self.review.epoch = self.prospective_review_epoch()?;
        if let Some(job) = &mut self.review.job {
            job.cancel.store(true, Ordering::Release);
            job.result = None;
        }
        Ok(())
    }
    fn review_reply(
        &mut self,
        document: Option<Snapshot>,
        offset: u32,
        limit: u32,
        filter: Option<&ReviewFilter>,
    ) -> Result<ReviewReply> {
        self.review_page(document, offset, limit, filter, &[])
    }
    fn review_page(
        &mut self,
        document: Option<Snapshot>,
        offset: u32,
        limit: u32,
        filter: Option<&ReviewFilter>,
        expanded: &[u32],
    ) -> Result<ReviewReply> {
        let key = self.review_key()?;
        let context = self.review_summary();
        let mut reply = ReviewReply {
            visible_indices: None,
            context_rows: Vec::new(),
            scene_windows: Vec::new(),
            presentation: None,
            blocks: Vec::new(),
            discussion: None,
            thread_id: None,
            inspection: None,
            notice: None,
            matched: 0,
            key,
            context,
            document,
            working: false,
            statistics: None,
            rendering_notice: None,
            rows: Vec::new(),
            total: 0,
            position: None,
            error: None,
            reference_rows: None,
            original_encoding: None,
            revised_encoding: None,
            same_original: None,
            newer_original: None,
        };
        if let Some(job) = &mut self.review.job {
            if job.key != key {
                job.cancel.store(true, Ordering::Release);
                job.result = None;
            }
            job.refresh();
            reply.working = job.worker.is_some() || job.needs_reanchor && job.error.is_none();
            if job.key == key {
                reply.error = job.error.clone();
                if let (Some(result), Some(index)) = (&job.result, &job.threads) {
                    reply.rendering_notice = result.rendering_notice.clone();
                    reply.statistics = Some(result.statistics.clone());
                    let discussion = &self
                        .loaded
                        .as_ref()
                        .ok_or("Review has ended")?
                        .review
                        .discussion;
                    let mut page = DiscussionPage {
                        open: discussion.threads.iter().filter(|t| !t.resolved()).count() as u32,
                        ..Default::default()
                    };
                    operations::validate(filter)?;
                    let stops = operations::stops(result, filter, expanded, index);
                    if matches!(filter, Some(ReviewFilter::Selection(_))) {
                        reply.visible_indices =
                            Some(stops.iter().map(|stop| stop.first as u32).collect());
                    }
                    reply.matched = result
                        .changes
                        .iter()
                        .filter(|c| operations::matches(c, filter))
                        .count() as u32;
                    reply.total = stops.len() as u32;
                    for stop in stops.iter().skip(offset as usize).take(limit as usize) {
                        index.project(
                            stop.first,
                            &result.changes[stop.first],
                            discussion,
                            &mut page,
                        );
                        if let Some(block) = stop.block {
                            page.block_counts
                                .insert(block.first, index.block_count(block));
                            reply.blocks.push(BlockRow {
                                row: reply.rows.len() as u32,
                                block: block.clone(),
                                first_cue: result.changes[block.first as usize].revised[0]
                                    .cue_id
                                    .try_into()?,
                                last_cue: result.changes[block.end as usize - 1].revised[0]
                                    .cue_id
                                    .try_into()?,
                            });
                        }
                        if !operations::matches(&result.changes[stop.first], filter) {
                            reply.context_rows.push(reply.rows.len() as u32);
                        }
                        reply.rows.push(result.changes[stop.first].clone());
                    }
                    if filter.is_none() {
                        reply.total += index.detached.len() as u32;
                        for &t in index
                            .detached
                            .iter()
                            .skip((offset as usize).saturating_sub(stops.len()))
                            .take((limit as usize).saturating_sub(reply.rows.len()))
                        {
                            let thread = &discussion.threads[t];
                            page.include_exported(thread, discussion);
                            page.detached.push(thread.clone());
                        }
                    }
                    reply.discussion = Some(page);
                    for cue in reply
                        .rows
                        .iter()
                        .flat_map(|c| c.original.iter().chain(&c.revised))
                    {
                        SafeU64::try_from(cue.cue_id)?;
                        SafeU64::try_from(cue.start_ms)?;
                        SafeU64::try_from(cue.end_ms)?;
                    }
                }
            }
        }
        Ok(reply)
    }
}
fn now_ms() -> Result<u64> {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis()
        .try_into()
        .map_err(|_| "Review timestamp out of range".into())
}
impl Documents {
    // A package-backed original lives inside its container. Only the already
    // attached package can be reselected here; opening packages uses exchange.
    fn load_review_original(
        &self,
        path: &Path,
        encoding: Option<&codecs::SourceEncoding>,
    ) -> std::result::Result<ReferenceFile, ReviewFailure> {
        let canonical = path
            .canonicalize()
            .map_err(|e| format!("Cannot open reference: {e}"))?;
        let active_package = {
            let store = self.0.lock().map_err(|_| "Document unavailable")?;
            store
                .loaded
                .as_ref()
                .and_then(|l| l.review.package.as_ref())
                .filter(|link| Path::new(&link.path) == canonical)
                .map(|link| link.sha256.clone())
        };
        if let Some(expected) = active_package {
            let package = vsf_application::review_file::read(&canonical)?;
            if package.original.sha256 != expected {
                return Err(ReviewFailure::File(ReviewFileFailure::PackageChanged));
            }
            return exchange::reference(path, &package.original).map_err(ReviewFailure::Detail);
        }
        let choice = self.confirmed_source(&canonical);
        let file = ReferenceFile::load_with(path, encoding.or(choice.as_ref()), || Ok(()))?;
        if encoding.is_some_and(|choice| !choice.matches(file.reference.original_bytes())) {
            return Err(ReviewFailure::File(ReviewFileFailure::OriginalChanged));
        }
        Ok(file)
    }
    pub(crate) fn review_action(
        &self,
        action: ReviewAction,
    ) -> std::result::Result<ReviewReply, ReviewFailure> {
        if let ReviewAction::SceneChanges { key, path } = &action {
            self.0
                .lock()
                .map_err(|_| "Document unavailable")?
                .check_review_key(*key)?;
            let cuts = path
                .as_deref()
                .map(|path| vsf_application::subtitle_file::read_scene_changes(Path::new(path)))
                .transpose()
                .map_err(|e| ReviewFailure::Detail(e.to_string()))?
                .unwrap_or_default();
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(*key)?;
            if store.loaded_mut()?.review.reference.reference.is_none() {
                return Err("Attach an original first".into());
            }
            store.advance_review_context(*key, false)?;
            store.loaded_mut()?.review.scenes = cuts;
            return Ok(store.review_reply(None, 0, 0, None)?);
        }
        let page = matches!(
            &action,
            ReviewAction::Query { .. } | ReviewAction::Threads { .. }
        );
        let mut reply = self.perform_review_action(action)?;
        if page && !reply.rows.is_empty() {
            let cuts = {
                let store = self.0.lock().map_err(|_| "Document unavailable")?;
                store.check_review_key(reply.key)?;
                store
                    .loaded
                    .as_ref()
                    .map(|l| l.review.scenes.clone())
                    .unwrap_or_default()
            };
            if !cuts.times().is_empty() {
                reply.scene_windows = reply.rows.iter().map(|row| cuts.window(row)).collect();
            }
        }
        Ok(reply)
    }
    fn perform_review_action(
        &self,
        action: ReviewAction,
    ) -> std::result::Result<ReviewReply, ReviewFailure> {
        if let ReviewAction::InspectPackage { key, path } = &action {
            return self
                .import_review(*key, Path::new(path), None)
                .map_err(ReviewFailure::Detail);
        }
        if let ReviewAction::ImportPackage {
            key,
            path,
            digest,
            choice,
            discard,
        } = &action
        {
            return self
                .import_review(*key, Path::new(path), Some((digest, *choice, *discard)))
                .map_err(ReviewFailure::Detail);
        }
        if let ReviewAction::ReferenceRows {
            key,
            epoch,
            indices,
        } = &action
        {
            if indices.len() > 200 {
                return Err("Too many reference rows".into());
            }
            let (mut reply, file, rows) = {
                let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
                store.check_review_key(*key)?;
                let file = store.review_reference(*epoch)?;
                let reply = store.review_reply(None, 0, 0, None)?;
                let comparison = store.comparison(*key)?;
                let rows = indices
                    .iter()
                    .map(|&index| {
                        comparison
                            .changes
                            .get(index as usize)
                            .ok_or("Unknown comparison row")?
                            .reference_intervals()
                    })
                    .collect::<Result<Vec<_>>>()?;
                (reply, file, rows)
            };
            let mut context = engine::ReferenceContext::new(&file.reference, file.offset);
            reply.reference_rows = Some(
                rows.into_iter()
                    .map(|intervals| context.lines_for(intervals))
                    .collect::<Result<_>>()?,
            );
            let store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(*key)?;
            store.review_reference(*epoch)?;
            return Ok(reply);
        }
        if let ReviewAction::Export {
            reference_epoch,
            output,
            author,
            key,
            path,
            include_unchanged,
            utc_offset_minutes,
        } = &action
        {
            return self
                .publish_review(
                    *key,
                    Path::new(path),
                    output.unwrap_or(OutputKind::Readable),
                    author,
                    *utc_offset_minutes,
                    exchange::ReportContent {
                        include_unchanged: *include_unchanged,
                        reference_epoch: *reference_epoch,
                    },
                )
                .map_err(ReviewFailure::Detail);
        }
        if let ReviewAction::Inspect { original, revised } = &action {
            if let Some(revised) = revised
                && same_file::is_same_file(original, revised)
                    .map_err(|e| format!("Cannot inspect comparison files: {e}"))?
            {
                return Err(ReviewFailure::File(ReviewFileFailure::SameFile));
            }
            let original = self.load_review_original(Path::new(original), None)?;
            let revised = revised
                .as_ref()
                .map(|path| {
                    let path = Path::new(path);
                    let choice = path
                        .canonicalize()
                        .ok()
                        .and_then(|p| self.confirmed_source(&p));
                    ReferenceFile::load_with(path, choice.as_ref(), || Ok(()))
                })
                .transpose()?;
            // Sample before locking the document. The selected codec is bound to
            // these exact bytes when the user confirms the preview.
            let original_encoding = EncodingPreview::for_file(&original);
            let revised_encoding = revised.as_ref().and_then(EncodingPreview::for_file);
            let modified =
                |file: &ReferenceFile| std::fs::metadata(&file.origin.path).ok()?.modified().ok();
            let newer = revised
                .and_then(|r| modified(&original).zip(modified(&r)))
                .map(|(a, b)| a > b);
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            let mut reply = store.review_reply(None, 0, 100, None)?;
            reply.same_original = Some(
                store
                    .loaded
                    .as_ref()
                    .is_some_and(|l| l.review.same_original(&original)),
            );
            reply.original_encoding = original_encoding;
            reply.revised_encoding = revised_encoding;
            reply.newer_original = newer;
            return Ok(reply);
        }
        if let ReviewAction::Start { key, path, discard } = action {
            let (checkpoint, source, saved, protected, choice) = {
                let store = self.0.lock().map_err(|_| "Document unavailable")?;
                store.check_review_key(key)?;
                let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
                if loaded.subtitle_dirty() && !discard {
                    return Err(ReviewFailure::File(ReviewFileFailure::SaveFirst));
                }
                let source = loaded
                    .path
                    .clone()
                    .ok_or(ReviewFailure::File(ReviewFileFailure::SaveFirst))?;
                let protected: Vec<_> = loaded
                    .translation
                    .protected_paths()
                    .chain(loaded.review.reference.protected_paths())
                    .chain(loaded.extracted_from.iter().map(|p| p.media_path.as_path()))
                    .map(Path::to_owned)
                    .collect();
                (
                    store.checkpoint_key(),
                    source,
                    loaded.saved_bytes.clone(),
                    protected,
                    loaded.project_encoding(),
                )
            };
            let original = ReferenceFile::load_with(&source, choice.as_ref(), || Ok(()))?;
            if original.reference.original_bytes() != saved {
                return Err(ReviewFailure::File(ReviewFileFailure::OriginalChanged));
            }
            let output = vsf_application::new_output::resolve(Path::new(&path))
                .map_err(|e| e.to_string())?;
            let parsed = original.reference.copy_target();
            parsed
                .source
                .validate_save_extension(output.extension().and_then(|s| s.to_str()))
                .map_err(|detail| {
                    ReviewFailure::File(ReviewFileFailure::WrongExtension {
                        detail: detail.to_string(),
                    })
                })?;
            for p in protected {
                vsf_application::new_output::protect_source(&output, &p)
                    .map_err(|e| e.to_string())?;
            }
            original.origin.protect(&output)?;
            let prepared = vsf_application::atomic_file::prepare(&output, &saved)?;
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(key)?;
            if store.checkpoint_key() != checkpoint || store.loaded_mut()?.saved_bytes != saved {
                return Err(ReviewFailure::File(ReviewFileFailure::ReviewChanged));
            }
            prepared.commit_new()?;
            let loaded = store.loaded_mut()?;
            // Preserve extraction provenance so Save As continues protecting the video.
            loaded.editor = Editor::with_properties(parsed.document, parsed.source);
            loaded.recovered = false;
            loaded.resynced = false;
            // Copy preserves any already-attached base and translation slot.
            if loaded.review.reference.reference.is_none() {
                loaded.review.options = engine::Options::for_format(original.reference.format());
                loaded.review.reference.reference = Some(original.clone());
            }
            loaded.review.baseline = Some(loaded.editor.document().cues().into());
            loaded.review.reference.copied_from = Some(original.origin);
            loaded.review.reference.dirty = true;
            loaded.path = Some(output);
            store.generation += 1;
            store.invalidate_checks();
            store.next_review_epoch()?;
            let document = Some(store.snapshot());
            return store
                .review_reply(document, 0, 100, None)
                .map_err(ReviewFailure::Detail);
        }
        // File preparation runs outside Store. Adoption rechecks all identities.
        if let ReviewAction::Attach {
            key,
            path,
            discard,
            encoding,
        } = action
        {
            {
                self.0
                    .lock()
                    .map_err(|_| "Document unavailable")?
                    .check_review_key(key)?;
            }
            let original = self.load_review_original(Path::new(&path), encoding.as_ref())?;
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(key)?;
            let loaded = store.loaded_mut()?;
            if loaded.path.as_ref() == Some(&original.origin.path) {
                return Err(ReviewFailure::File(ReviewFileFailure::SameFile));
            }
            if loaded.review.same_original(&original) {
                return store
                    .review_reply(None, 0, 100, None)
                    .map_err(ReviewFailure::Detail);
            }
            original.verify(|| Ok(()))?;
            loaded.review.check_discard(discard)?;
            let options = engine::Options::for_format(original.reference.format());
            loaded.review = Context {
                scenes: Default::default(),
                baseline: Some(loaded.editor.document().cues().into()),
                reference: translation::Context {
                    memory: None,
                    languages: Default::default(),
                    reference: Some(original),
                    copied_from: loaded.review.reference.copied_from.clone(),
                    dirty: true,
                },
                options,
                discussion: Default::default(),
                package: None,
            };
            store.next_review_epoch()?;
            let document = Some(store.snapshot());
            return store
                .review_reply(document, 0, 100, None)
                .map_err(ReviewFailure::Detail);
        }
        let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
        let mut document = None;
        let (mut offset, mut limit, mut filter) = (0, 100, None);
        let mut expanded = Vec::new();
        let mut include_presentation = false;
        match action {
            ReviewAction::Attach { .. } | ReviewAction::Inspect { .. } => unreachable!(),
            ReviewAction::Status => {}
            ReviewAction::Comment { key, author, edit } => {
                store.comment(key, author, now_ms()?, edit)?;
            }
            ReviewAction::Threads {
                key,
                open,
                offset,
                limit,
            } => {
                return store
                    .thread_page(key, open, offset, limit, None)
                    .map_err(ReviewFailure::Detail);
            }
            ReviewAction::NavigateThread { key, from, forward } => {
                return store
                    .thread_page(key, true, 0, 1, Some((from, forward)))
                    .map_err(ReviewFailure::Detail);
            }
            ReviewAction::Start { .. } => unreachable!(),
            ReviewAction::SceneChanges { .. }
            | ReviewAction::ReferenceRows { .. }
            | ReviewAction::Export { .. }
            | ReviewAction::InspectPackage { .. }
            | ReviewAction::ImportPackage { .. } => unreachable!(),
            ReviewAction::RevertBlock { key, first } => {
                store.revert_review(key, None, None, None, Some(first))?;
                document = Some(store.snapshot());
                store.invalidate_checks();
            }
            ReviewAction::Revert {
                key,
                change_key,
                source_index,
                filter,
            } => {
                store.revert_review(
                    key,
                    change_key.as_deref(),
                    source_index,
                    filter.as_ref(),
                    None,
                )?;
                document = Some(store.snapshot());
                store.invalidate_checks();
            }
            ReviewAction::ProjectRemovals { key, indices } => {
                if indices.len() > 200 {
                    return Err("Too many projected removals".into());
                }
                let mut reply = store.review_reply(None, 0, 0, None)?;
                let result = store.comparison(key)?;
                for index in indices {
                    let change = result
                        .changes
                        .get(index as usize)
                        .filter(|c| c.kind == engine::Kind::Removed)
                        .ok_or("Invalid removal in comparison projection")?;
                    reply.rows.push(change.clone());
                }
                return Ok(reply);
            }
            ReviewAction::Projection {
                key,
                ids,
                start_ms,
                end_ms,
            } => {
                return store
                    .review_projection(key, &ids, start_ms.get(), end_ms.get())
                    .map_err(ReviewFailure::Detail);
            }
            ReviewAction::Navigate {
                expanded,
                key,
                from,
                cue_id,
                forward,
                filter,
            } => {
                return store
                    .navigate_review(
                        key,
                        from.as_ref(),
                        cue_id.map(|id| id.get()),
                        forward,
                        filter.as_ref(),
                        &expanded,
                    )
                    .map_err(ReviewFailure::Detail);
            }
            ReviewAction::Detach { key, discard } => {
                store.check_review_key(key)?;
                let c = &mut store.loaded_mut()?.review;
                c.check_discard(discard)?;
                c.reference.reference = None;
                c.discussion = Discussion::default();
                c.package = None;
                c.scenes = Default::default();
                c.baseline = None;
                c.reference.dirty = true;
                store.next_review_epoch()?;
                document = Some(store.snapshot());
            }
            ReviewAction::Options { key, options } => {
                store.check_review_key(key)?;
                let c = &mut store.loaded_mut()?.review;
                c.options = options;
                c.reference.dirty = true;
                store.next_review_epoch()?;
                document = Some(store.snapshot());
            }
            ReviewAction::Query {
                presentation,
                expanded: requested,
                key,
                offset: o,
                limit: l,
                filter: f,
            } => {
                store.check_review_key(key)?;
                include_presentation = presentation;
                expanded = requested;
                if !(1..=200).contains(&l) {
                    return Err("Comparison pages require 1–200 rows".into());
                }
                (offset, limit, filter) = (o, l, f);
                if let Some(job) = &mut store.review.job {
                    job.refresh();
                    if job.key != key {
                        job.cancel.store(true, Ordering::Release);
                    }
                }
                if store.review.job.as_ref().is_none_or(|j| {
                    (j.key != key || (j.needs_reanchor && j.result.is_some())) && j.worker.is_none()
                }) {
                    let retained = store
                        .review
                        .job
                        .as_mut()
                        .filter(|j| j.key == key)
                        .and_then(|j| j.result.take());
                    let loaded = store.loaded_mut()?;
                    let baseline = loaded
                        .review
                        .baseline
                        .get_or_insert_with(|| loaded.editor.document().cues().into())
                        .clone();
                    let current = loaded.editor.document().cues().to_vec();
                    let original = loaded
                        .review
                        .reference
                        .reference
                        .as_ref()
                        .ok_or("Attach an original first")?
                        .reference
                        .clone();
                    let input = match retained {
                        Some(c) => ComparisonInput::Retained(c),
                        None => ComparisonInput::Cues(loaded.source().clone()),
                    };
                    let format = loaded.source().format();
                    let options = loaded.review.options.clone();
                    let threads = loaded.review.discussion.threads.clone();
                    let cancel = Arc::new(AtomicBool::new(false));
                    let token = cancel.clone();
                    let worker = std::thread::Builder::new()
                        .name("subtitle-comparison".into())
                        .spawn(move || {
                            let deadline =
                                std::time::Instant::now() + std::time::Duration::from_secs(10);
                            let checkpoint = || {
                                if token.load(Ordering::Acquire) {
                                    Err("Comparison cancelled".into())
                                } else if std::time::Instant::now() > deadline {
                                    Err("Comparison timed out".into())
                                } else {
                                    Ok(())
                                }
                            };
                            let c = match input {
                                ComparisonInput::Retained(c) => c,
                                ComparisonInput::Cues(source) => engine::compare_sources(
                                    original.cues(),
                                    original.source(),
                                    &current,
                                    &source,
                                    options,
                                    checkpoint,
                                )?,
                            };
                            let positions = review_package::reanchor(
                                &threads,
                                &c,
                                original.format(),
                                format,
                                checkpoint,
                            )?;
                            let mut index = ThreadIndex::new(positions);
                            let initial = baseline
                                .iter()
                                .map(|q| (q.id(), q))
                                .collect::<std::collections::HashMap<_, _>>();
                            for (i, change) in c.changes.iter().enumerate() {
                                if i % 256 == 0 {
                                    checkpoint()?;
                                }
                                if change.revised.iter().any(|q| {
                                    let cue = &current[q.source_index as usize];
                                    initial.get(&cue.id()).copied() != Some(cue)
                                }) {
                                    index.local.insert(i);
                                }
                            }
                            Ok((c, index))
                        })
                        .map_err(|e| e.to_string())?;
                    store.review.job = Some(Job {
                        key,
                        cancel,
                        worker: Some(worker),
                        result: None,
                        needs_reanchor: false,
                        threads: None,
                        error: None,
                    });
                }
            }
        }
        let mut reply = store.review_page(document, offset, limit, filter.as_ref(), &expanded)?;
        if include_presentation
            && reply.statistics.is_some()
            && let Some(job) = &store.review.job
            && let (Some(result), Some(index), Some(loaded)) =
                (&job.result, &job.threads, &store.loaded)
        {
            reply.presentation = Some(presentation::build(
                result,
                index,
                &loaded.review.discussion,
            )?);
        }
        Ok(reply)
    }
    pub(crate) fn shutdown_review(&self) -> Result<()> {
        let job = {
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.review.closed = true;
            store.review.job.take()
        };
        drop(job);
        Ok(())
    }
}
#[tauri::command]
#[specta::specta]
pub async fn review_action(
    documents: tauri::State<'_, Documents>,
    action: ReviewAction,
) -> std::result::Result<ReviewReply, ReviewFailure> {
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || documents.review_action(action))
        .await
        .map_err(|e| ReviewFailure::Detail(e.to_string()))?
}

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewProjectContext {
    reference: translation::ProjectContext,
    options: engine::Options,
    #[serde(default, skip_serializing_if = "Discussion::empty")]
    discussion: Discussion,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    package: Option<PackageLink>,
}
impl Context {
    pub(crate) fn project_description(&self, base: &Path) -> Result<Option<ReviewProjectContext>> {
        Ok(self
            .reference
            .project_description(base)?
            .map(|reference| ReviewProjectContext {
                reference,
                options: self.options.clone(),
                discussion: self.discussion.clone(),
                package: self.package.clone().map(|mut l| {
                    l.path = crate::project::portable(base, Path::new(&l.path));
                    l
                }),
            }))
    }
}
impl ReviewProjectContext {
    pub(crate) fn is_package(&self) -> bool {
        self.package.is_some()
    }
    pub(crate) fn has_discussion(&self) -> bool {
        !self.discussion.empty() || self.package.is_some()
    }
    pub(crate) fn validate(&self) -> Result<()> {
        self.discussion.validate()?;
        if let Some(l) = &self.package {
            l.validate()?;
            if !self.reference.identifies(&l.path, &l.sha256) {
                return Err("Package link and review original disagree".into());
            }
        }
        if self.reference.has_memory() {
            return Err("Review originals cannot store a translation memory".into());
        }
        if self.reference.has_languages() {
            return Err("Review originals cannot store translation languages".into());
        }
        self.reference.validate()
    }
    pub(crate) fn protect(&self, base: &Path, path: &Path) -> Result<()> {
        self.reference.protect(base, path)
    }
    pub(crate) fn load(
        &self,
        base: &Path,
        overrides: &translation::ReferenceOverride,
    ) -> std::result::Result<Context, translation::ReferenceIssue> {
        let reference = self.reference.load_with(base, overrides, |path| {
            if let Some(link) = &self.package {
                let p = vsf_application::review_file::read(path)?;
                if p.original.sha256 != link.sha256 {
                    return Err(
                        "Choose the review package with the expected original fingerprint".into(),
                    );
                }
                exchange::reference(path, &p.original)
            } else {
                ReferenceFile::load(path, || Ok(()))
            }
        })?;
        let package = self.package.clone().map(|mut l| {
            if let Some(r) = &reference.reference {
                l.path = r.origin.path.to_string_lossy().into()
            }
            l
        });
        Ok(Context {
            scenes: Default::default(),
            baseline: None,
            reference,
            options: self.options.clone(),
            discussion: self.discussion.clone(),
            package,
        })
    }
}

#[derive(Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectOverride {
    pub path: Option<String>,
    #[serde(default)]
    pub end: bool,
}

#[cfg(test)]
mod tests;
