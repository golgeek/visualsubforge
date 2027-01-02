//! Versioned project metadata; subtitle bytes remain in separately saved files.
//! All filesystem work is dispatched off the UI thread and saves replace atomically.
use crate::document::translation::{
    Context as TranslationContext, ProjectContext, ReferenceIssue, ReferenceOverride,
};
use serde::{Deserialize, Serialize};
#[cfg(test)]
use std::fs;
use std::{
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};
use tauri::Manager;
use vsf_application::conversion::StlSettings;
use vsf_application::regular_file::{OpenError, open_regular_file};
pub(crate) mod create;
pub(crate) mod import;
mod markers;
use markers::ManualMarkers;
pub(crate) use markers::marker_media_digest;
mod save_failure;
pub(crate) use save_failure::{ProjectSaveFailure, SaveResult};
mod stl;
#[cfg(test)]
mod stl_tests;
mod store;
#[cfg(test)]
mod translation_tests;
pub use store::{Attachment, Opened, Projects};

type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MediaIdentity {
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    size: u64,
    modified: String,
    sample_hash: String,
}
pub fn identify(path: &Path) -> Result<MediaIdentity> {
    let (mut file, before) = open_regular_file(path).map_err(|error| match error {
        OpenError::NotRegular => "Media must be a local file".to_string(),
        OpenError::Open(error) => format!("Cannot read media: {error}"),
        OpenError::Metadata(error) => error.to_string(),
    })?;
    let modified = before.modified().map_err(|e| e.to_string())?;
    let mut hash = 0xcbf29ce484222325u64;
    let size = before.len();
    crate::ipc_number::SafeU64::try_from(size)?;
    for offset in [0, size / 2, size.saturating_sub(65_536)] {
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| e.to_string())?;
        let mut bytes = Vec::new();
        (&mut file)
            .take(65_536)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        for byte in bytes {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3);
        }
    }
    let after = file.metadata().map_err(|e| e.to_string())?;
    if after.len() != size || after.modified().map_err(|e| e.to_string())? != modified {
        return Err("Media changed while its identity was read".into());
    }
    Ok(MediaIdentity {
        size,
        modified: format!(
            "{}.{:09}",
            modified
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_secs(),
            modified
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .subsec_nanos()
        ),
        sample_hash: format!("{hash:016x}"),
    })
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release: Option<vsf_application::conversion::variants::ReleaseRecipe>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layout: Option<crate::preferences::layout::LayoutPreferences>,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub waveform_start: f64,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub waveform_span: f64,
    pub follow_playback: bool,
    pub follow_subtitle: bool,
    pub show_scenes: bool,
    #[serde(default)]
    pub timing: crate::timing_preset::Settings,
    #[serde(default)]
    pub quality: Option<crate::quality_profile::Profile>,
}
/// Persisted STL project metadata: placement exceptions (by cue ID verified
/// against the source subtitle SHA-256), GSI settings, conversion profile,
/// and the last picture timecode. No subtitle text or binary payload is stored.
#[derive(Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StlProjectData {
    /// SHA-256 of the source subtitle file (SRT/ASS) used to verify cue IDs
    /// for placement exceptions.
    pub sha256: String,
    /// Conversion settings including placement exceptions.
    pub settings: StlSettings,
    /// JSON profile used for conversion (e.g., fps, min_tail_frames).
    pub profile: String,
    /// Last picture timecode in HH:MM:SS:FF format.
    pub last_picture: String,
    /// Optional reference to the local master STL file for rebinding.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub master: Option<StlMasterRef>,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StlMasterRef {
    /// One-based original record per working cue (None for new cues).
    pub records: Vec<Option<u32>>,
    /// Filename of the master STL file.
    pub name: String,
    /// SHA-256 of the master STL file for verification.
    pub sha256: String,
}
/// Incoming STL workspace data from the frontend (SaveRequest/workspace).
/// Carries generation/revision for concurrency control plus the editable subset.
#[derive(Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StlWorkspaceInput {
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub generation: u64,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub revision: u64,
    pub settings: StlSettings,
    pub profile: String,
    pub last_picture: String,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Project {
    version: u32,
    pub media_path: Option<String>,
    pub subtitle_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle_format: Option<String>,
    pub media_identity: Option<MediaIdentity>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translation: Option<ProjectContext>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review: Option<crate::document::review::ReviewProjectContext>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    timing_groups: Option<crate::document::assignments::TimingGroups>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    subtitle_encoding: Option<crate::document::codecs::SourceEncoding>,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub position_seconds: f64,
    pub options: Options,
    pub scenes: Option<crate::scenes::Saved>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    manual_markers: Option<ManualMarkers>,
    /// Optional STL project metadata (placement exceptions, GSI, profile, last picture).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stl: Option<StlProjectData>,
    #[serde(skip)]
    #[specta(skip)]
    stl_input: Option<StlWorkspaceInput>,
    /// Runtime-only input to the store's protection of previously offline edits.
    #[serde(skip)]
    marker_session: Option<u64>,
    /// Preserve the attached project’s published corrections on a confirmed partial save.
    #[serde(skip)]
    retain_saved_markers: bool,
}
impl Project {
    fn policy(&self) -> Result<crate::quality_profile::Policy> {
        match &self.options.quality {
            Some(profile) => {
                crate::quality_profile::Policy::new(profile.clone(), self.options.timing.clone())
            }
            None => crate::quality_profile::Policy::legacy(self.options.timing.clone(), "project"),
        }
    }

    // Layout is the only v3 feature. Ordinary view saves (including quit) must
    // retain the oldest format that represents the actual project contents.
    fn version_for_save(&self) -> u32 {
        if self.stl.is_some() {
            12
        } else if self
            .translation
            .as_ref()
            .is_some_and(ProjectContext::has_memory)
        {
            11
        } else if self
            .translation
            .as_ref()
            .is_some_and(ProjectContext::has_languages)
        {
            10
        } else if self.options.release.is_some() {
            9
        } else if self.subtitle_encoding.is_some() {
            8
        } else if self.timing_groups.is_some() {
            7
        } else if self.manual_markers.is_some() {
            6
        } else if self.review.as_ref().is_some_and(|r| r.has_discussion()) {
            5
        } else if self.review.is_some() {
            4
        } else if self.options.layout.is_some() {
            3
        } else if self.media_path.is_none() || self.translation.is_some() {
            2
        } else {
            1
        }
    }

