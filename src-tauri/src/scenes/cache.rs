//! Disposable detector output. A cache miss or a failed write must never block editing.
use super::{Detail, MAX_CUTS, valid_cuts};
use crate::project::MediaIdentity;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use tauri::Manager;
use vsf_application::{atomic_file, regular_file::open_regular_file};

const MAX_ENTRIES: usize = 32;
const MAX_BYTES: u64 = 32 + 8 * MAX_CUTS as u64;

pub(super) fn root(app: &tauri::AppHandle) -> Option<PathBuf> {
    #[cfg(feature = "desktop-e2e")]
    let root = app.state::<crate::desktop_test::Driver>().root().to_owned();
    #[cfg(not(feature = "desktop-e2e"))]
    let root = app.path().app_cache_dir().ok()?;
    Some(root.join("scene-scans-v1"))
}

pub(super) struct Entry {
    path: PathBuf,
    key: [u8; 32],
}

impl Entry {
    pub fn new(
        root: &Path,
        media: &Path,
        identity: &MediaIdentity,
        stream: u32,
        detail: Detail,
    ) -> Option<Self> {
        let path = media.canonicalize().ok()?;
        let source = serde_json::to_vec(&(identity, stream, detail.analysis_version())).ok()?;
        let key = Sha256::new()
            .chain_update(source)
            .chain_update(path.as_os_str().as_encoded_bytes())
            .finalize();
        Some(Self {
            path: root.join(format!("{key:x}.cuts")),
            key: key.into(),
        })
    }

    // One digest binding the record to its key, then little-endian f64 seconds.
    // No paths, project references or manual corrections are written to disk.
    fn checksum(&self, bytes: &[u8]) -> [u8; 32] {
        Sha256::new()
            .chain_update(self.key)
            .chain_update(bytes)
            .finalize()
            .into()
    }

    pub fn load(&self, automatic: bool) -> Option<Vec<f64>> {
        if !automatic {
            return None;
        }
        let (file, metadata) = open_regular_file(&self.path).ok()?;
        if metadata.len() > MAX_BYTES {
            return None;
        }
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1).read_to_end(&mut bytes).ok()?;
        let (digest, data) = bytes.split_at_checked(32)?;
        let (times, tail) = data.as_chunks::<8>();
        if bytes.len() as u64 > MAX_BYTES || !tail.is_empty() || digest != self.checksum(data) {
            return None;
        }
        let cuts: Vec<_> = times.iter().copied().map(f64::from_le_bytes).collect();
        valid_cuts(&cuts).then_some(cuts)
    }

    pub fn store(&self, cuts: &[f64]) {
        let Some(root) = self.path.parent() else {
            return;
        };
        if !valid_cuts(cuts) || fs::create_dir_all(root).is_err() {
            return;
        }
        let mut bytes = Vec::with_capacity(32 + 8 * cuts.len());
        bytes.resize(32, 0);
        for time in cuts {
            bytes.extend_from_slice(&time.to_le_bytes());
        }
        let digest = self.checksum(&bytes[32..]);
        bytes[..32].copy_from_slice(&digest);
        if atomic_file::write_private(&self.path, &bytes).is_ok() {
            prune(root, &self.path);
        }
    }
}

