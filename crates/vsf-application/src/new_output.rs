//! Paths for explicit new-file publication. Existing entries, including dangling
//! symlinks, are refused; atomic no-clobber publication still arbitrates races.
use std::{
    fmt, fs,
    path::{Path, PathBuf},
};

#[derive(Debug)]
pub enum Error {
    InvalidInput(String),
    Io(String),
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(message) | Self::Io(message) => f.write_str(message),
        }
    }
}
impl std::error::Error for Error {}

pub(crate) fn location(path: &Path) -> Result<PathBuf, Error> {
    let absolute = std::path::absolute(path).map_err(|e| Error::Io(e.to_string()))?;
    let name = absolute
        .file_name()
        .ok_or_else(|| Error::InvalidInput("Output needs a file name".into()))?;
    let parent = absolute
        .parent()
        .ok_or_else(|| Error::InvalidInput("Output needs a parent directory".into()))?
        .canonicalize()
        .map_err(|e| Error::Io(format!("Cannot resolve output directory: {e}")))?;
    if !parent.is_dir() {
        return Err(Error::InvalidInput(
            "Output parent is not a directory".into(),
        ));
    }
    Ok(parent.join(name))
}
pub fn resolve(path: &Path) -> Result<PathBuf, Error> {
    let path = location(path)?;
    require_absent(&path)?;
    Ok(path)
}
pub fn require_absent(path: &Path) -> Result<(), Error> {
    if exists(path)? {
        return Err(Error::InvalidInput(format!(
            "Output already exists: {}",
            path.display()
        )));
    }
    Ok(())
}
/// Inspect the directory entry itself, including a dangling symlink.
pub(crate) fn exists(path: &Path) -> Result<bool, Error> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(Error::Io(format!(
            "Cannot inspect output {}: {error}",
            path.display()
        ))),
        Ok(_) => Ok(true),
    }
}
/// Compare resolved output names conservatively across filesystem case and
/// Unicode normalization policies, including when neither file exists yet.
pub fn equivalent_name(left: &Path, right: &Path) -> bool {
    left == right
        || caseless::canonical_caseless_match_str(&left.to_string_lossy(), &right.to_string_lossy())
}
/// Protect provenance even when the original file was deleted after opening.
/// Existing file/symlink/hardlink aliases are already rejected by resolve.
pub fn protect_source(output: &Path, source: &Path) -> Result<(), Error> {
    let mut name = std::path::absolute(source).map_err(|e| Error::Io(e.to_string()))?;
    // A protected link may now point at a missing name. Canonicalizing the
    // leaf would fail, so resolve only its parent and follow relative link
    // targets from that directory. Bound the walk even for cyclic links.
    let mut seen = std::collections::HashSet::new();
    for _ in 0..=40 {
        let resolved = location(&name).unwrap_or_else(|_| name.clone());
        if equivalent_name(output, &name) || equivalent_name(output, &resolved) {
            return Err(Error::InvalidInput(
                "Choose a different file to preserve the original subtitles".into(),
            ));
        }
        let Ok(target) = fs::read_link(&name) else {
            return Ok(());
        };
        // A cycle has no further destination. Every entry in it was
        // checked above, so unrelated subtitle saves can still proceed.
        if !seen.insert(resolved) {
            return Ok(());
        }
        name.pop();
        name.push(target);
    }
    Err(Error::InvalidInput(
        "Too many links in a protected path".into(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deleted_source_provenance_survives_path_aliases() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("Original-é.ass");
        fs::write(&source, "original").unwrap();
        assert!(resolve(&source).is_err());
        fs::remove_file(&source).unwrap();
        let output = resolve(&root.path().join("original-e\u{301}.ASS")).unwrap();
        assert!(protect_source(&output, &source).is_err());
        assert!(
            protect_source(
                &resolve(&root.path().join("converted.ass")).unwrap(),
                &source
            )
            .is_ok()
        );
        #[cfg(unix)]
        {
            let alias = root.path().join("alias");
            std::os::unix::fs::symlink(root.path(), &alias).unwrap();
            assert!(
                protect_source(&resolve(&alias.join("Original-é.ass")).unwrap(), &source).is_err()
            );
            let dangling = root.path().join("dangling.ass");
            std::os::unix::fs::symlink(&source, &dangling).unwrap();
            assert!(resolve(&dangling).is_err());
        }
    }
}

#[cfg(all(test, unix))]
#[test]
fn protects_missing_link_targets_through_relative_and_absolute_aliases() {
    use std::os::unix::fs::symlink;
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().join("links");
    fs::create_dir(&dir).unwrap();
    let selected = root.path().join("memory.vsftm");
    symlink(dir.join("next"), &selected).unwrap();
    symlink("../Épisode.srt", dir.join("next")).unwrap();
    let target = resolve(&root.path().join("épisode.srt")).unwrap();
    assert!(protect_source(&target, &selected).is_err());
    let unrelated = resolve(&root.path().join("new.srt")).unwrap();
    protect_source(&unrelated, &selected).unwrap();
}
