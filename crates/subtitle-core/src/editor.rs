use crate::Error;
use crate::{Cue, CueId, CueMetadata, Document, Milliseconds, Result};
use std::collections::{HashSet, VecDeque};
use std::time::{Duration, Instant};

mod history;
use history::{Change, State, install_spans};

/// Maximum idle interval between accepted text commits in one focus session.
pub const TEXT_COALESCE_WINDOW: Duration = Duration::from_secs(5);

/// Opaque editing-session identity; it carries no frontend or transport policy.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TextEditSession(pub String);

/// The caller supplies a monotonic timestamp, never a wire/wall-clock value.
pub struct TextCommit {
    pub session: TextEditSession,
    pub at: Instant,
}

struct TextGroup {
    session: TextEditSession,
    cue: CueId,
    last: Instant,
}

/// New timing for an existing cue. Text and document order cannot be changed by
/// a retiming operation. The application supplies one entry per accepted cue.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CueTiming {
    pub id: CueId,
    pub start: Milliseconds,
    pub end: Milliseconds,
}

/// Replacement text for one existing cue; timing is deliberately absent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CueText {
    pub id: CueId,
    pub text: String,
}

/// Combined text/timing replacement. Metadata, identities and order are retained.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CueUpdate {
    pub id: CueId,
    pub start: Milliseconds,
    pub end: Milliseconds,
    pub text: String,
}

/// A structural batch keeps existing identities explicitly; new cues receive
/// fresh IDs from Editor. Applications cannot revive a discarded history ID.
pub struct CueReplacement {
    pub id: Option<CueId>,
    pub start: Milliseconds,
    pub end: Milliseconds,
    pub text: String,
    pub metadata: Option<CueMetadata>,
}

/// Domain edits use validated times and identities, independently of any IPC or format.
pub enum Edit {
    /// Replace the text and event properties of one cue in one history slot.
    Event {
        id: CueId,
        text: String,
        metadata: Option<CueMetadata>,
    },
    ReplaceCues {
        cues: Vec<CueReplacement>,
    },
    UpdateBatch {
        cues: Vec<CueUpdate>,
    },
    StyledText {
        id: CueId,
        start: Milliseconds,
        end: Milliseconds,
        text: String,
        style: String,
    },
    Style {
        id: CueId,
        name: String,
    },
    TextBatch {
        texts: Vec<CueText>,
    },
    Retime {
        timings: Vec<CueTiming>,
    },
    Text {
        id: CueId,
        start: Milliseconds,
        end: Milliseconds,
        text: String,
    },
    Create {
        after: Option<CueId>,
        start: Milliseconds,
        end: Milliseconds,
        text: String,
        metadata: Option<CueMetadata>,
    },
    Delete {
        id: CueId,
    },
    DeleteMany {
        ids: Vec<CueId>,
    },
    MergeRun {
        ids: Vec<CueId>,
        text: String,
    },
    Split {
        id: CueId,
        at: Milliseconds,
    },
    Merge {
        first: CueId,
        second: CueId,
        separator: String,
    },
}

pub struct EditOutcome {
    pub changed: bool,
    pub created: Option<CueId>,
}

/// Default estimate limit for retained Undo and Redo history, in bytes.
pub const DEFAULT_HISTORY_BUDGET_BYTES: usize = 256 * 1024 * 1024;

/// History stores replaced cue ranges, not copies of the whole document. State IDs
/// identify saved content across undo/redo; revision advances on every accepted
/// operation so an old frontend draft cannot overwrite a newer accepted edit.
pub struct Editor<P = ()> {
    document: Document,
    // Format/application-owned immutable document properties. The domain does
    // not interpret these; their acceptance shares cue history and state IDs.
    properties: P,
    undo: VecDeque<Change<P>>,
    history_budget: usize,
    history_bytes: usize,
    redo_bytes: usize,
    redo: Vec<Change<P>>,
    revision: u64,
    workspace_only_revisions: u64,
    state: State,
    next_state: u64,
    saved_state: u64,
    // Never rewound by Undo: discarded history must not alias a later cue.
    next_cue: Option<u64>,
    text_group: Option<TextGroup>,
}
impl Editor {
    pub fn new(document: Document) -> Self {
        Self::with_properties(document, ())
    }
}
impl<P: Clone + PartialEq> Editor<P> {
    pub fn with_properties(document: Document, properties: P) -> Self {
        Self::with_history_budget(document, properties, DEFAULT_HISTORY_BUDGET_BYTES)
    }

    /// Use a custom retained-history estimate limit. Even a zero-byte budget
    /// keeps the newest accepted entry available for Undo.
    pub fn with_history_budget(document: Document, properties: P, history_budget: usize) -> Self {
        let next_cue = document
            .cues
            .iter()
            .map(|cue| cue.id.0)
            .max()
            .unwrap_or(0)
            .checked_add(1);
        Self::with_next_cue(document, properties, next_cue, history_budget)
    }

