//! Blocking file boundary for offline translation memory. Dispatch on a worker.
//! Approval, project attachment and admission of the current document stay with
//! the caller. A save lease coordinates VSF writers across file replacement.
use crate::{
    Result, atomic_file, new_output, regular_file, save_lease,
    translation_memory::{MAX_BYTES, Pair, Publication, Record, Snapshot, review, write_snapshot},
};
use same_file::Handle;
use std::{
    fs::{self, File},
    io::{self, BufWriter},
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, SystemTime},
};

const CHANGED: &str = "Translation memory changed. Reopen it before saving.";
const PROTECTED: &str = "Choose a separate translation memory to preserve the source file.";
const READ_ONLY: &str = "Translation memory is read-only. Save a separate copy.";

/// The identity of one validated publication at one location. Keep this
/// separate from the mutable index so replacement can stream existing rows.
#[derive(Clone)]
pub struct Version {
    requested: PathBuf,
    resolved: PathBuf,
    file: Arc<Handle>,
    stamp: (u64, SystemTime),
    publication: Publication,
    digest: [u8; 32],
}

pub struct Memory {
    version: Version,
    snapshot: Snapshot<File>,
}

fn stamp(file: &File) -> Result<(u64, SystemTime)> {
    let meta = file.metadata().map_err(|_| CHANGED)?;
    Ok((meta.len(), meta.modified().map_err(|_| CHANGED)?))
}

fn identify(file: &File) -> Result<Handle> {
    file.try_clone()
        .and_then(Handle::from_file)
        .map_err(|_| "Cannot identify translation memory".into())
}

fn resolve(path: &Path) -> Result<PathBuf> {
    path.canonicalize()
        .map_err(|_| "Cannot locate translation memory. Choose the file again.".into())
}

fn absolute(path: &Path) -> Result<PathBuf> {
    std::path::absolute(path).map_err(|_| "Cannot resolve translation memory path".into())
}

fn fresh_id() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| "Cannot allocate translation memory ID")?;
    Ok(format!("{:032x}", u128::from_be_bytes(bytes)))
}

impl Memory {
    fn read(
        requested: PathBuf,
        resolved: PathBuf,
        file: File,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let identity = identify(&file)?;
        let stamp = stamp(&file)?;
        let snapshot = Snapshot::open(file, checkpoint)?;
        Ok(Self {
            version: Version {
                requested,
                resolved,
                file: Arc::new(identity),
                stamp,
                publication: snapshot.publication().clone(),
                digest: snapshot.digest(),
            },
            snapshot,
        })
    }

    /// Read-only access also works for a locked, linked or read-only memory.
    pub fn open(path: &Path, mut checkpoint: impl FnMut() -> Result<()>) -> Result<Self> {
        checkpoint()?;
        let requested = absolute(path)?;
        let resolved = resolve(&requested)?;
        let (file, metadata) = regular_file::open_regular_file(&resolved)
            .map_err(|_| "Cannot open a regular translation memory file")?;
        if metadata.len() > MAX_BYTES {
            return Err("Translation memory exceeds 128 MiB".into());
        }
        let memory = Self::read(requested, resolved, file, checkpoint)?;
        memory.version.check_location()?;
        Ok(memory)
    }

    /// Create an empty memory at a new name. Supply protected paths including
    /// original and resolved names from document and reference provenance.
    pub fn create(
        path: &Path,
        protected: &[PathBuf],
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        Self::create_guarded(path, protected, checkpoint, |_| Ok(())).map(|(memory, ())| memory)
    }

    /// Acquire the caller's guard immediately before no-clobber publication.
    /// The caller can validate the staged identity and keep its document locked
    /// through both publication and adoption without locking during staging.
    pub fn create_guarded<G>(
        path: &Path,
        protected: &[PathBuf],
        mut checkpoint: impl FnMut() -> Result<()>,
        admit: impl FnOnce(&Self) -> Result<G>,
    ) -> Result<(Self, G)> {
        checkpoint()?;
        let requested = absolute(path)?;
        let resolved = new_output::resolve(&requested).map_err(|e| e.to_string())?;
        let publication = Publication {
            memory_id: fresh_id()?,
            publication_id: fresh_id()?,
        };
        protect(&resolved, None, protected)?;
        let _lease = lease(&resolved, protected)?;
        let (pending, memory) = stage(
            &requested,
            &resolved,
            publication,
            std::iter::empty(),
            &mut checkpoint,
        )?;
        checkpoint()?;
        // Admission can wait for an editor lock. Repeat all filesystem
        // checks afterwards, immediately before no-clobber publication.
        let guard = admit(&memory)?;
        if new_output::resolve(&requested).as_ref().ok() != Some(&resolved) {
            return Err(CHANGED.into());
        }
        protect(&resolved, None, protected)?;
        memory.version.check_stage(&pending)?;
        pending.commit_new()?;
        Ok((memory, guard))
    }