// Evict by write time, so hits never require a write. Ignore temporary files
// and anything that isn't one of our regular detector records.
fn prune(root: &Path, newest: &Path) {
    let Ok(files) = fs::read_dir(root) else {
        return;
    };
    let mut entries: Vec<_> = files
        .flatten()
        .filter_map(|file| {
            let path = file.path();
            let name = path.file_stem()?.to_str()?;
            if path == newest
                || path.extension()? != "cuts"
                || name.len() != 64
                || !name.bytes().all(|c| c.is_ascii_hexdigit())
                || !file.file_type().ok()?.is_file()
            {
                return None;
            }
            Some((file.metadata().ok()?.modified().ok()?, path))
        })
        .collect();
    entries.sort_unstable();
    for (_, path) in entries.into_iter().rev().skip(MAX_ENTRIES - 1) {
        let _ = fs::remove_file(path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        media::Media,
        project::identify,
        scenes::{MarkerSets, ScanFailure, Scenes},
    };

    fn movie(root: &Path) -> PathBuf {
        let path = root.join("Unpublished film.mkv");
        fs::write(&path, "original").unwrap();
        path
    }

    #[test]
    fn only_a_matching_automatic_open_reuses_raw_detector_cuts() {
        let tmp = tempfile::tempdir().unwrap();
        let path = movie(tmp.path());
        let identity = identify(&path).unwrap();
        let root = tmp.path().join("cache");
        let entry = |path, identity: &MediaIdentity, stream, detail| {
            Entry::new(&root, path, identity, stream, detail).unwrap()
        };
        let saved = entry(&path, &identity, 2, Detail::Standard);
        assert!(saved.load(true).is_none());
        saved.store(&[1.000012, 2.]);
        assert_eq!(
            entry(&path, &identity, 2, Detail::Standard)
                .load(true)
                .unwrap(),
            [1.000012, 2.]
        );
        assert!(saved.load(false).is_none());
        let other_track = entry(&path, &identity, 3, Detail::Standard);
        assert!(other_track.load(true).is_none());
        assert!(
            entry(&path, &identity, 2, Detail::Reduced)
                .load(true)
                .is_none()
        );
        let other = tmp.path().join("other.mkv");
        fs::copy(&path, &other).unwrap();
        assert!(
            entry(&other, &identity, 2, Detail::Standard)
                .load(true)
                .is_none()
        );
        fs::write(&path, "different contents").unwrap();
        assert!(
            entry(&path, &identify(&path).unwrap(), 2, Detail::Standard)
                .load(true)
                .is_none()
        );

        // Replacing a record with another stream's bytes is a miss too.
        fs::copy(&saved.path, &other_track.path).unwrap();
        assert!(other_track.load(true).is_none());
        saved.store(&[]);
        assert_eq!(saved.load(true), Some(vec![]));
    }

    #[test]
    fn corrupt_oversized_or_invalid_records_are_misses_and_can_be_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        let path = movie(tmp.path());
        let entry = Entry::new(
            tmp.path(),
            &path,
            &identify(&path).unwrap(),
            0,
            Detail::Standard,
        )
        .unwrap();
        fs::write(&entry.path, b"broken").unwrap();
        assert!(entry.load(true).is_none());
        fs::File::create(&entry.path)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert!(entry.load(true).is_none());
        for invalid in [vec![1., 1.], vec![f64::NAN], vec![14_401.], vec![-1.]] {
            let data: Vec<_> = invalid.into_iter().flat_map(f64::to_le_bytes).collect();
            let bytes = [entry.checksum(&data).as_slice(), &data].concat();
            fs::write(&entry.path, bytes).unwrap();
            assert!(entry.load(true).is_none());
        }
        entry.store(&[1.]);
        let mut bytes = fs::read(&entry.path).unwrap();
        bytes[32] ^= 1;
        fs::write(&entry.path, bytes).unwrap();
        assert!(entry.load(true).is_none());
        entry.store(&[2.]);
        assert_eq!(entry.load(true), Some(vec![2.]));
    }

    #[test]
    fn a_successful_rescan_updates_the_cache_without_project_corrections() {
        let tmp = tempfile::tempdir().unwrap();
        let path = movie(tmp.path());
        let media = Media::test_selection(&path);
        let identity = identify(&path).unwrap();
        let entry = Entry::new(tmp.path(), &path, &identity, 0, Detail::Standard).unwrap();
        let scenes = Scenes::default();
        let start = || {
            let mut job = scenes.job.lock().unwrap();
            job.begin_scan(1, identity.clone(), 0, Detail::Standard);
            job.generation
        };
        let generation = start();
        scenes
            .restore_marker_sets(
                1,
                0.into(),
                MarkerSets {
                    removed: vec![1_000_000],
                    ..MarkerSets::default()
                },
                None,
                || Ok(()),
            )
            .unwrap();
        scenes.finish_scan(&media, generation, 1, Ok(vec![1., 2.]), Some(&entry));
        assert_eq!(scenes.view(generation, 0., 4., 0.).unwrap().cuts, vec![2.]);
        assert_eq!(entry.load(true), Some(vec![1., 2.]));

        let cancelled = start();
        scenes.job.lock().unwrap().cancellation.cancel();
        scenes.finish_scan(&media, cancelled, 1, Ok(vec![3.]), Some(&entry));
        let next = start();
        scenes.finish_scan(&media, cancelled, 1, Ok(vec![4.]), Some(&entry));
        scenes.finish_scan(
            &media,
            next,
            1,
            Err(ScanFailure::Analysis("failed".into())),
            Some(&entry),
        );
        assert_eq!(entry.load(true), Some(vec![1., 2.]));
        scenes.finish_scan(&media, start(), 1, Ok(vec![5.]), Some(&entry));
        assert_eq!(entry.load(true), Some(vec![5.]));
    }

    #[test]
    fn pruning_preserves_new_scan_and_unrelated_files() {
        let tmp = tempfile::tempdir().unwrap();
        let path = movie(tmp.path());
        let identity = identify(&path).unwrap();
        let unrelated = tmp.path().join("unrelated.cuts");
        fs::write(&unrelated, b"keep").unwrap();
        for index in 0..MAX_ENTRIES {
            fs::write(tmp.path().join(format!("{index:064x}.cuts")), []).unwrap();
        }
        let entry = Entry::new(tmp.path(), &path, &identity, 0, Detail::Standard).unwrap();
        entry.store(&[1.]);
        assert_eq!(entry.load(true), Some(vec![1.]));
        assert_eq!(fs::read(unrelated).unwrap(), b"keep");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), MAX_ENTRIES + 2);
    }
}
