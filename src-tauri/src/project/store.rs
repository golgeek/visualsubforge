//! Rust owns the current save baseline and at most one staged open.
//! The frontend carries opaque tokens, adopting a staged open only after restore.
//! All calls run on blocking workers; the mutex serializes this process's writes.
use super::*;
use std::sync::Mutex;

#[cfg(test)]
mod tests;

#[derive(Default)]
pub struct Projects {
    state: Mutex<Store>,
    pub(crate) imports: super::import::Importer,
}

#[derive(Default)]
struct Store {
    next_token: u64,
    latest_open: Option<u64>,
    active: Option<Baseline>,
    pending: Option<Baseline>,
}
struct Baseline {
    studio: Option<(String, Option<crate::document::ImportedMaster>)>,
    marker_session: Option<u64>,
    saved_media: Option<SavedMedia>,
    token: u64,
    path: PathBuf,
    bytes: Vec<u8>,
    policy: crate::quality_profile::Policy,
    media_path: Option<PathBuf>,
    subtitle_path: Option<PathBuf>,
    translation: TranslationContext,
    review: crate::document::review::Context,
    timing_groups: Option<crate::document::assignments::TimingGroups>,
}
#[derive(Serialize, specta::Type)]
pub struct Attachment {
    pub path: String,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub token: u64,
}
#[derive(Serialize, specta::Type)]
pub struct Opened {
    #[serde(rename = "mediaIssue", skip_serializing_if = "Option::is_none")]
    media_issue: Option<MediaIssue>,
    #[serde(flatten)]
    project: Project,
    #[serde(rename = "referenceIssue", skip_serializing_if = "Option::is_none")]
    reference_issue: Option<ReferenceIssue>,
    #[serde(rename = "reviewIssue", skip_serializing_if = "Option::is_none")]
    review_issue: Option<ReferenceIssue>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub token: u64,
}
impl Baseline {
    fn attachment(&self) -> Attachment {
        Attachment {
            path: self.path.to_string_lossy().into_owned(),
            token: self.token,
        }
    }
}
impl Store {
    fn token(&mut self) -> Result<u64> {
        self.next_token = self
            .next_token
            .checked_add(1)
            .filter(|token| *token <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or("Project save identities exhausted")?;
        Ok(self.next_token)
    }
}
pub(super) enum ProjectPatch {
    Layout(Option<Box<crate::preferences::layout::LayoutPreferences>>),
    Encoding(PathBuf, crate::document::codecs::SourceEncoding),
}

impl Projects {
    // Scope these writes to the attached baseline. In particular, never
    // checkpoint pending rules, markers or timing groups on a layout save.
    pub(super) fn patch(
        &self,
        path: &Path,
        token: u64,
        change: ProjectPatch,
    ) -> SaveResult<Attachment> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let saved = store
            .active
            .as_ref()
            .filter(|s| s.token == token && s.path == path)
            .ok_or(ProjectSaveFailure::AttachmentChanged)?;
        let mut project: Project =
            serde_json::from_slice(&saved.bytes).map_err(|_| ProjectSaveFailure::ChangedOnDisk)?;
        match change {
            ProjectPatch::Layout(layout) => project.options.layout = layout.map(|l| *l),
            ProjectPatch::Encoding(subtitle, encoding) => {
                let base = path.parent().ok_or(ProjectSaveFailure::SubtitleChanged)?;
                let reference = project
                    .subtitle_path
                    .as_deref()
                    .ok_or(ProjectSaveFailure::SubtitleChanged)?;
                if absolute(base, reference).canonicalize().ok().as_deref() != Some(&subtitle)
                    || !encoding.matches(&crate::document::read_file(&subtitle)?)
                {
                    return Err(ProjectSaveFailure::SubtitleChanged);
                }
                project.subtitle_encoding = Some(encoding);
            }
        }
        project.version = project.version_for_save();
        let bytes = serialize_for_save(path, &project, true)?;
        let _lease = crate::save_lease::acquire_detailed(path, std::time::Duration::ZERO).map_err(
            |error| match error {
                crate::save_lease::AcquireError::Busy => ProjectSaveFailure::Busy,
                crate::save_lease::AcquireError::Other(detail) => {
                    ProjectSaveFailure::Destination { detail }
                }
            },
        )?;
        if read_bytes(path).map_err(|e| ProjectSaveFailure::Destination {
            detail: e.to_string(),
        })? != saved.bytes
        {
            return Err(ProjectSaveFailure::ChangedOnDisk);
        }
        if bytes == saved.bytes {
            return Ok(saved.attachment());
        }
        let next = store.token()?;
        let saved = store
            .active
            .as_mut()
            .ok_or(ProjectSaveFailure::AttachmentChanged)?;
        crate::atomic_file::prepare(path, &bytes)
            .and_then(|file| file.commit())
            .map_err(|detail| ProjectSaveFailure::Write { detail })?;
        saved.bytes = bytes;
        saved.token = next;
        Ok(saved.attachment())
    }

