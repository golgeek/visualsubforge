//! Accepted document state and file operations. The async handler delegates all
//! work to blocking workers; the mutex serializes operations, never the UI thread.
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::fs;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use subtitle_core::{CueId, Edit, Editor, Milliseconds, TextCommit, TextEditSession};
use subtitle_formats::{Source, srt};
use vsf_application::document_save::{SaveError, SaveWarning};
use vsf_application::subtitle_operations::GroupOperation;

pub(crate) mod assignments;
pub(crate) mod codecs;
pub(crate) mod releases;
pub(crate) mod studio;
use vsf_application::encoding::Decoding;
mod autosave;
mod checks;
mod create_project;
pub(crate) mod cue_clipboard;
pub(crate) mod cue_end_fit;
pub(crate) mod extraction;
pub(crate) mod group_actions;
pub(crate) mod issue_review;
mod marker_history;
pub(crate) mod plugins;
#[cfg(test)]
pub(crate) use plugins::ipc_samples as plugin_ipc_samples;
pub(crate) mod review;
mod statistics;
pub(crate) mod translation;
#[cfg(test)]
pub(crate) use statistics::ipc_sample as statistics_ipc_sample;
pub(crate) mod texts;
#[cfg(test)]
pub(crate) use texts::conversion_ipc_samples;
#[cfg(test)]
pub(crate) use texts::font_ipc_samples;
#[cfg(test)]
pub(crate) use texts::style_ipc_samples;
mod timing_metrics;
mod timing_repairs;
#[cfg(test)]
pub(crate) use checks::ipc_sample as quality_ipc_sample;
#[cfg(test)]
pub(crate) use texts::ipc_sample as text_ipc_sample;
pub(crate) use timing_repairs::TimingStartError;
#[cfg(test)]
pub(crate) use timing_repairs::ipc_sample as timing_fix_ipc_sample;
#[cfg(test)]
pub(crate) use timing_repairs::{batch_ipc_sample, preset_samples};
mod quality;
mod resync;
pub(crate) use resync::Capture;
#[cfg(test)]
mod ass_tests;
#[cfg(test)]
pub(crate) mod ipc_tests;
#[cfg(test)]
mod limits_tests;
#[cfg(test)]
mod save_tests;
#[cfg(test)]
mod webvtt_tests;
use crate::recovery_store::{RecoveryFailure, Result as RecoveryResult};
use autosave::RecoveryControl;

type Result<T> = std::result::Result<T, String>;

/// Keep a valid cursor even when the caller changes page size between reads.
fn page_offset(offset: u32, count: u32, limit: u32) -> u32 {
    if offset < count {
        return offset;
    }
    let limit = limit.max(1);
    count.saturating_sub(1) / limit * limit
}

/// Optional desktop guidance for a known refusal. Keep the diagnostic on
/// CommandError for older clients and support, including external details.
#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Rejection {
    WorkerUnavailable,
    InvalidSession,
    OpenMissing,
    OpenFailed(String),
    OpenInput,
    OpenEncoding,
    OpenTimestamp(u32),
    ConfirmEncoding,
    Unrepresentable,
    SaveTooLarge,
    OpenWorkspaceChanged,
    SaveChangedOnDisk,
    SaveBusy,
    SaveAsRequired,
    SaveProtected,
    SaveFormat(String),
    SaveDirectory(String),
    SaveDestination,
    SaveReplace(String),
    SaveFailed,
    Recovery(RecoveryFailure),
    ClipboardBusy,
    ClipboardEmpty,
    ClipboardLimit,
    ClipboardUnavailable(String),
    ClipboardFailed(String),
    ClipboardInput,
    ClipboardShift,
    CopyFormat,
    PasteFormat(String),
    MissingCue,
    NoSelection,
    CueTooLarge(u32),
    CueText(CueTextProblem),
}

/// The draft checker and the editor use the same format validation. Only
/// classify errors from Source::prepare_text, never the diagnostic prose.
#[derive(Clone, Copy, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CueTextProblem {
    SrtBlankLine,
    WebVttPayload,
}
impl CueTextProblem {
    fn from_preparation(error: &subtitle_formats::Error) -> Option<Self> {
        match error {
            subtitle_formats::Error::SrtBlankLine => Some(Self::SrtBlankLine),
            subtitle_formats::Error::Validation {
                format: subtitle_formats::Format::WebVtt,
                ..
            } => Some(Self::WebVttPayload),
            _ => None,
        }
    }
}

/// Structured failures for the document IPC command. Other adapters retain their
/// existing text contracts. Version refusal is determined under the store lock,
/// before any mutation. Worker failures do not establish whether a commit occurred.
#[derive(Debug, Serialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum CommandError {
    StaleRevision {
        message: String,
    },
    DocumentReplaced {
        message: String,
    },
    Rejected {
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<Rejection>,
    },
    OutcomeUnknown {
        message: String,
    },
}
impl From<String> for CommandError {
    fn from(message: String) -> Self {
        Self::rejected(message)
    }
}
impl From<subtitle_core::Error> for CommandError {
    fn from(error: subtitle_core::Error) -> Self {
        Self::rejected(error.to_string())
    }
}
impl CommandError {
    fn cue_text(error: subtitle_formats::Error) -> Self {
        match CueTextProblem::from_preparation(&error) {
            Some(problem) => Self::refusal(Rejection::CueText(problem), error),
            None => Self::rejected(error.to_string()),
        }
    }
    fn rejected(message: String) -> Self {
        Self::Rejected {
            message,
            reason: None,
        }
    }
    fn refusal(reason: Rejection, message: impl ToString) -> Self {
        Self::Rejected {
            message: message.to_string(),
            reason: Some(reason),
        }
    }
    fn save(error: SaveError) -> Self {
        let reason = match &error {
            SaveError::ChangedOnDisk => Rejection::SaveChangedOnDisk,
            SaveError::ConfirmEncoding => Rejection::ConfirmEncoding,
            SaveError::TooLarge(_) => Rejection::SaveTooLarge,
            SaveError::Unrepresentable => Rejection::Unrepresentable,
            SaveError::Busy => Rejection::SaveBusy,
            SaveError::SaveAs(_) => Rejection::SaveAsRequired,
            SaveError::Protected(_) => Rejection::SaveProtected,
            SaveError::Format(subtitle_formats::Error::SaveExtension { format, .. }) => {
                Rejection::SaveFormat(format.extension().into())
            }
            SaveError::Directory(error) => Rejection::SaveDirectory(error.to_string()),
            SaveError::Destination(_) => Rejection::SaveDestination,
            SaveError::Replace { error, .. } => Rejection::SaveReplace(error.to_string()),
            SaveError::Format(_) | SaveError::Other(_) => Rejection::SaveFailed,
        };
        Self::refusal(reason, error)
    }
    fn unavailable() -> Self {
        Self::refusal(
            Rejection::WorkerUnavailable,
            "Document worker state is unavailable",
        )
    }
    fn message(&self) -> &str {
        match self {
            Self::StaleRevision { message }
            | Self::DocumentReplaced { message }
            | Self::Rejected { message, .. }
            | Self::OutcomeUnknown { message } => message,
        }
    }
}

#[derive(Clone, Default)]
pub struct Documents(Arc<Mutex<Store>>, Arc<RecoveryControl>);
#[derive(Default)]
struct Store {
    release: Option<releases::Review>,
    save_warning: Option<(u64, SaveWarning)>,
    markers: marker_history::History,
    media_only_revision: u64,
    generation: u64,
    loaded: Option<Loaded>,
    recovery_root: Option<PathBuf>,
    recovery_error: Option<RecoveryFailure>,
    quality: quality::State,
    checks: checks::Checks,
    issues: issue_review::State,
    timing_metrics: Option<timing_metrics::Prepared>,
    statistics: statistics::State,
    timing_repairs: timing_repairs::State,
    timing_options: Option<vsf_application::quality::timing_fix::Options>,
    texts: texts::State,
    translation: translation::State,
    review: review::State,
    plugins: plugins::State,
}
pub(crate) struct ImportedMaster {
    digest: String,
    path: PathBuf,
    origin: Arc<vsf_application::conversion::StlOrigin>,
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
struct StlSourceView {
    name: String,
    settings: vsf_application::conversion::StlSettings,
    open_attributes: u32,
}

struct Loaded {
    stl: Option<ImportedMaster>,
    decoding: Option<Decoding>,
    groups: assignments::Baseline,
    editor: Editor<Source>,
    path: Option<PathBuf>,
    // Used to reject overwriting a file changed outside this application.
    saved_bytes: Vec<u8>,
    recovered: bool,
    // The current path is source provenance until a different file is saved.
    // Independent of editor history: Undo must not remove this protection.
    resynced: bool,
    translation: translation::Context,
    extracted_from: Option<extraction::ExtractedSource>,
    review: review::Context,
}
#[derive(Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    ChangeEncoding {
        change: codecs::EncodingChange,
    },
    PlaceCue {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        cue_id: u64,
        placement: vsf_application::placement::Placement,
    },
    AssignGroups {
        rows: Vec<Option<assignments::TimingAssignment>>,
        replace_stale: bool,
    },
    EditStyled {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        cue_id: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        start_ms: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        end_ms: u64,
        text: String,
        style: String,
    },
    Status,
    Recover {
        id: String,
        discard: bool,
    },
    Open {
        path: String,
        discard: bool,
    },
    Close {
        discard: bool,
    },
    Edit {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        cue_id: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        start_ms: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        end_ms: u64,
        text: String,
    },
    Create {
        #[serde(default, with = "crate::ipc_number::optional")]
        #[specta(type = Option<crate::ipc_number::SafeU64>)]
        after_id: Option<u64>,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        start_ms: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        end_ms: u64,
        text: String,
    },
    DeleteMany {
        ids: Vec<crate::ipc_number::SafeU64>,
    },
    MergeRun {
        ids: Vec<crate::ipc_number::SafeU64>,
        dialogue: bool,
    },
    Delete {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        cue_id: u64,
    },
    Split {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        cue_id: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        at_ms: u64,
    },
    Merge {
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        first_id: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        second_id: u64,
    },
    Undo,
    Redo,
    Save {
        path: Option<String>,
    },
}
#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(skip_serializing_if = "Option::is_none")]
    stl_source: Option<StlSourceView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    decoding: Option<Decoding>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    groups_dirty: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    groups_conflict: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    save_warning: Option<SaveWarning>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    project_rules_dirty: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    suggested_save_path: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    translation: Option<translation::TranslationSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    extracted_from: Option<extraction::ExtractedSource>,
    #[serde(skip_serializing_if = "Option::is_none")]
    review: Option<review::ReviewSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    format: Option<FormatView>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    generation: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    revision: u64,
    loaded: bool,
    path: Option<String>,
    dirty: bool,
    requires_save_as: bool,
    can_undo: bool,
    can_redo: bool,
    cues: Vec<CueView>,
}
#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
struct CueView {
    #[serde(skip_serializing_if = "Option::is_none")]
    assignment: Option<assignments::TimingAssignment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    actor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    style: Option<String>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    id: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    start_ms: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    end_ms: u64,
    text: String,
}

