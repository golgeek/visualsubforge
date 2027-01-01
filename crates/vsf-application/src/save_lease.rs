//! Coordinates project, subtitle and translation memory writers across atomic file replacement.
//! Callers resolve the destination's canonical parent/existing symlink first and
//! hold the returned lease through comparison, replacement and state publication.
//! Advisory locking excludes cooperating VSF instances, not external editors.
use crate::file_lease::FileLease;
use caseless::Caseless;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};
use unicode_normalization::UnicodeNormalization;

pub struct SaveLease {
    _primary: FileLease,
    _compatibility: Option<FileLease>,
}

pub fn acquire(path: &Path) -> Result<SaveLease, String> {
    acquire_with_wait(path, Duration::ZERO)
}

/// Wait only for contention on independently opened handles, never for another IO error.
pub fn acquire_with_wait(path: &Path, wait: Duration) -> Result<SaveLease, String> {
    acquire_detailed(path, wait).map_err(AcquireError::message)
}

pub enum AcquireError {
    Busy,
    Other(String),
}

impl AcquireError {
    pub(crate) fn message(self) -> String {
        match self {
            Self::Busy => "File is being saved by another instance; retry when it finishes".into(),
            Self::Other(message) => message,
        }
    }
}

impl From<String> for AcquireError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

pub fn acquire_detailed(path: &Path, wait: Duration) -> Result<SaveLease, AcquireError> {
    acquire_checked(path, wait, |_| Ok(()))
}

/// Check each actual sidecar name before opening or creating it, including
/// the compatibility name used for long destinations.
pub(crate) fn acquire_checked(
    path: &Path,
    wait: Duration,
    check: impl Fn(&Path) -> std::io::Result<()>,
) -> Result<SaveLease, AcquireError> {
    let open_checked = |lock_path: &Path| {
        check(lock_path)?;
        open(lock_path)
    };
    match fs::metadata(path) {
        Ok(metadata) if !metadata.is_file() => {
            return Err(AcquireError::Other(
                "Save destination must be a regular file".into(),
            ));
        }
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("Cannot inspect save destination: {error}").into());
        }
        _ => {}
    }
    let name = path
        .file_name()
        .ok_or_else(|| "Save filename is missing".to_string())?;
    let folded: String = name
        .to_string_lossy()
        .nfd()
        .default_case_fold()
        .nfd()
        .collect();
    // Each original scalar contributes at least one folded scalar and takes at
    // most four UTF-8 bytes. All spellings of a short key fit with the ten-byte
    // legacy decoration on the supported 255-unit filesystems.
    let mut legacy_name = std::ffi::OsString::from(".");
    legacy_name.push(name);
    legacy_name.push(".vsf-lock");
    let open_legacy = || open_checked(&path.with_file_name(&legacy_name));
    let lock_error = |e| format!("Cannot lock file for saving: {e}");
    if folded.chars().count() <= (255 - 10) / 4 {
        let file = open_legacy().map_err(lock_error)?;
        return Ok(SaveLease {
            _primary: lock(file, path, wait)?,
            _compatibility: None,
        });
    }

    let started = Instant::now();
    let digest = Sha256::digest(folded.as_bytes());
    let file = open_checked(&path.with_file_name(format!(".vsf-long-{digest:x}.lock")))
        .map_err(lock_error)?;
    let primary = lock(file, path, wait)?;
    // Older instances use the decorated basename. Coordinate with them when
    // their lock can exist. Both lockfiles stay in place across replacements.
    let compatibility = match open_legacy() {
        Ok(file) => Some(lock(file, path, wait.saturating_sub(started.elapsed()))?),
        Err(error) if name_too_long(&error, &legacy_name) => None,
        Err(error) => return Err(lock_error(error).into()),
    };
    Ok(SaveLease {
        _primary: primary,
        _compatibility: compatibility,
    })
}

#[cfg(windows)]
fn name_too_long(error: &std::io::Error, name: &std::ffi::OsStr) -> bool {
    use std::os::windows::ffi::OsStrExt;
    // NTFS with verbatim paths reports ERROR_INVALID_NAME for a component
    // over 255 UTF-16 units. Preserve that error for other invalid names.
    error.raw_os_error() == Some(206)
        || (error.raw_os_error() == Some(123) && name.encode_wide().count() > 255)
}

