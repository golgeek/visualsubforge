//! Approval belongs to one named, unchanged regular file. New names retain
//! no-clobber publication. Cooperating VSF writers share the save lease.
use crate::{Result, atomic_file, new_output, save_lease, srt_limits};
use sha2::{Digest, Sha256};
use std::{
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::Read,
    path::{Path, PathBuf},
};

const CHANGED: &str = "changed";

fn identity(path: &Path, protected: &[PathBuf]) -> Result<(same_file::Handle, u64)> {
    if new_output::location(path).as_deref().ok() != Some(path) {
        return Err(CHANGED.into());
    }
    let metadata = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
    if !metadata.is_file()
        || metadata.permissions().readonly()
        || metadata.len() > srt_limits::MAX_BYTES as u64
    {
        return Err("unsafeTarget".into());
    }
    let handle = fs::File::open(path)
        .and_then(same_file::Handle::from_file)
        .map_err(|_| "unsafeTarget")?;
    for p in protected {
        // Offline project inputs may now be special files. Never wait for
        // a FIFO writer just to decide whether an overwrite can be offered.
        match crate::regular_file::open_regular_file(p) {
            Ok((file, _)) => {
                if same_file::Handle::from_file(file).map_err(|_| "protected")? == handle {
                    return Err("protected".into());
                }
            }
            Err(crate::regular_file::OpenError::Open(error))
                if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("protected".into()),
        }
    }
    let mut stamp = DefaultHasher::new();
    handle.hash(&mut stamp);
    metadata.modified().map_err(|_| CHANGED)?.hash(&mut stamp);
    metadata.len().hash(&mut stamp);
    Ok((handle, stamp.finish()))
}

fn fingerprint(path: &Path, protected: &[PathBuf]) -> Result<(String, u64)> {
    let (mut handle, stamp) = identity(path, protected)?;
    let mut digest = Sha256::new();
    digest.update(path.as_os_str().as_encoded_bytes());
    digest.update(stamp.to_le_bytes());
    let size = std::io::copy(
        &mut handle.as_file_mut().take(srt_limits::MAX_BYTES as u64 + 1),
        &mut digest,
    )
    .map_err(|_| CHANGED)?;
    if size > srt_limits::MAX_BYTES as u64 {
        return Err(CHANGED.into());
    }
    Ok((format!("{:x}", digest.finalize()), stamp))
}

pub(super) fn inspect(path: &Path, protected: &[PathBuf]) -> Result<Option<String>> {
    for source in protected {
        new_output::protect_source(path, source).map_err(|_| "protected")?;
    }
    if new_output::exists(path).map_err(|_| "folder")? {
        return fingerprint(path, protected).map(|(id, _)| Some(id));
    }
    Ok(None)
}

pub(super) struct Target {
    path: PathBuf,
    expected: Option<String>,
    stamp: Option<u64>,
    _lease: Option<save_lease::SaveLease>,
    file: atomic_file::Prepared,
}

impl Target {
    pub fn stage(
        path: PathBuf,
        expected: Option<String>,
        bytes: &[u8],
        check: &mut impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        if new_output::location(&path).as_ref().ok() != Some(&path) {
            return Err(CHANGED.into());
        }
        let lease = if expected.is_some() {
            Some(save_lease::acquire(&path).map_err(|_| "busy")?)
        } else {
            new_output::require_absent(&path).map_err(|_| CHANGED)?;
            None
        };
        let file =
            atomic_file::prepare_with_checkpoint(&path, bytes, check).map_err(|_| "write")?;
        Ok(Self {
            path,
            expected,
            stamp: None,
            _lease: lease,
            file,
        })
    }

    pub fn verify(&mut self, protected: &[PathBuf]) -> Result<()> {
        if let Some(expected) = &self.expected {
            let (now, stamp) = fingerprint(&self.path, protected).map_err(|_| CHANGED)?;
            if *expected != now {
                return Err(CHANGED.into());
            }
            self.stamp = Some(stamp);
        }
        Ok(())
    }

    pub fn commit(self) -> Result<()> {
        if self.expected.is_none() {
            return self.file.commit_new().map_err(|_| "write".into());
        }
        let (_, now) = identity(&self.path, &[]).map_err(|_| CHANGED)?;
        if Some(now) != self.stamp {
            return Err(CHANGED.into());
        }
        self.file.commit().map_err(|_| "write".into())
    }
}