#[derive(Serialize, Debug, specta::Type)]
#[serde(rename_all = "camelCase")]
struct FormatView {
    name: String,
    time_step_ms: u32,
    styles: Vec<StyleView>,
    script_info: Vec<(String, String)>,
}
#[derive(Serialize, Debug, specta::Type)]
struct StyleView {
    name: String,
    fields: Vec<(String, String)>,
}

impl Loaded {
    fn read(path: &Path) -> std::result::Result<Self, CommandError> {
        if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("stl"))
        {
            // Never bind binary input to the editor's text Save command. Keep the
            // master out of the webview and out of the text recovery payload.
            let path = path.canonicalize().map_err(|e| e.to_string())?;
            let bytes = vsf_application::subtitle_file::read(&path)?;
            let imported = vsf_application::conversion::import_stl(&bytes)?;
            let parsed = imported.parsed;
            let saved_bytes = parsed
                .source
                .serialize(&parsed.document)
                .map_err(|e| e.to_string())?
                .into_bytes();
            return Ok(Self {
                stl: Some(ImportedMaster {
                    digest: studio::digest(&bytes),
                    path,
                    origin: Arc::new(imported.origin),
                }),
                editor: Editor::with_properties(parsed.document, parsed.source),
                path: None,
                saved_bytes,
                decoding: None,
                groups: Default::default(),
                recovered: false,
                resynced: false,
                translation: Default::default(),
                extracted_from: None,
                review: Default::default(),
            });
        }
        Self::read_as(path, None)
    }
    fn read_as(
        path: &Path,
        reference: Option<&codecs::SourceEncoding>,
    ) -> std::result::Result<Self, CommandError> {
        let failure = |error: std::io::Error, opening: bool| {
            let message = if opening {
                format!("Cannot open subtitles: {error}")
            } else {
                error.to_string()
            };
            let reason = if error.kind() == std::io::ErrorKind::NotFound {
                Rejection::OpenMissing
            } else {
                Rejection::OpenFailed(error.to_string())
            };
            CommandError::refusal(reason, message)
        };
        let path = path.canonicalize().map_err(|e| failure(e, true))?;
        let bytes =
            vsf_application::subtitle_file::read_bounded(&path).map_err(|e| failure(e, false))?;
        let (parsed, choice) = vsf_application::subtitle_file::import_detailed(
            &bytes,
            path.extension().and_then(|s| s.to_str()),
            reference.filter(|r| r.matches(&bytes)).map(|r| r.codec()),
        )
        .map_err(|error| {
            use subtitle_formats::Error;
            use vsf_application::subtitle_file::ImportError;
            let reason = match &error {
                ImportError::Encoding(_) => Rejection::OpenEncoding,
                ImportError::Format(Error::SrtLine { line, source })
                    if matches!(
                        source.as_ref(),
                        Error::InvalidSrtTimestamp { .. }
                            | Error::SrtTimestampComponent { .. }
                            | Error::InvalidTimestampNumber
                    ) =>
                {
                    Rejection::OpenTimestamp(*line as u32)
                }
                _ => Rejection::OpenInput,
            };
            CommandError::refusal(reason, error.message())
        })?;
        Ok(Self {
            decoding: (parsed.source.format() != subtitle_formats::Format::WebVtt)
                .then_some(choice),
            editor: Editor::with_properties(parsed.document, parsed.source),
            path: Some(path),
            groups: Default::default(),
            saved_bytes: bytes,
            recovered: false,
            resynced: false,
            translation: translation::Context::default(),
            stl: None,
            extracted_from: None,
            review: review::Context::default(),
        })
    }

    fn subtitle_dirty(&self) -> bool {
        self.editor.dirty()
            || self.recovered
            || self.resynced
            || (self.path.is_none() && self.review.suggestion().is_some())
            || (self.path.is_none() && self.extracted_from.is_some())
            || (self.path.is_none() && self.stl.is_some())
            || (self.path.is_none() && self.translation.copied_from.is_some())
    }
    fn save_subtitles(
        &mut self,
        revision: u64,
        destination: Option<&Path>,
        new_file: bool,
    ) -> std::result::Result<Option<SaveWarning>, SaveError> {
        let protected = self
            .translation
            .protected_paths()
            .chain(self.review.reference.protected_paths())
            .chain(self.stl.iter().map(|master| master.path.as_path()))
            .chain(
                self.extracted_from
                    .as_ref()
                    .map(|origin| origin.media_path.as_path()),
            );
        let session = vsf_application::document_save::Session {
            editor: &mut self.editor,
            path: &mut self.path,
            saved_bytes: &mut self.saved_bytes,
            recovered: &mut self.recovered,
            resynced: &mut self.resynced,
        };
        if new_file {
            session.save_new_detailed(
                revision,
                destination.ok_or(SaveError::SaveAs("Choose a companion filename"))?,
                protected,
            )?;
            if self.decoding.is_some() {
                self.decoding = Some(Decoding::default())
            }
            Ok(None)
        } else if let Some(input) = self.decoding {
            session.save_encoded(revision, destination, protected, input, false)
        } else {
            session.save_detailed(revision, destination, protected)
        }
    }
    fn source(&self) -> &Source {
        self.editor.properties()
    }
    fn apply_edit(&mut self, revision: u64, edit: Edit) -> Result<()> {
        self.editor
            .apply_edit_with_properties(
                revision,
                edit,
                vsf_application::subtitle_file::validate_document,
            )
            .map(|_| ())
            .map_err(String::from)
    }
    fn apply_group(
        &mut self,
        revision: u64,
        operation: GroupOperation,
        ids: Vec<crate::ipc_number::SafeU64>,
    ) -> Result<()> {
        let edit = operation.edit(
            self.editor.document(),
            self.source(),
            ids.into_iter().map(|id| CueId(id.get())).collect(),
        )?;
        self.apply_edit(revision, edit)
    }
    fn apply_cue_edit(&mut self, revision: u64, edit: Edit, session: Option<String>) -> Result<()> {
        let Some(session) = session else {
            return self.apply_edit(revision, edit);
        };
        self.editor
            .apply_text_commit(
                revision,
                edit,
                TextCommit {
                    session: TextEditSession(session),
                    at: std::time::Instant::now(),
                },
                vsf_application::subtitle_file::validate_document,
            )
            .map(|_| ())
            .map_err(String::from)
    }
}

impl Store {
    fn snapshot(&self) -> Snapshot {
        self.project_snapshot(None)
    }
    fn project_snapshot(&self, only: Option<CueId>) -> Snapshot {
        let loaded = self.loaded.as_ref();
        let extracted_from = loaded
            .filter(|d| d.path.is_none())
            .and_then(|d| d.extracted_from.as_ref());
        Snapshot {
            stl_source: loaded
                .and_then(|doc| doc.stl.as_ref())
                .map(|master| StlSourceView {
                    name: master
                        .path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .into_owned(),
                    settings: master.origin.settings.clone(),
                    open_attributes: master.origin.open_attributes,
                }),
            save_warning: self
                .save_warning
                .as_ref()
                .filter(|(g, _)| *g == self.generation)
                .map(|(_, warning)| warning.clone()),
            decoding: loaded.and_then(|d| d.decoding),
            groups_dirty: loaded.is_some_and(Loaded::groups_dirty),
            groups_conflict: loaded.is_some_and(|d| d.groups.conflict),
            project_rules_dirty: self.quality.unsaved_project_baseline().is_some(),
            translation: self.translation_summary(),
            suggested_save_path: extracted_from
                .map(|origin| origin.media_path.with_file_name(&origin.suggested_name))
                .or_else(|| loaded.filter(|l| l.path.is_none())?.review.suggestion()),
            extracted_from: extracted_from.cloned(),
            review: self.review_summary(),
            format: loaded.and_then(|d| {
                if d.source().format() == subtitle_formats::Format::WebVtt {
                    return Some(FormatView {
                        name: "vtt".into(),
                        time_step_ms: 1,
                        styles: vec![],
                        script_info: vec![],
                    });
                }
                d.source().ass().map(|source| FormatView {
                    name: d.source().format().extension().into(),
                    time_step_ms: 10,
                    styles: source
                        .styles()
                        .iter()
                        .map(|s| StyleView {
                            name: s.name.clone(),
                            fields: s.fields.clone(),
                        })
                        .collect(),
                    script_info: source.script_info().to_vec(),
                })
            }),
            generation: self.generation,
            revision: self.revision(),
            loaded: loaded.is_some(),
            path: loaded
                .and_then(|d| d.path.as_ref())
                .map(|p| p.to_string_lossy().into_owned()),
            dirty: loaded.is_some_and(Loaded::subtitle_dirty),
            requires_save_as: loaded.is_some_and(|d| d.recovered || d.resynced || d.path.is_none()),
            can_undo: self.can_step_history(false),
            can_redo: self.can_step_history(true),
            cues: loaded.map_or_else(Vec::new, |d| {
                d.editor
                    .document()
                    .cues()
                    .iter()
                    .filter(|c| only.is_none_or(|id| id == c.id()))
                    .map(|c| CueView {
                        assignment: c.assignment().map(Into::into),
                        actor: c.metadata().and_then(|m| m.actor()).map(str::to_owned),
                        style: c.metadata().and_then(|m| m.style_name()).map(str::to_owned),
                        id: c.id().0,
                        start_ms: c.start().get(),
                        end_ms: c.end().get(),
                        text: c.text().into(),
                    })
                    .collect()
            }),
        }
    }
    fn check_version(
        &self,
        generation: u64,
        revision: u64,
    ) -> std::result::Result<(), CommandError> {
        let message =
            "Subtitle document changed; refresh before retrying this operation".to_owned();
        if generation != self.generation {
            return Err(CommandError::DocumentReplaced { message });
        }
        if revision != self.revision() {
            return Err(CommandError::StaleRevision { message });
        }
        Ok(())
    }
    fn adopt_open(&mut self, loaded: Loaded) -> Snapshot {
        self.loaded = Some(loaded);
        self.generation += 1;
        self.invalidate_checks();
        self.snapshot()
    }

