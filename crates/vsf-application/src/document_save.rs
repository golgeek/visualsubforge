//! Save a loaded editor without replacing its history owner.
//!
//! This synchronous operation borrows all persistence state exclusively. Desktop
//! callers keep their document transaction locked and dispatch off the UI thread.
//! The destination lease spans baseline comparison, atomic write and publication.
use std::path::{Path, PathBuf};
use subtitle_core::Editor;
use subtitle_formats::Source;

/// Borrowed live state, not a second document/session owner. Protection flags are
/// independent of undo history; reference/copied-source paths remain caller-owned.
pub struct Session<'a> {
    pub editor: &'a mut Editor<Source>,
    /// Canonical loaded path, or no path for an untitled document.
    pub path: &'a mut Option<PathBuf>,
    pub saved_bytes: &'a mut Vec<u8>,
    pub recovered: &'a mut bool,
    pub resynced: &'a mut bool,
}

#[cfg(target_os = "macos")]
const FINDER_TAGS: &str = "com.apple.metadata:_kMDItemUserTags";

#[cfg(target_os = "macos")]
fn copy_tags(target: &Path, prepared: &crate::atomic_file::Prepared) -> std::io::Result<()> {
    use rustix::{
        fs::{XattrFlags, fsetxattr, getxattr, getxattr_query},
        io::Errno,
    };
    // An empty getxattr buffer reads zero bytes; only the query returns the size.
    let len = match getxattr_query(target, FINDER_TAGS) {
        Ok(len) => len,
        Err(Errno::NOENT | Errno::NOATTR) => return Ok(()),
        Err(e) => return Err(e.into()),
    };
    let mut tags = vec![0; len];
    let count = getxattr(target, FINDER_TAGS, &mut tags[..])?;
    let data = tags
        .get(..count)
        .ok_or(std::io::Error::other("Finder tags changed during save"))?;
    fsetxattr(
        prepared.temporary_file(),
        FINDER_TAGS,
        data,
        XattrFlags::empty(),
    )?;
    Ok(())
}
#[cfg(not(target_os = "macos"))]
fn copy_tags(_: &Path, _: &crate::atomic_file::Prepared) -> std::io::Result<()> {
    Ok(())
}

/// A metadata warning is only returned after successful publication.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum SaveWarning {
    FinderTags(String),
}

impl std::fmt::Display for SaveWarning {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::FinderTags(detail) => write!(
                f,
                "Subtitles saved. Finder tags could not be preserved: {detail}"
            ),
        }
    }
}

/// Classify failures where they occur, keeping the original diagnostic for
/// text-only callers. The save transaction and its lease have one owner.
#[derive(Debug)]
pub enum SaveError {
    ConfirmEncoding,
    Unrepresentable,
    TooLarge(String),
    ChangedOnDisk,
    Busy,
    SaveAs(&'static str),
    Protected(String),
    Format(subtitle_formats::Error),
    Directory(std::io::Error),
    Destination(String),
    Replace {
        error: std::io::Error,
        save_as: bool,
    },
    Other(String),
}

impl std::fmt::Display for SaveError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::ConfirmEncoding => {
                f.write_str("Confirm the detected encoding or save a new UTF-8 copy.")
            }
            Self::TooLarge(reason) => f.write_str(reason),
            Self::Unrepresentable => f.write_str(
                "This text cannot be preserved in the current encoding. Save a new UTF-8 copy.",
            ),
            Self::ChangedOnDisk => {
                f.write_str("Subtitle file changed on disk. Use Save As to preserve both versions")
            }
            Self::Busy => f.write_str(&crate::save_lease::AcquireError::Busy.message()),
            Self::SaveAs(message) => f.write_str(message),
            Self::Directory(error) => write!(f, "Cannot access save directory: {error}"),
            Self::Format(error) => error.fmt(f),
            Self::Protected(message) | Self::Destination(message) | Self::Other(message) => {
                f.write_str(message)
            }
            Self::Replace { error, save_as }
                if cfg!(windows) && matches!(error.raw_os_error(), Some(5 | 32 | 33)) =>
            {
                if *save_as {
                    write!(
                        f,
                        "Windows could not replace the chosen file. Use Save Subtitles As with a new filename in a writable folder. {error}"
                    )
                } else {
                    write!(
                        f,
                        "Windows could not replace the subtitle file. Close other apps using it and retry Save, or use Save Subtitles As with a new filename. {error}"
                    )
                }
            }
            Self::Replace { error, .. } => write!(f, "Cannot replace document file: {error}"),
        }
    }
}

