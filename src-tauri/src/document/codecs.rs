//! Decoding belongs to the disk baseline. Changing it is never an editor
//! text command. Reopen validates the original bytes before replacing history.
use super::*;
use sha2::{Digest, Sha256};
use vsf_application::encoding::{self, Codec, Decoding, EncodingSample, Evidence};

#[derive(Clone, Debug, Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
pub struct SourceEncoding {
    codec: Codec,
    sha256: String,
}
impl SourceEncoding {
    pub(crate) fn matches(&self, bytes: &[u8]) -> bool {
        self.sha256 == format!("{:x}", Sha256::digest(bytes))
    }
    pub(crate) fn codec(&self) -> Codec {
        self.codec
    }
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum EncodingChange {
    Review {
        path: String,
        discard: bool,
        encoding: SourceEncoding,
    },
    Project {
        path: String,
        discard: bool,
        encoding: SourceEncoding,
    },
    Confirm {
        codec: Codec,
    },
    Reopen {
        codec: Codec,
        backup: Option<String>,
    },
    Utf8Copy {
        path: String,
    },
}

pub(crate) type ProjectSource<'a> = (
    Option<assignments::TimingGroups>,
    Option<SourceEncoding>,
    super::studio::Studio<'a>,
);

impl Documents {
    pub(crate) fn confirmed_source(&self, path: &Path) -> Option<SourceEncoding> {
        let store = self.0.lock().ok()?;
        let loaded = store.loaded.as_ref()?;
        (loaded.path.as_deref() == Some(path))
            .then(|| loaded.project_encoding())
            .flatten()
    }
}

impl Loaded {
    pub(super) fn project_encoding(&self) -> Option<SourceEncoding> {
        let choice = self.decoding?;
        (self.path.is_some() && choice.evidence == Evidence::Confirmed).then(|| SourceEncoding {
            codec: choice.codec,
            sha256: format!("{:x}", Sha256::digest(&self.saved_bytes)),
        })
    }

    fn reopen(&mut self, codec: Codec, backup: Option<String>) -> Result<()> {
        if self.recovered
            || self.resynced
            || self.source().format() == subtitle_formats::Format::WebVtt
            || self.decoding.is_none()
        {
            return Err("This document cannot be reopened from its disk baseline.".into());
        }
        let path = self.path.as_deref().ok_or("Save subtitles first.")?;
        let (mut parsed, choice) = vsf_application::subtitle_file::import_document(
            &self.saved_bytes,
            Some(self.source().format().extension()),
            Some(codec),
        )?;
        let dirty = self.subtitle_dirty();
        if dirty && backup.is_none() {
            return Err("Save your edits to a new file before reopening.".into());
        }
        // Never attach project rows to a different cue after a structural edit.
        if self
            .editor
            .document()
            .cues()
            .iter()
            .any(|c| c.assignment().is_some())
        {
            if !self
                .editor
                .document()
                .cues()
                .iter()
                .map(|c| c.id())
                .eq(parsed.document.cues().iter().map(|c| c.id()))
            {
                return Err(
                    "Save the changed cue order and timing groups before reopening.".into(),
                );
            }
            if let Some(groups) =
                assignments::TimingGroups::capture(self.editor.document(), &self.saved_bytes)
            {
                parsed.document = groups.restore(&parsed.document, &self.saved_bytes)?;
            }
        }
        if let Some(backup) = backup {
            let target = vsf_application::new_output::resolve(Path::new(&backup))
                .map_err(|e| e.to_string())?;
            for protected in std::iter::once(path)
                .chain(self.translation.protected_paths())
                .chain(self.review.reference.protected_paths())
            {
                vsf_application::new_output::protect_source(&target, protected)
                    .map_err(|e| e.to_string())?;
            }
            self.source()
                .validate_save_extension(target.extension().and_then(|e| e.to_str()))?;
            let text = self.source().serialize(self.editor.document())?;
            vsf_application::atomic_file::prepare(&target, text.as_bytes())?.commit_new()?;
        }
        let was_dirty = self.groups_dirty();
        let grouped = parsed
            .document
            .cues()
            .iter()
            .any(|c| c.assignment().is_some());
        self.editor = Editor::with_properties(parsed.document, parsed.source);
        if grouped && !was_dirty {
            self.published_groups(true)
        }
        self.review.reset_baseline(self.editor.document().cues());
        self.decoding = Some(choice);
        Ok(())
    }
}

