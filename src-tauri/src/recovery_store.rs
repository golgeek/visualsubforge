//! Recovery files are separate from originals. A session lease excludes live
//! writers across processes; atomic replacement preserves the previous record.
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use vsf_application::encoding::{Codec, Decoding};

pub(crate) type Result<T> = std::result::Result<T, RecoveryFailure>;

/// Distinguish invalid contents, unavailable storage and a live session.
/// The same reasons apply to discovery and to a later action on that entry.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RecoveryFailure {
    Unsupported,
    InvalidOrigin,
    InvalidSource,
    InvalidSession,
    TooLarge,
    InUse,
    Unavailable,
    Unreadable { detail: String },
    Detail { detail: String },
}

impl From<String> for RecoveryFailure {
    fn from(detail: String) -> Self {
        Self::Detail { detail }
    }
}

impl std::fmt::Display for RecoveryFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Unsupported => "Unsupported recovery format; record retained",
            Self::InvalidOrigin => "Invalid extraction provenance in recovery",
            Self::InvalidSource => "Invalid recovery source path",
            Self::InvalidSession => "Invalid recovery session",
            Self::TooLarge => "Recovery record exceeds its size limit",
            Self::InUse => "That recovery session is still running",
            Self::Unavailable => "Recovery storage is unavailable",
            Self::Unreadable { detail } | Self::Detail { detail } => detail,
        })
    }
}

// Five 16 MiB text budgets at 6x JSON expansion, plus event/identity metadata.
const MAX_RECORD: u64 = 528 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Record {
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extracted_from: Option<vsf_application::subtitle_extraction::Provenance>,
    pub source_path: Option<String>,
    // Version 10 stores the original baseline as base64 for non-UTF-8
    // encodings. Accepted text stays Unicode, including unencodable edits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decoding: Option<Decoding>,
    pub saved_srt: String,
    pub accepted_srt: String,
    pub generation: u64,
    pub revision: u64,
    captured_ms: u64,
    // Version 3 persists pending resync Save As protection. Legacy records
    // default to ordinary recovery behavior, without changing their bytes.
    #[serde(default)]
    pub resynced: bool,
    // Version 4 retains source format. The legacy *_srt JSON keys now contain
    // exact source-format text; old SRT records remain readable without rewriting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    format: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    translation: Option<crate::document::translation::Stored>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review: Option<crate::document::review::Stored>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    groups: Option<crate::document::assignments::TimingGroups>,
}
impl Record {
    #[cfg(test)]
    pub fn new(
        source_path: impl Into<Option<String>>,
        saved_srt: String,
        accepted_srt: String,
        generation: u64,
        revision: u64,
    ) -> Result<Self> {
        Self::new_document(
            subtitle_formats::Format::Srt,
            source_path,
            saved_srt,
            accepted_srt,
            generation,
            revision,
        )
    }
    pub fn new_document(
        format: subtitle_formats::Format,
        source_path: impl Into<Option<String>>,
        saved_srt: String,
        accepted_srt: String,
        generation: u64,
        revision: u64,
    ) -> Result<Self> {
        Ok(Self {
            version: if format == subtitle_formats::Format::Srt {
                3
            } else {
                4
            },
            format: (format != subtitle_formats::Format::Srt).then(|| format.extension().into()),
            source_path: source_path.into(),
            saved_srt,
            accepted_srt,
            generation,
            revision,
            resynced: false,
            translation: None,
            extracted_from: None,
            review: None,
            groups: None,
            decoding: None,
            captured_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_millis()
                .try_into()
                .map_err(|_| "Recovery timestamp exceeds range".to_owned())?,
        })
    }
    pub fn format_extension(&self) -> &str {
        self.format.as_deref().unwrap_or("srt")
    }
    pub(crate) fn set_translation(
        &mut self,
        translation: Option<crate::document::translation::Stored>,
    ) {
        if let Some(context) = &translation {
            self.version = self.version.max(if context.has_memory() {
                12
            } else if context.needs_v11() {
                11
            } else {
                5
            });
        }
        self.translation = translation;
    }
    pub(crate) fn set_extracted_from(
        &mut self,
        provenance: Option<vsf_application::subtitle_extraction::Provenance>,
    ) {
        if provenance.is_some() {
            self.version = self.version.max(6);
        }
        self.extracted_from = provenance;
    }