impl std::error::Error for SaveError {}

impl From<String> for SaveError {
    fn from(message: String) -> Self {
        Self::Other(message)
    }
}

impl From<crate::new_output::Error> for SaveError {
    fn from(error: crate::new_output::Error) -> Self {
        match error {
            crate::new_output::Error::InvalidInput(message) => Self::Protected(message),
            crate::new_output::Error::Io(message) => Self::Destination(message),
        }
    }
}

impl Session<'_> {
    /// `destination = None` is ordinary Save; an explicit path is Save As.
    /// Paths in `protected` include selected and canonical reference/provenance
    /// paths. They remain protected after successful saves and reference detach.
    pub fn save<'a>(
        self,
        revision: u64,
        destination: Option<&Path>,
        protected: impl IntoIterator<Item = &'a Path>,
    ) -> Result<Option<String>, String> {
        self.save_detailed(revision, destination, protected)
            .map(|warning| warning.map(|w| w.to_string()))
            .map_err(|e| e.to_string())
    }

    pub fn save_detailed<'a>(
        self,
        revision: u64,
        destination: Option<&Path>,
        protected: impl IntoIterator<Item = &'a Path>,
    ) -> Result<Option<SaveWarning>, SaveError> {
        self.publish(revision, destination, protected, false, None, copy_tags)
    }

    pub fn save_new<'a>(
        self,
        revision: u64,
        path: &Path,
        protected: impl IntoIterator<Item = &'a Path>,
    ) -> Result<(), String> {
        self.save_new_detailed(revision, path, protected)
            .map_err(|e| e.to_string())
    }

    pub fn save_new_detailed<'a>(
        self,
        revision: u64,
        path: &Path,
        protected: impl IntoIterator<Item = &'a Path>,
    ) -> Result<(), SaveError> {
        self.publish(revision, Some(path), protected, true, None, copy_tags)
            .map(|_| ())
    }

    /// A Unicode copy always uses a new path. Ordinary saves preserve the
    /// accepted source encoding, including original bytes on a no-op.
    pub fn save_encoded<'a>(
        self,
        revision: u64,
        destination: Option<&Path>,
        protected: impl IntoIterator<Item = &'a Path>,
        source: crate::encoding::Decoding,
        utf8_copy: bool,
    ) -> Result<Option<SaveWarning>, SaveError> {
        if utf8_copy && destination.is_none() {
            return Err(SaveError::SaveAs("Choose a new UTF-8 file"));
        }
        self.publish(
            revision,
            destination,
            protected,
            utf8_copy,
            Some(source),
            copy_tags,
        )
    }

    fn publish<'a>(
        self,
        revision: u64,
        destination: Option<&Path>,
        protected: impl IntoIterator<Item = &'a Path>,
        new_file: bool,
        encoding: Option<crate::encoding::Decoding>,
        copy: impl FnOnce(&Path, &crate::atomic_file::Prepared) -> std::io::Result<()>,
    ) -> Result<Option<SaveWarning>, SaveError> {
        if revision != self.editor.revision() {
            return Err(SaveError::Other(
                "Subtitle document changed; refresh before retrying this operation".into(),
            ));
        }
        if *self.resynced && destination.is_none() {
            return Err(SaveError::SaveAs(
                "Resynchronized subtitles require Save As to a different file",
            ));
        }
        if *self.recovered && destination.is_none() {
            return Err(SaveError::SaveAs(
                "Recovered subtitles require Save As to choose a destination",
            ));
        }
        let target = match destination {
            Some(path) if new_file => {
                crate::new_output::resolve(path).map_err(|e| e.to_string())?
            }
            Some(path) => resolve_destination(path)?,
            None => self.path.clone().ok_or(SaveError::SaveAs(
                "Choose a filename with Save As for untitled subtitles",
            ))?,
        };
        if *self.resynced
            && let Some(original) = self.path.as_ref()
        {
            crate::new_output::protect_source(&target, original)?;
        }
        let protected: Vec<_> = protected.into_iter().collect();
        let check_sources = || -> Result<(), SaveError> {
            for source in &protected {
                crate::new_output::protect_source(&target, source)?;
                // A selected symlink may now lead somewhere other than its
                // captured target. Save As resolves the destination too.
                if let Ok(current) = source.canonicalize() {
                    crate::new_output::protect_source(&target, &current)?;
                    // Refuse explicit Save As aliases. An ordinary save
                    // atomically replaces the working name, leaving a distinct
                    // hard-linked reference and its original bytes intact.
                    if destination.is_some()
                        && current.is_file()
                        && target.is_file()
                        && same_file::is_same_file(&current, &target).unwrap_or(false)
                    {
                        return Err(SaveError::Protected(
                            "Choose a separate output to preserve the source file".into(),
                        ));
                    }
                }
            }
            Ok(())
        };
        check_sources()?;
        let source = self.editor.properties();
        source
            .validate_save_extension(target.extension().and_then(|s| s.to_str()))
            .map_err(SaveError::Format)?;
        let unchanged =
            !self.editor.dirty() && !*self.recovered && !*self.resynced && self.path.is_some();
        let bytes = if let Some(input) = encoding {
            if unchanged && !new_file {
                self.saved_bytes.clone()
            } else {
                if input.guessed() && !new_file {
                    return Err(SaveError::ConfirmEncoding);
                }
                let output = if new_file {
                    crate::encoding::Codec::Utf8
                } else {
                    input.codec
                };
                let text = source
                    .serialize(self.editor.document())
                    .map_err(SaveError::Format)?;
                output.encode_checked(&text).map_err(|error| match error {
                    crate::encoding::EncodeError::TooLarge(reason) => SaveError::TooLarge(reason),
                    crate::encoding::EncodeError::Unrepresentable => SaveError::Unrepresentable,
                })?
            }
        } else {
            source
                .serialize(self.editor.document())
                .map_err(SaveError::Format)?
                .into_bytes()
        };
        crate::srt_limits::validate_size(bytes.len()).map_err(SaveError::TooLarge)?;
        let _lease = crate::save_lease::acquire_detailed(&target, std::time::Duration::ZERO)
            .map_err(|e| match e {
                crate::save_lease::AcquireError::Busy => SaveError::Busy,
                crate::save_lease::AcquireError::Other(message) => SaveError::Destination(message),
            })?;
        if self.path.as_ref() == Some(&target)
            && crate::subtitle_file::read(&target)? != *self.saved_bytes
        {
            return Err(SaveError::ChangedOnDisk);
        }
        let prepared = crate::atomic_file::prepare(&target, &bytes)?;
        let warning = if new_file {
            None
        } else {
            copy(&target, &prepared)
                .err()
                .map(|e| SaveWarning::FinderTags(e.to_string()))
        };
        check_sources()?;
        if new_file {
            prepared.commit_new()?;
        } else {
            // The replacement failed before publication. Leave the editor dirty.
            // A user retry repeats the full lease and saved-byte checks.
            prepared
                .commit_checked()
                .map_err(|error| SaveError::Replace {
                    error,
                    save_as: destination.is_some(),
                })?;
        }
        // The exclusive borrow keeps the checked revision current through IO.
        // Only successful publication changes the saved identity or persistence fields.
        self.editor
            .mark_saved(revision)
            .map_err(|error| error.to_string())?;
        *self.path = Some(target);
        *self.saved_bytes = bytes;
        *self.recovered = false;
        *self.resynced = false;
        Ok(warning)
    }
}