    pub(super) fn subtitle_reference(
        &self,
        token: u64,
        subtitle: Option<&Path>,
        media: Option<&Path>,
    ) -> SaveResult<SubtitleReference> {
        let store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let saved = store
            .active
            .as_ref()
            .filter(|saved| saved.token == token)
            .ok_or(ProjectSaveFailure::AttachmentChanged)?;
        let referenced_media = saved.saved_media.as_ref().and_then(|reference| {
            saved
                .path
                .parent()
                .map(|base| absolute(base, &reference.path))
        });
        // The command canonicalizes the candidate. Resolve aliases in the saved
        // path only for a media comparison; a missing video still has a reference.
        let different_media = media.is_some_and(|candidate| {
            referenced_media.as_ref().is_none_or(|reference| {
                reference != candidate
                    && reference.canonicalize().ok().as_deref() != Some(candidate)
            })
        });
        Ok(SubtitleReference {
            from: saved
                .subtitle_path
                .as_deref()
                .map(|p| p.to_string_lossy().into_owned()),
            changed: saved.subtitle_path.as_deref() != subtitle,
            has_media: referenced_media.is_some(),
            different_media,
        })
    }
    pub(crate) fn recent_paths(
        &self,
        token: Option<u64>,
    ) -> Result<Option<crate::recent::ProjectCapture>> {
        let Some(token) = token else {
            return Ok(None);
        };
        let store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let active = store
            .active
            .as_ref()
            .filter(|active| active.token == token)
            .ok_or("Project changed before recent-work capture")?;
        Ok(Some(crate::recent::ProjectCapture {
            path: active.path.clone(),
            media_path: active.media_path.clone(),
            subtitle_path: active.subtitle_path.clone(),
        }))
    }
    #[cfg(test)]
    pub fn open(&self, path: &Path) -> OpenResult<Opened> {
        self.open_with(path, &ReferenceOverride::default())
    }
    #[cfg(test)]
    pub fn open_with(&self, path: &Path, overrides: &ReferenceOverride) -> OpenResult<Opened> {
        self.open_review_with(
            path,
            overrides,
            &crate::document::review::ProjectOverride::default(),
            None,
        )
    }
    pub fn open_review_with(
        &self,
        path: &Path,
        overrides: &ReferenceOverride,
        review_override: &crate::document::review::ProjectOverride,
        media_choice: Option<&MediaChoice>,
    ) -> OpenResult<Opened> {
        self.open_with_verifier(
            path,
            overrides,
            review_override,
            media_choice,
            ManualMarkers::matches,
        )
    }

