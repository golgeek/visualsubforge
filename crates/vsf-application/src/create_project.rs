//! First project creation uses two new output names and reports each publication.
use crate::new_output;
use std::path::{Component, Path, PathBuf};

pub struct Targets {
    pub project: PathBuf,
    pub companion: Option<PathBuf>,
}

#[derive(Clone, Debug, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome<T, E> {
    Created { attachment: T },
    SubtitleSavedProjectFailed { subtitle_path: String, error: E },
    NothingWritten { error: E },
}

pub fn has_project_extension(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("vsfproject"))
        || path
            .file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case(".vsfproject"))
}

#[derive(Clone, Debug, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TargetError {
    Folder,
    Filename,
    Extension,
    Collision,
    Exists { path: String },
    Destination { detail: String },
}

impl From<new_output::Error> for TargetError {
    fn from(error: new_output::Error) -> Self {
        Self::Destination {
            detail: error.to_string(),
        }
    }
}

/// Both creation and legacy import refuse every existing directory entry,
/// including a dangling symlink. Publication still enforces no replacement.
pub fn resolve_new(selected: &Path) -> Result<PathBuf, TargetError> {
    let path = new_output::location(selected)?;
    if new_output::exists(&path)? {
        return Err(TargetError::Exists {
            path: selected.to_string_lossy().into_owned(),
        });
    }
    Ok(path)
}

impl Targets {
    pub fn new(
        folder: &Path,
        project_name: &str,
        companion_name: Option<&str>,
    ) -> Result<Self, TargetError> {
        if !folder.is_absolute() || !folder.is_dir() {
            return Err(TargetError::Folder);
        }
        let output = |name: &str| {
            if name.trim().is_empty()
                || name.contains(['/', '\\'])
                || !matches!(
                    Path::new(name).components().collect::<Vec<_>>().as_slice(),
                    [Component::Normal(_)]
                )
            {
                return Err(TargetError::Filename);
            }
            resolve_new(&folder.join(name))
        };
        if !has_project_extension(Path::new(project_name)) {
            return Err(TargetError::Extension);
        }
        let project = output(project_name)?;
        let companion = companion_name.map(output).transpose()?;
        if companion
            .as_ref()
            .is_some_and(|p| new_output::equivalent_name(p, &project))
        {
            return Err(TargetError::Collision);
        }
        Ok(Self { project, companion })
    }

    /// A saved reference returns None; a subtitle published in this operation
    /// returns its path, including when an ordinary dirty subtitle was saved.
    pub fn publish<S, T, E>(
        &self,
        state: &mut S,
        subtitle: impl FnOnce(&mut S) -> Result<Option<PathBuf>, E>,
        project: impl FnOnce(&mut S) -> Result<T, E>,
    ) -> Outcome<T, E> {
        match subtitle(state) {
            Err(error) => Outcome::NothingWritten { error },
            Ok(written) => match project(state) {
                Ok(attachment) => Outcome::Created { attachment },
                Err(error) => match written {
                    Some(path) => Outcome::SubtitleSavedProjectFailed {
                        subtitle_path: path.to_string_lossy().into_owned(),
                        error,
                    },
                    None => Outcome::NothingWritten { error },
                },
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file;
    use std::fs;
    #[test]
    fn project_creation_accepts_the_existing_extension_spelling() {
        let dir = tempfile::tempdir().unwrap();
        let targets = Targets::new(dir.path(), "Episode.VSFPROJECT", None).unwrap();
        assert_eq!(targets.project.file_name().unwrap(), "Episode.VSFPROJECT");
    }

    #[test]
    fn invalid_targets_have_distinct_reasons_before_publication() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path();
        assert!(matches!(
            Targets::new(&folder.join("missing"), "a.vsfproject", None),
            Err(TargetError::Folder)
        ));
        assert!(matches!(
            Targets::new(folder, "a.txt", None),
            Err(TargetError::Extension)
        ));
        assert!(matches!(
            Targets::new(folder, "../a.vsfproject", None),
            Err(TargetError::Filename)
        ));
        assert!(matches!(
            Targets::new(folder, "a.vsfproject", Some("A.VSFPROJECT")),
            Err(TargetError::Collision)
        ));
        assert_eq!(fs::read_dir(folder).unwrap().count(), 0);
    }

    #[test]
    fn collisions_are_refused_before_either_write_and_partial_retries_only_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path();
        for name in ["sample.fr.srt", "sample.vsfproject"] {
            let path = folder.join(name);
            fs::write(&path, b"existing").unwrap();
            assert!(matches!(
                Targets::new(folder, "sample.vsfproject", Some("sample.fr.srt")),
                Err(TargetError::Exists { path }) if Path::new(&path).ends_with(name)
            ));
            assert_eq!(fs::read(&path).unwrap(), b"existing");
            assert_eq!(fs::read_dir(folder).unwrap().count(), 1);
            fs::remove_file(path).unwrap();
        }
        let targets = Targets::new(folder, "sample.vsfproject", Some("sample.fr.srt")).unwrap();
        let path = targets.companion.as_ref().unwrap();
        let result = targets.publish(
            &mut (),
            |_| {
                atomic_file::prepare(path, b"speaker")?.commit_new()?;
                Ok(Some(path.clone()))
            },
            |_| {
                fs::write(&targets.project, b"competing writer").unwrap();
                atomic_file::prepare(&targets.project, b"project")?.commit_new()
            },
        );
        assert!(
            matches!(result, Outcome::SubtitleSavedProjectFailed { subtitle_path, .. } if Path::new(&subtitle_path) == path)
        );
        assert_eq!(fs::read(&targets.project).unwrap(), b"competing writer");
        let retry = Targets::new(folder, "other.vsfproject", None).unwrap();
        assert!(matches!(
            retry.publish(
                &mut (),
                |_| Ok(None),
                |_| atomic_file::prepare(&retry.project, b"project")?.commit_new()
            ),
            Outcome::Created { .. }
        ));
        assert_eq!(fs::read(path).unwrap(), b"speaker");
    }
}
