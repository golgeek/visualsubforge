//! Project-owned timing annotations. A row number is meaningful only in
//! the exact saved subtitle revision to which the project refers.
use super::*;
use sha2::{Digest, Sha256};
use subtitle_core::{Assignment, Cue, Document, Role};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum CueRole {
    Speech,
    Sign,
    Lyric,
    Mask,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimingAssignment {
    role: CueRole,
    group: u16,
    locked: bool,
}

impl From<Assignment> for TimingAssignment {
    fn from(value: Assignment) -> Self {
        Self {
            role: match value.role {
                Role::Speech => CueRole::Speech,
                Role::Sign => CueRole::Sign,
                Role::Lyric => CueRole::Lyric,
                Role::Mask => CueRole::Mask,
            },
            group: value.group.get(),
            locked: value.locked,
        }
    }
}

impl TimingAssignment {
    fn checked(self) -> Result<Assignment> {
        Ok(Assignment {
            role: match self.role {
                CueRole::Speech => Role::Speech,
                CueRole::Sign => Role::Sign,
                CueRole::Lyric => Role::Lyric,
                CueRole::Mask => Role::Mask,
            },
            group: self
                .group
                .try_into()
                .map_err(|_| "Timing groups start at 1")?,
            locked: self.locked,
        })
    }
}

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimingGroups {
    sha256: String,
    rows: Vec<Option<TimingAssignment>>,
}

impl TimingGroups {
    pub(crate) fn capture(document: &Document, bytes: &[u8]) -> Option<Self> {
        let cues = document.cues();
        cues.iter()
            .any(|cue| cue.assignment().is_some())
            .then(|| Self {
                sha256: format!("{:x}", Sha256::digest(bytes)),
                rows: cues
                    .iter()
                    .map(|cue| cue.assignment().map(Into::into))
                    .collect(),
            })
    }
    pub(crate) fn validate(&self) -> Result<()> {
        if self.sha256.len() != 64
            || !self.sha256.bytes().all(|c| c.is_ascii_hexdigit())
            || self.rows.len() > vsf_application::quality::MAX_CUES
            || self.rows.iter().all(Option::is_none)
            || self.rows.iter().flatten().any(|row| row.group == 0)
        {
            return Err("Invalid project timing groups".into());
        }
        Ok(())
    }
    pub(crate) fn restore(&self, document: &Document, bytes: &[u8]) -> Result<Document> {
        self.validate()?;
        if self.rows.len() != document.cues().len()
            || self.sha256 != format!("{:x}", Sha256::digest(bytes))
        {
            return Err("Subtitles changed since timing groups were saved".into());
        }
        let cues = document
            .cues()
            .iter()
            .zip(&self.rows)
            .map(|(cue, row)| {
                Ok(cue
                    .clone()
                    .with_assignment(row.map(TimingAssignment::checked).transpose()?))
            })
            .collect::<Result<Vec<Cue>>>()?;
        Document::new(cues).map_err(|e| e.to_string())
    }
}

#[derive(Default)]
pub(super) struct Baseline {
    pub(super) conflict: bool,
    saved_at: Option<u64>,
    touched: bool,
    cleared_conflict: bool,
}

impl Baseline {
    pub(super) fn recovered(document: &Document) -> Self {
        Self {
            touched: document.cues().iter().any(|cue| cue.assignment().is_some()),
            ..Default::default()
        }
    }
}

impl Loaded {
    pub(super) fn groups_dirty(&self) -> bool {
        if self.groups.cleared_conflict {
            true
        } else if let Some(state) = self.groups.saved_at {
            state != self.editor.content_state()
        } else {
            self.groups.touched
                && self
                    .editor
                    .document()
                    .cues()
                    .iter()
                    .any(|c| c.assignment().is_some())
        }
    }

    pub(super) fn project_groups(&self) -> Result<Option<TimingGroups>> {
        if self.groups.conflict {
            return Err(
                "Review the changed subtitles in Issues before replacing the saved timing groups."
                    .into(),
            );
        }
        let groups = TimingGroups::capture(self.editor.document(), &self.saved_bytes);
        if groups.is_some() && (self.path.is_none() || self.subtitle_dirty()) {
            return Err("Save the subtitles before saving timing groups.".into());
        }
        Ok(groups)
    }

    pub(super) fn published_groups(&mut self, present: bool) {
        self.groups.cleared_conflict = false;
        self.groups.saved_at = present.then(|| self.editor.content_state());
    }

    pub(super) fn restore_groups(&mut self, groups: TimingGroups) {
        // Only a freshly opened, unchanged target can be annotated without
        // replacing an existing Undo history. Mismatches remain unassigned.
        if self.editor.revision() == 0
            && !self.subtitle_dirty()
            && let Ok(document) = groups.restore(self.editor.document(), &self.saved_bytes)
        {
            self.editor = Editor::with_properties(document, self.source().clone());
            self.groups.touched = true;
            self.published_groups(true);
        } else {
            self.groups.conflict = true;
        }
    }

    pub(super) fn assign_groups(
        &mut self,
        revision: u64,
        rows: Vec<Option<TimingAssignment>>,
        replace_stale: bool,
    ) -> Result<()> {
        if replace_stale != self.groups.conflict
            || rows.len() != self.editor.document().cues().len()
            || rows.len() > vsf_application::quality::MAX_CUES
        {
            return Err("Review timing groups for the current subtitles again.".into());
        }
        let table = self
            .editor
            .document()
            .cues()
            .iter()
            .zip(rows)
            .map(|(cue, row)| Ok((cue.id(), row.map(TimingAssignment::checked).transpose()?)))
            .collect::<Result<Vec<_>>>()?;
        self.editor
            .set_assignments(revision, &table)
            .map_err(|e| e.to_string())?;
        if replace_stale {
            // The old table was never applied. Even an explicit empty table
            // needs a project write before the stale reference is removed.
            self.groups.cleared_conflict = true;
            self.groups.conflict = false;
            if self.editor.revision() == revision {
                self.editor.advance_workspace_revision(true);
            }
        }
        self.groups.touched = true;
        Ok(())
    }
}
