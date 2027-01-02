use super::*;
use crate::project::{self, Options, Project};
use std::path::Path;
use vsf_application::{create_project, legacy_project as engine, new_output};

pub(super) struct Prepared {
    pub report: ImportReport,
    inspection: engine::Inspection,
    project: Option<Project>,
}
pub(super) struct ExportError {
    pub stale: bool,
    pub failure: Failure,
}
impl From<String> for ExportError {
    fn from(detail: String) -> Self {
        Failure::PublicationFailed { detail }.into()
    }
}
impl From<Failure> for ExportError {
    fn from(failure: Failure) -> Self {
        Self {
            stale: false,
            failure,
        }
    }
}
impl From<InputFailure> for ExportError {
    fn from(reason: InputFailure) -> Self {
        Failure::from(reason).into()
    }
}
impl From<create_project::TargetError> for ExportError {
    fn from(reason: create_project::TargetError) -> Self {
        Failure::Target { reason }.into()
    }
}
impl ExportError {
    fn stale(failure: impl Into<Failure>) -> Self {
        Self {
            stale: true,
            failure: failure.into(),
        }
    }
}

pub(super) fn inspect(
    request: ImportRequest,
    policy: crate::quality_profile::Policy,
    mut checkpoint: impl FnMut() -> std::result::Result<(), InputFailure>,
) -> std::result::Result<Prepared, Failure> {
    let mut inspection = engine::inspect(
        Path::new(&request.path),
        &engine::Overrides {
            media: request.media_path.map(PathBuf::from),
            subtitles: request.subtitle_path.map(PathBuf::from),
        },
        &mut checkpoint,
    )?;
    let identity = if let Some(path) = &inspection.media.resolved {
        match project::identify(path) {
            Ok(identity) => Some(identity),
            Err(error) => {
                inspection.media.issue =
                    Some(engine::ReferenceIssue::MediaIdentity { detail: error });
                None
            }
        }
    } else {
        None
    };
    checkpoint()?;
    let project = match (
        &inspection.media.resolved,
        &inspection.subtitles.resolved,
        identity,
    ) {
        (Some(media), Some(subtitles), Some(identity)) if inspection.ready() => Some(Project {
            stl: None,
            stl_input: None,
            version: 1,
            media_path: Some(media.to_string_lossy().into_owned()),
            subtitle_path: Some(subtitles.to_string_lossy().into_owned()),
            subtitle_format: inspection.subtitle_format.map(|f| f.extension().into()),
            media_identity: Some(identity),
            translation: None,
            review: None,
            position_seconds: f64::from(inspection.project.view.focused_ms.unwrap_or(0)) / 1000.,
            options: Options {
                release: None,
                layout: None,
                waveform_start: f64::from(inspection.project.view.start_ms) / 1000.,
                waveform_span: f64::from(inspection.project.view.span_ms) / 1000.,
                follow_playback: true,
                follow_subtitle: true,
                show_scenes: true,
                timing: policy.timing,
                quality: Some(policy.profile.clone()),
            },
            scenes: None,
            manual_markers: None,
            timing_groups: None,
            subtitle_encoding: None,
            marker_session: None,
            retain_saved_markers: false,
        }),
        _ => None,
    };
    if let Some(project) = &project {
        project
            .validate()
            .map_err(|detail| Failure::InspectionFailed { detail })?;
    }
    let report = ImportReport::from_inspection(&inspection, &policy.profile, project.is_some())
        .map_err(|detail| Failure::InspectionFailed { detail })?;
    Ok(Prepared {
        report,
        inspection,
        project,
    })
}

pub(super) fn publish(
    prepared: &Prepared,
    selected: &Path,
    state: &Mutex<JobState>,
    mut checkpoint: impl FnMut() -> std::result::Result<(), InputFailure>,
    hook: impl FnOnce() -> Result<()>,
) -> std::result::Result<(), ExportError> {
    checkpoint()?;
    if !vsf_application::create_project::has_project_extension(selected) {
        return Err(create_project::TargetError::Extension.into());
    }
    let path = create_project::resolve_new(selected)?;
    let input = &prepared.inspection;
    let base = input
        .source_path
        .parent()
        .ok_or(InputFailure::NoDirectory)?;
    let protected = std::iter::once(input.source_selection.clone())
        .chain(std::iter::once(input.source_path.clone()))
        .chain(input.media.candidate.clone())
        .chain(input.media.resolved.clone())
        .chain(input.subtitles.candidate.clone())
        .chain(input.subtitles.resolved.clone())
        .chain(
            input
                .project
                .references
                .iter()
                .filter_map(|r| engine::local_path(base, &r.value).ok()),
        );
    for original in protected {
        new_output::protect_source(&path, &original).map_err(|_| Failure::ProtectInputs)?;
    }
    let mut project = prepared.project.clone().ok_or(Failure::MissingReferences)?;
    let parent = path.parent().ok_or(create_project::TargetError::Folder)?;
    project.media_path = project
        .media_path
        .map(|p| project::portable(parent, Path::new(&p)));
    project.subtitle_path = project
        .subtitle_path
        .map(|s| project::portable(parent, Path::new(&s)));
    let bytes = project::serialize(&path, &project)?;
    checkpoint()?;
    let _lease = vsf_application::save_lease::acquire(&path)?;
    new_output::require_absent(&path).map_err(|e| match e {
        new_output::Error::InvalidInput(_) => create_project::TargetError::Exists {
            path: selected.to_string_lossy().into_owned(),
        },
        other => other.into(),
    })?;
    // The atomic writer accepts string errors. Retain the actual stop reason
    // separately so an interrupted write is never reported as a disk error.
    let mut stopped = None;
    let pending = vsf_application::atomic_file::prepare_with_checkpoint(&path, &bytes, || {
        checkpoint().map_err(|reason| {
            stopped = Some(reason);
            "Import interrupted".to_owned()
        })
    })
    .map_err(|detail| match stopped {
        Some(reason) => ExportError::from(reason),
        None => ExportError::from(detail),
    })?;
    hook()?;
    engine::verify_text_inputs(input, &mut checkpoint).map_err(ExportError::stale)?;
    let media = input
        .media
        .resolved
        .as_ref()
        .ok_or_else(|| ExportError::stale(Failure::MissingReferences))?;
    if input
        .media
        .candidate
        .as_ref()
        .ok_or_else(|| ExportError::stale(Failure::MissingReferences))?
        .canonicalize()
        .map_err(|e| {
            ExportError::stale(Failure::MediaUnavailable {
                detail: e.to_string(),
            })
        })?
        != *media
        || Some(
            project::identify(media)
                .map_err(|detail| ExportError::stale(Failure::MediaUnavailable { detail }))?,
        ) != project.media_identity
    {
        return Err(ExportError::stale(Failure::MediaChanged));
    }
    // This single-file publication is serialized with cancellation. No document,
    // native-media or project-attachment mutex is held during IO or this commit.
    let mut state = state
        .lock()
        .map_err(|_| "Project import result unavailable".to_owned())?;
    checkpoint()?;
    if state.phase != ImportPhase::Publishing {
        return Err("Project import is no longer current".to_owned().into());
    }
    pending.commit_new()?;
    state.phase = ImportPhase::Published;
    state.output = Some(path.to_string_lossy().into_owned());
    state.error = None;
    Ok(())
}