    pub(super) fn open_with_verifier(
        &self,
        path: &Path,
        overrides: &ReferenceOverride,
        review_override: &crate::document::review::ProjectOverride,
        media_choice: Option<&MediaChoice>,
        verify: impl FnOnce(&ManualMarkers, &Path, &MediaIdentity) -> Result<bool>,
    ) -> OpenResult<Opened> {
        let token = {
            let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
            let token = store.token()?;
            store.latest_open = Some(token);
            token
        };
        let path = path.canonicalize().map_err(|e| ProjectOpenFailure::Read {
            detail: format!("Cannot open project: {e}"),
        })?;
        let bytes = read_bytes(&path)?;
        let Resolved {
            studio,
            saved_media,
            project,
            translation,
            review,
            reference_issue,
            review_issue,
            media_issue,
        } = resolve(
            &path,
            &bytes,
            overrides,
            review_override,
            media_choice,
            verify,
        )?;
        let needs_decision =
            reference_issue.is_some() || review_issue.is_some() || media_issue.is_some();
        let pending = if needs_decision {
            None
        } else {
            Some(Baseline {
                studio,
                marker_session: None,
                saved_media,
                token,
                path,
                bytes,
                policy: project.policy()?,
                timing_groups: project.timing_groups.clone(),
                media_path: project.media_path.as_ref().map(PathBuf::from),
                subtitle_path: project.subtitle_path.as_ref().map(PathBuf::from),
                translation,
                review,
            })
        };

        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        if store.latest_open != Some(token) {
            return Err(ProjectOpenFailure::Replaced);
        }
        if let Some(pending) = pending {
            let previous = store.pending.replace(pending);
            drop(store);
            drop(previous);
        }
        Ok(Opened {
            project,
            token: if needs_decision { 0 } else { token },
            media_issue,
            reference_issue,
            review_issue,
        })
    }
    /// Return only the verified, staged corrections for the media actually
    /// being opened. Offline metadata stays in the baseline for the next save.
    pub(super) fn staged_markers(&self, token: u64) -> Result<Option<ManualMarkers>> {
        let store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let pending = store
            .pending
            .as_ref()
            .filter(|p| p.token == token)
            .ok_or("Project open was replaced; open the project again")?;
        Ok(pending
            .media_path
            .as_ref()
            .and(pending.saved_media.as_ref())
            .and_then(|media| media.manual_markers.clone()))
    }
    pub(super) fn attached_markers(&self, token: u64) -> Result<Option<ManualMarkers>> {
        let store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let active = store
            .active
            .as_ref()
            .filter(|p| p.token == token)
            .ok_or("Project attachment changed while reopening its video")?;
        Ok(active
            .saved_media
            .as_ref()
            .and_then(|media| media.manual_markers.clone()))
    }
    pub(super) fn accept_marker_session(&self, token: u64, session: u64) -> Result<()> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let active = store
            .active
            .as_mut()
            .filter(|p| p.token == token)
            .ok_or("Project attachment changed while reopening its video")?;
        active.marker_session = Some(session);
        Ok(())
    }
    #[cfg(test)]
    pub fn attach(&self, token: u64) -> Result<Attachment> {
        let (media, subtitles) = {
            let store = self.state.lock().map_err(|_| "Project state unavailable")?;
            let pending = store
                .pending
                .as_ref()
                .filter(|p| p.token == token)
                .ok_or("Project open unavailable")?;
            (pending.media_path.clone(), pending.subtitle_path.clone())
        };
        self.attach_with(
            token,
            media.as_deref(),
            subtitles.as_deref(),
            |_| true,
            |_, _, _, _, _| {},
        )
    }
    pub(crate) fn attach_with(
        &self,
        token: u64,
        media_path: Option<&Path>,
        subtitle_path: Option<&Path>,
        verify_subtitles: impl FnOnce(&str) -> bool,
        accept: impl FnOnce(
            &crate::quality_profile::Policy,
            TranslationContext,
            crate::document::review::Context,
            Option<crate::document::assignments::TimingGroups>,
            Option<crate::document::ImportedMaster>,
        ),
    ) -> Result<Attachment> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        if store
            .pending
            .as_ref()
            .is_none_or(|pending| pending.token != token)
        {
            return Err(ProjectOpenFailure::Replaced.to_string());
        }
        if store.pending.as_ref().is_none_or(|pending| {
            pending.media_path.as_deref() != media_path
                || pending.subtitle_path.as_deref() != subtitle_path
        }) {
            return Err("Project media or target subtitles changed during restoration".into());
        }
        if let Some((expected, _)) = store.pending.as_ref().and_then(|p| p.studio.as_ref())
            && !verify_subtitles(expected)
        {
            return Err("Working subtitles changed during STL restoration".into());
        }
        let mut pending = store.pending.take().ok_or("Project open unavailable")?;
        // Infallible assignment callback, with document -> project lock order.
        accept(
            &pending.policy,
            std::mem::take(&mut pending.translation),
            std::mem::take(&mut pending.review),
            pending.timing_groups.take(),
            pending.studio.take().and_then(|(_, master)| master),
        );
        let attachment = pending.attachment();
        store.active = Some(pending);
        Ok(attachment)
    }
    /// A newer staged or committed token owns its own cleanup.
    pub(crate) fn abort_restore(
        &self,
        token: u64,
        changed: bool,
        detach_policy: impl FnOnce(),
    ) -> Result<Option<Attachment>> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        if store
            .pending
            .as_ref()
            .is_some_and(|pending| pending.token == token)
        {
            store.pending = None;
            if changed {
                store.active = None;
                detach_policy();
            }
        }
        Ok(store.active.as_ref().map(Baseline::attachment))
    }
    pub fn detach(&self) -> Result<bool> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        store.latest_open = None;
        let attached = store.active.take().is_some();
        store.pending = None;
        Ok(attached)
    }
    pub fn save(
        &self,
        path: &Path,
        token: Option<u64>,
        project: &Project,
    ) -> SaveResult<Attachment> {
        self.publish(path, token, project, false)
    }
    pub(super) fn require_unattached(&self) -> SaveResult<()> {
        if self
            .state
            .lock()
            .map_err(|_| "Project state unavailable")?
            .active
            .is_some()
        {
            return Err(ProjectSaveFailure::AttachmentChanged);
        }
        Ok(())
    }
    pub(super) fn publish(
        &self,
        path: &Path,
        token: Option<u64>,
        project: &Project,
        creating: bool,
    ) -> SaveResult<Attachment> {
        let mut store = self.state.lock().map_err(|_| "Project state unavailable")?;
        let active = match token {
            Some(token) => Some(
                store
                    .active
                    .as_ref()
                    .filter(|saved| saved.token == token)
                    .ok_or(ProjectSaveFailure::AttachmentChanged)?,
            ),
            None if store.active.is_some() => {
                return Err(ProjectSaveFailure::AttachmentChanged);
            }
            None => None,
        };
        let path = if creating {
            vsf_application::new_output::resolve(path).map_err(|e| e.to_string())?
        } else {
            destination(path).map_err(|detail| ProjectSaveFailure::Destination { detail })?
        };
        let offline = active
            .filter(|_| project.media_path.is_none())
            .and_then(|saved| Some((saved.path.parent()?, saved.saved_media.as_ref()?)));
        if offline.is_none()
            && let Some(active) = active
            && active
                .saved_media
                .as_ref()
                .is_some_and(|media| media.manual_markers.is_some())
            && active.marker_session != project.marker_session
        {
            return Err(ProjectSaveFailure::RestoreMarkers);
        }
        let mut persisted = std::borrow::Cow::Borrowed(project);
        if let Some((old_base, media)) = offline {
            let base = path.parent().ok_or("Project path has no parent")?;
            media.apply(persisted.to_mut(), old_base, base);
        } else if project.retain_saved_markers
            && let Some(saved) = active.and_then(|a| a.saved_media.as_ref())
        {
            let project = persisted.to_mut();
            project.manual_markers = saved.manual_markers.clone();
            project.version = project.version_for_save();
        }
        let bytes = serialize_for_save(&path, &persisted, offline.is_some())?;
        let _lease = crate::save_lease::acquire_detailed(&path, std::time::Duration::ZERO)
            .map_err(|error| match error {
                crate::save_lease::AcquireError::Busy => ProjectSaveFailure::Busy,
                crate::save_lease::AcquireError::Other(detail) => {
                    ProjectSaveFailure::Destination { detail }
                }
            })?;
        if let Some(saved) = active.filter(|saved| saved.path == path) {
            let current = read_bytes(&path).map_err(|error| ProjectSaveFailure::Destination {
                detail: error.to_string(),
            })?;
            if current != saved.bytes {
                return Err(ProjectSaveFailure::ChangedOnDisk);
            }
        }
        // Selecting a different destination through Save As explicitly permits
        // replacing that file. The attached path always retains conflict checking.
        let policy = project.policy()?;
        let token = store.token()?;
        let prepared = crate::atomic_file::prepare(&path, &bytes)
            .map_err(|detail| ProjectSaveFailure::Write { detail })?;
        if creating {
            prepared
                .commit_new()
                .map_err(|detail| ProjectSaveFailure::Write { detail })?;
        } else {
            prepared
                .commit()
                .map_err(|detail| ProjectSaveFailure::Write { detail })?;
        }
        let saved = Baseline {
            studio: None,
            marker_session: project.marker_session,
            saved_media: SavedMedia::from_project(&persisted),
            token,
            path: path.clone(),
            bytes,
            policy,
            media_path: project
                .media_path
                .as_ref()
                .map(|p| absolute(path.parent().unwrap_or(Path::new(".")), p)),
            subtitle_path: project
                .subtitle_path
                .as_ref()
                .map(|p| absolute(path.parent().unwrap_or(Path::new(".")), p)),
            translation: TranslationContext::default(),
            review: crate::document::review::Context::default(),
            timing_groups: None,
        };
        let attachment = saved.attachment();
        store.active = Some(saved);
        // Retire both in-flight and staged opens on successful save.
        store.latest_open = None;
        store.pending = None;
        Ok(attachment)
    }
}

#[cfg(test)]
pub(super) fn ipc_sample(
    project: Project,
    reference_issue: Option<ReferenceIssue>,
) -> serde_json::Value {
    serde_json::to_value(Opened {
        media_issue: None,
        project,
        reference_issue,
        review_issue: None,
        token: crate::ipc_number::MAX_SAFE_INTEGER,
    })
    .unwrap()
}