#[cfg(not(windows))]
fn name_too_long(error: &std::io::Error, _: &std::ffi::OsStr) -> bool {
    error.kind() == std::io::ErrorKind::InvalidFilename // ENAMETOOLONG on Unix
}

fn open(path: &Path) -> std::io::Result<fs::File> {
    // A redirected sidecar could recreate an unrelated missing input.
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e),
        Ok(m) if m.is_file() => {}
        Ok(_) => return Err(std::io::Error::other("Expected a regular save lock")),
    }
    fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
}

fn lock(file: fs::File, path: &Path, wait: Duration) -> Result<FileLease, AcquireError> {
    match FileLease::try_lock_for(file, wait) {
        Ok(lease) => Ok(lease),
        Err(fs::TryLockError::WouldBlock) if wait.is_zero() => Err(AcquireError::Busy),
        Err(fs::TryLockError::WouldBlock) => Err(format!(
            "Timed out after {} ms waiting for the writer of {}; check the saved file and retry",
            wait.as_millis(),
            path.display()
        )
        .into()),
        Err(error) => Err(format!("Cannot lock file for saving: {error}").into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_destinations_hold_one_lease_across_aliases_and_replacement() {
        let dir = tempfile::tempdir().unwrap();
        for size in [245, 246, 255] {
            let name = "a".repeat(size - 4) + ".srt";
            let path = crate::new_output::resolve(&dir.path().join(&name)).unwrap();
            let lease = acquire(&path).unwrap();
            crate::atomic_file::write(&path, b"old").unwrap();
            assert!(acquire(&path).is_err());
            crate::atomic_file::write(&path, b"new").unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"new");
            let upper = path.with_file_name(name.to_uppercase());
            if upper.exists() {
                assert!(acquire(&upper).is_err());
            }
            drop(lease);
            assert!(acquire(&path).is_ok());
        }
    }

    #[test]
    fn equivalent_long_spellings_contend_with_each_other_and_the_legacy_lock() {
        let dir = tempfile::tempdir().unwrap();
        let prefix = "p".repeat(240);
        let short_name = format!("{prefix}K.srt");
        let long_name = format!("{prefix}K.srt");
        let short = dir.path().join(&short_name);
        let long = dir.path().join(&long_name);
        fs::write(&short, b"original").unwrap();
        if !long.exists() {
            // This host distinguishes the Unicode spellings.
            return;
        }
        let lease = acquire(&short).unwrap();
        assert!(acquire(&long).is_err());
        drop(lease);
        let legacy_file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.path().join(format!(".{short_name}.vsf-lock")))
            .unwrap();
        let legacy = FileLease::lock(legacy_file).unwrap();
        assert!(acquire(&long).is_err());
        drop(legacy);
        assert!(acquire(&long).is_ok());
    }
    #[test]
    fn lock_survives_replacement_excludes_another_process_and_releases_on_drop() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("shared.srt");
        let lease = acquire(&path).unwrap();
        let child = |expected| {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "save_lease::tests::save_lock_child", "--ignored"])
                .env("VSF_SAVE_LOCK_TEST_PATH", &path)
                .env("VSF_SAVE_LOCK_TEST_EXPECT", expected)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stdout)
            );
        };
        child("locked");
        crate::atomic_file::write(&path, b"first version").unwrap();
        child("locked");
        crate::atomic_file::write(&path, b"replacement").unwrap();
        child("locked");
        drop(lease);
        child("available");
        assert_eq!(fs::read(path).unwrap(), b"replacement");
    }

    #[test]
    #[ignore = "Subprocess entry point for save lock ownership regression"]
    fn save_lock_child() {
        let path = std::path::PathBuf::from(
            std::env::var_os("VSF_SAVE_LOCK_TEST_PATH").expect("parent supplies path"),
        );
        let expected = std::env::var("VSF_SAVE_LOCK_TEST_EXPECT").unwrap();
        assert_eq!(acquire(&path).is_ok(), expected == "available");
    }
}