    fn validate(&self) -> Result<()> {
        self.options.timing.validate()?;
        if let Some(recipe) = &self.options.release {
            if self.version < 9 {
                return Err("Release recipes require project version 9.".into());
            }
            recipe.validate()?;
        }
        if let Some(profile) = &self.options.quality {
            crate::quality_profile::Policy::new(profile.clone(), self.options.timing.clone())?;
        }
        if self.stl.is_some() && (self.version != 12 || self.subtitle_path.is_none()) {
            return Err("STL settings require a version 12 project and saved subtitles".into());
        }
        if !matches!(self.version, 1..=12) {
            return Err("Unsupported VSF project version".into());
        }
        if let Some(layout) = &self.options.layout {
            if self.version < 3 {
                return Err("Project layouts require version 3".into());
            }
            layout.validate()?;
        }
        if self.media_path.is_some() != self.media_identity.is_some()
            || (self.version == 1 && (self.media_path.is_none() || self.translation.is_some()))
            || (self.media_path.is_none()
                && (self.subtitle_path.is_none()
                    || self.position_seconds != 0.
                    || self.scenes.is_some()))
        {
            return Err(
                "Project media/identity or subtitle-only references are inconsistent".into(),
            );
        }
        if self.subtitle_encoding.is_some() && (self.version < 8 || self.subtitle_path.is_none()) {
            return Err("Saved encoding choices require version 8 and a subtitle file".into());
        }
        if let Some(groups) = &self.timing_groups {
            if self.version < 7 || self.subtitle_path.is_none() {
                return Err("Timing groups require saved subtitles and project version 7".into());
            }
            groups.validate()?;
        }
        if let Some(review) = &self.review {
            if (self.version < 5 && review.has_discussion())
                || self.version < 4
                || self.subtitle_path.is_none()
            {
                return Err("Review projects require version 4 and saved subtitles".into());
            }
            review.validate()?;
        }
        if let Some(translation) = &self.translation {
            if self.subtitle_path.is_none() {
                return Err("Translation projects require a saved target subtitle file".into());
            }
            if self.version < 11 && translation.has_memory() {
                return Err("Translation memory requires project version 11".into());
            }
            if self.version < 10 && translation.has_languages() {
                return Err("Translation languages require project version 10".into());
            }
            translation.validate()?;
        }
        if let Some(format) = &self.subtitle_format {
            let format = subtitle_formats::Format::from_extension(format)
                .ok_or("Unknown project subtitle format")?;
            let path = self
                .subtitle_path
                .as_ref()
                .ok_or("Project subtitle format requires a path")?;
            if Path::new(path)
                .extension()
                .and_then(|ext| ext.to_str())
                .and_then(subtitle_formats::Format::from_extension)
                .is_some_and(|extension| extension != format)
            {
                return Err("Project subtitle extension and format disagree".into());
            }
        }
        if ![
            self.position_seconds,
            self.options.waveform_start,
            self.options.waveform_span,
        ]
        .iter()
        .all(|n| n.is_finite())
            || self.position_seconds < 0.
            || self.options.waveform_start < 0.
            || self.options.waveform_span <= 0.
        {
            return Err("Invalid project playback or waveform position".into());
        }
        if let Some(markers) = &self.manual_markers {
            if self.version < 6 || self.media_identity.is_none() {
                return Err("Manual scene changes require project version 6 and media".into());
            }
            markers.validate()?;
        }
        if let Some(scenes) = &self.scenes {
            scenes.validate()?;
            if Some(&scenes.identity) != self.media_identity.as_ref() {
                return Err("Scene results belong to different media".into());
            }
        }
        Ok(())
    }
}
pub(crate) fn absolute(base: &Path, path: &str) -> PathBuf {
    let path = Path::new(path);
    if path.is_absolute() {
        path.into()
    } else {
        base.join(path)
    }
}
pub(crate) fn portable(base: &Path, path: &Path) -> String {
    match path.strip_prefix(base) {
        Ok(relative) => relative
            .components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/"),
        Err(_) => path.to_string_lossy().into_owned(),
    }
}
type OpenResult<T> = std::result::Result<T, ProjectOpenFailure>;

#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProjectOpenFailure {
    Read { detail: String },
    TooLarge,
    Invalid { detail: String },
    ReadSubtitles { detail: String },
    InvalidSubtitles { detail: String },
    ProtectedSource { detail: String },
    Replaced,
    Detail { detail: String },
}
impl From<String> for ProjectOpenFailure {
    fn from(detail: String) -> Self {
        Self::Detail { detail }
    }
}
impl From<&str> for ProjectOpenFailure {
    fn from(detail: &str) -> Self {
        Self::from(detail.to_owned())
    }
}
impl std::fmt::Display for ProjectOpenFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::TooLarge => "Project exceeds 128 MiB limit",
            Self::Replaced => "Project open was replaced; open the project again",
            Self::Read { detail }
            | Self::Invalid { detail }
            | Self::ReadSubtitles { detail }
            | Self::InvalidSubtitles { detail }
            | Self::ProtectedSource { detail }
            | Self::Detail { detail } => detail,
        })
    }
}
fn read_bytes(path: &Path) -> OpenResult<Vec<u8>> {
    let mut bytes = Vec::new();
    let (file, _) = open_regular_file(path).map_err(|error| ProjectOpenFailure::Read {
        detail: match error {
            OpenError::NotRegular => "Project must be a regular file".to_string(),
            OpenError::Open(error) => format!("Cannot open project: {error}"),
            OpenError::Metadata(error) => error.to_string(),
        },
    })?;
    file.take(128 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| ProjectOpenFailure::Read {
            detail: e.to_string(),
        })?;
    if bytes.len() > 128 * 1024 * 1024 {
        return Err(ProjectOpenFailure::TooLarge);
    }
    Ok(bytes)
}
#[derive(Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum MediaChoice {
    Inspect {
        path: String,
    },
    Confirm {
        path: String,
        identity: MediaIdentity,
    },
    Skip,
}
/// Project-open diagnostics stay out of the saved project. A changed
/// review original can only be relocated or detached, never reloaded.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FileIssueReason {
    ReferenceChanged,
    ReferenceUnavailable,
    OriginalChanged,
    OriginalUnavailable,
    PackageUnavailable,
    MediaUnavailable,
    VerificationFailed,
    MarkerMismatch,
    SampleMatch,
    DifferentMedia,
}