    // Unit fixtures also construct standalone stores without a document mutex.
    #[cfg(test)]
    fn apply(&mut self, action: Action, generation: u64, revision: u64) -> Result<Snapshot> {
        if let Action::Open { path, discard } = action {
            self.check_version(generation, revision)
                .map_err(|e| e.message().to_owned())?;
            self.check_discard(discard)?;
            return Ok(self
                .adopt_open(Loaded::read(Path::new(&path)).map_err(|e| e.message().to_owned())?));
        }
        self.apply_command_with_session(action, generation, revision, None)
            .map_err(|error| error.message().to_owned())
    }
    fn apply_command_with_session(
        &mut self,
        action: Action,
        generation: u64,
        revision: u64,
        text_session: Option<String>,
    ) -> std::result::Result<Snapshot, CommandError> {
        self.apply_projected(action, generation, revision, text_session, None)
    }
    fn apply_projected(
        &mut self,
        action: Action,
        generation: u64,
        revision: u64,
        text_session: Option<String>,
        only: Option<CueId>,
    ) -> std::result::Result<Snapshot, CommandError> {
        if let Some(session) = &text_session
            && (session.is_empty()
                || session.len() > 128
                || !session
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                || !matches!(&action, Action::Edit { .. } | Action::EditStyled { .. }))
        {
            return Err(CommandError::refusal(
                Rejection::InvalidSession,
                "Invalid text editing session",
            ));
        }
        if matches!(action, Action::Status) {
            return Ok(self.snapshot());
        }
        self.check_version(generation, revision)?;
        if let Action::Save { path } = action {
            let loaded = self.loaded_mut().map_err(CommandError::rejected)?;
            self.save_warning = loaded
                .save_subtitles(revision, path.as_deref().map(Path::new), false)
                .map_err(CommandError::save)?
                .map(|warning| (self.generation, warning));
            return Ok(self.snapshot());
        }
        if let Action::Recover { id, discard } = action {
            self.check_discard(discard)
                .map_err(CommandError::rejected)?;
            let root = self
                .recovery_root
                .as_ref()
                .ok_or(RecoveryFailure::Unavailable);
            let crate::recovery_store::Recovered {
                record,
                parsed,
                translation,
                review,
            } = root
                .and_then(|root| crate::recovery_store::recover(root, &id))
                .map_err(|failure| {
                    let message = failure.to_string();
                    CommandError::refusal(Rejection::Recovery(failure), message)
                })?;
            let saved_bytes = record
                .original_bytes()
                .map_err(|e| CommandError::rejected(e.to_string()))?;
            self.loaded = Some(Loaded {
                decoding: record.decoding,
                groups: assignments::Baseline::recovered(&parsed.document),
                editor: Editor::with_properties(parsed.document, parsed.source),
                path: record.source_path.map(|path| {
                    save_path(Path::new(&path)).unwrap_or_else(|_| PathBuf::from(path))
                }),
                saved_bytes,
                recovered: true,
                resynced: record.resynced,
                translation,
                stl: None,
                extracted_from: record.extracted_from,
                review,
            });
            self.generation += 1;
            return Ok(self.snapshot());
        }
        self.apply_current(action, revision, text_session)?;
        Ok(self.project_snapshot(only))
    }
    // Called only after the version check, under the same document lock.
    fn apply_current(
        &mut self,
        action: Action,
        revision: u64,
        text_session: Option<String>,
    ) -> std::result::Result<(), CommandError> {
        match action {
            Action::ChangeEncoding { change } => self.encoding_change(change, revision)?,
            Action::PlaceCue { cue_id, placement } => {
                let loaded = self.loaded_mut()?;
                let cue = loaded
                    .editor
                    .document()
                    .cues()
                    .iter()
                    .find(|c| c.id() == CueId(cue_id))
                    .ok_or_else(|| {
                        CommandError::refusal(Rejection::MissingCue, "Cue no longer exists")
                    })?;
                let edit = vsf_application::placement::edit(loaded.source(), cue, placement)?;
                loaded.apply_edit(revision, edit)?;
            }
            Action::AssignGroups {
                rows,
                replace_stale,
            } => {
                self.loaded_mut()?
                    .assign_groups(revision, rows, replace_stale)?;
                self.invalidate_checks();
            }
            Action::EditStyled {
                cue_id,
                start_ms,
                end_ms,
                text,
                style,
            } => {
                let loaded = self.loaded_mut()?;
                let source = loaded
                    .source()
                    .ass()
                    .ok_or_else(|| "Style assignment requires ASS/SSA subtitles".to_owned())?;
                let current = loaded
                    .editor
                    .document()
                    .cues()
                    .iter()
                    .find(|c| c.id() == CueId(cue_id))
                    .ok_or_else(|| {
                        CommandError::refusal(Rejection::MissingCue, "Cue no longer exists")
                    })?;
                if current.metadata().and_then(|m| m.style_name()) != Some(style.as_str()) {
                    source.validate_style(&style)?;
                }
                let text = loaded
                    .source()
                    .prepare_text(text)
                    .map_err(CommandError::cue_text)?;
                loaded.apply_cue_edit(
                    revision,
                    Edit::StyledText {
                        id: CueId(cue_id),
                        start: Milliseconds::new(start_ms)?,
                        end: Milliseconds::new(end_ms)?,
                        text,
                        style,
                    },
                    text_session,
                )?;
            }
            Action::Status | Action::Open { .. } | Action::Save { .. } | Action::Recover { .. } => {
                unreachable!("handled at admission")
            }
            Action::Close { discard } => {
                self.check_discard(discard)?;
                self.loaded = None;
                self.generation += 1;
            }
            Action::Edit {
                cue_id,
                start_ms,
                end_ms,
                text,
            } => {
                let text = self
                    .loaded_mut()?
                    .source()
                    .prepare_text(text)
                    .map_err(CommandError::cue_text)?;
                self.loaded_mut()?.apply_cue_edit(
                    revision,
                    Edit::Text {
                        id: CueId(cue_id),
                        start: Milliseconds::new(start_ms)?,
                        end: Milliseconds::new(end_ms)?,
                        text,
                    },
                    text_session,
                )?;
            }
            Action::Undo => {
                self.step_subtitles(false, revision)?;
            }
            Action::Create {
                after_id,
                start_ms,
                end_ms,
                text,
            } => {
                // Build the first cue off to the side: invalid input must not
                // publish an empty document or consume a generation.
                let mut untitled = if self.loaded.is_none() {
                    let parsed = srt::parse("").map_err(String::from)?;
                    Some(Loaded {
                        decoding: None,
                        editor: Editor::with_properties(parsed.document, parsed.source.into()),
                        path: None,
                        groups: Default::default(),
                        saved_bytes: Vec::new(),
                        recovered: false,
                        resynced: false,
                        translation: translation::Context::default(),
                        stl: None,
                        extracted_from: None,
                        review: review::Context::default(),
                    })
                } else {
                    None
                };
                let revision = if untitled.is_some() { 0 } else { revision };
                let loaded = match untitled.as_mut() {
                    Some(loaded) => loaded,
                    None => self.loaded_mut()?,
                };
                let text = loaded
                    .source()
                    .prepare_text(text)
                    .map_err(CommandError::cue_text)?;
                let metadata = loaded.source().default_metadata().map_err(String::from)?;
                loaded.apply_edit(
                    revision,
                    Edit::Create {
                        after: after_id.map(CueId),
                        start: Milliseconds::new(start_ms)?,
                        end: Milliseconds::new(end_ms)?,
                        text,
                        metadata,
                    },
                )?;
                if let Some(loaded) = untitled {
                    self.loaded = Some(loaded);
                    self.generation += 1;
                }
            }
            Action::DeleteMany { ids } => {
                self.loaded_mut()?
                    .apply_group(revision, GroupOperation::Delete, ids)?
            }
            Action::MergeRun { ids, dialogue } => {
                let operation = if dialogue {
                    GroupOperation::Dialogue
                } else {
                    GroupOperation::Merge
                };
                self.loaded_mut()?.apply_group(revision, operation, ids)?;
            }
            Action::Delete { cue_id } => {
                self.loaded_mut()?
                    .apply_edit(revision, Edit::Delete { id: CueId(cue_id) })?;
            }
            Action::Split { cue_id, at_ms } => {
                let loaded = self.loaded_mut()?;
                let cue = loaded
                    .editor
                    .document()
                    .cues()
                    .iter()
                    .find(|c| c.id() == CueId(cue_id))
                    .ok_or_else(|| {
                        CommandError::refusal(Rejection::MissingCue, "Cue no longer exists")
                    })?;
                vsf_application::subtitle_operations::validate_split(
                    cue,
                    loaded.source().format(),
                )?;
                self.loaded_mut()?.apply_edit(
                    revision,
                    Edit::Split {
                        id: CueId(cue_id),
                        at: Milliseconds::new(at_ms)?,
                    },
                )?;
            }
            Action::Merge {
                first_id,
                second_id,
            } => {
                let loaded = self.loaded_mut()?;
                let edit = vsf_application::subtitle_operations::merge_run(
                    loaded.editor.document(),
                    vec![CueId(first_id), CueId(second_id)],
                    loaded.source().format(),
                    false,
                )?;
                loaded.apply_edit(revision, edit)?;
            }
            Action::Redo => {
                self.step_subtitles(true, revision)?;
            }
        }
        Ok(())
    }
    fn loaded_mut(&mut self) -> Result<&mut Loaded> {
        self.loaded
            .as_mut()
            .ok_or_else(|| "Open subtitles first".into())
    }
    fn check_discard(&self, discard: bool) -> Result<()> {
        if !discard && self.quality.unsaved_project_baseline().is_some() {
            return Err("Save project rules or explicitly discard the changes first".into());
        }
        if !discard
            && self
                .loaded
                .as_ref()
                .is_some_and(|d| d.translation.dirty || d.review.reference.dirty)
        {
            return Err(
                "Save the translation or review context in a project or explicitly discard it first".into(),
            );
        }
        if !discard
            && self.loaded.as_ref().is_some_and(|d| {
                d.subtitle_dirty()
                    || d.groups_dirty()
                    || d.translation.dirty
                    || d.review.reference.dirty
            })
        {
            return Err("Save or explicitly discard subtitle changes first".into());
        }
        Ok(())
    }
}
use vsf_application::document_save::resolve_path as save_path;
pub(crate) use vsf_application::subtitle_file::read as read_file;

