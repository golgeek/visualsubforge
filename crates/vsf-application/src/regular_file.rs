//! Regular-file admission for blocking desktop and CLI readers.
use std::{
    fs::{self, File, Metadata},
    io,
    path::Path,
};

#[derive(Debug)]
pub enum OpenError {
    NotRegular,
    /// Path lookup or open failed before a handle was available.
    Open(io::Error),
    Metadata(io::Error),
}

/// Follow symlinks and reject non-regular inputs before a blocking open.
/// A hostile type swap between metadata and open is outside this guarantee.
/// Callers get the opened handle's metadata and own their size or identity checks.
pub fn open_regular_file(path: &Path) -> Result<(File, Metadata), OpenError> {
    if !fs::metadata(path).map_err(OpenError::Open)?.is_file() {
        return Err(OpenError::NotRegular);
    }
    let file = File::open(path).map_err(OpenError::Open)?;
    let metadata = file.metadata().map_err(OpenError::Metadata)?;
    if !metadata.is_file() {
        return Err(OpenError::NotRegular);
    }
    Ok((file, metadata))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn reads_regular_file_and_returns_its_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("source");
        fs::write(&path, b"sample").unwrap();
        let (mut file, metadata) = open_regular_file(&path).unwrap();
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        assert_eq!(bytes, b"sample");
        assert_eq!(metadata.len(), 6);
    }

    #[test]
    fn directory_is_refused_as_non_regular() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(
            open_regular_file(dir.path()),
            Err(OpenError::NotRegular)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn subtitle_reader_follows_symlink_to_regular_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target.srt");
        let link = dir.path().join("linked.srt");
        fs::write(&target, b"subtitle bytes").unwrap();
        std::os::unix::fs::symlink(target, &link).unwrap();
        assert_eq!(
            crate::subtitle_file::read(&link).unwrap(),
            b"subtitle bytes"
        );
    }
}