/// Resolve the parent and any existing symlink before destination comparisons.
pub fn resolve_path(path: &Path) -> Result<PathBuf, String> {
    resolve_destination(path).map_err(|error| error.to_string())
}

fn resolve_destination(path: &Path) -> Result<PathBuf, SaveError> {
    let name = path
        .file_name()
        .ok_or_else(|| SaveError::Destination("Choose a subtitle filename".into()))?;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let target = parent
        .canonicalize()
        .map_err(SaveError::Directory)?
        .join(name);
    // Resolve an existing symlink, preserving its meaning when saving through it.
    match std::fs::symlink_metadata(&target) {
        Ok(_) => target.canonicalize().map_err(|e| {
            format!(
                "Cannot resolve subtitle save destination {}: {e}",
                target.display()
            )
        }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(target),
        Err(e) => Err(format!(
            "Cannot inspect subtitle save destination {}: {e}",
            target.display()
        )),
    }
    .map_err(SaveError::Destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use subtitle_core::{CueId, Edit, Milliseconds};

    const ORIGINAL: &str = "1\n00:00:01,000 --> 00:00:02,000\nOriginal\n\n";

    #[test]
    fn legacy_noop_guess_confirmation_and_failed_encoding_preserve_source() {
        use crate::encoding::{Codec, Decoding};
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("input.srt");
        let text = "007\r\n00:00:01,000 --> 00:00:02,000\r\nCafé";
        let bytes = Codec::Western.encode(text).unwrap();
        fs::write(&path, &bytes).unwrap();
        let (parsed, choice) =
            crate::subtitle_file::import_document(&bytes, Some("srt"), None).unwrap();
        let mut state = State {
            editor: Editor::with_properties(parsed.document, parsed.source),
            path: Some(path.clone()),
            bytes: bytes.clone(),
            recovered: false,
            resynced: false,
        };
        state
            .session()
            .save_encoded(0, None, [], choice, false)
            .unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let change = |text: &str| Edit::Text {
            id: CueId(1),
            start: Milliseconds::new(1000).unwrap(),
            end: Milliseconds::new(2000).unwrap(),
            text: text.into(),
        };
        state
            .editor
            .apply_edit(0, change("Café — 5 €"), |_| Ok(()))
            .unwrap();
        assert!(
            state
                .session()
                .save_encoded(1, None, [], choice, false)
                .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let confirmed = Decoding::confirmed(Codec::Western);
        state
            .session()
            .save_encoded(1, None, [], confirmed, false)
            .unwrap();
        let saved = fs::read(&path).unwrap();
        assert!(
            Codec::Western
                .decode(&saved)
                .unwrap()
                .contains("Café — 5 €")
        );
        state
            .editor
            .apply_edit(1, change("Tōkyō"), |_| Ok(()))
            .unwrap();
        assert!(
            state
                .session()
                .save_encoded(2, None, [], confirmed, false)
                .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), saved);
        assert!(state.editor.dirty());
        let target = root.path().join("unicode.srt");
        state
            .session()
            .save_encoded(2, Some(&target), [], confirmed, true)
            .unwrap();
        assert!(fs::read_to_string(target).unwrap().contains("Tōkyō"));
        assert_eq!(fs::read(&path).unwrap(), saved);
    }

    struct State {
        editor: Editor<Source>,
        path: Option<PathBuf>,
        bytes: Vec<u8>,
        recovered: bool,
        resynced: bool,
    }
    impl State {
        fn new(path: Option<PathBuf>) -> Self {
            let parsed =
                crate::subtitle_file::parse_document(ORIGINAL.as_bytes(), Some("srt")).unwrap();
            let mut editor = Editor::with_properties(parsed.document, parsed.source);
            editor
                .apply_edit(
                    0,
                    Edit::Text {
                        id: CueId(1),
                        start: Milliseconds::new(1000).unwrap(),
                        end: Milliseconds::new(2000).unwrap(),
                        text: "Edited".into(),
                    },
                    |_| Ok(()),
                )
                .unwrap();
            Self {
                editor,
                path,
                bytes: ORIGINAL.as_bytes().to_vec(),
                recovered: false,
                resynced: false,
            }
        }
        fn session(&mut self) -> Session<'_> {
            Session {
                editor: &mut self.editor,
                path: &mut self.path,
                saved_bytes: &mut self.bytes,
                recovered: &mut self.recovered,
                resynced: &mut self.resynced,
            }
        }
        fn save(
            &mut self,
            revision: u64,
            target: Option<&Path>,
            protected: &[&Path],
        ) -> Result<Option<String>, String> {
            self.session()
                .save(revision, target, protected.iter().copied())
        }
        fn persistence(&self) -> (Option<PathBuf>, Vec<u8>, bool, bool) {
            (
                self.path.clone(),
                self.bytes.clone(),
                self.recovered,
                self.resynced,
            )
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn finder_tags_follow_overwrite_and_failed_save_preserves_original() {
        use rustix::fs::{XattrFlags, getxattr, setxattr};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("existing.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let tags = b"opaque tag property list bytes";
        setxattr(&path, FINDER_TAGS, tags, XattrFlags::empty()).unwrap();
        setxattr(&path, "example.unrelated", b"private", XattrFlags::empty()).unwrap();
        let mut state = State::new(Some(path.clone()));
        assert!(state.save(0, None, &[]).is_err());
        assert_eq!(fs::read(&path).unwrap(), ORIGINAL.as_bytes());
        assert!(state.save(1, None, &[]).unwrap().is_none());
        let mut buf = [0; 128];
        let len = getxattr(&path, FINDER_TAGS, &mut buf[..]).unwrap();
        assert_eq!(&buf[..len], tags);
        assert_eq!(
            getxattr(&path, "example.unrelated", &mut buf[..]),
            Err(rustix::io::Errno::NOATTR)
        );
        let new = dir.path().join("new.srt");
        state.save(1, Some(&new), &[]).unwrap();
        assert_eq!(
            getxattr(&new, FINDER_TAGS, &mut buf[..]),
            Err(rustix::io::Errno::NOATTR)
        );
    }
    #[test]
    fn rechecks_protected_file_identity_after_staging_before_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("existing.srt");
        let protected = dir.path().join("offline.vsftm");
        fs::write(&target, ORIGINAL).unwrap();
        let mut state = State::new(Some(target.clone()));
        let before = state.persistence();
        let result = state.session().publish(
            1,
            Some(&target),
            [protected.as_path()],
            false,
            None,
            |_, _| {
                fs::hard_link(&target, &protected).unwrap();
                Ok(())
            },
        );
        assert!(matches!(result, Err(SaveError::Protected(_))));
        assert_eq!(before, state.persistence());
        assert!(state.editor.dirty());
        assert_eq!(fs::read(&target).unwrap(), ORIGINAL.as_bytes());
        assert!(same_file::is_same_file(&target, &protected).unwrap());
    }

    #[test]
    fn tag_failure_warns_after_successful_publication() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("existing.srt");
        fs::write(&path, ORIGINAL).unwrap();
        let mut state = State::new(Some(path.clone()));
        let warning = Session {
            editor: &mut state.editor,
            path: &mut state.path,
            saved_bytes: &mut state.bytes,
            recovered: &mut state.recovered,
            resynced: &mut state.resynced,
        }
        .publish(1, None, [], false, None, |_, _| {
            Err(std::io::Error::other("tag copy refused"))
        })
        .unwrap()
        .unwrap();
        assert_eq!(
            warning.to_string(),
            "Subtitles saved. Finder tags could not be preserved: tag copy refused"
        );
        assert_eq!(
            serde_json::to_value(warning).unwrap(),
            serde_json::json!({
                "kind": "finderTags", "detail": "tag copy refused"
            })
        );
        assert!(!state.editor.dirty());
        assert!(fs::read_to_string(path).unwrap().contains("Edited"));
    }
    #[cfg(unix)]
    #[test]
    fn dangling_save_as_preserves_link_and_editor_save_point() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.srt");
        fs::write(&source, ORIGINAL).unwrap();
        let link = dir.path().join("alias.srt");
        std::os::unix::fs::symlink("target.srt", &link).unwrap();
        let target = dir.path().join("target.srt");
        let mut state = State::new(Some(source.clone()));
        let before = state.persistence();
        assert!(state.save(1, Some(&link), &[]).is_err());
        assert_eq!(fs::read_link(&link).unwrap(), Path::new("target.srt"));
        assert!(!target.exists());
        assert_eq!(state.persistence(), before);
        assert!(state.editor.dirty() && state.editor.can_undo());
        assert_eq!(fs::read_to_string(&source).unwrap(), ORIGINAL);

        fs::write(&target, ORIGINAL).unwrap();
        state.save(1, Some(&link), &[]).unwrap();
        assert_eq!(fs::read_link(&link).unwrap(), Path::new("target.srt"));
        assert_eq!(fs::read(target).unwrap(), state.bytes);
        assert!(!state.editor.dirty());
        let new_path = dir.path().join("new.srt");
        state.save(1, Some(&new_path), &[]).unwrap();
        assert_eq!(fs::read(new_path).unwrap(), state.bytes);
    }

    #[cfg(windows)]
    #[test]
    fn locked_subtitles_keep_edits_and_retry_rechecks_the_file() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap().join("locked.srt");
        for changed in [false, true] {
            fs::write(&path, ORIGINAL).unwrap();
            let mut state = State::new(Some(path.clone()));
            state.editor.undo(1).unwrap();
            state.editor.redo(2).unwrap();
            let before = state.persistence();
            // FILE_SHARE_READ | FILE_SHARE_WRITE allows comparison but blocks replacement.
            let reader = fs::OpenOptions::new()
                .read(true)
                .share_mode(3)
                .open(&path)
                .unwrap();
            for _ in 0..2 {
                let error = state.save(3, None, &[]).unwrap_err();
                assert!(error.contains("retry Save"), "{error}");
                assert_eq!(fs::read(&path).unwrap(), ORIGINAL.as_bytes());
                assert_eq!(state.persistence(), before);
                assert!(state.editor.dirty() && state.editor.can_undo());
                assert_eq!(state.editor.document().cues()[0].text(), "Edited");
            }
            let error = state.save(3, Some(&path), &[]).unwrap_err();
            assert!(error.contains("Save Subtitles As") && !error.contains("retry Save"));
            assert_eq!(state.persistence(), before);
            drop(reader);
            if changed {
                fs::write(&path, "External edit").unwrap();
                assert!(
                    state
                        .save(3, None, &[])
                        .unwrap_err()
                        .contains("changed on disk")
                );
                assert_eq!(fs::read_to_string(&path).unwrap(), "External edit");
                assert_eq!(state.persistence(), before);
                assert!(state.editor.dirty() && state.editor.can_undo());
            } else {
                state.save(3, None, &[]).unwrap();
                assert!(!state.editor.dirty() && state.editor.can_undo());
                let reopened = crate::subtitle_file::parse(&fs::read(&path).unwrap()).unwrap();
                assert_eq!(reopened.document.cues()[0].text(), "Edited");
            }
        }
    }

    #[test]
    fn ordinary_save_and_save_as_keep_history_and_saved_identity() {
        let directory = tempfile::tempdir().unwrap();
        let dir = directory.path().canonicalize().unwrap();
        let source = dir.join("source.srt");
        fs::write(&source, ORIGINAL).unwrap();
        let mut state = State::new(Some(source.clone()));
        state.save(1, None, &[]).unwrap();
        let saved = state.bytes.clone();
        assert_eq!(fs::read(&source).unwrap(), saved);
        assert!(!state.editor.dirty());
        state.editor.undo(1).unwrap();
        assert!(state.editor.dirty());
        state.editor.redo(2).unwrap();
        assert!(!state.editor.dirty());
        let copy = dir.join("copy.srt");
        state.save(3, Some(&copy), &[]).unwrap();
        assert_eq!(state.path.as_ref(), Some(&copy));
        assert_eq!(fs::read(copy).unwrap(), saved);
        assert!(state.editor.can_undo());
    }

    #[test]
    fn protected_and_untitled_states_require_explicit_destination() {
        let directory = tempfile::tempdir().unwrap();
        let dir = directory.path().canonicalize().unwrap();
        let source = dir.join("source.srt");
        fs::write(&source, ORIGINAL).unwrap();
        for (path, recovered, resynced) in [
            (None, false, false),
            (Some(source.clone()), true, false),
            (Some(source.clone()), false, true),
            (Some(source.clone()), true, true),
        ] {
            let mut state = State::new(path);
            state.recovered = recovered;
            state.resynced = resynced;
            let before = state.persistence();
            assert!(state.save(1, None, &[]).is_err());
            if resynced {
                assert!(state.save(1, Some(&source), &[]).is_err());
            }
            assert_eq!(state.persistence(), before);
            let output = dir.join("output.srt");
            state.save(1, Some(&output), &[]).unwrap();
            assert!(!state.recovered && !state.resynced && !state.editor.dirty());
            assert_eq!(state.path.as_ref(), Some(&output));
            assert_eq!(fs::read(output).unwrap(), state.bytes);
        }
        // Recovery permits explicitly choosing an unchanged original.
        let mut state = State::new(Some(source.clone()));
        state.recovered = true;
        state.save(1, Some(&source), &[]).unwrap();
    }

    #[test]
    fn resync_save_as_protects_equivalent_names_after_source_removal() {
        let directory = tempfile::tempdir().unwrap();
        let parent = directory.path().canonicalize().unwrap();
        let source = parent.join("Original-é.srt");
        fs::write(&source, ORIGINAL).unwrap();
        let mut state = State::new(Some(source.clone()));
        state.resynced = true;
        fs::remove_file(&source).unwrap();
        let before = state.persistence();
        let aliases = [
            parent.join("ORIGINAL-é.srt"),
            parent.join("Original-e\u{301}.srt"),
        ];
        #[cfg(unix)]
        let aliases = {
            let alias_dir = parent.join("linked-parent");
            std::os::unix::fs::symlink(&parent, &alias_dir).unwrap();
            aliases
                .into_iter()
                .chain([alias_dir.join("original-e\u{301}.SRT")])
        };
        for alias in aliases {
            assert!(
                state
                    .save(1, Some(&alias), &[])
                    .unwrap_err()
                    .contains("preserve the original")
            );
            assert!(
                state
                    .session()
                    .save_new(1, &alias, [])
                    .unwrap_err()
                    .contains("preserve the original")
            );
            assert!(!alias.exists());
            assert_eq!(state.persistence(), before);
            assert_eq!(state.editor.revision(), 1);
            assert!(state.editor.dirty() && state.editor.can_undo());
        }
        let output = parent.join("Resynced.srt");
        state.save(1, Some(&output), &[]).unwrap();
        assert_eq!(fs::read(output).unwrap(), state.bytes);
        assert!(!source.exists() && !state.resynced && !state.editor.dirty());
    }

    #[test]
    fn reference_and_deleted_copy_provenance_remain_protected_after_save() {
        let directory = tempfile::tempdir().unwrap();
        let dir = directory.path().canonicalize().unwrap();
        let reference = dir.join("reference.srt");
        let copied = dir.join("copied.srt");
        fs::write(&reference, ORIGINAL).unwrap();
        let mut state = State::new(None);
        for path in [&reference, &copied] {
            assert!(state.save(1, Some(path), &[&reference, &copied]).is_err());
        }
        let output = dir.join("output.srt");
        state
            .save(1, Some(&output), &[&reference, &copied])
            .unwrap();
        for path in [&reference, &copied] {
            assert!(state.save(1, Some(path), &[&reference, &copied]).is_err());
        }
        assert_eq!(fs::read_to_string(reference).unwrap(), ORIGINAL);
        assert!(!copied.exists());
        assert_eq!(state.path, Some(output));
    }

    #[test]
    fn stale_conflicting_and_failed_saves_preserve_persistence_and_redo() {
        let directory = tempfile::tempdir().unwrap();
        let dir = directory.path().canonicalize().unwrap();
        let source = dir.join("source.srt");
        fs::write(&source, ORIGINAL).unwrap();
        let mut state = State::new(Some(source.clone()));
        state.recovered = true;
        state.editor.undo(1).unwrap();
        let before = state.persistence();
        let output = dir.join("output.srt");
        assert!(state.save(1, Some(&output), &[]).is_err());
        assert!(!output.exists());
        assert!(
            state
                .save(2, Some(&dir.join("missing/output.srt")), &[])
                .is_err()
        );
        let directory = dir.join("directory.srt");
        fs::create_dir(&directory).unwrap();
        assert!(state.save(2, Some(&directory), &[]).is_err());
        fs::write(&source, "external").unwrap();
        assert!(
            state
                .save(2, Some(&source), &[])
                .unwrap_err()
                .contains("changed on disk")
        );
        assert_eq!(state.persistence(), before);
        assert_eq!(state.editor.revision(), 2);
        assert!(!state.editor.dirty() && state.editor.can_redo());
        state.editor.redo(2).unwrap();
        assert_eq!(state.editor.document().cues()[0].text(), "Edited");
        assert_eq!(fs::read_to_string(source).unwrap(), "external");
    }
}