#[derive(Serialize, specta::Type)]
pub struct MediaIssue {
    path: String,
    reason: FileIssueReason,
    message: String,
    identity: Option<MediaIdentity>,
}
// Preserve the spelling and content of the saved reference separately from the
// absolute paths used to restore and check the active workspace.
struct SavedMedia {
    path: String,
    identity: MediaIdentity,
    position: f64,
    scenes: Option<crate::scenes::Saved>,
    manual_markers: Option<ManualMarkers>,
}
impl SavedMedia {
    fn from_project(project: &Project) -> Option<Self> {
        Some(Self {
            path: project.media_path.clone()?,
            identity: project.media_identity.clone()?,
            position: project.position_seconds,
            scenes: project.scenes.clone(),
            manual_markers: project.manual_markers.clone(),
        })
    }
    fn apply(&self, project: &mut Project, old_base: &Path, base: &Path) {
        project.media_path = Some(if base == old_base {
            self.path.clone()
        } else {
            portable(base, &absolute(old_base, &self.path))
        });
        project.media_identity = Some(self.identity.clone());
        project.position_seconds = self.position;
        project.scenes = self.scenes.clone();
        project.manual_markers = self.manual_markers.clone();
        project.version = project.version_for_save();
    }
}
struct Resolved {
    studio: Option<(String, Option<crate::document::ImportedMaster>)>,
    saved_media: Option<SavedMedia>,
    media_issue: Option<MediaIssue>,
    project: Project,
    translation: TranslationContext,
    review: crate::document::review::Context,
    reference_issue: Option<ReferenceIssue>,
    review_issue: Option<ReferenceIssue>,
}
fn resolve(
    path: &Path,
    bytes: &[u8],
    overrides: &ReferenceOverride,
    review_override: &crate::document::review::ProjectOverride,
    media_choice: Option<&MediaChoice>,
    verify: impl FnOnce(&ManualMarkers, &Path, &MediaIdentity) -> Result<bool>,
) -> OpenResult<Resolved> {
    let mut project: Project =
        serde_json::from_slice(bytes).map_err(|e| ProjectOpenFailure::Invalid {
            detail: format!("Invalid project: {e}"),
        })?;
    if let Some(profile) = &mut project.options.quality {
        profile
            .upgrade_archived_sw3()
            .map_err(|e| ProjectOpenFailure::Invalid {
                detail: e.to_string(),
            })?;
    }
    project
        .validate()
        .map_err(|detail| ProjectOpenFailure::Invalid { detail })?;
    if project.options.quality.is_none() {
        project.options.quality = Some(
            crate::quality_profile::Policy::legacy(project.options.timing.clone(), "project")?
                .profile,
        );
    }
    let base = path.parent().ok_or("Project has no parent directory")?;
    let mut saved_media = SavedMedia::from_project(&project);
    let media_issue = resolve_media_with_verifier(&mut project, base, media_choice, verify);
    if media_issue.is_none() && project.media_path.is_some() {
        let confirmed = matches!(media_choice, Some(MediaChoice::Confirm { .. }));
        if let Some(mut media) = SavedMedia::from_project(&project) {
            media.path = if let Some(original) = &saved_media
                && !confirmed
            {
                original.path.clone()
            } else {
                portable(base, Path::new(&media.path))
            };
            saved_media = Some(media);
        }
    }
    let mut studio = None;
    if let Some(subtitle) = &project.subtitle_path {
        let subtitle = absolute(base, subtitle).canonicalize().map_err(|e| {
            ProjectOpenFailure::ReadSubtitles {
                detail: format!("Project subtitles are unavailable: {e}"),
            }
        })?;
        // Opening the project must not touch the active workspace until references validate.
        let bytes = crate::document::read_file(&subtitle)
            .map_err(|detail| ProjectOpenFailure::ReadSubtitles { detail })?;
        if project
            .subtitle_encoding
            .as_ref()
            .is_some_and(|choice| !choice.matches(&bytes))
        {
            project.subtitle_encoding = None;
        }
        let (parsed, _) = vsf_application::subtitle_file::import_document(
            &bytes,
            project
                .subtitle_format
                .as_deref()
                .or_else(|| subtitle.extension().and_then(|s| s.to_str())),
            project.subtitle_encoding.as_ref().map(|c| c.codec()),
        )
        .map_err(|e| ProjectOpenFailure::InvalidSubtitles {
            detail: format!("Project subtitles: {e}"),
        })?;
        if let Some(data) = &project.stl {
            let master = data
                .verify(&subtitle, &bytes, parsed.document.cues().len())
                .map_err(|detail| ProjectOpenFailure::InvalidSubtitles { detail })?;
            studio = Some((data.sha256.clone(), master));
        }
        project.subtitle_format = Some(parsed.source.format().extension().into());
        project.subtitle_path = Some(subtitle.to_string_lossy().into_owned());
    }
    let (translation, reference_issue) = match &project.translation {
        Some(description) => match description.load(base, overrides) {
            Ok(context) => (context, None),
            Err(issue) => (TranslationContext::default(), Some(issue)),
        },
        None => (TranslationContext::default(), None),
    };
    let (review, review_issue) = if review_override.end {
        let mut context = crate::document::review::Context::default();
        context.reference.dirty = true;
        (context, None)
    } else {
        match &project.review {
            Some(description) => {
                let overrides = serde_json::from_value(
                    serde_json::json!({"path":review_override.path,"reload":false}),
                )
                .map_err(|e| e.to_string())?;
                match description.load(base, &overrides) {
                    Ok(context) => (context, None),
                    Err(mut issue) => {
                        if issue.can_reload {
                            issue.message="The review original changed. Choose the expected original file or end the review.".into();
                        }
                        issue.reason = if issue.can_reload {
                            FileIssueReason::OriginalChanged
                        } else if description.is_package() {
                            FileIssueReason::PackageUnavailable
                        } else {
                            FileIssueReason::OriginalUnavailable
                        };
                        issue.can_reload = true;
                        (crate::document::review::Context::default(), Some(issue))
                    }
                }
            }
            None => (crate::document::review::Context::default(), None),
        }
    };
    if let Some(target) = &project.subtitle_path {
        review
            .reference
            .protect(Path::new(target))
            .map_err(|detail| ProjectOpenFailure::ProtectedSource { detail })?;
    }
    if reference_issue.is_none()
        && let Some(target) = &project.subtitle_path
    {
        translation
            .protect(Path::new(target))
            .map_err(|detail| ProjectOpenFailure::ProtectedSource { detail })?;
    }
    Ok(Resolved {
        studio,
        saved_media,
        media_issue,
        project,
        translation,
        review,
        reference_issue,
        review_issue,
    })
}
#[cfg(test)]
fn resolve_media(
    project: &mut Project,
    base: &Path,
    choice: Option<&MediaChoice>,
) -> Option<MediaIssue> {
    resolve_media_with_verifier(project, base, choice, ManualMarkers::matches)
}
fn resolve_media_with_verifier(
    project: &mut Project,
    base: &Path,
    choice: Option<&MediaChoice>,
    verify: impl FnOnce(&ManualMarkers, &Path, &MediaIdentity) -> Result<bool>,
) -> Option<MediaIssue> {
    let saved = project.media_path.as_deref()?;
    if matches!(choice, Some(MediaChoice::Skip)) {
        project.media_path = None;
        project.media_identity = None;
        project.position_seconds = 0.;
        project.scenes = None;
        project.manual_markers = None;
        return None;
    }
    let path = absolute(
        base,
        match choice {
            Some(MediaChoice::Inspect { path } | MediaChoice::Confirm { path, .. }) => path,
            _ => saved,
        },
    );
    let observed = path
        .canonicalize()
        .map_err(|e| e.to_string())
        .and_then(|p| Ok((identify(&p)?, p)));
    match observed {
        Ok((identity, path)) => {
            let exact = project.media_identity.as_ref() == Some(&identity);
            let confirmed = matches!(choice, Some(MediaChoice::Confirm { identity: expected, .. }) if expected == &identity);
            let marker_content = match &project.manual_markers {
                Some(markers) => match verify(markers, &path, &identity) {
                    Ok(matches) => Some(matches),
                    Err(message) => {
                        return Some(MediaIssue {
                            path: path.to_string_lossy().into_owned(),
                            identity: None,
                            reason: FileIssueReason::VerificationFailed,
                            message,
                        });
                    }
                },
                None => None,
            };
            if (choice.is_none() && marker_content.unwrap_or(exact)) || confirmed {
                if !exact || marker_content == Some(false) {
                    project.scenes = None;
                }
                if marker_content == Some(false) {
                    project.manual_markers = None;
                }
                project.media_identity = Some(identity);
                project.media_path = Some(path.to_string_lossy().into_owned());
                return None;
            }
            let sampled = project.media_identity.as_ref().is_some_and(|saved| {
                saved.size == identity.size && saved.sample_hash == identity.sample_hash
            });
            let (reason, message) = if marker_content == Some(false) {
                (
                    FileIssueReason::MarkerMismatch,
                    "This file differs from the video with the saved scene changes. Confirm to use it without the saved corrections, or choose the original video.",
                )
            } else if sampled {
                (
                    FileIssueReason::SampleMatch,
                    "Size and sampled bytes match. Confirm this file to relink the video.",
                )
            } else {
                (
                    FileIssueReason::DifferentMedia,
                    "Project media has changed. Confirm this replacement or continue without media.",
                )
            };
            Some(MediaIssue {
                path: path.to_string_lossy().into_owned(),
                identity: Some(identity),
                reason,
                message: message.into(),
            })
        }
        Err(error) => Some(MediaIssue {
            path: path.to_string_lossy().into_owned(),
            reason: FileIssueReason::MediaUnavailable,
            message: format!("Project media unavailable: {error}"),
            identity: None,
        }),
    }
}
#[cfg(test)]
fn read(path: &Path) -> Result<Project> {
    let resolved = resolve(
        path,
        &read_bytes(path).map_err(|e| e.to_string())?,
        &ReferenceOverride::default(),
        &crate::document::review::ProjectOverride::default(),
        None,
        ManualMarkers::matches,
    )
    .map_err(|e| e.to_string())?;
    if let Some(issue) = resolved.media_issue {
        return Err(issue.message);
    }
    if let Some(issue) = resolved.reference_issue {
        return Err(issue.message);
    }
    Ok(resolved.project)
}
#[tauri::command]
#[specta::specta]
pub async fn project_open(
    app: tauri::AppHandle,
    path: String,
    reference: Option<ReferenceOverride>,
    review: Option<crate::document::review::ProjectOverride>,
    media: Option<MediaChoice>,
) -> OpenResult<Opened> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Projects>().open_review_with(
            Path::new(&path),
            &reference.unwrap_or_default(),
            &review.unwrap_or_default(),
            media.as_ref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn project_attach(
    app: tauri::AppHandle,
    token: crate::ipc_number::SafeU64,
    session: crate::ipc_number::SafeU64,
    generation: crate::ipc_number::SafeU64,
    revision: crate::ipc_number::SafeU64,
    reference_epoch: crate::ipc_number::SafeU64,
    review_epoch: crate::ipc_number::SafeU64,
) -> Result<Attachment> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let projects = app.state::<Projects>();
        let session = session.get();
        let markers = projects.staged_markers(token.get())?;
        if let Some(markers) = &markers {
            markers.verify_selected(&media, session)?;
        }
        media.with_context(session, |path| {
            let path = path
                .map(Path::canonicalize)
                .transpose()
                .map_err(|e| e.to_string())?;
            let attach = || {
                app.state::<crate::document::Documents>()
                    .attach_quality_project_context(
                        &projects,
                        token.get(),
                        generation.get(),
                        revision.get(),
                        path.as_deref(),
                        (reference_epoch.get(), review_epoch.get()),
                    )
            };
            match markers {
                Some(markers) => app.state::<crate::scenes::Scenes>().restore_marker_sets(
                    session,
                    markers.video_stream,
                    markers.sets,
                    Some(markers.sha256),
                    || {
                        let attachment = attach()?;
                        projects.accept_marker_session(attachment.token, session)?;
                        app.state::<crate::document::Documents>()
                            .reset_marker_history()?;
                        Ok(attachment)
                    },
                ),
                None => {
                    let scenes = app.state::<crate::scenes::Scenes>();
                    if let Some(stream) = scenes.marker_source(session)? {
                        scenes.restore_marker_sets(
                            session,
                            stream,
                            Default::default(),
                            None,
                            || {
                                let attachment = attach()?;
                                app.state::<crate::document::Documents>()
                                    .reset_marker_history()?;
                                Ok(attachment)
                            },
                        )
                    } else {
                        attach()
                    }
                }
            }
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
/// Reopening an attached offline project's own video from a subtitle/video
/// pair bypasses staged project attachment. Restore the same verified edits.
#[tauri::command]
#[specta::specta]
pub async fn project_restore_media_markers(
    app: tauri::AppHandle,
    token: crate::ipc_number::SafeU64,
    session: crate::ipc_number::SafeU64,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let projects = app.state::<Projects>();
        let session = session.get();
        let token = token.get();
        let Some(markers) = projects.attached_markers(token)? else {
            return Ok(());
        };
        let media = app.state::<crate::media::Media>();
        markers.verify_selected(&media, session)?;
        media.with_current(session, |_| {
            app.state::<crate::scenes::Scenes>().restore_marker_sets(
                session,
                markers.video_stream,
                markers.sets,
                Some(markers.sha256),
                || {
                    projects.accept_marker_session(token, session)?;
                    app.state::<crate::document::Documents>()
                        .reset_marker_history()
                },
            )
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Serialize, specta::Type)]
pub struct RestoreState {
    attachment: Option<Attachment>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    session: u64,
}
#[tauri::command]
#[specta::specta]
pub async fn project_abort_restore(
    app: tauri::AppHandle,
    token: crate::ipc_number::SafeU64,
    original_session: crate::ipc_number::SafeU64,
    original_generation: Option<crate::ipc_number::SafeU64>,
) -> Result<RestoreState> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let session = media.current_session();
        media.with_context(session, |_| {
            let attachment = app
                .state::<crate::document::Documents>()
                .abort_project_restore(
                    &app.state::<Projects>(),
                    token.get(),
                    original_generation.map(|generation| generation.get()),
                    session != original_session.get(),
                )?;
            Ok(RestoreState {
                attachment,
                session,
            })
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn project_detach(app: tauri::AppHandle) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let session = media.current_session();
        media.with_context(session, |_| {
            let detached = app
                .state::<crate::document::Documents>()
                .detach_quality_project(&app.state::<Projects>())?;
            if detached {
                app.state::<crate::scenes::Scenes>()
                    .detach_marker_baseline(session)?;
            }
            Ok(detached)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleReference {
    from: Option<String>,
    changed: bool,
    has_media: bool,
    different_media: bool,
}
#[tauri::command]
#[specta::specta]
pub async fn project_subtitle_reference(
    app: tauri::AppHandle,
    token: crate::ipc_number::SafeU64,
    subtitle: Option<String>,
    media: Option<String>,
) -> SaveResult<SubtitleReference> {
    tauri::async_runtime::spawn_blocking(move || {
        // Start Review can name an output which does not exist yet.
        let subtitle = subtitle
            .as_deref()
            .map(Path::new)
            .map(destination)
            .transpose()?;
        let media = media
            .as_deref()
            .map(Path::new)
            .map(Path::canonicalize)
            .transpose()
            .map_err(|e| e.to_string())?;
        app.state::<Projects>().subtitle_reference(
            token.get(),
            subtitle.as_deref(),
            media.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SaveOutcome {
    MarkerMediaChanged {
        identity: MediaIdentity,
    },
    Saved {
        attachment: Attachment,
    },
    SubtitleReferenceChanged {
        from: Option<String>,
        to: Option<String>,
    },
}
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SaveRequest {
    #[serde(default)]
    layout_only: bool,
    #[serde(default)]
    encoding_only: bool,
    #[serde(default)]
    update_subtitle_reference: bool,
    path: String,
    #[serde(default, with = "crate::ipc_number::optional")]
    #[specta(type = Option<crate::ipc_number::SafeU64>)]
    token: Option<u64>,
    #[serde(flatten)]
    workspace: WorkspaceInput,
}
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInput {
    #[serde(default)]
    omit_markers_for: Option<MediaIdentity>,
    media_path: Option<String>,
    subtitle_path: Option<String>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    session: u64,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    position_seconds: f64,
    options: Options,
    /// Optional STL workspace input (generation, revision, settings, profile, lastPicture).
    #[serde(default)]
    stl: Option<StlWorkspaceInput>,
}
#[tauri::command]
#[specta::specta]
pub async fn project_save(app: tauri::AppHandle, request: SaveRequest) -> SaveResult<SaveOutcome> {
    tauri::async_runtime::spawn_blocking(move || save(&app, request))
        .await
        .map_err(|e| e.to_string())?
}
fn save(app: &tauri::AppHandle, request: SaveRequest) -> SaveResult<SaveOutcome> {
    let path = Path::new(&request.path);
    if !vsf_application::create_project::has_project_extension(path) {
        return Err(ProjectSaveFailure::Extension);
    }
    let destination =
        destination(path).map_err(|detail| ProjectSaveFailure::Destination { detail })?;
    // A project alias may resolve to a subtitle or media file.
    if !vsf_application::create_project::has_project_extension(&destination) {
        return Err(ProjectSaveFailure::Extension);
    }
    let subtitle = request
        .workspace
        .subtitle_path
        .as_deref()
        .map(Path::new)
        .map(Path::canonicalize)
        .transpose()
        .map_err(|e| ProjectSaveFailure::Subtitle {
            detail: e.to_string(),
        })?;
    if request.layout_only || request.encoding_only {
        if request.layout_only && request.encoding_only {
            return Err(ProjectSaveFailure::AttachmentChanged);
        }
        let patch = if request.layout_only {
            store::ProjectPatch::Layout(request.workspace.options.layout.map(Box::new))
        } else {
            let path = subtitle.ok_or(ProjectSaveFailure::SubtitleChanged)?;
            let encoding = app
                .state::<crate::document::Documents>()
                .confirmed_source(&path)
                .ok_or(ProjectSaveFailure::SubtitleChanged)?;
            store::ProjectPatch::Encoding(path, encoding)
        };
        let attachment = app.state::<Projects>().patch(
            &destination,
            request.token.ok_or(ProjectSaveFailure::AttachmentChanged)?,
            patch,
        )?;
        return Ok(SaveOutcome::Saved { attachment });
    }
    // Keep the typed save result inside the shared media guard. Only an
    // actual write can advance the scene checkpoint, including on retry.
    with_workspace(
        app,
        request.workspace,
        &destination,
        subtitle.as_deref(),
        |identity| Ok(Ok(SaveOutcome::MarkerMediaChanged { identity })),
        |outcome| matches!(outcome, Ok(SaveOutcome::Saved { .. })),
        |project| {
            Ok(app.state::<Projects>().save_document(
                &app.state::<crate::document::Documents>(),
                subtitle.as_deref(),
                &destination,
                request.token,
                project,
                request.update_subtitle_reference,
            ))
        },
    )?
}
fn with_workspace<T>(
    app: &tauri::AppHandle,
    request: WorkspaceInput,
    destination: &Path,
    subtitle: Option<&Path>,
    media_changed: impl FnOnce(MediaIdentity) -> Result<T>,
    was_published: impl FnOnce(&T) -> bool,
    publish: impl FnOnce(Project) -> Result<T>,
) -> Result<T> {
    let media = request
        .media_path
        .as_deref()
        .map(Path::new)
        .map(Path::canonicalize)
        .transpose()
        .map_err(|e| e.to_string())?;
    let base = destination.parent().ok_or("Project path has no parent")?;
    let identity = media.as_deref().map(identify).transpose()?;
    let scene_owner = app.state::<crate::scenes::Scenes>();
    let markers::SaveCapture {
        manual_markers,
        checkpoint,
        identity_changed,
        retain_saved_markers,
    } = match markers::capture_for_save(
        &scene_owner,
        &app.state::<crate::media::Media>(),
        request.session,
        identity.as_ref(),
        request.omit_markers_for.as_ref(),
    )? {
        markers::CaptureDecision::Ready(capture) => capture,
        markers::CaptureDecision::MediaChanged(identity) => return media_changed(identity),
    };
    // A verified touch preserves manual contributions even during an open
    // session. The independent automatic cache still follows its strict policy.
    let scenes = identity
        .as_ref()
        .filter(|_| !identity_changed)
        .map(|identity| scene_owner.saved(request.session, identity))
        .transpose()?
        .flatten();
    let project = Project {
        stl: None,
        stl_input: request.stl,
        version: if media.is_some() { 1 } else { 2 },
        media_path: media.as_ref().map(|media| portable(base, media)),
        subtitle_path: subtitle.map(|p| portable(base, p)),
        subtitle_format: None,
        media_identity: identity,
        translation: None,
        review: None,
        timing_groups: None,
        subtitle_encoding: None,
        position_seconds: request.position_seconds,
        options: request.options,
        scenes,
        manual_markers,
        marker_session: media.as_ref().map(|_| request.session),
        retain_saved_markers,
    };

    // Keep media selection -> document -> project locked through publication,
    // matching attach. A new media selection cannot reset the policy between
    // capturing its snapshot and writing this project's references.
    app.state::<crate::media::Media>()
        .with_context(request.session, |selected| {
            if selected
                .map(Path::canonicalize)
                .transpose()
                .map_err(|e| e.to_string())?
                != media
            {
                return Err("Project references differ from the selected media".into());
            }
            markers::publish_with_checkpoint(
                &scene_owner,
                request.session,
                checkpoint,
                || publish(project),
                was_published,
            )
        })
}
impl Projects {
    fn save_document(
        &self,
        documents: &crate::document::Documents,
        subtitle: Option<&Path>,
        destination: &Path,
        token: Option<u64>,
        project: Project,
        update_reference: bool,
    ) -> SaveResult<SaveOutcome> {
        // Only successful publication may clear dirty translation/review state.
        // publish rechecks this attachment token under the project lock.
        if let Some(token) = token {
            let reference = self.subtitle_reference(token, subtitle, None)?;
            if reference.changed && !update_reference {
                return Ok(SaveOutcome::SubtitleReferenceChanged {
                    from: reference.from,
                    to: subtitle.map(|p| p.to_string_lossy().into_owned()),
                });
            }
        } else {
            self.require_unattached()?;
        }
        documents.with_project_subtitle(
            subtitle,
            |context, format, translation, review, timing_groups| {
                let mut project = project;
                let (groups, encoding, studio) = timing_groups;
                project.timing_groups = groups;
                project.subtitle_encoding = encoding;
                project.stl = studio.capture(project.stl_input.take())?;
                let project =
                    project.with_document(destination, context, format, translation, review)?;
                self.save(destination, token, &project)
                    .map(|attachment| SaveOutcome::Saved { attachment })
            },
        )
    }
}
impl Project {
    fn with_document(
        mut self,
        destination: &Path,
        context: &crate::quality_profile::Context,
        format: Option<subtitle_formats::Format>,
        translation: &TranslationContext,
        review: &crate::document::review::Context,
    ) -> SaveResult<Self> {
        let base = destination.parent().ok_or("Project path has no parent")?;
        // Only Rust's accepted effective rules may be persisted.
        // Ignore optional frontend profile and stale timing fields.
        self.options.quality = Some(context.profile.clone());
        self.options.timing = context.timing.clone();
        self.subtitle_format = format.map(|format| format.extension().into());
        translation.protect(destination)?;
        translation
            .verify_project_reference()
            .map_err(|detail| ProjectSaveFailure::Reference { detail })?;
        self.translation = translation.project_description(base)?;
        review.reference.protect(destination)?;
        review
            .verify_source()
            .map_err(|detail| ProjectSaveFailure::Review { detail })?;
        self.review = review.project_description(base)?;
        self.version = self.version_for_save();
        Ok(self)
    }
}
fn destination(path: &Path) -> Result<PathBuf> {
    let base = path.parent().ok_or("Project path has no parent")?;
    if path.exists() {
        path.canonicalize().map_err(|e| e.to_string())
    } else {
        Ok(base
            .canonicalize()
            .map_err(|e| e.to_string())?
            .join(path.file_name().ok_or("Choose a project filename")?))
    }
}
fn serialize(path: &Path, project: &Project) -> Result<Vec<u8>> {
    serialize_for_save(path, project, false).map_err(|error| error.to_string())
}
fn serialize_for_save(path: &Path, project: &Project, media_offline: bool) -> SaveResult<Vec<u8>> {
    project.validate()?;
    let base = path.parent().ok_or("Project has no parent")?;
    if let Some(master) = project.stl.as_ref().and_then(|stl| stl.master.as_ref()) {
        let subtitle = project
            .subtitle_path
            .as_deref()
            .ok_or("Missing STL working file")?;
        let source = absolute(base, subtitle).with_file_name(&master.name);
        vsf_application::new_output::protect_source(path, &source)
            .map_err(|_| ProjectSaveFailure::ProtectedSource)?;
        if source.canonicalize().is_ok_and(|resolved| resolved == path) {
            return Err(ProjectSaveFailure::ProtectedSource);
        }
    }
    for (reference, offline) in [
        (project.media_path.as_ref(), media_offline),
        (project.subtitle_path.as_ref(), false),
    ] {
        let Some(reference) = reference else { continue };
        let source = absolute(base, reference);
        if offline {
            vsf_application::new_output::protect_source(path, &source)
                .map_err(|_| ProjectSaveFailure::ProtectedSource)?;
        }
        match source.canonicalize() {
            Ok(source) if source == path => {
                return Err(ProjectSaveFailure::ProtectedSource);
            }
            Err(error) if !offline => return Err(error.to_string().into()),
            _ => {}
        }
    }
    if let Some(review) = &project.review {
        review.protect(base, path)?;
    }
    if let Some(translation) = &project.translation {
        translation.protect(base, path)?;
    }
    let bytes = serde_json::to_vec_pretty(project).map_err(|e| e.to_string())?;
    if bytes.len() > 128 * 1024 * 1024 {
        return Err(ProjectSaveFailure::TooLarge);
    }
    Ok(bytes)
}
#[cfg(test)]
fn write(path: &Path, project: &Project) -> Result<()> {
    let path = destination(path)?;
    crate::atomic_file::write(&path, &serialize(&path, project)?)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn media_identity_refuses_fifo_without_a_writer() {
        let error = crate::fifo_test::read_without_writer(identify).unwrap_err();
        assert_eq!(error, "Media must be a local file");
    }

    #[cfg(unix)]
    #[test]
    fn project_json_refuses_fifo_without_a_writer() {
        let error = crate::fifo_test::read_without_writer(read_bytes).unwrap_err();
        assert_eq!(error.to_string(), "Project must be a regular file");
    }

    pub(crate) fn fixture(root: &Path) -> Project {
        let media = root.join("clip.mkv");
        fs::write(&media, b"synthetic media identity").unwrap();
        Project {
            version: 1,
            media_path: Some("clip.mkv".into()),
            subtitle_path: None,
            subtitle_format: None,
            media_identity: Some(identify(&media).unwrap()),
            translation: None,
            review: None,
            position_seconds: 12.5,
            options: Options {
                release: None,
                layout: None,
                waveform_start: 10.,
                waveform_span: 20.,
                follow_playback: false,
                follow_subtitle: true,
                show_scenes: false,
                timing: crate::timing_preset::Settings::default(),
                quality: None,
            },
            scenes: None,
            manual_markers: None,
            timing_groups: None,
            subtitle_encoding: None,
            stl: None,
            stl_input: None,
            marker_session: None,
            retain_saved_markers: false,
        }
    }
    #[test]
    fn archived_sw3_project_upgrades_on_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legacy.vsfproject");
        let mut saved = fixture(dir.path());
        saved.options.quality = serde_json::from_str(include_str!(
            "../../tests/fixtures/subtitles/sw3-uk-vo-v0.1.0.vsfpreset"
        ))
        .unwrap();
        saved.options.timing.cue_gap_ms = 160;
        saved.options.timing.scene_before_ms = 120;
        saved.options.timing.scene_after_ms = 120;
        let bytes = serde_json::to_vec(&saved).unwrap();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(
            read(&path).unwrap().options.quality.unwrap().id,
            "sw3-uk-en-subset"
        );
        assert_eq!(fs::read(path).unwrap(), bytes);
    }

    #[test]
    fn saving_and_removing_layout_preserve_compatible_project_versions() {
        for has_media in [true, false] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("compatible.vsfproject");
            let mut project = fixture(dir.path());
            if !has_media {
                fs::write(
                    dir.path().join("captions.srt"),
                    b"1\n00:00:01,000 --> 00:00:02,000\nText\n",
                )
                .unwrap();
                project.media_path = None;
                project.media_identity = None;
                project.position_seconds = 0.;
                project.subtitle_path = Some("captions.srt".into());
            }
            let compatible = if has_media { 1 } else { 2 };
            for (layout, expected) in [
                (None, compatible),
                (Some(Default::default()), 3),
                (None, compatible),
            ] {
                project.options.layout = layout;
                project.version = project.version_for_save();
                write(&path, &project).unwrap();
                let saved = read(&path).unwrap();
                assert_eq!(saved.version, expected);
                assert_eq!(saved.options.layout.is_some(), expected == 3);
                // Ordinary view-only publication after reopening must not upgrade.
                project = saved;
                project.position_seconds += if has_media { 1. } else { 0. };
                project.version = project.version_for_save();
                write(&path, &project).unwrap();
                assert_eq!(read(&path).unwrap().version, expected);
            }
        }
    }

    #[test]
    fn layout_requires_v3_and_old_projects_are_not_rewritten() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("layout.vsfproject");
        let mut project = fixture(dir.path());
        write(&path, &project).unwrap();
        let before = fs::read(&path).unwrap();
        assert!(read(&path).unwrap().options.layout.is_none());
        assert_eq!(fs::read(&path).unwrap(), before);
        project.options.layout = Some(Default::default());
        assert!(project.validate().unwrap_err().contains("version 3"));
        project.version = 3;
        write(&path, &project).unwrap();
        assert_eq!(read(&path).unwrap().options.layout, project.options.layout);
        project.options.layout.as_mut().unwrap().custom =
            Some(crate::preferences::layout::arrangement::Arrangement {
                version: 2,
                rows: vec![],
            });
        assert!(write(&path, &project).is_err());
        assert!(
            read(&path)
                .unwrap()
                .options
                .layout
                .unwrap()
                .custom
                .is_none()
        );
    }
    #[test]
    fn project_retains_ass_ssa_webvtt_identity_and_rejects_conflicts() {
        for (extension, source) in [
            (
                "ass",
                include_str!("../../tests/fixtures/subtitles/styles.ass"),
            ),
            (
                "ssa",
                include_str!("../../tests/fixtures/subtitles/styles.ssa"),
            ),
            (
                "vtt",
                include_str!("../../tests/fixtures/subtitles/styles.vtt"),
            ),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let mut project = fixture(dir.path());
            let filename = format!("captions.{extension}");
            fs::write(dir.path().join(&filename), source).unwrap();
            project.subtitle_path = Some(filename);
            let path = dir.path().join("styles.vsfproject");
            // Old projects omit identity and still resolve by the actual file.
            write(&path, &project).unwrap();
            let mut loaded = read(&path).unwrap();
            assert_eq!(loaded.subtitle_format.as_deref(), Some(extension));
            write(&path, &loaded).unwrap();
            let before = fs::read(&path).unwrap();
            assert_eq!(
                read(&path).unwrap().subtitle_format.as_deref(),
                Some(extension)
            );
            loaded.subtitle_format = Some("srt".into());
            assert!(write(&path, &loaded).is_err());
            assert_eq!(fs::read(&path).unwrap(), before);
            // A file replaced by a different format must not silently reinterpret it.
            fs::write(
                dir.path().join(format!("captions.{extension}")),
                "1\n00:00:01,000 --> 00:00:02,000\nSRT\n",
            )
            .unwrap();
            assert!(read(&path).is_err());
        }
    }
    #[test]
    fn opening_saved_scene_versions_preserves_the_project_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("scene.vsfproject");
        let mut project = fixture(dir.path());
        for version in 1..=10 {
            project.scenes = Some(
                serde_json::from_value(serde_json::json!({
                    "version": version, "mode": "visual", "cuts": [1.],
                    "identity": project.media_identity,
                }))
                .unwrap(),
            );
            write(&path, &project).unwrap();
            let bytes = fs::read(&path).unwrap();
            let loaded = serde_json::to_value(read(&path).unwrap().scenes).unwrap();
            assert_eq!(loaded["version"], version);
            assert_eq!(loaded["cuts"], serde_json::json!([1.]));
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
    }

    #[test]
    fn project_roundtrip_resolves_relative_paths_and_preserves_options() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = fixture(dir.path());
        fs::write(
            dir.path().join("captions.srt"),
            "1\n00:00:01,000 --> 00:00:02,000\nHello\n",
        )
        .unwrap();
        project.subtitle_path = Some("captions.srt".into());
        project.scenes = Some(serde_json::from_value(serde_json::json!({"version":1,"mode":"visual","cuts":[1.0,2.0],"identity":project.media_identity})).unwrap());
        let path = dir.path().join("test.vsfproject");
        write(&path, &project).unwrap();
        let loaded = read(&path).unwrap();
        assert!(Path::new(loaded.media_path.as_ref().unwrap()).is_absolute());
        assert!(Path::new(loaded.subtitle_path.as_ref().unwrap()).is_absolute());
        assert_eq!(loaded.position_seconds, 12.5);
        assert!(!loaded.options.follow_playback && !loaded.options.show_scenes);
        assert!(loaded.scenes.is_some());
        assert_eq!(
            serde_json::to_value(loaded.scenes).unwrap(),
            serde_json::to_value(project.scenes).unwrap()
        );
    }
    #[test]
    fn changed_media_missing_subtitle_unknown_version_and_bad_times_fail() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = fixture(dir.path());
        let path = dir.path().join("test.vsfproject");
        let write = |p: &Project| fs::write(&path, serde_json::to_vec(p).unwrap()).unwrap();
        project.version = u32::MAX;
        write(&project);
        assert!(read(&path).err().unwrap().contains("version"));
        project.version = 1;
        project.subtitle_path = Some("missing.srt".into());
        write(&project);
        assert!(read(&path).err().unwrap().contains("subtitles"));
        project.subtitle_path = None;
        project.position_seconds = -1.;
        write(&project);
        assert!(read(&path).is_err());
        project.position_seconds = 0.;
        write(&project);
        fs::write(dir.path().join("clip.mkv"), b"different media content!").unwrap();
        assert!(read(&path).err().unwrap().contains("media has changed"));
    }
    #[test]
    fn relink_requires_confirmation_and_strict_identity_for_saved_cuts() {
        let dir = tempfile::tempdir().unwrap();
        let saved = fixture(dir.path());
        let path = dir.path().join("copy.mkv");
        fs::copy(dir.path().join("clip.mkv"), &path).unwrap();
        let mut project = saved.clone();
        project.media_identity.as_mut().unwrap().modified = "old".into();
        project.scenes = Some(serde_json::from_value(serde_json::json!({"version":1,"mode":"visual","cuts":[1.0],"identity":project.media_identity})).unwrap());
        let selected = path.to_string_lossy().into_owned();
        let issue = resolve_media(
            &mut project,
            dir.path(),
            Some(&MediaChoice::Inspect {
                path: selected.clone(),
            }),
        )
        .unwrap();
        assert_eq!(issue.reason, FileIssueReason::SampleMatch);
        let choice = MediaChoice::Confirm {
            path: selected,
            identity: issue.identity.unwrap(),
        };
        fs::write(&path, b"different").unwrap();
        let changed = resolve_media(&mut project, dir.path(), Some(&choice)).unwrap();
        assert_eq!(changed.reason, FileIssueReason::DifferentMedia);
        let confirmed = MediaChoice::Confirm {
            path: changed.path,
            identity: changed.identity.unwrap(),
        };
        assert!(resolve_media(&mut project, dir.path(), Some(&confirmed)).is_none());
        assert!(project.scenes.is_none());
        fs::remove_file(path).unwrap();
        assert!(
            resolve_media(&mut project, dir.path(), None)
                .unwrap()
                .identity
                .is_none()
        );
        assert!(resolve_media(&mut project, dir.path(), Some(&MediaChoice::Skip)).is_none());
        assert!(project.media_path.is_none());
        assert_eq!(project.subtitle_path, saved.subtitle_path);
    }
    #[test]
    fn rejected_save_preserves_project_and_never_overwrites_inputs() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = fixture(dir.path());
        let path = dir.path().join("test.vsfproject");
        write(&path, &project).unwrap();
        let previous = fs::read(&path).unwrap();
        project.position_seconds = -1.;
        assert!(write(&path, &project).is_err());
        assert_eq!(fs::read(&path).unwrap(), previous);
        project.position_seconds = 1.;
        let media = dir.path().join("clip.mkv");
        let original = fs::read(&media).unwrap();
        assert!(write(&media, &project).is_err());
        assert_eq!(fs::read(media).unwrap(), original);
    }
    #[test]
    fn old_projects_default_to_optional_magnets_and_settings_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = fixture(dir.path());
        let mut json = serde_json::to_value(&project).unwrap();
        json["options"].as_object_mut().unwrap().remove("timing");
        let old: Project = serde_json::from_value(json).unwrap();
        assert_eq!(
            old.options.timing,
            crate::timing_preset::Settings::default()
        );
        project.options.timing.enabled = true;
        project.options.timing.cue_gap_ms = 200;
        let path = dir.path().join("settings.vsfproject");
        write(&path, &project).unwrap();
        assert_eq!(read(&path).unwrap().options.timing, project.options.timing);
        project.options.timing.snap_distance_px = 0;
        assert!(write(&path, &project).is_err());
        assert_eq!(read(&path).unwrap().options.timing.snap_distance_px, 8);
    }
    #[test]
    fn malformed_cut_lists_cannot_be_restored() {
        let dir = tempfile::tempdir().unwrap();
        let project = fixture(dir.path());
        for cuts in [vec![2., 1.], vec![-1.], vec![1., 1.]] {
            let saved: crate::scenes::Saved = serde_json::from_value(serde_json::json!({"version":1,"mode":"keyframes","cuts":cuts,"identity":project.media_identity})).unwrap();
            assert!(saved.validate().is_err());
        }
    }
}

#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    // This older on-disk form omits timing settings; the opened IPC output must
    // include their defaults, with project fields flattened beside the token.
    let project: Project = serde_json::from_value(serde_json::json!({
        "version": 1,
        "mediaPath": "target.mkv",
        "subtitlePath": null,
        "mediaIdentity": {"size": 123, "modified": "1.0", "sampleHash": "sample"},
        "positionSeconds": 12.5,
        "options": {"waveformStart": 0., "waveformSpan": 20.,
            "followPlayback": true, "followSubtitle": false, "showScenes": true},
        "scenes": null,
    }))
    .unwrap();
    project.validate().unwrap();
    store::ipc_sample(project, None)
}

#[cfg(test)]
pub(crate) fn translation_ipc_samples() -> Vec<(&'static str, &'static str, serde_json::Value)> {
    let mut value = ipc_sample();
    value.as_object_mut().unwrap().remove("token");
    value["version"] = 11.into();
    value["mediaPath"] = serde_json::Value::Null;
    value["mediaIdentity"] = serde_json::Value::Null;
    value["subtitlePath"] = "target.srt".into();
    value["positionSeconds"] = 0.into();
    value["translation"] = serde_json::json!({
        "memory": {"path": "series.vsftm", "memoryId": "e".repeat(32)},
        "languages": {"source": "en-US", "target": "fr-CA"},
        "reference": {"path": "reference.srt", "format": "srt", "sha256": "a".repeat(64), "offsetMs": -1500},
        "copiedFrom": {"path": "reference.srt", "selected": "reference.srt"}
    });
    let project: Project = serde_json::from_value(value).unwrap();
    project.validate().unwrap();
    vec![
        (
            "translationProject",
            "OpenedProject",
            store::ipc_sample(project.clone(), None),
        ),
        (
            "changedReferenceProject",
            "OpenedProject",
            store::ipc_sample(
                project,
                Some(ReferenceIssue {
                    path: "reference.srt".into(),
                    reason: FileIssueReason::ReferenceChanged,
                    message: "Reference content changed".into(),
                    can_reload: true,
                }),
            ),
        ),
    ]
}

#[test]
fn ipc_project_defaults_flattening_and_numeric_bounds_match_json() {
    let opened = ipc_sample();
    assert!(opened.get("project").is_none());
    assert_eq!(opened["token"], crate::ipc_number::MAX_SAFE_INTEGER);
    assert_eq!(
        opened["options"]["timing"],
        serde_json::to_value(crate::timing_preset::Settings::default()).unwrap()
    );
    let mut project = opened.clone();
    project.as_object_mut().unwrap().remove("token");
    project["mediaIdentity"]["size"] = (crate::ipc_number::MAX_SAFE_INTEGER + 1).into();
    assert!(serde_json::from_value::<Project>(project).is_err());
    let mut identity: MediaIdentity =
        serde_json::from_value(opened["mediaIdentity"].clone()).unwrap();
    identity.size = crate::ipc_number::MAX_SAFE_INTEGER + 1;
    assert!(serde_json::to_value(identity).is_err());
}