    /// Start a private trial at revision zero with the same cue identities a
    /// live edit would allocate. Accepted history can stay with its owner.
    pub fn trial_copy(&self) -> Self {
        Self::with_next_cue(
            self.document.clone(),
            self.properties.clone(),
            self.next_cue,
            self.history_budget,
        )
    }

    fn with_next_cue(
        document: Document,
        properties: P,
        next_cue: Option<u64>,
        history_budget: usize,
    ) -> Self {
        Self {
            document,
            properties,
            undo: VecDeque::new(),
            history_budget,
            history_bytes: 0,
            redo_bytes: 0,
            redo: Vec::new(),
            revision: 0,
            workspace_only_revisions: 0,
            state: State::default(),
            next_state: 1,
            saved_state: 0,
            next_cue,
            text_group: None,
        }
    }
    pub fn document(&self) -> &Document {
        &self.document
    }
    pub fn properties(&self) -> &P {
        &self.properties
    }
    pub fn revision(&self) -> u64 {
        self.revision
    }
    /// Revision of the subtitle content, excluding workspace-only operations.
    pub fn subtitle_revision(&self) -> u64 {
        self.revision - self.workspace_only_revisions
    }
    /// Position in cue history, restored by Undo and Redo.
    pub fn content_state(&self) -> u64 {
        self.state.position
    }
    /// Advances only on a new accepted subtitle edit, including a coalesced edit.
    pub fn edit_sequence(&self) -> u64 {
        self.next_state - 1
    }
    /// A workspace operation interrupts text coalescing and invalidates stale
    /// commands without changing subtitle content or its saved identity.
    pub fn advance_workspace_revision(&mut self, new_branch: bool) {
        if new_branch {
            self.clear_redo();
        }
        self.text_group = None;
        self.revision += 1;
        self.workspace_only_revisions += 1;
    }
    /// Identity of the saved content within this editor lifetime.
    pub fn saved_state(&self) -> u64 {
        self.saved_state
    }
    pub fn dirty(&self) -> bool {
        self.state.subtitle != self.saved_state
    }
    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }
    pub fn can_redo(&self) -> bool {
        !self.redo.is_empty()
    }
    /// Called only after a successful save of this exact accepted revision.
    pub fn mark_saved(&mut self, revision: u64) -> Result<()> {
        self.expect_revision(revision)?;
        self.text_group = None;
        self.saved_state = self.state.subtitle;
        Ok(())
    }
    fn expect_revision(&self, expected: u64) -> Result<()> {
        if expected != self.revision {
            Err(Error::StaleRevision {
                expected,
                actual: self.revision,
            })
        } else {
            Ok(())
        }
    }
    /// Validate a proposed document before publishing history or allocating IDs.
    /// The validator borrows the proposal synchronously and cannot mutate this editor.
    /// A rejection restores every replaced span and preserves redo and saved-state identity.
    /// Validators return application-owned messages, wrapped as `ValidationRejected`;
    /// no format or IO error type is required by the domain.
    pub fn apply_edit(
        &mut self,
        expected: u64,
        edit: Edit,
        validate: impl FnOnce(&Document) -> std::result::Result<(), String>,
    ) -> Result<EditOutcome> {
        self.apply_edit_with_properties(expected, edit, |document, _| validate(document))
    }
    /// Validate a cue edit against the same accepted properties without cloning
    /// them or exposing a separate mutable owner to the application.
    pub fn apply_edit_with_properties(
        &mut self,
        expected: u64,
        edit: Edit,
        validate: impl FnOnce(&Document, &P) -> std::result::Result<(), String>,
    ) -> Result<EditOutcome> {
        self.apply_edit_group(expected, edit, None, validate)
    }

    /// Request coalescing of a single text-only edit. Timing/metadata changes and
    /// other edit kinds always remain separate, regardless of the supplied key.
    pub fn apply_text_commit(
        &mut self,
        expected: u64,
        edit: Edit,
        commit: TextCommit,
        validate: impl FnOnce(&Document, &P) -> std::result::Result<(), String>,
    ) -> Result<EditOutcome> {
        self.apply_edit_group(expected, edit, Some(commit), validate)
    }

    fn apply_edit_group(
        &mut self,
        expected: u64,
        edit: Edit,
        commit: Option<TextCommit>,
        validate: impl FnOnce(&Document, &P) -> std::result::Result<(), String>,
    ) -> Result<EditOutcome> {
        self.expect_revision(expected)?;
        let text_edit = matches!(&edit, Edit::Text { .. } | Edit::StyledText { .. });
        let batch = matches!(
            &edit,
            Edit::ReplaceCues { .. }
                | Edit::UpdateBatch { .. }
                | Edit::TextBatch { .. }
                | Edit::Retime { .. }
        );
        let mut created = None;
        let (index, count, after) = match edit {
            Edit::ReplaceCues { cues } => {
                let (after, last) = self.replacement_cues(cues)?;
                created = last;
                (0, self.document.cues.len(), after)
            }
            Edit::UpdateBatch { cues } => {
                if cues.len() != self.document.cues.len() {
                    return Err(Error::InvalidCueBatch);
                }
                let mut after = Vec::with_capacity(cues.len());
                for (original, replacement) in self.document.cues.iter().zip(cues) {
                    if original.id != replacement.id {
                        return Err(Error::InvalidCueBatch);
                    }
                    Cue::validate(replacement.start, replacement.end, &replacement.text)?;
                    after.push(Cue {
                        start: replacement.start,
                        end: replacement.end,
                        text: replacement.text,
                        ..original.clone()
                    });
                }
                (0, self.document.cues.len(), after)
            }
            Edit::Event { id, text, metadata } => {
                let index = self.index(id)?;
                let cue = &self.document.cues[index];
                Cue::validate(cue.start, cue.end, &text)?;
                (
                    index,
                    1,
                    vec![Cue {
                        text,
                        metadata,
                        ..cue.clone()
                    }],
                )
            }
            Edit::StyledText {
                id,
                start,
                end,
                text,
                style,
            } => {
                Cue::validate(start, end, &text)?;
                let index = self.index(id)?;
                let original = self.document.cues[index]
                    .metadata
                    .as_ref()
                    .ok_or(Error::MissingStyle)?;
                let metadata = if original.style_name() == Some(style.as_str()) {
                    original.clone()
                } else {
                    original.with_style(style)?
                };
                (
                    index,
                    1,
                    vec![Cue {
                        id,
                        start,
                        end,
                        text,
                        metadata: Some(metadata),
                        assignment: self.document.cues[index].assignment,
                    }],
                )
            }
            Edit::Style { id, name } => {
                let index = self.index(id)?;
                let original = &self.document.cues[index];
                let metadata = original
                    .metadata
                    .as_ref()
                    .ok_or(Error::MissingStyle)?
                    .with_style(name)?;
                (
                    index,
                    1,
                    vec![Cue {
                        metadata: Some(metadata),
                        ..original.clone()
                    }],
                )
            }
            Edit::TextBatch { texts } => {
                if texts.len() != self.document.cues.len() {
                    return Err(Error::InvalidTextBatch);
                }
                let mut after = Vec::with_capacity(texts.len());
                for (original, replacement) in self.document.cues.iter().zip(texts) {
                    if original.id != replacement.id {
                        return Err(Error::InvalidTextBatch);
                    }
                    Cue::validate(original.start, original.end, &replacement.text)?;
                    after.push(Cue {
                        text: replacement.text,
                        ..original.clone()
                    });
                }
                (0, self.document.cues.len(), after)
            }
            Edit::Retime { timings } => {
                if timings.len() != self.document.cues.len() {
                    return Err(Error::InvalidRetiming);
                }
                // Validate every row in order, but only clone cue text within the
                // changed timing range. A one-row retime needs one candidate cue.
                let mut first = None;
                let mut end = 0;
                for (index, (original, timing)) in
                    self.document.cues.iter().zip(&timings).enumerate()
                {
                    if original.id != timing.id {
                        return Err(Error::InvalidRetiming);
                    }
                    Cue::validate(timing.start, timing.end, &original.text)?;
                    if original.start != timing.start || original.end != timing.end {
                        first.get_or_insert(index);
                        end = index + 1;
                    }
                }
                let start = first.unwrap_or(end);
                let after = self.document.cues[start..end]
                    .iter()
                    .zip(&timings[start..end])
                    .map(|(original, timing)| Cue {
                        start: timing.start,
                        end: timing.end,
                        ..original.clone()
                    })
                    .collect();
                (start, end - start, after)
            }
            Edit::Text {
                id,
                start,
                end,
                text,
            } => {
                Cue::validate(start, end, &text)?;
                let index = self.index(id)?;
                (
                    index,
                    1,
                    vec![Cue {
                        id,
                        start,
                        end,
                        text,
                        ..self.document.cues[index].clone()
                    }],
                )
            }
            Edit::Create {
                after,
                start,
                end,
                text,
                metadata,
            } => {
                Cue::validate(start, end, &text)?;
                let index = match after {
                    Some(id) => self.index(id)? + 1,
                    None => 0,
                };
                let id = self.available_id()?;
                created = Some(id);
                (
                    index,
                    0,
                    vec![Cue {
                        id,
                        start,
                        end,
                        text,
                        metadata,
                        assignment: None,
                    }],
                )
            }
            Edit::Delete { id } => (self.index(id)?, 1, Vec::new()),
            Edit::Split { id, at } => {
                let index = self.index(id)?;
                let original = &self.document.cues[index];
                if at <= original.start || at >= original.end {
                    return Err(Error::InvalidSplit {
                        id,
                        at,
                        start: original.start,
                        end: original.end,
                    });
                }
                let new_id = self.available_id()?;
                created = Some(new_id);
                (
                    index,
                    1,
                    vec![
                        Cue {
                            end: at,
                            ..original.clone()
                        },
                        Cue {
                            id: new_id,
                            start: at,
                            ..original.clone()
                        },
                    ],
                )
            }
            Edit::Merge {
                first,
                second,
                separator,
            } => self.merge_change(&[first, second], |cues| {
                cues.iter()
                    .map(Cue::text)
                    .filter(|text| !text.is_empty())
                    .collect::<Vec<_>>()
                    .join(&separator)
            })?,
            Edit::MergeRun { ids, text } => self.merge_change(&ids, |_| text)?,
            Edit::DeleteMany { ids } => {
                let first = *ids.first().ok_or(Error::EmptyCueSelection)?;
                let mut targets = HashSet::new();
                for id in ids {
                    if !targets.insert(id) {
                        return Err(Error::DuplicateCue { id });
                    }
                }
                let mut selected = self
                    .document
                    .cues
                    .iter()
                    .enumerate()
                    .filter(|(_, cue)| targets.contains(&cue.id));
                let (start, _) = selected.next().ok_or(Error::MissingCue { id: first })?;
                let end = selected.next_back().map_or(start, |(index, _)| index);
                let after = self.document.cues[start..=end]
                    .iter()
                    .filter(|cue| !targets.remove(&cue.id))
                    .cloned()
                    .collect();
                if let Some(id) = targets.into_iter().next() {
                    return Err(Error::MissingCue { id });
                }
                (start, end - start + 1, after)
            }
        };
        let mut spans = install_spans(&mut self.document.cues, index, count, after, batch);
        if spans.is_empty() {
            if commit.is_none() {
                self.text_group = None;
            }
            return Ok(EditOutcome {
                changed: false,
                created: None,
            });
        }
        if let Err(error) = validate(&self.document, &self.properties) {
            for span in spans {
                span.rollback(&mut self.document.cues);
            }
            return Err(Error::ValidationRejected { message: error });
        }
        let mut incoming = commit.and_then(|commit| {
            let [span] = spans.as_ref() else { return None };
            let ([before], [after]) = (span.before.as_ref(), span.after.as_ref()) else {
                return None;
            };
            (text_edit
                && before.id == after.id
                && before.start == after.start
                && before.end == after.end
                && before.metadata == after.metadata)
                .then_some(TextGroup {
                    session: commit.session,
                    cue: after.id,
                    last: commit.at,
                })
        });
        let merge =
            incoming
                .as_ref()
                .zip(self.text_group.as_ref())
                .is_some_and(|(next, previous)| {
                    next.session == previous.session
                        && next.cue == previous.cue
                        && next
                            .last
                            .checked_duration_since(previous.last)
                            .is_some_and(|gap| gap <= TEXT_COALESCE_WINDOW)
                        && self
                            .undo
                            .back()
                            .is_some_and(|last| last.after_state == self.state)
                });
        let mut state = State::edited(self.next_state);
        if merge {
            // The original before span/state survives; the latest accepted
            // after span/state becomes the redo target. Revision still advances.
            let last = self.undo.back_mut().expect("validated adjacent text group");
            let previous_bytes = last.bytes;
            self.history_bytes -= previous_bytes;
            last.spans[0].after = std::mem::take(&mut spans[0].after);
            last.after_state = state;
            if last.spans[0].before == last.spans[0].after {
                state = last.before_state;
                self.undo.pop_back();
                // A later commit must not merge into the preceding history entry.
                incoming = None;
            } else {
                // A coalesced change always has just one cue per side.
                last.bytes = last.estimated_bytes();
                self.history_bytes += last.bytes;
                if last.bytes > previous_bytes {
                    self.evict_oldest();
                }
            }
        } else {
            self.push_change(Change::new(spans, self.state, state, None));
        }
        self.text_group = incoming;
        self.state = state;
        self.next_state += 1;
        self.revision += 1;
        if let Some(id) = created {
            self.next_cue = id.0.checked_add(1);
        }
        Ok(EditOutcome {
            changed: true,
            created,
        })
    }

    fn replacement_cues(&self, cues: Vec<CueReplacement>) -> Result<(Vec<Cue>, Option<CueId>)> {
        let mut created = None;
        let mut next = self.next_cue;
        let mut after = Vec::with_capacity(cues.len());
        let current_ids: std::collections::HashMap<_, _> = self
            .document
            .cues
            .iter()
            .map(|cue| (cue.id(), cue.assignment()))
            .collect();
        let mut identities = HashSet::with_capacity(cues.len());
        for replacement in cues {
            let id = match replacement.id {
                Some(id) if current_ids.contains_key(&id) => id,
                Some(id) => return Err(Error::MissingCue { id }),
                None => {
                    let id = CueId(next.ok_or(Error::InvalidCueBatch)?);
                    next = id.0.checked_add(1);
                    created = Some(id);
                    id
                }
            };
            if !identities.insert(id) {
                return Err(Error::InvalidCueBatch);
            }
            let mut cue = Cue::new(id, replacement.start, replacement.end, replacement.text)?;
            cue.metadata = replacement.metadata;
            cue.assignment = current_ids.get(&id).copied().flatten();
            after.push(cue);
        }
        Ok((after, created))
    }

    /// Allocate identities before binding format records; publish both in one history entry.
    pub fn replace_document(
        &mut self,
        expected: u64,
        cues: Vec<CueReplacement>,
        bind: impl FnOnce(&Document) -> std::result::Result<P, String>,
    ) -> Result<bool> {
        self.expect_revision(expected)?;
        let (after, created) = self.replacement_cues(cues)?;
        let document = Document::new(after)?;
        let properties =
            bind(&document).map_err(|message| Error::ValidationRejected { message })?;
        let changed = self.install_document(document, properties);
        if let Some(id) = created {
            self.next_cue = id.0.checked_add(1);
        }
        Ok(changed)
    }
    /// Accept document properties and related cue updates as one transaction.
    /// The application validates their meaning together before publication.
    /// Identity/order changes still use the explicit structural edit operations;
    /// document-level authoring cannot introduce IDs or silently reorder cues.
    /// History retains only changed cue runs and changed properties, so a
    /// properties-only operation stores no cue copies. Prefer shared immutable
    /// values for large properties such as loss-preserving source records.
    pub fn apply_document(
        &mut self,
        expected: u64,
        document: Document,
        properties: P,
        validate: impl FnOnce(&Document, &P) -> std::result::Result<(), String>,
    ) -> Result<bool> {
        self.expect_revision(expected)?;
        if !self
            .document
            .cues
            .iter()
            .map(Cue::id)
            .eq(document.cues.iter().map(Cue::id))
        {
            return Err(Error::ChangedCueIdentities);
        }
        if self.document != document || self.properties != properties {
            validate(&document, &properties)
                .map_err(|message| Error::ValidationRejected { message })?;
        }
        Ok(self.install_document(document, properties))
    }
    /// Confirm the complete assignment table in document order. Reject a
    /// stale or partial table before changing any cue or advancing history.
    pub fn set_assignments(
        &mut self,
        expected: u64,
        assignments: &[(CueId, Option<crate::Assignment>)],
    ) -> Result<bool> {
        self.expect_revision(expected)?;
        if !self
            .document
            .cues
            .iter()
            .map(Cue::id)
            .eq(assignments.iter().map(|a| a.0))
        {
            return Err(Error::InvalidCueBatch);
        }
        let mut document = self.document.clone();
        for (cue, &(_, assignment)) in document.cues.iter_mut().zip(assignments) {
            cue.assignment = assignment;
        }
        let state = State {
            position: self.next_state,
            subtitle: self.state.subtitle,
        };
        Ok(self.install_state(document, self.properties.clone(), state))
    }
    fn install_document(&mut self, document: Document, properties: P) -> bool {
        self.install_state(document, properties, State::edited(self.next_state))
    }
    fn install_state(&mut self, document: Document, properties: P, state: State) -> bool {
        if self.document == document && self.properties == properties {
            self.text_group = None;
            return false;
        }
        self.text_group = None;
        let count = self.document.cues.len();
        let spans = install_spans(&mut self.document.cues, 0, count, document.cues, true);
        let property_change = (self.properties != properties).then(|| {
            let before = std::mem::replace(&mut self.properties, properties);
            Box::new((before, self.properties.clone()))
        });
        self.push_change(Change::new(spans, self.state, state, property_change));
        self.workspace_only_revisions += u64::from(state.subtitle == self.state.subtitle);
        self.state = state;
        self.next_state += 1;
        self.revision += 1;
        true
    }

    fn clear_redo(&mut self) {
        self.history_bytes -= self.redo_bytes;
        self.redo_bytes = 0;
        self.redo.clear();
    }

    fn push_change(&mut self, change: Change<P>) {
        self.clear_redo();
        self.history_bytes += change.bytes;
        self.undo.push_back(change);
        self.evict_oldest();
    }

    fn evict_oldest(&mut self) {
        while self.history_bytes > self.history_budget && self.undo.len() > 1 {
            self.history_bytes -= self.undo.pop_front().expect("older undo entry").bytes;
        }
    }

    fn merge_change(
        &self,
        ids: &[CueId],
        text: impl FnOnce(&[Cue]) -> String,
    ) -> Result<(usize, usize, Vec<Cue>)> {
        let range = self.document.merge_range(ids)?;
        let cues = &self.document.cues[range.clone()];
        let first = &cues[0];
        let (start, end) = cues
            .iter()
            .fold((first.start, first.end), |(start, end), c| {
                (start.min(c.start), end.max(c.end))
            });
        let mut merged = Cue::new(first.id, start, end, text(cues))?;
        merged.metadata = first.metadata.clone();
        merged.assignment = first.assignment;
        Ok((range.start, range.len(), vec![merged]))
    }
    fn index(&self, id: CueId) -> Result<usize> {
        self.document
            .cues
            .iter()
            .position(|cue| cue.id == id)
            .ok_or(Error::MissingCue { id })
    }
    fn available_id(&self) -> Result<CueId> {
        let id = self.next_cue.ok_or(Error::CueIdentitiesExhausted)?;
        // IPC represents identities as exact JavaScript integers.
        if id > 9_007_199_254_740_991 {
            return Err(Error::CueIdentitiesExhausted);
        }
        Ok(CueId(id))
    }
    pub fn edit(
        &mut self,
        expected: u64,
        id: CueId,
        start: Milliseconds,
        end: Milliseconds,
        text: String,
    ) -> Result<bool> {
        self.apply_edit(
            expected,
            Edit::Text {
                id,
                start,
                end,
                text,
            },
            |_| Ok(()),
        )
        .map(|outcome| outcome.changed)
    }
    /// Insert after an explicit cue, or at the start of an empty/unselected list.
    /// Existing document order is never silently sorted by timing.
    pub fn create(
        &mut self,
        expected: u64,
        after: Option<CueId>,
        start: Milliseconds,
        end: Milliseconds,
        text: String,
    ) -> Result<CueId> {
        self.apply_edit(
            expected,
            Edit::Create {
                after,
                start,
                end,
                text,
                metadata: None,
            },
            |_| Ok(()),
        )?
        .created
        .ok_or(Error::CreateWithoutIdentity)
    }
    pub fn delete(&mut self, expected: u64, id: CueId) -> Result<()> {
        self.apply_edit(expected, Edit::Delete { id }, |_| Ok(()))
            .map(|_| ())
    }
    /// Both halves retain the complete text; dialogue changes are separate edits.
    pub fn split(&mut self, expected: u64, id: CueId, at: Milliseconds) -> Result<CueId> {
        self.apply_edit(expected, Edit::Split { id, at }, |_| Ok(()))?
            .created
            .ok_or(Error::SplitWithoutIdentity)
    }
    /// Both identities are required so a stale caller cannot merge a new neighbor.
    pub fn merge(&mut self, expected: u64, first: CueId, second: CueId) -> Result<()> {
        self.apply_edit(
            expected,
            Edit::Merge {
                first,
                second,
                separator: "\n".into(),
            },
            |_| Ok(()),
        )
        .map(|_| ())
    }
    pub fn undo(&mut self, expected: u64) -> Result<bool> {
        self.expect_revision(expected)?;
        self.text_group = None;
        let Some(change) = self.undo.pop_back() else {
            return Ok(false);
        };
        for span in &change.spans {
            span.undo(&mut self.document.cues);
        }
        if let Some((before, _)) = change.properties.as_deref() {
            self.properties = before.clone();
        }
        self.workspace_only_revisions +=
            u64::from(change.before_state.subtitle == change.after_state.subtitle);
        self.state = change.before_state;
        self.revision += 1;
        self.redo_bytes += change.bytes;
        self.redo.push(change);
        Ok(true)
    }
    pub fn redo(&mut self, expected: u64) -> Result<bool> {
        self.expect_revision(expected)?;
        self.text_group = None;
        let Some(change) = self.redo.pop() else {
            return Ok(false);
        };
        for span in &change.spans {
            span.redo(&mut self.document.cues);
        }
        if let Some((_, after)) = change.properties.as_deref() {
            self.properties = after.clone();
        }
        self.workspace_only_revisions +=
            u64::from(change.before_state.subtitle == change.after_state.subtitle);
        self.state = change.after_state;
        self.revision += 1;
        self.redo_bytes -= change.bytes;
        self.undo.push_back(change);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn document_properties_and_related_cues_share_history_and_saved_state() {
        let original = editor().document().clone();
        let mut e = Editor::with_properties(original.clone(), "original properties".to_owned());
        let changed = Document::new(vec![Cue {
            text: "New reference".into(),
            ..original.cues[0].clone()
        }])
        .unwrap();
        assert!(
            e.apply_document(
                0,
                changed.clone(),
                "new properties".into(),
                |doc, properties| {
                    assert_eq!(doc, &changed);
                    assert_eq!(properties, "new properties");
                    Ok(())
                }
            )
            .unwrap()
        );
        e.mark_saved(1).unwrap();
        e.edit(
            1,
            CueId(1),
            Milliseconds::new(1000).unwrap(),
            Milliseconds::new(2000).unwrap(),
            "Later cue edit".into(),
        )
        .unwrap();
        assert!(e.dirty());
        e.undo(2).unwrap();
        assert!(!e.dirty());
        assert_eq!(e.document(), &changed);
        assert_eq!(e.properties(), "new properties");
        e.undo(3).unwrap();
        assert!(e.dirty());
        assert_eq!(e.document(), &original);
        assert_eq!(e.properties(), "original properties");
        e.redo(4).unwrap();
        assert!(!e.dirty());
        assert_eq!(e.document(), &changed);
        assert_eq!(e.properties(), "new properties");
        e.redo(5).unwrap();
        assert_eq!(e.document().cues()[0].text(), "Later cue edit");
        assert_eq!(e.properties(), "new properties");
        assert_eq!(e.revision(), 6);
    }

    #[test]
    fn document_transaction_rejection_noop_and_stale_preserve_redo_and_identity() {
        let original = editor().document().clone();
        let mut e = Editor::with_properties(original.clone(), 0);
        e.apply_document(0, original.clone(), 1, |_, _| Ok(()))
            .unwrap();
        e.undo(1).unwrap();
        let changed = Document::new(vec![Cue {
            text: "Candidate".into(),
            ..original.cues[0].clone()
        }])
        .unwrap();
        assert!(
            e.apply_document(2, changed, 2, |_, _| Err("Policy rejects candidate".into()))
                .is_err()
        );
        assert!(
            !e.apply_document(2, original.clone(), 0, |_, _| Ok(()))
                .unwrap()
        );
        assert!(
            e.apply_document(0, original.clone(), 2, |_, _| Ok(()))
                .is_err()
        );
        let different_id = Document::new(vec![Cue {
            id: CueId(999),
            ..original.cues[0].clone()
        }])
        .unwrap();
        assert!(e.apply_document(2, different_id, 2, |_, _| Ok(())).is_err());
        assert_eq!(e.document(), &original);
        assert_eq!(*e.properties(), 0);
        assert_eq!(e.revision(), 2);
        assert!(!e.dirty());
        assert!(e.can_redo());
        e.redo(2).unwrap();
        assert_eq!(*e.properties(), 1);
        e.undo(3).unwrap();
        assert_eq!(
            e.split(4, CueId(1), Milliseconds::new(1500).unwrap())
                .unwrap(),
            CueId(2)
        );
        assert!(!e.can_redo());
    }

    #[test]
    fn ordinary_text_edit_retains_only_selected_cue_in_history() {
        let template = editor().document().cues()[0].clone();
        let document = Document::new(
            (1..=3)
                .map(|id| Cue {
                    id: CueId(id),
                    ..template.clone()
                })
                .collect(),
        )
        .unwrap();
        let mut e = Editor::new(document);
        e.apply_edit(
            0,
            Edit::Text {
                id: CueId(2),
                start: template.start(),
                end: template.end(),
                text: "Fixed".into(),
            },
            |_| Ok(()),
        )
        .unwrap();
        let change = e.undo.back().unwrap();
        assert_eq!(
            (
                change.spans[0].index,
                change.spans[0].before.len(),
                change.spans[0].after.len()
            ),
            (1, 1, 1)
        );
    }

    #[test]
    fn properties_only_history_does_not_retain_unchanged_cues() {
        let original = editor().document().clone();
        let mut e = Editor::with_properties(original.clone(), 0);
        e.apply_document(0, original.clone(), 1, |_, _| Ok(()))
            .unwrap();
        let change = e.undo.back().unwrap();
        assert!(change.spans.is_empty());
        e.undo(1).unwrap();
        assert_eq!(e.document(), &original);
        e.redo(2).unwrap();
        assert_eq!(e.document(), &original);
        // An empty document still has meaningful undoable properties.
        let empty = Document::new(Vec::new()).unwrap();
        let mut e = Editor::with_properties(empty.clone(), 0);
        e.apply_document(0, empty, 1, |_, _| Ok(())).unwrap();
        e.undo(1).unwrap();
        assert_eq!(*e.properties(), 0);
    }

    #[test]
    fn document_transaction_preserves_neighbors_and_rejects_reordering() {
        let original = Document::new(
            (1..=6)
                .map(|id| Cue {
                    id: CueId(id),
                    ..editor().document().cues[0].clone()
                })
                .collect(),
        )
        .unwrap();
        let mut e = Editor::with_properties(original.clone(), 0);
        let mut candidate = original.clone();
        candidate.cues[1].text = "First changed reference".into();
        candidate.cues[4].text = "Last changed reference".into();
        e.apply_document(0, candidate.clone(), 0, |_, _| Ok(()))
            .unwrap();
        e.undo(1).unwrap();
        assert_eq!(e.document(), &original);
        e.redo(2).unwrap();
        assert_eq!(e.document(), &candidate);
        let mut reordered = candidate.clone();
        reordered.cues.swap(0, 1);
        assert!(e.apply_document(3, reordered, 1, |_, _| Ok(())).is_err());
        assert_eq!(e.document(), &candidate);
        assert_eq!(*e.properties(), 0);
        assert_eq!(e.revision(), 3);
    }

    #[test]
    fn rejected_policy_preserves_document_redo_saved_state_revision_and_next_identity() {
        let mut editor = editor();
        let at = Milliseconds::new(1500).unwrap();
        assert_eq!(editor.split(0, CueId(1), at).unwrap(), CueId(2));
        editor.undo(1).unwrap();
        let original = editor.document().clone();
        let result = editor.apply_edit(2, Edit::Split { id: CueId(1), at }, |proposal| {
            assert_eq!(proposal.cues().len(), 2);
            Err("Application policy rejected this proposal".into())
        });
        assert!(result.is_err());
        assert_eq!(editor.document(), &original);
        assert_eq!(editor.revision(), 2);
        assert!(!editor.dirty());
        assert!(!editor.can_undo());
        assert!(editor.can_redo());
        editor.redo(2).unwrap();
        assert_eq!(editor.document().cues()[1].id(), CueId(2));
        editor.undo(3).unwrap();
        // The rejected split did not consume ID 3, and branching still clears redo.
        assert_eq!(editor.split(4, CueId(1), at).unwrap(), CueId(3));
        assert!(!editor.can_redo());
    }

    fn editor() -> Editor {
        Editor::new(
            Document::new(vec![
                Cue::new(
                    CueId(1),
                    Milliseconds::new(1000).unwrap(),
                    Milliseconds::new(2000).unwrap(),
                    "Hello".into(),
                )
                .unwrap(),
            ])
            .unwrap(),
        )
    }
    #[test]
    fn undo_restores_content_identity_and_saved_state() {
        let mut e = editor();
        let before = e.document.clone();
        e.edit(
            0,
            CueId(1),
            Milliseconds::new(1100).unwrap(),
            Milliseconds::new(2300).unwrap(),
            "Changed\ntext".into(),
        )
        .unwrap();
        let after = e.document.clone();
        assert!(e.dirty());
        assert_eq!(e.document.cues[0].id(), CueId(1));
        e.undo(1).unwrap();
        assert_eq!(e.document, before);
        assert!(!e.dirty());
        e.redo(2).unwrap();
        assert_eq!(e.document, after);
        assert!(e.dirty());
        e.mark_saved(3).unwrap();
        assert!(!e.dirty());
        e.undo(3).unwrap();
        assert!(e.dirty());
        e.redo(4).unwrap();
        assert!(!e.dirty());
    }
    #[test]
    fn rejected_stale_and_invalid_edits_preserve_history() {
        let mut e = editor();
        let original = e.document.clone();
        let a = Milliseconds::new(1000).unwrap();
        let b = Milliseconds::new(2000).unwrap();
        assert!(e.edit(2, CueId(1), a, b, "Stale".into()).is_err());
        assert!(e.edit(0, CueId(1), b, a, "Invalid".into()).is_err());
        assert!(e.edit(0, CueId(999), a, b, "Missing".into()).is_err());
        assert!(!e.edit(0, CueId(1), a, b, "Hello".into()).unwrap());
        assert_eq!(e.document, original);
        assert_eq!(e.revision(), 0);
        assert!(!e.can_undo());
        e.edit(0, CueId(1), a, b, "A".into()).unwrap();
        e.mark_saved(1).unwrap();
        e.undo(1).unwrap();
        e.edit(2, CueId(1), a, b, "B".into()).unwrap();
        assert!(!e.can_redo());
        assert!(e.dirty());
        assert!(e.mark_saved(1).is_err());
    }
}

#[cfg(test)]
mod coalescing_tests;

#[cfg(test)]
mod batch_history_tests;

#[cfg(test)]
mod history_budget_tests;
