//! A link identifies a logical memory across saves. It grants no read or
//! write authority and does not retain a publication, rows or an open handle.
use super::*;
use vsf_application::{translation_memory, translation_memory_file::Memory};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Link {
    pub(super) origin: context::Origin,
    pub(super) memory_id: String,
}

pub(super) fn validate_id(id: &str) -> Result<()> {
    if !translation_memory::valid_id(id) {
        return Err("Invalid translation memory ID".into());
    }
    Ok(())
}

impl Link {
    pub(super) fn validate(&self) -> Result<()> {
        validate_id(&self.memory_id)?;
        self.origin.validate()?;
        for path in [&self.origin.selected, &self.origin.path] {
            if path.file_name().is_none() || path.to_str().is_none_or(|p| p.contains('\0')) {
                return Err("Choose a translation memory filename".into());
            }
        }
        Ok(())
    }

    pub(super) fn path(&self) -> String {
        self.origin.selected.to_string_lossy().into_owned()
    }

    pub(super) fn load(
        path: &Path,
        expected: Option<&str>,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let memory = Memory::open(path, checkpoint)?;
        let id = &memory.publication().memory_id;
        if expected.is_some_and(|expected| expected != id) {
            return Err(
                "Different translation memory. Locate the original or attach a new memory.".into(),
            );
        }
        Self::from_memory(&memory)
    }

    fn from_memory(memory: &Memory) -> Result<Self> {
        let (selected, resolved) = memory.paths();
        let link = Self {
            origin: context::Origin {
                path: resolved.into(),
                selected: selected.into(),
            },
            memory_id: memory.publication().memory_id.clone(),
        };
        link.validate()?;
        Ok(link)
    }

    pub(super) fn verify(&self, checkpoint: impl FnMut() -> Result<()>) -> Result<()> {
        let current = Self::load(&self.origin.selected, Some(&self.memory_id), checkpoint)?;
        if current.origin.path != self.origin.path {
            return Err("Translation memory moved. Choose the file again.".into());
        }
        Ok(())
    }
}

impl Loaded {
    pub(super) fn memory_sources(&self) -> Vec<PathBuf> {
        self.path
            .iter()
            .map(PathBuf::as_path)
            .chain(self.translation.protected_paths())
            .chain(self.review.reference.protected_paths())
            .chain(self.extracted_from.as_ref().map(|o| o.media_path.as_path()))
            .map(Path::to_owned)
            .collect()
    }
}

// Preparing the new name is read-only. Even a ready job can be abandoned.
#[derive(Clone)]
pub(super) struct Creation {
    origin: context::Origin,
    capture: CheckpointKey,
    protected: Vec<PathBuf>,
}

impl Creation {
    pub(super) fn prepare(
        path: String,
        capture: CheckpointKey,
        protected: Vec<PathBuf>,
    ) -> Result<Self> {
        if !path.ends_with(".vsftm") {
            return Err("Choose a new .vsftm file".into());
        }
        let selected = PathBuf::from(path);
        if !selected.is_absolute() || selected.extension() != Some("vsftm".as_ref()) {
            return Err("Choose a new .vsftm file".into());
        }
        let path = vsf_application::new_output::resolve(&selected).map_err(|e| e.to_string())?;
        let origin = context::Origin { selected, path };
        origin.validate()?;
        Ok(Self {
            origin,
            capture,
            protected,
        })
    }

    pub(super) fn publish(
        self,
        docs: &Documents,
        id: u64,
        key: Key,
        cancel: &AtomicBool,
        prepared_hook: impl FnOnce() -> Result<()>,
    ) -> Result<Reply> {
        let start = Instant::now();
        let admit = || {
            let store = docs.0.lock().map_err(|_| "Document state unavailable")?;
            store.check_translation_key(key)?;
            if self.capture != store.checkpoint_key()
                || !store
                    .translation
                    .job
                    .as_ref()
                    .is_some_and(|job| job.id == id && job.accepting && !job.stale)
            {
                return Err("Project changed. Choose a new translation memory again.".to_string());
            }
            checkpoint(cancel, start)?;
            Ok(store)
        };
        // Refuse stale jobs before creating even a lease. Repeat at publication
        // since a Save As can change the protected paths without a cue edit.
        drop(admit()?);
        let resolved = vsf_application::new_output::resolve(&self.origin.selected)
            .map_err(|e| e.to_string())?;
        if resolved != self.origin.path {
            return Err("The translation memory folder changed".into());
        }
        let (_memory, (mut store, link, epoch)) = Memory::create_guarded(
            &self.origin.selected,
            &self.protected,
            || checkpoint(cancel, start),
            |memory| {
                let link = Link::from_memory(memory)?;
                if link.origin.path != self.origin.path {
                    return Err("The translation memory folder changed".into());
                }
                prepared_hook()?;
                let store = admit()?;
                let epoch = store.translation.next_epoch()?;
                Ok((store, link, epoch))
            },
        )?;
        let loaded = store.loaded_mut()?;
        loaded.translation.memory = Some(link);
        loaded.translation.dirty = true;
        store.translation.epoch = epoch;
        if let Some(job) = store.translation.job.as_mut() {
            job.accepting = false;
            job.accepted = true;
            job.result = None;
        }
        store.invalidate_checks();
        store.translation_reply(None)
    }
}
