//! The document owner captures accepted state and commits an immutable proposal.
//! Media/job identity is checked by the resync owner before taking this lock.
use super::*;
use crate::project::{ProjectSaveFailure, SaveResult};
use vsf_application::resync::{Proposal, SubtitleSnapshot};

#[derive(Clone)]
pub(crate) struct Capture {
    key: CheckpointKey,
    pub snapshot: SubtitleSnapshot,
}

impl Documents {
    pub(crate) fn capture_resync(&self, generation: u64, revision: u64) -> Result<Capture> {
        let store = self.0.lock().map_err(|_| "Document worker unavailable")?;
        let key = store.checkpoint_key();
        if key.generation != generation || key.revision != revision {
            return Err("Subtitle document changed before analysis started".into());
        }
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        let snapshot =
            SubtitleSnapshot::new(loaded.editor.document().clone(), loaded.source().clone())
                .map_err(|e| e.to_string())?;
        Ok(Capture { key, snapshot })
    }

    pub(crate) fn resync_is_current(&self, capture: &Capture) -> bool {
        self.0
            .lock()
            .is_ok_and(|store| store.checkpoint_key() == capture.key)
    }

    pub(crate) fn accept_resync(&self, capture: &Capture, proposal: &Proposal) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "Document worker unavailable")?;
        if store.checkpoint_key() != capture.key
            || proposal.snapshot().sha256() != capture.snapshot.sha256()
        {
            return Err("Subtitles changed after analysis; analyze again".into());
        }
        let loaded = store.loaded_mut()?;
        let edit = proposal
            .edit(loaded.editor.document())
            .map_err(|e| e.to_string())?;
        // Reuse the domain transaction and accepted source-format size policy. Only a
        // successful edit may change save protection; a no-op still requires
        // a new destination, but does not manufacture an undo entry.
        loaded.apply_edit(capture.key.revision, edit)?;
        loaded.resynced = true;
        store.invalidate_checks();
        Ok(store.snapshot())
    }

    /// Serialize project publication with document replacement, Save As and
    /// retiming. Call on a blocking worker; lock order is document then project.
    /// A successful project write must refer to the current saved subtitle path,
    /// never the protected source of an unexported resync proposal.
    pub(crate) fn with_project_subtitle<T>(
        &self,
        path: Option<&Path>,
        publish: impl FnOnce(
            &crate::quality_profile::Context,
            Option<subtitle_formats::Format>,
            &translation::Context,
            &super::review::Context,
            super::codecs::ProjectSource,
        ) -> SaveResult<T>,
    ) -> SaveResult<T> {
        let mut store = self.0.lock().map_err(|_| "Document worker unavailable")?;
        store.with_project_subtitle(path, publish)
    }
}

impl Store {
    pub(crate) fn with_project_subtitle<T>(
        &mut self,
        path: Option<&Path>,
        publish: impl FnOnce(
            &crate::quality_profile::Context,
            Option<subtitle_formats::Format>,
            &translation::Context,
            &super::review::Context,
            super::codecs::ProjectSource,
        ) -> SaveResult<T>,
    ) -> SaveResult<T> {
        if self
            .loaded
            .as_ref()
            .is_some_and(|loaded| !loaded.translation.is_empty() && loaded.path.is_none())
        {
            return Err(ProjectSaveFailure::TranslationTarget);
        }
        if self.loaded.as_ref().is_some_and(|loaded| loaded.resynced) {
            return Err(ProjectSaveFailure::Resynced);
        }
        if self
            .loaded
            .as_ref()
            .and_then(|loaded| loaded.path.as_deref())
            != path
        {
            return Err(ProjectSaveFailure::SubtitleChanged);
        }
        let empty = translation::Context::default();
        let empty_review = super::review::Context::default();
        // Each publication replaces the attachment token, including Save As.
        // Reserve its writer epoch before committing bytes.
        let epoch = self.quality.next_epoch()?;
        let groups = self
            .loaded
            .as_ref()
            .map(Loaded::project_groups)
            .transpose()?
            .flatten();
        let has_groups = groups.is_some();
        let result = publish(
            &self.quality.context(),
            self.loaded
                .as_ref()
                .filter(|loaded| loaded.path.is_some())
                .map(|loaded| loaded.source().format()),
            self.loaded
                .as_ref()
                .map_or(&empty, |loaded| &loaded.translation),
            self.loaded
                .as_ref()
                .map_or(&empty_review, |loaded| &loaded.review),
            (
                groups,
                self.loaded.as_ref().and_then(Loaded::project_encoding),
                super::studio::Studio(self),
            ),
        )?;
        self.quality.project_published(epoch);
        if let Some(loaded) = &mut self.loaded {
            loaded.published_groups(has_groups);
            loaded.translation.dirty = false;
            loaded.review.reference.dirty = false;
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