impl Documents {
    pub(crate) fn subtitle_extension(&self) -> Result<&'static str> {
        let store = self.0.lock().map_err(|_| "Document worker unavailable")?;
        Ok(store
            .loaded
            .as_ref()
            .map_or("srt", |loaded| loaded.source().format().extension()))
    }
    #[cfg(any(
        test,
        all(
            feature = "media-prototype",
            any(target_os = "macos", target_os = "windows", target_os = "linux")
        )
    ))]
    pub(crate) fn teletext_document(
        &self,
        generation: u64,
        revision: u64,
    ) -> Result<(crate::subtitle_preview::Revision, subtitle_core::Document)> {
        let store = self
            .0
            .try_lock()
            .map_err(|_| "Document busy; retry teletext preview")?;
        if store.generation != generation || store.revision() != revision {
            return Err("The teletext preview is out of date".into());
        }
        let editor = &store.loaded.as_ref().ok_or("Open subtitles first")?.editor;
        Ok((
            crate::subtitle_preview::Revision(generation, editor.subtitle_revision()),
            editor.document().clone(),
        ))
    }

    #[cfg(test)]
    pub(crate) fn preview_since(
        &self,
        previous: Option<crate::subtitle_preview::Revision>,
    ) -> Result<Option<crate::subtitle_preview::Snapshot>> {
        self.preview_for(previous, None)
    }

    #[cfg(any(
        test,
        all(
            feature = "media-prototype",
            any(target_os = "macos", target_os = "windows", target_os = "linux")
        )
    ))]
    pub(crate) fn preview_for(
        &self,
        previous: Option<crate::subtitle_preview::Revision>,
        teletext_revision: Option<u64>,
    ) -> Result<Option<crate::subtitle_preview::Snapshot>> {
        use crate::subtitle_preview::{Revision, Snapshot};
        // Save/open can hold the document lock for IO. Never stall transport for it.
        let store = match self.0.try_lock() {
            Ok(store) => store,
            Err(std::sync::TryLockError::WouldBlock) => return Ok(None),
            Err(_) => return Err("Document worker state is unavailable".into()),
        };
        let revision = Revision(
            store.generation,
            store
                .loaded
                .as_ref()
                .map_or(0, |d| d.editor.subtitle_revision()),
        );
        // The normal track ignores marker-only edits. An export projection is
        // tied to the full snapshot key, including those edits.
        if previous == Some(revision) && teletext_revision.is_none_or(|r| r == store.revision()) {
            return Ok(None);
        }
        let content = match &store.loaded {
            Some(loaded) => {
                crate::subtitle_preview::serialize_source(loaded.editor.document(), loaded.source())
            }
            _ => Ok(None),
        };
        Ok(Some(Snapshot { revision, content }))
    }
    pub fn approve_exit(&self, generation: u64, revision: u64, discard: bool) -> Result<()> {
        self.apply(Action::Close { discard }, generation, revision)?;
        self.1
            .stop
            .store(true, std::sync::atomic::Ordering::Release);
        if let Some(handle) = self
            .1
            .thread
            .lock()
            .map_err(|_| "Recovery worker unavailable")?
            .take()
        {
            handle.thread().unpark();
            handle
                .join()
                .map_err(|_| "Recovery worker shutdown failed")?;
        }
        Ok(())
    }

    fn open_with(
        &self,
        generation: u64,
        revision: u64,
        discard: bool,
        read: impl FnOnce() -> std::result::Result<Loaded, CommandError>,
    ) -> std::result::Result<Snapshot, CommandError> {
        let lock = || self.0.lock().map_err(|_| CommandError::unavailable());
        let rejected = CommandError::rejected;
        let replacement_key = |store: &Store| {
            let unsaved_rules = store
                .quality
                .unsaved_project_baseline()
                .map(|_| store.quality.effective_epoch());
            (store.checkpoint_key(), unsaved_rules)
        };
        let before = {
            let store = lock()?;
            store.check_version(generation, revision)?;
            store.check_discard(discard).map_err(rejected)?;
            replacement_key(&store)
        };
        let loaded = read()?;
        let mut store = lock()?;
        store.check_version(generation, revision)?;
        // Translation, review, Save As and project rules can change without a cue edit.
        if replacement_key(&store) != before {
            return Err(CommandError::refusal(
                Rejection::OpenWorkspaceChanged,
                "The workspace changed while opening subtitles; open the file again",
            ));
        }
        store.check_discard(discard).map_err(rejected)?;
        Ok(store.adopt_open(loaded))
    }

    #[cfg(test)]
    fn apply_command(
        &self,
        action: Action,
        generation: u64,
        revision: u64,
    ) -> std::result::Result<Snapshot, CommandError> {
        self.apply_command_with_session(action, generation, revision, None)
    }
    fn apply_command_with_session(
        &self,
        action: Action,
        generation: u64,
        revision: u64,
        text_session: Option<String>,
    ) -> std::result::Result<Snapshot, CommandError> {
        if text_session.is_none()
            && let Action::ChangeEncoding {
                change:
                    codecs::EncodingChange::Review {
                        path,
                        discard,
                        encoding,
                    },
            } = action
        {
            return self.open_with(generation, revision, discard, || {
                let loaded = Loaded::read_as(Path::new(&path), Some(&encoding))?;
                if !encoding.matches(&loaded.saved_bytes) {
                    return Err("Comparison file changed after encoding preview"
                        .to_string()
                        .into());
                }
                Ok(loaded)
            });
        }
        if text_session.is_none()
            && let Action::ChangeEncoding {
                change:
                    codecs::EncodingChange::Project {
                        path,
                        discard,
                        encoding,
                    },
            } = action
        {
            return self.open_with(generation, revision, discard, || {
                Loaded::read_as(Path::new(&path), Some(&encoding))
            });
        }
        if text_session.is_none()
            && let Action::Open { path, discard } = action
        {
            return self.open_with(generation, revision, discard, || {
                Loaded::read(Path::new(&path))
            });
        }
        let mut store = self.0.lock().map_err(|_| CommandError::unavailable())?;
        let result = store.apply_command_with_session(action, generation, revision, text_session);
        store.invalidate_checks();
        result
    }

    pub(crate) fn apply(&self, action: Action, generation: u64, revision: u64) -> Result<Snapshot> {
        self.apply_command_with_session(action, generation, revision, None)
            .map_err(|error| error.message().to_owned())
    }
}
// Save As and no-op resync acceptance can change persistence state without an
// editor revision. Recovery publication and proposal acceptance recheck all fields.
#[derive(Clone, PartialEq, Eq)]
struct CheckpointKey {
    decoding: Option<Decoding>,
    saved_state: u64,
    generation: u64,
    revision: u64,
    dirty: bool,
    path: Option<PathBuf>,
    resynced: bool,
    translation_epoch: u64,
    translation_dirty: bool,
    review_epoch: u64,
}
impl Store {
    fn publish_checkpoint(
        &self,
        key: &CheckpointKey,
        prepared: Option<crate::atomic_file::Prepared>,
        session: &crate::recovery_store::Session,
    ) -> RecoveryResult<bool> {
        let mut current = self.checkpoint_key();
        // Only a dirty image can lag behind edits. Every other identity,
        // including the saved baseline, must still match under this lock.
        if prepared.is_some()
            && key.revision < current.revision
            && self.loaded.as_ref().is_some_and(|d| d.editor.dirty())
        {
            current.revision = key.revision;
        }
        if current != *key {
            return Ok(false);
        }
        match prepared {
            Some(prepared) => prepared.commit()?,
            None => session.clear()?,
        }
        Ok(true)
    }
    fn checkpoint_key(&self) -> CheckpointKey {
        CheckpointKey {
            decoding: self.loaded.as_ref().and_then(|d| d.decoding),
            saved_state: self.loaded.as_ref().map_or(0, |d| d.editor.saved_state()),
            generation: self.generation,
            revision: self.revision(),
            dirty: self.loaded.as_ref().is_some_and(|d| {
                d.subtitle_dirty()
                    || d.groups_dirty()
                    || d.translation.dirty
                    || d.review.reference.dirty
            }),
            path: self.loaded.as_ref().and_then(|d| d.path.clone()),
            resynced: self.loaded.as_ref().is_some_and(|d| d.resynced),
            translation_epoch: self.translation.epoch,
            review_epoch: self.review.epoch,
            translation_dirty: self
                .loaded
                .as_ref()
                .is_some_and(|d| d.translation.dirty || d.review.reference.dirty),
        }
    }
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryStatus {
    entries: Vec<crate::recovery_store::Entry>,
    error: Option<RecoveryFailure>,
}
#[tauri::command]
#[specta::specta]
pub async fn recovery_status(
    documents: tauri::State<'_, Documents>,
) -> RecoveryResult<RecoveryStatus> {
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (root, error) = {
            let store = documents
                .0
                .lock()
                .map_err(|_| RecoveryFailure::Unavailable)?;
            (store.recovery_root.clone(), store.recovery_error.clone())
        };
        let entries = match root {
            Some(root) => documents
                .1
                .inventory
                .lock()
                .map_err(|_| RecoveryFailure::Unavailable)?
                .list(&root)?,
            None => Vec::new(),
        };
        Ok(RecoveryStatus { entries, error })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn recovery_discard(
    documents: tauri::State<'_, Documents>,
    id: String,
) -> RecoveryResult<()> {
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = documents
            .0
            .lock()
            .map_err(|_| RecoveryFailure::Unavailable)?
            .recovery_root
            .clone()
            .ok_or(RecoveryFailure::Unavailable)?;
        crate::recovery_store::discard(&root, &id)
    })
    .await
    .map_err(|e| e.to_string())?
}

