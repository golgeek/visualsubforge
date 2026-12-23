//! Save Project and first creation share typed publication failures.
use serde::Serialize;

pub(crate) type SaveResult<T> = Result<T, ProjectSaveFailure>;

#[derive(Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ProjectSaveFailure {
    Extension,
    ChangedOnDisk,
    Busy,
    AttachmentChanged,
    RestoreMarkers,
    ProtectedSource,
    TranslationTarget,
    Resynced,
    SubtitleChanged,
    GroupConflict,
    SaveGroupsFirst,
    TooLarge,
    Destination { detail: String },
    Subtitle { detail: String },
    Reference { detail: String },
    Review { detail: String },
    Write { detail: String },
    Detail { detail: String },
}

impl From<&str> for ProjectSaveFailure {
    fn from(detail: &str) -> Self {
        Self::from(detail.to_owned())
    }
}

impl From<String> for ProjectSaveFailure {
    fn from(detail: String) -> Self {
        Self::Detail { detail }
    }
}

impl std::fmt::Display for ProjectSaveFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Extension => "Project filename must end in .vsfproject",
            Self::ChangedOnDisk => "Project changed on disk. Reopen it or use Save Project As to preserve both versions",
            Self::Busy => "File is being saved by another instance; retry when it finishes",
            Self::AttachmentChanged => "Project attachment changed; retry from the current workspace",
            Self::RestoreMarkers => "Restore the saved scene changes by reopening the project with its video before saving",
            Self::ProtectedSource => "Project destination must differ from media and subtitle files",
            Self::TranslationTarget => "Save the translation target before saving its project",
            Self::Resynced => "Save resynchronized subtitles to a new file before saving the project",
            Self::GroupConflict => "Review changed subtitles before replacing saved timing groups.",
            Self::SaveGroupsFirst => "Save the subtitles before saving timing groups.",
            Self::SubtitleChanged => "Subtitle path changed before project save; retry with the current document",
            Self::TooLarge => "Project exceeds 128 MiB limit",
            Self::Destination { detail } | Self::Subtitle { detail } | Self::Reference { detail } | Self::Review { detail } | Self::Write { detail } | Self::Detail { detail } => detail,
        })
    }
}