    pub(crate) fn encode_baseline(bytes: Vec<u8>, decoding: Option<Decoding>) -> Result<String> {
        if decoding.is_some_and(|choice| choice.codec != Codec::Utf8) {
            Ok(STANDARD.encode(bytes))
        } else {
            String::from_utf8(bytes).map_err(|e| e.to_string().into())
        }
    }
    pub(crate) fn original_bytes(&self) -> Result<Vec<u8>> {
        if self
            .decoding
            .is_some_and(|choice| choice.codec != Codec::Utf8)
        {
            if self.saved_srt.len() > vsf_application::srt_limits::MAX_BYTES * 2 {
                return Err(RecoveryFailure::TooLarge);
            }
            STANDARD
                .decode(&self.saved_srt)
                .map_err(|e| e.to_string().into())
        } else {
            Ok(self.saved_srt.as_bytes().to_vec())
        }
    }
    pub(crate) fn set_decoding(&mut self, choice: Option<Decoding>) {
        if let Some(choice) = choice
            && choice.codec != Codec::Utf8
        {
            self.version = self.version.max(10);
            self.decoding = Some(choice);
        }
    }
    pub(crate) fn set_groups(&mut self, document: &subtitle_core::Document) {
        self.groups = crate::document::assignments::TimingGroups::capture(
            document,
            self.accepted_srt.as_bytes(),
        );
        if self.groups.is_some() {
            self.version = self.version.max(9);
        }
    }

    pub(crate) fn set_review(&mut self, review: Option<crate::document::review::Stored>) {
        if let Some(context) = &review {
            self.version = self.version.max(if context.needs_v11() {
                11
            } else if context.has_discussion() {
                8
            } else {
                7
            });
        }
        self.review = review;
    }
    // Return the validated accepted document so recovery can adopt it directly.
    // Re-parsing after this boundary repeats the most expensive part of recovery.
    fn validate(
        &self,
    ) -> Result<(
        subtitle_formats::Parsed,
        crate::document::translation::Context,
        crate::document::review::Context,
    )> {
        let needs_v12 = self.translation.as_ref().is_some_and(|t| t.has_memory());
        let needs_v11 = self.translation.as_ref().is_some_and(|t| t.needs_v11())
            || self.review.as_ref().is_some_and(|r| r.needs_v11());
        if !matches!(self.version, 1..=12)
            || (self.version == 12) != needs_v12
            || (self.version < 12 && (self.version == 11) != needs_v11)
            || (self.version < 11 && (self.version == 10) != self.decoding.is_some())
            || (self.version < 9 && self.groups.is_some())
            || (self.version < 3 && self.resynced)
            || (self.version < 4 && self.format.is_some())
            || (self.version < 5 && self.translation.is_some())
            || (self.version < 8 && self.review.as_ref().is_some_and(|r| r.has_discussion()))
            || (self.version < 7 && self.review.is_some())
            || (self.version >= 4
                && self
                    .format
                    .as_deref()
                    .or((self.version >= 5).then_some("srt"))
                    .and_then(subtitle_formats::Format::from_extension)
                    .is_none())
        {
            return Err(RecoveryFailure::Unsupported);
        }
        if let Some(origin) = &self.extracted_from
            && (self.version < 6
                || !origin.media_path.is_absolute()
                || origin.suggested_name.contains(['/', '\\', '\0'])
                || origin.suggested_name.len() > 1024)
        {
            return Err(RecoveryFailure::InvalidOrigin);
        }
        match &self.source_path {
            Some(path) if !Path::new(path).is_absolute() => {
                return Err(RecoveryFailure::InvalidSource);
            }
            None if self.version == 1 => {
                return Err(RecoveryFailure::InvalidSource);
            }
            _ => {}
        }
        if let Some(choice) = self.decoding {
            vsf_application::subtitle_file::import_document(
                &self.original_bytes()?,
                Some(self.format_extension()),
                Some(choice.codec),
            )?;
        } else {
            vsf_application::subtitle_file::parse_document(
                self.saved_srt.as_bytes(),
                Some(self.format_extension()),
            )?;
        }
        let mut parsed = vsf_application::subtitle_file::parse_document(
            self.accepted_srt.as_bytes(),
            Some(self.format_extension()),
        )?;
        if let Some(groups) = &self.groups {
            parsed.document = groups.restore(&parsed.document, self.accepted_srt.as_bytes())?;
        }
        let translation = self
            .translation
            .as_ref()
            .map(|t| t.restore())
            .transpose()?
            .unwrap_or_default();
        Ok((
            parsed,
            translation,
            self.review
                .as_ref()
                .map(|r| r.restore())
                .transpose()?
                .unwrap_or_default(),
        ))
    }
}