// A single-cue edit cannot insert, remove or reorder cues. Return all
// authoritative metadata but only the changed cue to a versioned caller.
// Status, history and callers without a complete base retain full snapshots.
#[derive(Serialize, specta::Type)]
#[serde(untagged)]
pub(crate) enum DocumentReply {
    Full(Snapshot),
    Edited {
        edited: Snapshot,
        quality: Option<Box<crate::quality_check::View>>,
    },
}

#[derive(Deserialize, specta::Type)]
pub(crate) struct EditProjection {
    quality: Option<crate::quality_check::Request>,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn document_action(
    documents: tauri::State<'_, Documents>,
    app: tauri::AppHandle,
    action: Action,
    generation: crate::ipc_number::SafeU64,
    revision: crate::ipc_number::SafeU64,
    text_session: Option<String>,
    compact_edit: Option<EditProjection>,
) -> std::result::Result<DocumentReply, CommandError> {
    let documents = documents.inner().clone();
    use tauri::Manager;
    let session = app.state::<crate::media::Media>().current_session();
    let target = match &action {
        Action::Edit { cue_id, .. } | Action::EditStyled { cue_id, .. }
            if compact_edit.is_some() =>
        {
            Some(CueId(*cue_id))
        }
        _ => None,
    };
    let quality_app = app.clone();
    let mut reply = tauri::async_runtime::spawn_blocking(move || {
        if let Some(id) = target {
            let mut store = documents
                .0
                .lock()
                .map_err(|_| CommandError::unavailable())?;
            let result = store.apply_projected(
                action,
                generation.get(),
                revision.get(),
                text_session,
                Some(id),
            );
            store.invalidate_checks();
            return result.map(|edited| DocumentReply::Edited {
                edited,
                quality: None,
            });
        }
        if matches!(action, Action::Undo | Action::Redo) && text_session.is_none() {
            let redo = matches!(action, Action::Redo);
            // Media selection -> scene job -> document. Keep the media-free
            // path available to ordinary subtitle edits in the same history.
            return app
                .state::<crate::media::Media>()
                .with_context(session, |_| {
                    app.state::<crate::scenes::Scenes>()
                        .with_marker_replay(session, |apply| {
                            Ok(documents.workspace_history(
                                session,
                                redo,
                                generation.get(),
                                revision.get(),
                                |delta| apply(delta, redo),
                            ))
                        })
                })
                .map_err(CommandError::rejected)?
                .map(DocumentReply::Full);
        }
        documents
            .apply_command_with_session(action, generation.get(), revision.get(), text_session)
            .map(DocumentReply::Full)
    })
    .await
    .map_err(|e| CommandError::OutcomeUnknown {
        message: format!("Document worker failed: {e}"),
    })??;
    // Quality is optional. A failed read must never turn an accepted edit
    // into an error or cause the frontend to retry the mutation.
    if let DocumentReply::Edited { edited, quality } = &mut reply
        && let Some(request) = compact_edit.and_then(|projection| projection.quality)
        && request.session.get() == session
        && request.generation.get() == edited.generation
        && request.revision.get() == edited.revision
        && edited.revision != revision.get()
    {
        *quality = crate::quality_check::read_after_edit(quality_app, request).await;
    }
    Ok(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    const ORIGINAL: &str = "\u{feff}007\r\n00:00:01,000 --> 00:00:02,000\r\n <i>Héllo</i> \r\n\r\n";
    fn open(store: &mut Store, path: &Path) {
        store
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
    }
    #[test]
    fn nested_group_merges_span_both_cues_and_plain_matches_desktop_bytes() {
        let ass = ass_tests::ASS.lines().map(|line| {
            if line.starts_with("Dialogue: Title,") { "Dialogue: Title,0:00:06.00,0:00:01.00,2,actor,0000,0000,0000,,retain,{\\i1}Où vas-tu ?" }
            else if line.starts_with("Dialogue: Default,") { "Dialogue: Title,0:00:03.00,0:00:02.00,2,actor,0000,0000,0000,,retain,Au port." }
            else { line }
        }).collect::<Vec<_>>().join("\n");
        for (extension, source) in [
            (
                "srt",
                "1\n00:00:01,000 --> 00:00:06,000\nOù vas-tu ?\n\n2\n00:00:02,000 --> 00:00:03,000\nAu port.\n",
            ),
            (
                "vtt",
                "WEBVTT\n\n00:00:01.000 --> 00:00:06.000\nOù vas-tu ?\n\n00:00:02.000 --> 00:00:03.000\nAu port.\n",
            ),
            ("ass", &ass),
        ] {
            let root = tempfile::tempdir().unwrap();
            let path = root.path().join(format!("nested.{extension}"));
            fs::write(&path, source).unwrap();
            let bytes = |store: &Store| {
                let loaded = store.loaded.as_ref().unwrap();
                loaded.source().serialize(loaded.editor.document()).unwrap()
            };
            let mut reference = Store::default();
            open(&mut reference, &path);
            reference
                .apply(
                    Action::Merge {
                        first_id: 1,
                        second_id: 2,
                    },
                    1,
                    0,
                )
                .unwrap();
            for dialogue in [false, true] {
                let mut store = Store::default();
                open(&mut store, &path);
                let original = bytes(&store);
                let snapshot = store
                    .apply(
                        Action::MergeRun {
                            ids: vec![1.try_into().unwrap(), 2.try_into().unwrap()],
                            dialogue,
                        },
                        1,
                        0,
                    )
                    .unwrap();
                assert_eq!(snapshot.cues.len(), 1);
                let cue = &snapshot.cues[0];
                assert_eq!((cue.id, cue.start_ms, cue.end_ms), (1, 1000, 6000));
                if dialogue {
                    assert_eq!(
                        cue.text,
                        if extension == "ass" {
                            r"{\i1}- Où vas-tu ?\N{\r}- Au port."
                        } else {
                            "- Où vas-tu ?\n- Au port."
                        }
                    );
                } else {
                    assert_eq!(bytes(&store), bytes(&reference));
                }
                let merged = bytes(&store);
                let undo = store.apply(Action::Undo, 1, 1).unwrap();
                assert!(!undo.can_undo);
                assert_eq!(bytes(&store), original);
                store.apply(Action::Redo, 1, 2).unwrap();
                assert_eq!(bytes(&store), merged);
            }
        }
    }

    fn edit(store: &mut Store) {
        store
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1100,
                    end_ms: 2200,
                    text: "Changed\n世界".into(),
                },
                1,
                0,
            )
            .unwrap();
    }
    fn first_cue(store: &mut Store) -> Snapshot {
        store
            .apply(
                Action::Create {
                    after_id: None,
                    start_ms: 1250,
                    end_ms: 3250,
                    text: "New 世界".into(),
                },
                0,
                0,
            )
            .unwrap()
    }

    #[test]
    fn create_project_preserves_the_published_subtitle_and_history_after_partial_failure() {
        use vsf_application::create_project::{Outcome, Targets};

        let dir = tempfile::tempdir().unwrap();
        let targets = Targets::new(dir.path(), "work.vsfproject", Some("work.fr.srt")).unwrap();
        let documents = Documents::default();
        let draft = first_cue(&mut documents.0.lock().unwrap());
        let version = (draft.generation, draft.revision);
        use crate::project::{ProjectSaveFailure, create::CreateFailure};
        assert!(matches!(
            documents.create_project(
                (version.0, version.1 + 1),
                None,
                &targets,
                |_, _, _, _, _| Ok(())
            ),
            Err(CreateFailure::DocumentChanged)
        ));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        let partial = documents
            .create_project(version, None, &targets, |_, _, _, _, _| {
                Err::<(), _>(ProjectSaveFailure::Busy)
            })
            .unwrap();
        let path = targets.companion.as_ref().unwrap();
        assert!(
            matches!(partial, Outcome::SubtitleSavedProjectFailed {subtitle_path, error: CreateFailure::Project {reason: ProjectSaveFailure::Busy}} if Path::new(&subtitle_path) == path)
        );
        let saved = documents.0.lock().unwrap().snapshot();
        assert!(!saved.dirty && saved.can_undo);
        assert_eq!(saved.revision, draft.revision);
        assert!(fs::read_to_string(path).unwrap().contains("New 世界"));
        // A retry cannot replace the subtitle even if another writer changes it.
        fs::write(path, b"external edit").unwrap();
        let retry = Targets::new(dir.path(), "work.vsfproject", None).unwrap();
        let result = documents
            .create_project(version, Some(path), &retry, |_, _, _, _, _| {
                crate::atomic_file::prepare(&retry.project, b"project")?.commit_new()?;
                Ok(())
            })
            .unwrap();
        assert!(matches!(result, Outcome::Created { .. }));
        assert_eq!(fs::read(path).unwrap(), b"external edit");
    }

