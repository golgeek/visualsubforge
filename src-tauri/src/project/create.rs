use super::*;
use crate::ipc_number::SafeU64;
use vsf_application::create_project::{Outcome, TargetError, Targets};

#[derive(Debug, serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CreateFailure {
    Target {
        reason: TargetError,
    },
    DocumentChanged,
    Document {
        reason: crate::document::CommandError,
    },
    Project {
        reason: ProjectSaveFailure,
    },
    Detail {
        detail: String,
    },
}

impl CreateResponse {
    fn refused(error: CreateFailure) -> Self {
        Self::Publication(Outcome::NothingWritten { error })
    }
}

#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CreateRequest {
    folder: PathBuf,
    project_name: String,
    companion_name: Option<String>,
    generation: SafeU64,
    revision: SafeU64,
    workspace: WorkspaceInput,
}

#[derive(serde::Serialize, specta::Type)]
#[serde(untagged)]
pub enum CreateResponse {
    Publication(Outcome<Attachment, CreateFailure>),
    Decision(CreateDecision),
}

#[derive(serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CreateDecision {
    MarkerMediaChanged { identity: MediaIdentity },
}

fn create(app: &tauri::AppHandle, request: CreateRequest) -> Result<CreateResponse> {
    let targets = match Targets::new(
        &request.folder,
        &request.project_name,
        request.companion_name.as_deref(),
    ) {
        Ok(targets) => targets,
        Err(reason) => return Ok(CreateResponse::refused(CreateFailure::Target { reason })),
    };
    let original = request
        .workspace
        .subtitle_path
        .as_deref()
        .map(PathBuf::from);
    let subtitle = targets.companion.as_deref().or(original.as_deref());
    with_workspace(
        app,
        request.workspace,
        &targets.project,
        subtitle,
        |identity| {
            Ok(CreateResponse::Decision(
                CreateDecision::MarkerMediaChanged { identity },
            ))
        },
        |outcome| {
            matches!(
                outcome,
                CreateResponse::Publication(Outcome::Created { .. })
            )
        },
        |project| {
            let projects = app.state::<Projects>();
            if let Err(reason) = projects.require_unattached() {
                return Ok(CreateResponse::refused(CreateFailure::Project { reason }));
            }
            Ok(app
                .state::<crate::document::Documents>()
                .create_project(
                    (request.generation.get(), request.revision.get()),
                    original.as_deref(),
                    &targets,
                    |context, format, translation, review, timing_groups| {
                        let mut project = project;
                        let (groups, encoding, studio) = timing_groups;
                        project.timing_groups = groups;
                        project.subtitle_encoding = encoding;
                        project.stl = studio.capture(project.stl_input.take())?;
                        let project = project.with_document(
                            &targets.project,
                            context,
                            format,
                            translation,
                            review,
                        )?;
                        projects.publish(&targets.project, None, &project, true)
                    },
                )
                .map(CreateResponse::Publication)
                .unwrap_or_else(CreateResponse::refused))
        },
    )
}

#[tauri::command]
#[specta::specta]
pub async fn create_project(
    app: tauri::AppHandle,
    request: CreateRequest,
) -> Result<CreateResponse> {
    tauri::async_runtime::spawn_blocking(move || {
        create(&app, request)
            .unwrap_or_else(|detail| CreateResponse::refused(CreateFailure::Detail { detail }))
    })
    .await
    .map_err(|e| format!("Project worker failed: {e}"))
}