pub(crate) struct Session {
    directory: PathBuf,
    // Held until this background owner is dropped. No UI/native affinity.
    _lease: Option<crate::file_lease::FileLease>,
}
impl Session {
    pub fn create(root: &Path) -> Result<Self> {
        fs::create_dir_all(root).map_err(|e| e.to_string())?;
        let directory = tempfile::Builder::new()
            .prefix("session-")
            .tempdir_in(root)
            .map_err(|e| e.to_string())?;
        let lease = File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .open(directory.path().join("lease"))
            .map_err(|e| e.to_string())?;
        let lease = crate::file_lease::FileLease::lock(lease).map_err(|e| e.to_string())?;
        Ok(Self {
            directory: directory.keep(),
            _lease: Some(lease),
        })
    }
    pub fn prepare(&self, record: &Record) -> Result<crate::atomic_file::Prepared> {
        record.validate()?;
        let bytes = serde_json::to_vec(record).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_RECORD {
            return Err(RecoveryFailure::TooLarge);
        }
        vsf_application::atomic_file::prepare_private(&self.directory.join("snapshot.json"), &bytes)
            .map_err(Into::into)
    }
    pub fn clear(&self) -> Result<()> {
        remove_snapshot(&self.directory.join("snapshot.json"))
    }
    #[cfg(test)]
    pub fn read_published(&self) -> Result<Recovered> {
        read_snapshot(open_snapshot(&self.directory)?)
    }
    #[cfg(test)]
    pub fn write(&self, record: Option<&Record>) -> Result<()> {
        let target = self.directory.join("snapshot.json");
        match record {
            Some(record) => self.prepare(record)?.commit().map_err(Into::into),
            None => remove_snapshot(&target),
        }
    }
}
// Cleanup never recursively deletes a session: unknown files are retained.
// A closed lease must precede unlinking on Windows. Failures leave harmless
// metadata and are diagnostic only; recovery contents are never removed here.
fn cleanup_empty(directory: &Path) {
    if !matches!(fs::symlink_metadata(directory.join("snapshot.json")), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
    {
        return;
    }
    let result = fs::remove_file(directory.join("lease")).and_then(|_| fs::remove_dir(directory));
    if let Err(error) = result {
        eprintln!(
            "Cannot remove empty recovery session {}: {error}",
            directory.display()
        );
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        drop(self._lease.take());
        cleanup_empty(&self.directory);
    }
}
fn remove_snapshot(path: &Path) -> Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string().into()),
    }
}
fn directory(root: &Path, id: &str) -> Result<PathBuf> {
    if !id.starts_with("session-")
        || id.len() < 9
        || id.len() > 80
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err(RecoveryFailure::InvalidSession);
    }
    let path = root.join(id);
    let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(RecoveryFailure::InvalidSession);
    }
    Ok(path)
}
fn lease(path: &Path) -> Result<Option<crate::file_lease::FileLease>> {
    let lease_path = path.join("lease");
    if !fs::symlink_metadata(&lease_path)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err(RecoveryFailure::InvalidSession);
    }
    let file = File::options()
        .read(true)
        .write(true)
        .open(lease_path)
        .map_err(|e| e.to_string())?;
    match crate::file_lease::FileLease::try_lock(file) {
        Ok(lease) => Ok(Some(lease)),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(e) => Err(e.to_string().into()),
    }
}
pub(crate) struct Recovered {
    pub record: Record,
    pub parsed: subtitle_formats::Parsed,
    pub translation: crate::document::translation::Context,
    pub review: crate::document::review::Context,
}

