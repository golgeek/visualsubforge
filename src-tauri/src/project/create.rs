use super::*;
use crate::ipc_number::SafeU64;
use vsf_application::create_project::{Outcome, Targets};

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
    Publication(Outcome<Attachment>),
    Decision(CreateDecision),
}

#[derive(serde::Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CreateDecision {
    MarkerMediaChanged { identity: MediaIdentity },
}

fn create(app: &tauri::AppHandle, request: CreateRequest) -> Result<CreateResponse> {
    let targets = Targets::new(
        &request.folder,
        &request.project_name,
        request.companion_name.as_deref(),
    )?;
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
            projects
                .require_unattached()
                .map_err(|error| error.to_string())?;
            app.state::<crate::document::Documents>()
                .create_project(
                    (request.generation.get(), request.revision.get()),
                    original.as_deref(),
                    &targets,
                    |context, format, translation, review| {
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
            .unwrap_or_else(|error| CreateResponse::Publication(Outcome::NothingWritten { error }))
    })
    .await
    .map_err(|e| format!("Project worker failed: {e}"))
}