    #[test]
    fn domain_and_format_failures_keep_desktop_error_strings() {
        let mut store = Store::default();
        first_cue(&mut store);
        let cases = [
            (Action::Delete { cue_id: 999 }, "Cue no longer exists"),
            (
                Action::Edit {
                    cue_id: 1,
                    start_ms: 2000,
                    end_ms: 1000,
                    text: "Bad".into(),
                },
                "Cue end must be later than its start",
            ),
            (
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1000,
                    end_ms: 2000,
                    text: "a\n\nb".into(),
                },
                "SRT cue text cannot contain blank lines; use a separate cue",
            ),
        ];
        for (action, message) in cases {
            let error = store.apply(action, 1, 1).unwrap_err();
            assert_eq!(error, message);
            assert_eq!(
                serde_json::to_value(&error).unwrap(),
                serde_json::json!(message)
            );
            assert_eq!(store.snapshot().revision, 1);
            assert_eq!(store.snapshot().cues[0].text, "New 世界");
        }
        assert_eq!(
            store.apply(Action::Undo, 1, 0).unwrap_err(),
            "Subtitle document changed; refresh before retrying this operation"
        );
    }

    #[test]
    fn untitled_create_undo_first_save_and_external_change_protection() {
        let directory = tempfile::tempdir().unwrap();
        let mut store = Store::default();
        let created = first_cue(&mut store);
        assert!(created.loaded && created.dirty && created.requires_save_as && created.can_undo);
        assert_eq!((created.generation, created.revision), (1, 1));
        assert!(created.path.is_none());
        assert_eq!(created.cues[0].start_ms, 1250);
        assert!(store.apply(Action::Close { discard: false }, 1, 1).is_err());
        // A cancelled picker sends no save command. A missing destination is
        // independently rejected by Rust without changing the accepted state.
        assert!(store.apply(Action::Save { path: None }, 1, 1).is_err());
        let missing = directory.path().join("missing/output.srt");
        assert!(
            store
                .apply(
                    Action::Save {
                        path: Some(missing.to_string_lossy().into_owned())
                    },
                    1,
                    1
                )
                .is_err()
        );
        assert!(store.snapshot().dirty && store.snapshot().path.is_none());
        let undone = store.apply(Action::Undo, 1, 1).unwrap();
        assert!(undone.loaded && undone.cues.is_empty() && !undone.dirty);
        assert!(undone.requires_save_as && undone.path.is_none());
        let redone = store.apply(Action::Redo, 1, 2).unwrap();
        assert_eq!(redone.cues[0].text, "New 世界");
        let path = directory.path().join("new.srt");
        let saved = store
            .apply(
                Action::Save {
                    path: Some(path.to_string_lossy().into_owned()),
                },
                1,
                3,
            )
            .unwrap();
        assert!(!saved.dirty && !saved.requires_save_as);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "1\n00:00:01,250 --> 00:00:03,250\nNew 世界\n\n"
        );
        store.apply(Action::Undo, 1, 3).unwrap();
        assert!(store.snapshot().dirty);
        store.apply(Action::Redo, 1, 4).unwrap();
        assert!(!store.snapshot().dirty);
        fs::write(&path, "external change").unwrap();
        assert!(store.apply(Action::Save { path: None }, 1, 5).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external change");
    }

    #[test]
    fn failed_first_cue_is_atomic_and_old_requests_cannot_replace_it() {
        let mut store = Store::default();
        for (after_id, start_ms, end_ms) in [(None, 2000, 1000), (Some(99), 0, 2000)] {
            assert!(
                store
                    .apply(
                        Action::Create {
                            after_id,
                            start_ms,
                            end_ms,
                            text: String::new()
                        },
                        0,
                        0
                    )
                    .is_err()
            );
            assert!(!store.snapshot().loaded);
            assert_eq!(store.snapshot().generation, 0);
        }
        first_cue(&mut store);
        assert!(
            store
                .apply(
                    Action::Create {
                        after_id: None,
                        start_ms: 0,
                        end_ms: 2000,
                        text: String::new()
                    },
                    0,
                    0
                )
                .is_err()
        );
        assert_eq!(store.snapshot().cues.len(), 1);
    }

    #[test]
    fn untitled_recovery_keeps_no_path_until_a_successful_first_save() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().join("recovery");
        let session = crate::recovery_store::Session::create(&root).unwrap();
        let mut store = Store::default();
        first_cue(&mut store);
        let loaded = store.loaded.as_ref().unwrap();
        let record = crate::recovery_store::Record::new(
            None,
            String::new(),
            loaded.source().serialize(loaded.editor.document()).unwrap(),
            1,
            1,
        )
        .unwrap();
        session.prepare(&record).unwrap().commit().unwrap();
        drop(session);
        let entries = crate::recovery_store::list(&root).unwrap();
        assert_eq!(entries.len(), 1);
        assert!(entries[0].source_path.is_none() && entries[0].error.is_none());
        let mut restored = Store {
            recovery_root: Some(root.clone()),
            ..Store::default()
        };
        let snap = restored
            .apply(
                Action::Recover {
                    id: entries[0].id.clone(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        assert!(snap.loaded && snap.dirty && snap.requires_save_as && snap.path.is_none());
        assert_eq!(snap.cues[0].text, "New 世界");
        assert!(restored.apply(Action::Save { path: None }, 1, 0).is_err());
        let path = directory.path().join("recovered.srt");
        let saved = restored
            .apply(
                Action::Save {
                    path: Some(path.to_string_lossy().into_owned()),
                },
                1,
                0,
            )
            .unwrap();
        assert!(!saved.dirty && !saved.requires_save_as);
        assert!(fs::read_to_string(path).unwrap().contains("New 世界"));
        assert_eq!(crate::recovery_store::list(&root).unwrap().len(), 1);
    }

    fn recovery_record(store: &Store) -> crate::recovery_store::Record {
        let loaded = store.loaded.as_ref().unwrap();
        crate::recovery_store::Record::new(
            loaded
                .path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            String::from_utf8(loaded.saved_bytes.clone()).unwrap(),
            loaded.source().serialize(loaded.editor.document()).unwrap(),
            store.generation,
            loaded.editor.revision(),
        )
        .unwrap()
    }

    #[test]
    fn edit_during_prepare_publishes_older_then_current_accepted_content() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let session = crate::recovery_store::Session::create(dir.path()).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        edit(&mut store);
        let key = store.checkpoint_key();
        let older_record = recovery_record(&store);
        let pending = session.prepare(&older_record).unwrap();
        store
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1200,
                    end_ms: 2200,
                    text: "Newer".into(),
                },
                1,
                1,
            )
            .unwrap();
        assert!(
            store
                .publish_checkpoint(&key, Some(pending), &session)
                .unwrap()
        );
        let recovered = session.read_published().unwrap();
        assert_eq!(recovered.record.revision, 1);
        assert_eq!(recovered.parsed.document.cues()[0].text(), "Changed\n世界");
        let newer = store.checkpoint_key();
        let record = recovery_record(&store);
        assert!(
            store
                .publish_checkpoint(&newer, Some(session.prepare(&record).unwrap()), &session)
                .unwrap()
        );
        let recovered = session.read_published().unwrap();
        assert_eq!(recovered.record.revision, 2);
        assert_eq!(recovered.parsed.document.cues()[0].text(), "Newer");
        store.apply(Action::Save { path: None }, 1, 2).unwrap();
        assert!(
            !store
                .publish_checkpoint(&newer, Some(session.prepare(&record).unwrap()), &session)
                .unwrap()
        );
        // Undo after Save is dirty again, but its saved baseline has changed.
        store.apply(Action::Undo, 1, 2).unwrap();
        assert!(
            !store
                .publish_checkpoint(
                    &key,
                    Some(session.prepare(&older_record).unwrap()),
                    &session
                )
                .unwrap()
        );
    }

    #[test]
    fn undo_to_clean_and_recover_reject_a_delayed_checkpoint() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let root = dir.path().join("recovery");
        let session = crate::recovery_store::Session::create(&root).unwrap();
        let mut store = Store {
            recovery_root: Some(root.clone()),
            ..Default::default()
        };
        open(&mut store, &path);
        edit(&mut store);
        let key = store.checkpoint_key();
        let record = recovery_record(&store);
        store.apply(Action::Undo, 1, 1).unwrap();
        assert!(
            !store
                .publish_checkpoint(&key, Some(session.prepare(&record).unwrap()), &session)
                .unwrap()
        );
        let other = crate::recovery_store::Session::create(&root).unwrap();
        other.write(Some(&record)).unwrap();
        drop(other);
        let id = crate::recovery_store::list(&root).unwrap().remove(0).id;
        store
            .apply(Action::Recover { id, discard: false }, 1, 2)
            .unwrap();
        assert!(
            !store
                .publish_checkpoint(&key, Some(session.prepare(&record).unwrap()), &session)
                .unwrap()
        );
        drop(session);
        assert_eq!(crate::recovery_store::list(&root).unwrap().len(), 1);
    }
    #[test]
    fn delayed_recovery_write_and_clear_cannot_cross_document_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let recovery_root = dir.path().join("recovery");
        let session = crate::recovery_store::Session::create(&recovery_root).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        edit(&mut store);

        // Capture actual accepted bytes, as the background worker does, before
        // close/reopen reuses the same cue IDs and editor revision numbers.
        let old_key = store.checkpoint_key();
        let old_record = recovery_record(&store);
        let delayed_write = session.prepare(&old_record).unwrap();
        store.apply(Action::Close { discard: true }, 1, 1).unwrap();
        let closed_key = store.checkpoint_key();
        store
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                2,
                0,
            )
            .unwrap();
        store
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1300,
                    end_ms: 2400,
                    text: "Replacement accepted 世界".into(),
                },
                3,
                0,
            )
            .unwrap();
        let latest = recovery_record(&store);
        assert_eq!(old_record.revision, latest.revision);
        assert_eq!(old_record.source_path, latest.source_path);
        assert!(
            store
                .publish_checkpoint(
                    &store.checkpoint_key(),
                    Some(session.prepare(&latest).unwrap()),
                    &session,
                )
                .unwrap()
        );
        assert!(
            !store
                .publish_checkpoint(&old_key, Some(delayed_write), &session)
                .unwrap()
        );
        assert!(
            !store
                .publish_checkpoint(&closed_key, None, &session)
                .unwrap()
        );
        drop(session);

        let entries = crate::recovery_store::list(&recovery_root).unwrap();
        assert_eq!(entries.len(), 1);
        let restored = crate::recovery_store::recover(&recovery_root, &entries[0].id)
            .unwrap()
            .record;
        assert_eq!(restored.accepted_srt, latest.accepted_srt);
        assert_eq!(restored.saved_srt.as_bytes(), ORIGINAL.as_bytes());
        assert_eq!(restored.generation, 3);
        assert_eq!(fs::read(&path).unwrap(), ORIGINAL.as_bytes());
    }
    #[test]
    fn recovered_copy_is_dirty_requires_save_as_and_protects_newer_source_and_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let root = dir.path().join("recovery");
        let session = crate::recovery_store::Session::create(&root).unwrap();
        let accepted = ORIGINAL.replace("Héllo", "Recovered 世界");
        session
            .write(Some(
                &crate::recovery_store::Record::new(
                    path.to_string_lossy().into_owned(),
                    ORIGINAL.into(),
                    accepted.clone(),
                    1,
                    7,
                )
                .unwrap(),
            ))
            .unwrap();
        drop(session);
        let id = crate::recovery_store::list(&root).unwrap()[0].id.clone();
        let mut store = Store {
            recovery_root: Some(root.clone()),
            ..Store::default()
        };
        open(&mut store, &path);
        edit(&mut store);
        assert!(
            store
                .apply(
                    Action::Recover {
                        id: id.clone(),
                        discard: false
                    },
                    1,
                    1
                )
                .is_err()
        );
        assert!(
            store
                .apply(
                    Action::Recover {
                        id: id.clone(),
                        discard: true
                    },
                    1,
                    0
                )
                .is_err()
        );
        assert_eq!(store.snapshot().cues[0].text, "Changed\n世界");
        fs::write(&path, "external newer bytes").unwrap();
        let snap = store
            .apply(Action::Recover { id, discard: true }, 1, 1)
            .unwrap();
        assert_eq!(snap.generation, 2);
        assert!(snap.dirty && snap.requires_save_as);
        assert!(!snap.can_undo);
        assert!(store.apply(Action::Close { discard: false }, 2, 0).is_err());
        assert!(store.apply(Action::Save { path: None }, 2, 0).is_err());
        assert!(
            store
                .apply(
                    Action::Save {
                        path: Some(path.to_string_lossy().into_owned())
                    },
                    2,
                    0
                )
                .is_err()
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "external newer bytes");
        let copy = dir.path().join("copy.srt");
        let snap = store
            .apply(
                Action::Save {
                    path: Some(copy.to_string_lossy().into_owned()),
                },
                2,
                0,
            )
            .unwrap();
        assert!(!snap.dirty && !snap.requires_save_as);
        assert_eq!(fs::read_to_string(copy).unwrap(), accepted);
        assert_eq!(crate::recovery_store::list(&root).unwrap().len(), 1); // durable original is retained
    }
    #[test]
    fn empty_recovery_survives_missing_original_and_can_be_saved_elsewhere() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing-directory/source.srt");
        let root = dir.path().join("recovery");
        let session = crate::recovery_store::Session::create(&root).unwrap();
        session
            .write(Some(
                &crate::recovery_store::Record::new(
                    missing.to_string_lossy().into_owned(),
                    ORIGINAL.into(),
                    String::new(),
                    1,
                    9,
                )
                .unwrap(),
            ))
            .unwrap();
        drop(session);
        let id = crate::recovery_store::list(&root).unwrap()[0].id.clone();
        let mut store = Store {
            recovery_root: Some(root),
            ..Store::default()
        };
        let snap = store
            .apply(Action::Recover { id, discard: false }, 0, 0)
            .unwrap();
        assert!(snap.loaded && snap.dirty && snap.requires_save_as);
        assert!(snap.cues.is_empty());
        let copy = dir.path().join("empty.srt");
        store
            .apply(
                Action::Save {
                    path: Some(copy.to_string_lossy().into_owned()),
                },
                1,
                0,
            )
            .unwrap();
        assert_eq!(fs::read(copy).unwrap(), b"");
        assert!(!missing.exists());
    }
    #[test]
    fn recovery_retries_initial_storage_failure_with_latest_accepted_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let root = dir.path().join("recovery");
        // A file obstructs directory creation on every platform, without relying
        // on user privileges or platform-specific permission behavior.
        fs::write(&root, b"obstruction").unwrap();
        let documents = Documents::default();
        {
            let mut store = documents.0.lock().unwrap();
            open(&mut store, &path);
            edit(&mut store);
        }
        documents.start_recovery(root.clone()).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while documents.0.lock().unwrap().recovery_error.is_none() {
            assert!(
                std::time::Instant::now() < deadline,
                "missing recovery error"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let latest = "Newest accepted 日本語";
        documents
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1100,
                    end_ms: 2100,
                    text: latest.into(),
                },
                1,
                1,
            )
            .unwrap();
        assert_eq!(fs::read(&root).unwrap(), b"obstruction");
        fs::remove_file(&root).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        let snapshot = loop {
            let snapshot = fs::read_dir(&root).ok().and_then(|entries| {
                entries
                    .flatten()
                    .find_map(|entry| fs::read(entry.path().join("snapshot.json")).ok())
            });
            if let Some(snapshot) = snapshot {
                break snapshot;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "recovery did not retry"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        };
        let record: crate::recovery_store::Record = serde_json::from_slice(&snapshot).unwrap();
        assert_eq!((record.generation, record.revision), (1, 2));
        let store = documents.0.lock().unwrap();
        let loaded = store.loaded.as_ref().unwrap();
        assert_eq!(
            record.accepted_srt,
            loaded.source().serialize(loaded.editor.document()).unwrap()
        );
        assert!(record.accepted_srt.contains(latest));
        assert!(store.recovery_error.is_none());
        drop(store);
        assert_eq!(record.saved_srt, ORIGINAL);
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert!(crate::recovery_store::list(&root).unwrap().is_empty());
        documents.approve_exit(1, 2, true).unwrap();
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
    }
    #[test]
    fn shutdown_joins_recovery_while_initial_storage_is_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("recovery");
        fs::write(&root, b"obstruction").unwrap();
        let documents = Documents::default();
        documents.start_recovery(root.clone()).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while documents.0.lock().unwrap().recovery_error.is_none() {
            assert!(
                std::time::Instant::now() < deadline,
                "missing recovery error"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert!(
            !documents
                .1
                .thread
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .is_finished(),
            "initial storage failure must not stop the recovery worker"
        );
        documents.approve_exit(0, 0, false).unwrap();
        assert!(documents.1.thread.lock().unwrap().is_none());
        assert_eq!(fs::read(&root).unwrap(), b"obstruction");
    }
    #[test]
    fn background_checkpoint_and_normal_exit_join_without_leaving_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("original.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let root = dir.path().join("recovery");
        let documents = Documents::default();
        documents.start_recovery(root.clone()).unwrap();
        {
            let mut store = documents.0.lock().unwrap();
            open(&mut store, &path);
            edit(&mut store);
        }
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let present = fs::read_dir(&root).ok().is_some_and(|entries| {
                entries
                    .flatten()
                    .any(|e| e.path().join("snapshot.json").is_file())
            });
            if present {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "background snapshot did not arrive"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert!(crate::recovery_store::list(&root).unwrap().is_empty()); // live owner
        documents.approve_exit(1, 1, true).unwrap();
        assert!(crate::recovery_store::list(&root).unwrap().is_empty()); // joined and cleared
        assert_eq!(fs::read_to_string(path).unwrap(), ORIGINAL);
    }
    #[test]
    fn structural_revisions_refresh_preview_and_last_delete_clears_it() {
        use crate::subtitle_preview::Revision;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preview.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let documents = Documents::default();
        documents
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        documents
            .apply(
                Action::Split {
                    cue_id: 1,
                    at_ms: 1500,
                },
                1,
                0,
            )
            .unwrap();
        let split = documents
            .preview_since(Some(Revision(1, 0)))
            .unwrap()
            .unwrap();
        assert_eq!(split.revision, Revision(1, 1));
        let text = split.content.unwrap().unwrap().url;
        assert!(text.contains("00:00:01.000 --> 00:00:01.500"));
        assert!(text.contains("00:00:01.500 --> 00:00:02.000"));
        assert_eq!(text.matches("Héllo").count(), 2);
        documents
            .apply(
                Action::Merge {
                    first_id: 1,
                    second_id: 2,
                },
                1,
                1,
            )
            .unwrap();
        let merged = documents
            .preview_since(Some(Revision(1, 1)))
            .unwrap()
            .unwrap();
        assert_eq!(merged.revision, Revision(1, 2));
        assert_eq!(
            merged
                .content
                .unwrap()
                .unwrap()
                .url
                .matches(" --> ")
                .count(),
            1
        );
        documents.apply(Action::Delete { cue_id: 1 }, 1, 2).unwrap();
        assert!(
            documents
                .preview_since(Some(Revision(1, 2)))
                .unwrap()
                .unwrap()
                .content
                .unwrap()
                .is_none()
        );
        documents.apply(Action::Undo, 1, 3).unwrap();
        let restored = documents
            .preview_since(Some(Revision(1, 3)))
            .unwrap()
            .unwrap();
        assert_eq!(restored.revision, Revision(1, 4));
        assert!(restored.content.unwrap().unwrap().url.contains("Héllo"));
    }
    #[test]
    fn structural_operations_save_reopen_and_reject_old_documents_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("operations.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        store
            .apply(
                Action::Split {
                    cue_id: 1,
                    at_ms: 1500,
                },
                1,
                0,
            )
            .unwrap();
        let right = store.snapshot().cues[1].id;
        store
            .apply(
                Action::Create {
                    after_id: Some(right),
                    start_ms: 3000,
                    end_ms: 4000,
                    text: "世界".into(),
                },
                1,
                1,
            )
            .unwrap();
        let new = store.snapshot().cues[2].id;
        assert!(store.apply(Action::Delete { cue_id: new }, 0, 2).is_err());
        assert!(store.apply(Action::Delete { cue_id: new }, 1, 1).is_err());
        assert!(
            store
                .apply(
                    Action::Create {
                        after_id: None,
                        start_ms: 0,
                        end_ms: 1000,
                        text: "bad\n\ntext".into()
                    },
                    1,
                    2
                )
                .is_err()
        );
        assert_eq!(store.snapshot().revision, 2);
        assert_eq!(store.snapshot().cues.len(), 3);
        store
            .apply(
                Action::Merge {
                    first_id: right,
                    second_id: new,
                },
                1,
                2,
            )
            .unwrap();
        assert_eq!(store.snapshot().cues[1].text, " <i>Héllo</i> \n世界");
        store.apply(Action::Delete { cue_id: 1 }, 1, 3).unwrap();
        assert!(
            store
                .apply(
                    Action::Save {
                        path: Some(dir.path().to_string_lossy().into_owned())
                    },
                    1,
                    4
                )
                .is_err()
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        assert!(store.snapshot().dirty);
        assert_eq!(store.snapshot().revision, 4);
        store.apply(Action::Save { path: None }, 1, 4).unwrap();
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.starts_with("\u{feff}1\r\n00:00:01,500 --> 00:00:04,000"));
        for revision in 4..8 {
            store.apply(Action::Undo, 1, revision).unwrap();
        }
        assert_eq!(
            store
                .loaded
                .as_ref()
                .unwrap()
                .source()
                .serialize(store.loaded.as_ref().unwrap().editor.document())
                .unwrap(),
            ORIGINAL
        );
        for revision in 8..12 {
            store.apply(Action::Redo, 1, revision).unwrap();
        }
        assert!(!store.snapshot().dirty);
        store
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                1,
                12,
            )
            .unwrap();
        assert_eq!(store.snapshot().generation, 2);
        assert_eq!(store.snapshot().cues[0].text, " <i>Héllo</i> \n世界");
        assert!(
            store
                .apply(
                    Action::Split {
                        cue_id: 1,
                        at_ms: 2000
                    },
                    1,
                    0
                )
                .is_err()
        );
        assert!(!store.snapshot().dirty);
    }
    #[test]
    fn preview_uses_accepted_revision_and_never_waits_for_file_work() {
        use crate::subtitle_preview::Revision;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let documents = Documents::default();
        {
            let mut store = documents.0.lock().unwrap();
            open(&mut store, &path);
            assert!(documents.preview_since(None).unwrap().is_none());
            assert!(documents.teletext_document(1, 0).is_err());
        }
        assert_eq!(documents.teletext_document(1, 0).unwrap().0, Revision(1, 0));
        assert!(documents.teletext_document(2, 0).is_err());
        assert!(documents.teletext_document(1, 1).is_err());
        assert!(
            documents
                .preview_for(Some(Revision(1, 0)), Some(1))
                .unwrap()
                .is_some()
        );
        let first = documents.preview_since(None).unwrap().unwrap();
        assert_eq!(first.revision, Revision(1, 0));
        assert_eq!(
            first.content.unwrap().unwrap().url,
            "memory://WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n <i>Héllo</i> \n\n"
        );
        {
            let mut store = documents.0.lock().unwrap();
            edit(&mut store);
        }
        let edited = documents
            .preview_since(Some(Revision(1, 0)))
            .unwrap()
            .unwrap();
        assert!(
            edited
                .content
                .unwrap()
                .unwrap()
                .url
                .contains("Changed\n世界")
        );
        documents.apply(Action::Undo, 1, 1).unwrap();
        let undo = documents
            .preview_since(Some(Revision(1, 1)))
            .unwrap()
            .unwrap();
        assert_eq!(undo.revision, Revision(1, 2));
        assert_eq!(
            undo.content.unwrap().unwrap().url,
            "memory://WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n <i>Héllo</i> \n\n"
        );
        assert!(
            documents
                .preview_since(Some(Revision(1, 2)))
                .unwrap()
                .is_none()
        );
        assert!(documents.apply(Action::Redo, 1, 0).is_err());
        assert!(
            documents
                .preview_since(Some(Revision(1, 2)))
                .unwrap()
                .is_none()
        );
        documents
            .apply(Action::Close { discard: true }, 1, 2)
            .unwrap();
        let closed = documents
            .preview_since(Some(Revision(1, 2)))
            .unwrap()
            .unwrap();
        assert_eq!(closed.revision, Revision(2, 0));
        assert!(closed.content.unwrap().is_none());
    }

    #[test]
    fn ass_preview_edit_undo_redo_and_save_preserve_original_markup() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("tagged.srt");
        let original = "\u{feff}7\r\n00:00:01,001 --> 00:00:02,999\r\n{\\an8\\c&H0000FF&}<i>Original</i>\\N日本語\r\n\r\n";
        fs::write(&path, original).unwrap();
        let documents = Documents::default();
        documents
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        let before = documents
            .preview_since(None)
            .unwrap()
            .unwrap()
            .content
            .unwrap();
        assert!(before.as_ref().unwrap().url.starts_with("hex://"));
        let edited = r"{\a6\t(0,800,\fs40)}Edited <b>bold</b>";
        documents
            .apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1001,
                    end_ms: 2999,
                    text: edited.into(),
                },
                1,
                0,
            )
            .unwrap();
        let after = documents
            .preview_since(None)
            .unwrap()
            .unwrap()
            .content
            .unwrap();
        assert_ne!(before, after);
        documents.apply(Action::Undo, 1, 1).unwrap();
        assert_eq!(
            documents
                .preview_since(None)
                .unwrap()
                .unwrap()
                .content
                .unwrap(),
            before
        );
        documents.apply(Action::Save { path: None }, 1, 2).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        documents.apply(Action::Redo, 1, 2).unwrap();
        assert_eq!(
            documents
                .preview_since(None)
                .unwrap()
                .unwrap()
                .content
                .unwrap(),
            after
        );
        documents.apply(Action::Save { path: None }, 1, 3).unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            original.replace(r"{\an8\c&H0000FF&}<i>Original</i>\N日本語", edited)
        );
        let reopened = documents
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                1,
                3,
            )
            .unwrap();
        assert!(
            reopened.format.is_none(),
            "Inline tags must not change SRT format identity"
        );
        assert_eq!(
            (reopened.cues[0].start_ms, reopened.cues[0].end_ms),
            (1001, 2999)
        );
        assert_eq!(reopened.cues[0].text, edited);
        assert_eq!(
            documents
                .preview_since(None)
                .unwrap()
                .unwrap()
                .content
                .unwrap(),
            after
        );
        assert!(
            documents
                .apply(
                    Action::Split {
                        cue_id: 1,
                        at_ms: 1500
                    },
                    reopened.generation,
                    0
                )
                .unwrap_err()
                .contains("cue-relative")
        );
        assert_eq!(
            documents
                .preview_since(None)
                .unwrap()
                .unwrap()
                .content
                .unwrap(),
            after
        );
    }

    #[test]
    fn edit_save_reopen_and_undo_saved_state() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        edit(&mut store);
        assert!(store.apply(Action::Close { discard: false }, 1, 1).is_err());
        store.apply(Action::Save { path: None }, 1, 1).unwrap();
        assert!(!store.snapshot().dirty);
        let saved = fs::read_to_string(&path).unwrap();
        assert!(saved.starts_with("\u{feff}007\r\n"));
        assert!(saved.contains("Changed\r\n世界"));
        store.apply(Action::Undo, 1, 1).unwrap();
        assert!(store.snapshot().dirty);
        store.apply(Action::Redo, 1, 2).unwrap();
        assert!(!store.snapshot().dirty);
        store
            .apply(
                Action::Open {
                    path: path.to_string_lossy().into_owned(),
                    discard: false,
                },
                1,
                3,
            )
            .unwrap();
        let snap = store.snapshot();
        assert_eq!(snap.generation, 2);
        assert_eq!(snap.cues[0].text, "Changed\n世界");
        assert_eq!(snap.cues[0].start_ms, 1100);
        assert_eq!(snap.cues[0].end_ms, 2200);
        assert!(store.apply(Action::Undo, 1, 0).is_err());
    }
    #[test]
    fn failed_open_and_save_preserve_document_and_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sample.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        edit(&mut store);
        let invalid = dir.path().join("bad.srt");
        fs::write(&invalid, "not subtitles").unwrap();
        assert!(
            store
                .apply(
                    Action::Open {
                        path: invalid.to_string_lossy().into_owned(),
                        discard: true
                    },
                    1,
                    1
                )
                .is_err()
        );
        assert!(
            store
                .apply(
                    Action::Save {
                        path: Some(dir.path().to_string_lossy().into_owned())
                    },
                    1,
                    1
                )
                .is_err()
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), ORIGINAL);
        let snap = store.snapshot();
        assert!(snap.dirty);
        assert!(snap.can_undo);
        assert_eq!(snap.revision, 1);
        assert_eq!(snap.cues[0].text, "Changed\n世界");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 2); // failed temp write is cleaned up
        fs::write(&path, "external change").unwrap();
        assert!(store.apply(Action::Save { path: None }, 1, 1).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "external change");
        let copy = dir.path().join("copy.srt");
        store
            .apply(
                Action::Save {
                    path: Some(copy.to_string_lossy().into_owned()),
                },
                1,
                1,
            )
            .unwrap();
        assert!(!store.snapshot().dirty);
    }
}