fn open_snapshot(path: &Path) -> Result<File> {
    let path = path.join("snapshot.json");
    if !fs::symlink_metadata(&path)
        .map_err(|e| e.to_string())?
        .is_file()
    {
        return Err(RecoveryFailure::InvalidSession);
    }
    File::open(path).map_err(|e| e.to_string().into())
}
fn read_snapshot(file: File) -> Result<Recovered> {
    let mut bytes = Vec::new();
    file.take(MAX_RECORD + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RECORD {
        return Err(RecoveryFailure::TooLarge);
    }
    let record: Record =
        serde_json::from_slice(&bytes).map_err(|e| RecoveryFailure::Unreadable {
            detail: e.to_string(),
        })?;
    let (parsed, translation, review) = record.validate()?;
    Ok(Recovered {
        record,
        parsed,
        translation,
        review,
    })
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Entry {
    pub id: String,
    pub suggested_name: Option<String>,
    pub video_filename: Option<String>,
    pub source_path: Option<String>,
    #[serde(with = "crate::ipc_number::optional")]
    #[specta(type = Option<crate::ipc_number::SafeU64>)]
    pub captured_ms: Option<u64>,
    #[serde(with = "crate::ipc_number::optional")]
    #[specta(type = Option<crate::ipc_number::SafeU64>)]
    pub revision: Option<u64>,
    pub error: Option<RecoveryFailure>,
}
// Keep the Unix inode alive across polls. Windows replacement needs the read
// handle closed, so keep the volume, file index and creation time there.
#[derive(PartialEq, Eq)]
struct FileVersion {
    #[cfg(unix)]
    file: same_file::Handle,
    #[cfg(windows)]
    volume: u64,
    #[cfg(windows)]
    file_index: u64,
    #[cfg(windows)]
    created: Option<u64>,
    size: u64,
    modified: SystemTime,
    #[cfg(unix)]
    changed: (i64, i64),
}
impl FileVersion {
    fn of(file: &File) -> std::io::Result<Self> {
        let metadata = file.metadata()?;
        #[cfg(windows)]
        let info = winapi_util::file::information(file)?;
        Ok(Self {
            #[cfg(windows)]
            volume: info.volume_serial_number(),
            #[cfg(windows)]
            file_index: info.file_index(),
            #[cfg(windows)]
            created: info.creation_time(),
            #[cfg(unix)]
            file: same_file::Handle::from_file(file.try_clone()?)?,
            size: metadata.len(),
            modified: metadata.modified()?,
            #[cfg(unix)]
            changed: {
                use std::os::unix::fs::MetadataExt;
                (metadata.ctime(), metadata.ctime_nsec())
            },
        })
    }
}
#[derive(Default)]
pub(crate) struct Inventory {
    cached: std::collections::HashMap<PathBuf, (FileVersion, Entry)>,
    #[cfg(test)]
    validated: usize,
}
#[cfg(test)]
pub(crate) fn list(root: &Path) -> Result<Vec<Entry>> {
    Inventory::default().list(root)
}

impl Inventory {
    pub(crate) fn list(&mut self, root: &Path) -> Result<Vec<Entry>> {
        let entries = match fs::read_dir(root) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.to_string().into()),
        };
        let mut result = Vec::new();
        let mut next_cache = std::collections::HashMap::new();
        for entry in entries {
            let entry = entry.map_err(|e| e.to_string())?;
            let id = entry.file_name().to_string_lossy().into_owned();
            if !id.starts_with("session-") {
                continue;
            }
            // A session may disappear after read_dir when its owner exits normally.
            if matches!(fs::symlink_metadata(entry.path()), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
            {
                continue;
            }
            let inspected = (|| -> Result<Option<File>> {
                let path = directory(root, &id)?;
                if !path
                    .join("snapshot.json")
                    .try_exists()
                    .map_err(|e| e.to_string())?
                {
                    return Ok(None);
                }
                let Some(_lease) = lease(&path)? else {
                    return Ok(None);
                };
                if !path
                    .join("snapshot.json")
                    .try_exists()
                    .map_err(|e| e.to_string())?
                {
                    return Ok(None);
                }
                open_snapshot(&path).map(Some)
            })();
            let mut item = Entry {
                id,
                suggested_name: None,
                video_filename: None,
                source_path: None,
                captured_ms: None,
                revision: None,
                error: None,
            };
            let file = match inspected {
                Ok(Some(f)) => f,
                Ok(None) => continue,
                Err(error) => {
                    item.error = Some(error);
                    result.push(item);
                    continue;
                }
            };
            let version = FileVersion::of(&file).ok();
            let path = entry.path();
            if let Some(cached) = self.cached.remove(&path)
                && Some(&cached.0) == version.as_ref()
            {
                result.push(cached.1.clone());
                if next_cache.len() < 128 {
                    next_cache.insert(path, cached);
                }
                continue;
            }
            #[cfg(test)]
            {
                self.validated += 1;
            }
            match read_snapshot(file) {
                Ok(recovered) => {
                    let record = recovered.record;
                    item.source_path = record.source_path;
                    if let Some(origin) = record.extracted_from {
                        item.suggested_name = Some(origin.suggested_name);
                        item.video_filename = origin
                            .media_path
                            .file_name()
                            .map(|name| name.to_string_lossy().into_owned());
                    }
                    // These fields are informational; recovery creates fresh editor
                    // history. Unrepresentable old metadata must not hide an otherwise
                    // recoverable SRT or make the entire listing fail serialization.
                    item.captured_ms = Some(record.captured_ms)
                        .filter(|value| *value <= crate::ipc_number::MAX_SAFE_INTEGER);
                    item.revision = Some(record.revision)
                        .filter(|value| *value <= crate::ipc_number::MAX_SAFE_INTEGER);
                }
                Err(error) => item.error = Some(error),
            }
            if let Some(version) = version
                && next_cache.len() < 128
            {
                next_cache.insert(path, (version, item.clone()));
            }
            result.push(item);
        }
        self.cached = next_cache;
        result.sort_by(|a, b| b.captured_ms.cmp(&a.captured_ms).then(a.id.cmp(&b.id)));
        Ok(result)
    }
}
pub(crate) fn recover(root: &Path, id: &str) -> Result<Recovered> {
    let path = directory(root, id)?;
    let _lease = lease(&path)?.ok_or(RecoveryFailure::InUse)?;
    // Reading does not consume the only durable copy. Explicit discard is separate.
    read_snapshot(open_snapshot(&path)?)
}
pub(crate) fn discard(root: &Path, id: &str) -> Result<()> {
    let path = directory(root, id)?;
    let _lease = lease(&path)?.ok_or(RecoveryFailure::InUse)?;
    remove_snapshot(&path.join("snapshot.json"))?;
    drop(_lease);
    cleanup_empty(&path);
    Ok(())
}

#[cfg(test)]
#[path = "recovery_process_tests.rs"]
mod process_tests;

#[cfg(test)]
mod tests {
    use super::*;
    const SRT: &str = "\u{feff}007\r\n00:00:01,000 --> 00:00:02,000\r\n日本語 café\r\n\r\n";
    fn record(path: &Path) -> Record {
        Record::new(
            path.to_string_lossy().into_owned(),
            SRT.into(),
            SRT.replace("café", "edited"),
            4,
            9,
        )
        .unwrap()
    }
    #[test]
    fn inactive_summaries_and_errors_are_cached_until_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let session = Session::create(dir.path()).unwrap();
        let file = session.directory.join("snapshot.json");
        let record = record(&dir.path().join("saved.srt"));
        session.write(Some(&record)).unwrap();
        drop(session);
        let mut inventory = Inventory::default();
        for _ in 0..2 {
            assert!(inventory.list(dir.path()).unwrap()[0].error.is_none());
        }
        assert_eq!(inventory.validated, 1);
        vsf_application::atomic_file::prepare(&file, b"invalid")
            .unwrap()
            .commit()
            .unwrap();
        for _ in 0..2 {
            assert!(inventory.list(dir.path()).unwrap()[0].error.is_some());
        }
        assert_eq!(inventory.validated, 2);
        vsf_application::atomic_file::prepare(&file, &serde_json::to_vec(&record).unwrap())
            .unwrap()
            .commit()
            .unwrap();
        let id = inventory.list(dir.path()).unwrap().remove(0).id;
        assert_eq!(inventory.validated, 3);
        std::fs::write(file, b"corrupt since listing").unwrap();
        assert!(recover(dir.path(), &id).is_err());
    }
    #[test]
    fn recovery_keeps_reference_guesses_even_before_a_language_is_selected() {
        let dir = tempfile::tempdir().unwrap();
        let input = dir.path().join("original.srt");
        let bytes = Codec::Western
            .encode("1\n00:00:00,000 --> 00:00:01,000\nÉté\n\n")
            .unwrap();
        fs::write(&input, &bytes).unwrap();
        let original =
            vsf_application::translation::Reference::parse(bytes, Some("srt"), || Ok(())).unwrap();
        let reading = original.decoding();
        assert!(reading.guessed());
        let project: crate::document::translation::ProjectContext =
            serde_json::from_value(serde_json::json!({
                "reference": { "path": "original.srt", "format": "srt",
                    "sha256": original.fingerprint(), "offsetMs": 0 },
                "copiedFrom": null
            }))
            .unwrap();
        let context = project
            .load(dir.path(), &Default::default())
            .map_err(|e| e.message)
            .unwrap();
        fs::remove_file(input).unwrap();
        for review in [false, true] {
            let mut record = record(&dir.path().join("working.srt"));
            if review {
                record.set_review(Some(
                    serde_json::from_value(serde_json::json!({
                        "reference": context.stored().unwrap(),
                        "options": vsf_application::comparison::Options::default(),
                    }))
                    .unwrap(),
                ));
            } else {
                record.set_translation(context.stored().unwrap());
            }
            assert_eq!(record.version, 11);
            let (_, translation, comparison) = record.validate().unwrap();
            let restored = if review {
                comparison.reference
            } else {
                translation
            };
            assert!(restored.languages.is_empty());
            assert_eq!(restored.reference.unwrap().reference.decoding(), reading);
        }
    }

    #[test]
    fn memory_recovery_keeps_only_the_link_and_requires_its_own_version() {
        use crate::document::translation::{ProjectContext, ReferenceOverride};
        use serde_json::json;
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let path = base.join("series.vsftm");
        let link = json!({"path":"series.vsftm", "memoryId":"a".repeat(32)});
        let project: ProjectContext = serde_json::from_value(json!({"memory":link})).unwrap();
        let context = project
            .load(&base, &ReferenceOverride::default())
            .ok()
            .unwrap();
        let mut record = record(&base.join("target.srt"));
        record.set_translation(context.stored().unwrap());
        assert_eq!(record.version, 12);
        let session = Session::create(&base).unwrap();
        session.write(Some(&record)).unwrap();
        drop(session);
        let mut inventory = Inventory::default();
        let id = inventory.list(&base).unwrap().remove(0).id;
        let recovered = recover(&base, &id).unwrap();
        assert!(recovered.translation.protect(&path).is_err());
        assert!(!path.exists());
        assert!(
            recovered.parsed.document.cues()[0]
                .text()
                .contains("edited")
        );
        let description = recovered.translation.project_description(&base).unwrap();
        assert_eq!(serde_json::to_value(description).unwrap()["memory"], link);
        let value = serde_json::to_value(&record).unwrap();
        for (field, invalid) in [
            ("/version", json!(11)),
            ("/translation/memory", json!(null)),
            ("/translation/memory/memoryId", json!("bad")),
            ("/translation/memory/origin/selected", json!("relative")),
            ("/translation/memory/origin/path", json!("relative")),
        ] {
            let mut bad = value.clone();
            *bad.pointer_mut(field).unwrap() = invalid;
            assert!(
                serde_json::from_value::<Record>(bad)
                    .unwrap()
                    .validate()
                    .is_err(),
                "{field}"
            );
        }
        let mut bad = value.clone();
        bad["review"] = json!({"reference":value["translation"],"options":vsf_application::comparison::Options::default()});
        assert!(
            serde_json::from_value::<Record>(bad)
                .unwrap()
                .validate()
                .is_err()
        );
    }

    #[test]
    fn language_recovery_preserves_legacy_bytes_and_rejects_misplaced_direction() {
        let context = crate::document::translation::Context {
            languages: vsf_application::translation::TranslationLanguages {
                source: None,
                target: Some("fr-CA".parse().unwrap()),
            },
            ..Default::default()
        };
        let bytes = Codec::Western
            .encode("1\n00:00:00,000 --> 00:00:01,000\nÉté\n\n")
            .unwrap();
        let decoding = Some(Decoding::confirmed(Codec::Western));
        let baseline = Record::encode_baseline(bytes.clone(), decoding).unwrap();
        let mut record = Record::new(None, baseline, SRT.into(), 1, 1).unwrap();
        record.set_translation(context.stored().unwrap());
        record.set_decoding(decoding);
        assert_eq!(record.version, 11);
        assert_eq!(record.original_bytes().unwrap(), bytes);
        assert_eq!(record.validate().unwrap().1.languages, context.languages);
        let mut wrong = serde_json::to_value(&record).unwrap();
        wrong["translation"]["languages"]["source"] = "es".into();
        assert!(
            serde_json::from_value::<Record>(wrong)
                .unwrap()
                .validate()
                .is_err()
        );
        let mut wrong = serde_json::to_value(&record).unwrap();
        wrong["review"] = serde_json::json!({
            "reference": wrong["translation"],
            "options": vsf_application::comparison::Options::default(),
        });
        assert!(
            serde_json::from_value::<Record>(wrong)
                .unwrap()
                .validate()
                .is_err()
        );
        record.version = 10;
        assert!(record.validate().is_err());
        record.set_translation(None);
        assert!(record.validate().unwrap().1.languages.is_empty());
    }

    #[test]
    fn recovery_with_review_and_extraction_requires_version_seven() {
        let dir = tempfile::tempdir().unwrap();
        let mut record = record(&dir.path().join("saved.srt"));
        record.set_review(Some(serde_json::from_value(serde_json::json!({"reference":null,"options":vsf_application::comparison::Options::default()})).unwrap()));
        record.set_extracted_from(Some(vsf_application::subtitle_extraction::Provenance {
            media_path: dir.path().join("video.mkv"),
            stream_index: 1,
            codec: "subrip".into(),
            language: None,
            title: None,
            suggested_name: "video.srt".into(),
        }));
        let bytes = serde_json::to_vec(&record).unwrap();
        let mut restored: Record = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(restored.version, 7);
        assert!(restored.review.is_some() && restored.extracted_from.is_some());
        restored.validate().unwrap();
        restored.version = 6;
        assert!(restored.validate().is_err());
    }
    #[test]
    fn pathless_version_two_and_legacy_version_one_records_are_validated() {
        let directory = tempfile::tempdir().unwrap();
        let old = record(&directory.path().join("original.srt"));
        let mut json = serde_json::to_value(old).unwrap();
        json.as_object_mut().unwrap().remove("resynced");
        json["version"] = 1.into();
        let legacy: Record = serde_json::from_value(json.clone()).unwrap();
        legacy.validate().unwrap();
        assert!(!legacy.resynced);
        json["source_path"] = serde_json::Value::Null;
        assert!(
            serde_json::from_value::<Record>(json.clone())
                .unwrap()
                .validate()
                .is_err()
        );
        json["version"] = 2.into();
        serde_json::from_value::<Record>(json.clone())
            .unwrap()
            .validate()
            .unwrap();
        json["source_path"] = "relative.srt".into();
        assert!(
            serde_json::from_value::<Record>(json)
                .unwrap()
                .validate()
                .is_err()
        );
    }

    #[test]
    fn live_sessions_are_excluded_and_recovery_never_changes_the_source() {
        let root = tempfile::tempdir().unwrap();
        let original = root.path().join("source.srt");
        fs::write(&original, SRT).unwrap();
        let session = Session::create(root.path()).unwrap();
        let id = session
            .directory
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        session.write(Some(&record(&original))).unwrap();
        assert!(list(root.path()).unwrap().is_empty());
        assert!(recover(root.path(), &id).is_err());
        assert!(discard(root.path(), &id).is_err());
        drop(session);
        let entries = list(root.path()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].revision, Some(9));
        fs::write(&original, "externally changed").unwrap();
        let restored = recover(root.path(), &id).unwrap().record;
        assert_eq!(restored.saved_srt, SRT);
        assert!(restored.accepted_srt.contains("edited"));
        assert_eq!(fs::read_to_string(&original).unwrap(), "externally changed");
        assert_eq!(list(root.path()).unwrap().len(), 1);
        discard(root.path(), &id).unwrap();
        assert!(list(root.path()).unwrap().is_empty());
        assert_eq!(fs::read_to_string(&original).unwrap(), "externally changed");
    }

    #[test]
    fn recovery_returns_exact_accepted_document_and_validates_both_texts() {
        use subtitle_formats::Format;
        for (format, saved, from) in [
            (Format::Srt, SRT, "café"),
            (
                Format::Ass,
                include_str!("../../tests/fixtures/subtitles/styles.ass"),
                "Red title",
            ),
            (
                Format::Ssa,
                include_str!("../../tests/fixtures/subtitles/styles.ssa"),
                "Red title",
            ),
            (
                Format::WebVtt,
                include_str!("../../tests/fixtures/subtitles/styles.vtt"),
                "Été",
            ),
        ] {
            assert!(saved.contains(from));
            let accepted = saved.replace(from, "Recovered");
            let root = tempfile::tempdir().unwrap();
            let session = Session::create(root.path()).unwrap();
            let record =
                Record::new_document(format, None, saved.into(), accepted.clone(), 1, 1).unwrap();
            session.write(Some(&record)).unwrap();
            let path = session.directory.join("snapshot.json");
            let id = session
                .directory
                .file_name()
                .unwrap()
                .to_str()
                .unwrap()
                .to_owned();
            let bytes = fs::read(&path).unwrap();
            drop(session);
            let restored = recover(root.path(), &id).unwrap();
            assert_eq!(restored.record.saved_srt, saved);
            assert_eq!(restored.parsed.source.format(), format);
            assert_eq!(
                restored
                    .parsed
                    .source
                    .serialize(&restored.parsed.document)
                    .unwrap(),
                accepted
            );
            assert_eq!(fs::read(&path).unwrap(), bytes);
            for field in ["saved_srt", "accepted_srt"] {
                let mut corrupt = serde_json::to_value(&record).unwrap();
                corrupt[field] = "invalid subtitle data".into();
                let corrupt = serde_json::to_vec(&corrupt).unwrap();
                fs::write(&path, &corrupt).unwrap();
                assert!(list(root.path()).unwrap()[0].error.is_some());
                assert!(recover(root.path(), &id).is_err());
                assert_eq!(fs::read(&path).unwrap(), corrupt);
            }
        }
    }

    #[test]
    fn styled_record_validates_format_before_replacing_checkpoint() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::create(root.path()).unwrap();
        let text = include_str!("../../tests/fixtures/subtitles/styles.ass");
        let record = Record::new_document(
            subtitle_formats::Format::Ass,
            None,
            text.into(),
            text.into(),
            1,
            1,
        )
        .unwrap();
        session.write(Some(&record)).unwrap();
        let path = session.directory.join("snapshot.json");
        let before = fs::read(&path).unwrap();
        for (version, format) in [
            (3, Some("ass")),
            (4, None),
            (4, Some("unknown")),
            (4, Some("ssa")),
            (4, Some("srt")),
        ] {
            let mut rejected = record.clone();
            rejected.version = version;
            rejected.format = format.map(str::to_owned);
            assert!(session.write(Some(&rejected)).is_err());
            assert_eq!(fs::read(&path).unwrap(), before);
        }
    }
    #[test]
    fn rejected_record_preserves_previous_snapshot_and_corruption_is_reported() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::create(root.path()).unwrap();
        let mut data = record(&root.path().join("source.srt"));
        session.write(Some(&data)).unwrap();
        let path = session.directory.join("snapshot.json");
        let previous = fs::read(&path).unwrap();
        data.version = 999;
        assert!(matches!(
            session.write(Some(&data)),
            Err(RecoveryFailure::Unsupported)
        ));
        assert_eq!(fs::read(&path).unwrap(), previous);
        let id = session
            .directory
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        assert!(matches!(
            discard(root.path(), &id),
            Err(RecoveryFailure::InUse)
        ));
        assert_eq!(fs::read(&path).unwrap(), previous);
        fs::write(&path, "broken JSON").unwrap();
        drop(session);
        let entries = list(root.path()).unwrap();
        let wire = serde_json::to_value(&entries[0]).unwrap();
        assert_eq!(wire["error"]["kind"], "unreadable");
        assert!(wire["error"]["detail"].as_str().unwrap().contains("line 1"));
        assert!(matches!(
            recover(root.path(), &id),
            Err(RecoveryFailure::Unreadable { .. })
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), "broken JSON");
        for invalid in ["../source.srt", "session-../outside", "/tmp/session-123456"] {
            assert!(discard(root.path(), invalid).is_err());
        }
    }
    #[test]
    fn normal_empty_sessions_are_removed_and_malformed_entries_do_not_hide_records() {
        let root = tempfile::tempdir().unwrap();
        let empty = Session::create(root.path()).unwrap();
        let empty_path = empty.directory.clone();
        drop(empty);
        assert!(!empty_path.exists());
        let session = Session::create(root.path()).unwrap();
        let kept = session.directory.clone();
        session
            .write(Some(&record(&root.path().join("original.srt"))))
            .unwrap();
        drop(session);
        assert!(kept.join("snapshot.json").is_file());
        fs::write(root.path().join("session-invalid"), "unrelated data").unwrap();
        let entries = list(root.path()).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries.iter().filter(|e| e.error.is_none()).count(), 1);
        assert_eq!(entries.iter().filter(|e| e.error.is_some()).count(), 1);
        let id = kept.file_name().unwrap().to_str().unwrap();
        discard(root.path(), id).unwrap();
        assert!(!kept.exists());
        assert_eq!(
            fs::read_to_string(root.path().join("session-invalid")).unwrap(),
            "unrelated data"
        );
    }
    #[test]
    fn clean_checkpoint_clears_only_its_own_record() {
        let root = tempfile::tempdir().unwrap();
        let a = Session::create(root.path()).unwrap();
        let b = Session::create(root.path()).unwrap();
        let data = record(&root.path().join("source.srt"));
        a.write(Some(&data)).unwrap();
        b.write(Some(&data)).unwrap();
        a.write(None).unwrap();
        a.write(None).unwrap();
        drop(a);
        drop(b);
        assert_eq!(list(root.path()).unwrap().len(), 1);
    }

    #[test]
    fn wide_metadata_does_not_hide_recoverable_subtitles() {
        let root = tempfile::tempdir().unwrap();
        let normal = Session::create(root.path()).unwrap();
        let unusual = Session::create(root.path()).unwrap();
        let mut data = record(&root.path().join("source.srt"));
        normal.write(Some(&data)).unwrap();
        data.revision = crate::ipc_number::MAX_SAFE_INTEGER + 1;
        data.captured_ms = crate::ipc_number::MAX_SAFE_INTEGER + 1;
        unusual.write(Some(&data)).unwrap();
        let id = unusual
            .directory
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        let snapshot_path = unusual.directory.join("snapshot.json");
        let before = fs::read(&snapshot_path).unwrap();
        drop(normal);
        drop(unusual);

        let entries = list(root.path()).unwrap();
        assert_eq!(entries.len(), 2);
        let entry = entries.iter().find(|entry| entry.id == id).unwrap();
        assert!(entry.error.is_none());
        assert_eq!(entry.captured_ms, None);
        assert_eq!(entry.revision, None);
        assert!(serde_json::to_value(&entries).is_ok());
        assert_eq!(
            recover(root.path(), &id).unwrap().record.accepted_srt,
            data.accepted_srt
        );
        assert_eq!(fs::read(snapshot_path).unwrap(), before);
    }
}