    /// Location verified while opening this snapshot. Protect both names even
    /// if the selected link or its target disappears later.
    pub fn paths(&self) -> (&Path, &Path) {
        (&self.version.requested, &self.version.resolved)
    }

    pub fn version(&self) -> Version {
        self.version.clone()
    }

    pub fn publication(&self) -> &Publication {
        self.snapshot.publication()
    }

    /// Compare proposed groups with this captured version on a worker.
    pub fn review_index(
        &mut self,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<review::Index> {
        self.snapshot.review_index(checkpoint)
    }

    /// Read the matching saved evidence from this captured file only.
    pub fn reviewed_pair(&mut self, row: &review::SavedRow) -> Result<Pair> {
        self.snapshot.reviewed_pair(row)
    }

    pub fn record_count(&self) -> usize {
        self.snapshot.record_count()
    }

    pub fn get(&mut self, index: usize) -> Result<Record> {
        self.snapshot.get(index)
    }
}

impl Version {
    fn check_file(&self, path: &Path) -> Result<()> {
        let meta = fs::symlink_metadata(path).map_err(|_| CHANGED)?;
        if !meta.is_file()
            || Handle::from_path(path)
                .map_err(|_| "Cannot verify translation memory identity. Retry before saving.")?
                != *self.file
            || stamp(self.file.as_file())? != self.stamp
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    fn check_stage(&self, pending: &atomic_file::Prepared) -> Result<()> {
        self.check_file(pending.temporary_path())?;
        if link_count(self.file.as_file())? != 1 {
            return Err("Staged translation memory has unexpected links".into());
        }
        Ok(())
    }

    fn check_location(&self) -> Result<()> {
        if resolve(&self.requested)? != self.resolved {
            return Err(CHANGED.into());
        }
        self.check_file(&self.resolved)
    }

    fn check_writable(&self, protected: &[PathBuf]) -> Result<()> {
        self.check_location()?;
        protect(&self.resolved, Some(&self.file), protected)?;
        let metadata = fs::symlink_metadata(&self.resolved).map_err(|_| CHANGED)?;
        if !metadata.is_file() || metadata.len() > MAX_BYTES {
            return Err(CHANGED.into());
        }
        if metadata.permissions().readonly() {
            return Err(READ_ONLY.into());
        }
        // Check effective access without truncating or writing any bytes.
        let file = File::options()
            .write(true)
            .open(&self.resolved)
            .map_err(|_| READ_ONLY)?;
        if identify(&file)? != *self.file {
            return Err(CHANGED.into());
        }
        if link_count(&file)? != 1 {
            return Err("Translation memory has multiple links. Save a separate copy.".into());
        }
        Ok(())
    }

    /// Publish the complete replacement only against the captured version.
    /// The caller owns the approval decision and must exclude concurrent
    /// changes to the approved document while committing it.
    pub fn replace(
        &self,
        records: impl ExactSizeIterator<Item = Result<Record>>,
        protected: &[PathBuf],
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Memory> {
        checkpoint()?;
        // Even opening the lease may create a sibling. Never do so in a
        // directory that has moved or been redirected since capture.
        self.check_writable(protected)?;
        let _lease = lease(&self.resolved, protected)?;
        self.check_writable(protected)?;
        let publication = Publication {
            memory_id: self.publication.memory_id.clone(),
            publication_id: fresh_id()?,
        };
        if publication == self.publication {
            return Err("Translation memory requires a fresh publication ID".into());
        }
        let (pending, memory) = stage(
            &self.requested,
            &self.resolved,
            publication,
            records,
            &mut checkpoint,
        )?;
        // Reopen by name after staging. Reading from the old handle alone
        // would miss an intervening atomic replacement.
        let current = Memory::open(&self.requested, &mut checkpoint)?;
        if current.version.publication != self.publication || current.version.digest != self.digest
        {
            return Err(CHANGED.into());
        }
        checkpoint()?;
        self.check_writable(protected)?;
        memory.version.check_stage(&pending)?;
        pending.replace_open_snapshot()?;
        Ok(memory)
    }
}

fn stage(
    requested: &Path,
    resolved: &Path,
    publication: Publication,
    records: impl ExactSizeIterator<Item = Result<Record>>,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<(atomic_file::Prepared, Memory)> {
    let (pending, digest) = atomic_file::stage_private(resolved, |file| {
        write_snapshot(
            BufWriter::new(file),
            publication.clone(),
            records,
            &mut checkpoint,
        )
    })?;
    let memory = Memory::read(
        requested.into(),
        resolved.into(),
        pending.reopen()?,
        checkpoint,
    )?;
    if memory.version.digest != digest || memory.version.publication != publication {
        return Err("Staged translation memory verification failed".into());
    }
    Ok((pending, memory))
}

fn lease(path: &Path, protected: &[PathBuf]) -> Result<save_lease::SaveLease> {
    save_lease::acquire_checked(path, Duration::ZERO, |lock| {
        // Creating a sidecar must not recreate a missing source, even through
        // a dangling symlink. Existing leases must be ordinary files.
        for source in protected {
            new_output::protect_source(lock, source).map_err(|_| io::Error::other(PROTECTED))?;
        }
        Ok(())
    })
    .map_err(save_lease::AcquireError::message)
}

fn protect(path: &Path, identity: Option<&Handle>, protected: &[PathBuf]) -> Result<()> {
    for source in protected {
        new_output::protect_source(path, source).map_err(|_| PROTECTED)?;
        match fs::symlink_metadata(source) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(_) => return Err(PROTECTED.into()),
            Ok(_) => {
                // A dangling source might point to this memory or its lease.
                // Changing the destination cannot establish that it is safe.
                let resolved = source.canonicalize().map_err(
                    |_| "Cannot verify a protected source. Restore or relink it before saving.",
                )?;
                if new_output::equivalent_name(path, &resolved) {
                    return Err(PROTECTED.into());
                }
                if let Some(identity) = identity
                    && (!resolved.is_file()
                        || Handle::from_path(&resolved).map_err(|_| PROTECTED)? == *identity)
                {
                    return Err(PROTECTED.into());
                }
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn link_count(file: &File) -> Result<u64> {
    use std::os::unix::fs::MetadataExt;
    file.metadata()
        .map(|m| m.nlink())
        .map_err(|_| CHANGED.into())
}

#[cfg(windows)]
fn link_count(file: &File) -> Result<u64> {
    winapi_util::file::information(file)
        .map(|m| m.number_of_links())
        .map_err(|_| CHANGED.into())
}

#[cfg(not(any(unix, windows)))]
fn link_count(_: &File) -> Result<u64> {
    Err(READ_ONLY.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{self, Write};

    #[test]
    fn failed_snapshot_rename_discards_the_stage_and_preserves_the_destination() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("existing");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("source"), b"original").unwrap();
        let (pending, ()) = atomic_file::stage_private(&path, |file| {
            file.write_all(b"private").map_err(|e| e.to_string())
        })
        .unwrap();
        let reader = pending.reopen().unwrap();
        assert!(pending.replace_open_snapshot().is_err());
        drop(reader);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
        assert_eq!(fs::read(path.join("source")).unwrap(), b"original");
    }

    #[test]
    fn a_failed_flush_discards_even_a_decodable_staged_file() {
        struct FailedFlush<'a>(&'a mut File);
        impl Write for FailedFlush<'_> {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                self.0.write(bytes)
            }
            fn flush(&mut self) -> io::Result<()> {
                Err(io::Error::other("flush failed"))
            }
        }
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("memory");
        let original = Memory::create(&path, &[], || Ok(())).unwrap();
        let count = fs::read_dir(root.path()).unwrap().count();
        let output = atomic_file::stage_private(&path, |file| {
            let publication = Publication {
                memory_id: fresh_id()?,
                publication_id: fresh_id()?,
            };
            let result = write_snapshot(
                BufWriter::new(FailedFlush(file)),
                publication.clone(),
                std::iter::empty(),
                || Ok(()),
            );
            assert_eq!(
                Snapshot::open(file, || Ok(())).unwrap().publication(),
                &publication
            );
            result
        });
        assert_eq!(
            output.err().unwrap(),
            "Cannot flush staged translation memory"
        );
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), count);
        assert_eq!(
            Memory::open(&path, || Ok(())).unwrap().publication(),
            original.publication()
        );
    }
}