impl Store {
    pub(super) fn encoding_change(
        &mut self,
        change: EncodingChange,
        revision: u64,
    ) -> std::result::Result<(), CommandError> {
        let loaded = self.loaded_mut()?;
        match change {
            EncodingChange::Review { .. } => {
                return Err("Select the comparison files again.".to_string().into());
            }
            EncodingChange::Project { .. } => {
                return Err("Open the project again.".to_string().into());
            }
            EncodingChange::Confirm { codec } => {
                let current = loaded
                    .decoding
                    .ok_or_else(|| "Open a subtitle file first".to_owned())?;
                if current.codec != codec {
                    return Err("Check the original encoding again.".to_string().into());
                }
                loaded.decoding = Some(Decoding::confirmed(codec));
            }
            EncodingChange::Reopen { codec, backup } => {
                loaded.reopen(codec, backup)?;
                self.generation += 1;
            }
            EncodingChange::Utf8Copy { path } => {
                let input = loaded.decoding.unwrap_or_default();
                if let Some(original) = &loaded.path {
                    vsf_application::new_output::protect_source(Path::new(&path), original)
                        .map_err(|e| e.to_string())?;
                }
                let protected = loaded
                    .translation
                    .protected_paths()
                    .chain(loaded.review.reference.protected_paths())
                    .chain(
                        loaded
                            .extracted_from
                            .as_ref()
                            .map(|o| o.media_path.as_path()),
                    );
                vsf_application::document_save::Session {
                    editor: &mut loaded.editor,
                    path: &mut loaded.path,
                    saved_bytes: &mut loaded.saved_bytes,
                    recovered: &mut loaded.recovered,
                    resynced: &mut loaded.resynced,
                }
                .save_encoded(revision, Some(Path::new(&path)), protected, input, true)
                .map_err(CommandError::save)?;
                loaded.decoding = Some(Decoding::default());
                self.save_warning = None;
            }
        }
        Ok(())
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn encoding_samples(
    documents: tauri::State<'_, Documents>,
    generation: crate::ipc_number::SafeU64,
    revision: crate::ipc_number::SafeU64,
) -> Result<Vec<EncodingSample>> {
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = {
            let store = documents
                .0
                .lock()
                .map_err(|_| "Document state unavailable")?;
            store
                .check_version(generation.get(), revision.get())
                .map_err(|_| "stale")?;
            store.loaded.as_ref().ok_or("stale")?.saved_bytes.clone()
        };
        Ok(encoding::samples(&bytes))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn reopening_a_dirty_guess_is_transactional_and_project_choices_follow_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("episode.srt");
        let backup = dir.path().join("backup.srt");
        let source = "1\r\n00:00:00,000 --> 00:00:02,000\r\nPříští vlak\r\n\r\n";
        let bytes = Codec::Central.encode(source).unwrap();
        fs::write(&file, &bytes).unwrap();
        let docs = Documents::default();
        let displayed = docs
            .apply(
                Action::Open {
                    path: file.display().to_string(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        assert!(displayed.decoding.unwrap().guessed());
        let change = |change| Action::ChangeEncoding { change };
        let wrong = docs
            .apply(
                change(EncodingChange::Reopen {
                    codec: Codec::Western,
                    backup: None,
                }),
                displayed.generation,
                displayed.revision,
            )
            .unwrap();
        assert_eq!(wrong.cues[0].text, "Pøíští vlak");
        let edit = docs
            .apply(
                Action::Edit {
                    cue_id: wrong.cues[0].id,
                    start_ms: 0,
                    end_ms: 2000,
                    text: "東京".into(),
                },
                wrong.generation,
                wrong.revision,
            )
            .unwrap();
        let reopen = |path| {
            docs.apply(
                change(EncodingChange::Reopen {
                    codec: Codec::Central,
                    backup: path,
                }),
                edit.generation,
                edit.revision,
            )
        };
        assert!(reopen(None).is_err());
        assert!(reopen(Some(file.display().to_string())).is_err());
        assert_eq!(
            docs.apply(Action::Status, 0, 0).unwrap().cues[0].text,
            "東京"
        );
        let right = reopen(Some(backup.display().to_string())).unwrap();
        assert!(fs::read_to_string(&backup).unwrap().contains("東京"));
        assert!(!right.dirty && !right.can_undo);
        assert_eq!(right.cues[0].text, "Příští vlak");
        assert_eq!(fs::read(&file).unwrap(), bytes);
        let encoding = docs
            .0
            .lock()
            .unwrap()
            .loaded
            .as_ref()
            .unwrap()
            .project_encoding()
            .unwrap();
        let restore = || {
            Documents::default()
                .apply(
                    change(EncodingChange::Project {
                        path: file.display().to_string(),
                        discard: false,
                        encoding: encoding.clone(),
                    }),
                    0,
                    0,
                )
                .unwrap()
        };
        assert_eq!(
            restore().decoding,
            Some(Decoding::confirmed(Codec::Central))
        );
        fs::write(&file, source).unwrap();
        assert_eq!(restore().decoding.unwrap().codec, Codec::Utf8);
        assert!(
            docs.apply(
                Action::Save { path: None },
                right.generation,
                right.revision
            )
            .is_err()
        );
        assert_eq!(fs::read_to_string(file).unwrap(), source);
    }
}