#[test]
fn recovery_rejects_mismatched_timing_groups() {
    let text = "1\n00:00:00,000 --> 00:00:03,000\nStation\n\n";
    let parsed =
        vsf_application::subtitle_file::parse_document(text.as_bytes(), Some("srt")).unwrap();
    let assignment = subtitle_core::Assignment {
        role: subtitle_core::Role::Sign,
        group: 2.try_into().unwrap(),
        locked: true,
    };
    let grouped = subtitle_core::Document::new(vec![
        parsed.document.cues()[0]
            .clone()
            .with_assignment(Some(assignment)),
    ])
    .unwrap();
    let mut record = Record::new(None, text.into(), text.into(), 1, 1).unwrap();
    record.set_groups(&grouped);
    assert_eq!(record.version, 9);
    assert_eq!(record.validate().unwrap().0.document, grouped);
    record.accepted_srt = text.replace("Station", "Elsewhere");
    assert!(record.validate().is_err());
}

#[test]
fn legacy_baseline_survives_recovery_separately_from_unicode_edits() {
    let source = "1\n00:00:00,000 --> 00:00:02,000\nCafé — 5 €\n\n";
    let edited = source.replace("Café — 5 €", "東京");
    let bytes = Codec::Western.encode(source).unwrap();
    let choice = Some(Decoding::confirmed(Codec::Western));
    let baseline = Record::encode_baseline(bytes.clone(), choice).unwrap();
    let mut record = Record::new(None, baseline, edited, 1, 1).unwrap();
    record.set_decoding(choice);
    let mut record: Record = serde_json::from_slice(&serde_json::to_vec(&record).unwrap()).unwrap();
    assert_eq!(record.original_bytes().unwrap(), bytes);
    assert_eq!(
        record.validate().unwrap().0.document.cues()[0].text(),
        "東京"
    );
    record.saved_srt.push('!');
    assert!(record.validate().is_err());
}
