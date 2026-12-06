//! Marker entries sit at exact subtitle content states. Undo returns to those
//! states even though the optimistic command revision continues to advance.
//! Consequently edits from every subtitle tool participate in this order.
use super::*;
use crate::scenes::MarkerDelta;
use std::collections::VecDeque;

const MAX_MARKER_HISTORY: usize = 100_000;

#[derive(Clone, Copy, PartialEq)]
struct Position {
    generation: u64,
    content: u64,
}

impl Position {
    fn matches(self, current: Position) -> bool {
        // Replacing the subtitle drops its cue history. Previously applied
        // markers are older than every edit in the new subtitle.
        if self.generation != current.generation {
            current.content == 0
        } else {
            self.content == current.content
        }
    }
}

#[derive(Clone, Copy)]
struct Entry {
    at: Position,
    delta: MarkerDelta,
}

#[derive(Default)]
pub(super) struct History {
    session: Option<u64>,
    undo: VecDeque<Entry>,
    redo: Vec<Entry>,
    // Redo must retire on an accepted cue edit even if later Undo returns
    // to identical cue bytes. Undo/Redo themselves preserve this stamp.
    redo_branch: Option<(u64, u64)>,
    // Preserve a linear history boundary when the oldest marker is evicted.
    undo_floor: Option<Position>,
}

impl Store {
    pub(super) fn revision(&self) -> u64 {
        self.loaded
            .as_ref()
            .map_or(self.media_only_revision, |loaded| loaded.editor.revision())
    }
    fn position(&self) -> Position {
        Position {
            generation: self.generation,
            content: self
                .loaded
                .as_ref()
                .map_or(0, |loaded| loaded.editor.content_state()),
        }
    }
    fn branch(&self) -> (u64, u64) {
        (
            self.generation,
            self.loaded
                .as_ref()
                .map_or(0, |loaded| loaded.editor.edit_sequence()),
        )
    }
    fn next_marker(&self, redo: bool) -> Option<Entry> {
        let entry = if redo {
            if self.markers.redo_branch != Some(self.branch()) {
                return None;
            }
            self.markers.redo.last()
        } else {
            self.markers.undo.back()
        }?;
        entry.at.matches(self.position()).then_some(*entry)
    }
    pub(super) fn can_step_history(&self, redo: bool) -> bool {
        if self.next_marker(redo).is_some() {
            return true;
        }
        self.loaded.as_ref().is_some_and(|loaded| {
            if redo {
                loaded.editor.can_redo()
            } else {
                !self
                    .markers
                    .undo_floor
                    .is_some_and(|at| at.matches(self.position()))
                    && loaded.editor.can_undo()
            }
        })
    }
    pub(super) fn step_subtitles(&mut self, redo: bool, revision: u64) -> Result<()> {
        if self.next_marker(redo).is_some() {
            return Err("This Undo/Redo step belongs to the current video's scene changes".into());
        }
        if self.can_step_history(redo) {
            let editor = &mut self.loaded_mut()?.editor;
            if redo {
                editor.redo(revision)?;
            } else {
                editor.undo(revision)?;
            }
        }
        Ok(())
    }
    fn bump_marker_revision(&mut self, new_branch: bool) {
        let previous = self.quality_key();
        if let Some(loaded) = &mut self.loaded {
            loaded.editor.advance_workspace_revision(new_branch);
        } else {
            self.media_only_revision += 1;
        }
        if let (Ok(before), Ok(after)) = (previous, self.quality_key()) {
            self.timing_repairs.advance_marker_revision(before, after);
        }
        self.invalidate_checks();
    }
}

impl Documents {
    /// Called inside the scene transaction, after proving a real overlay change.
    pub(crate) fn record_marker(
        &self,
        session: u64,
        delta: MarkerDelta,
        generation: u64,
        revision: u64,
    ) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        store
            .check_version(generation, revision)
            .map_err(|e| e.message().to_owned())?;
        if store
            .markers
            .session
            .is_some_and(|existing| existing != session)
        {
            return Err("The marker history belongs to a different video".into());
        }
        let at = store.position();
        let history = &mut store.markers;
        history.session = Some(session);
        history.redo.clear();
        history.redo_branch = None;
        if history.undo.len() == MAX_MARKER_HISTORY {
            history.undo_floor = history.undo.pop_front().map(|entry| entry.at);
        }
        history.undo.push_back(Entry { at, delta });
        store.bump_marker_revision(true);
        Ok(())
    }

    /// Retire only the old video's steps, leaving subtitle Undo/Redo available.
    pub(crate) fn reset_marker_history(&self) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if store.markers.session.is_some() {
            store.markers = History::default();
            store.bump_marker_revision(false);
        }
        Ok(())
    }

    pub(crate) fn workspace_history(
        &self,
        session: u64,
        redo: bool,
        generation: u64,
        revision: u64,
        apply_marker: impl FnOnce(MarkerDelta) -> Result<()>,
    ) -> std::result::Result<Snapshot, CommandError> {
        let rejected = |message: String| CommandError::Rejected { message };
        let mut store = self
            .0
            .lock()
            .map_err(|_| rejected("Document state unavailable".into()))?;
        store.check_version(generation, revision)?;
        if let Some(entry) = store.next_marker(redo) {
            if store.markers.session != Some(session) {
                return Err(rejected(
                    "The selected video changed before Undo/Redo".into(),
                ));
            }
            // The scene owner holds its mutex through this transaction. Only
            // move the entry after the matching overlay change succeeds.
            apply_marker(entry.delta).map_err(rejected)?;
            let branch = store.branch();
            let history = &mut store.markers;
            if redo {
                history.redo.pop();
                history.undo.push_back(entry);
            } else {
                history.undo.pop_back();
                if history.redo_branch != Some(branch) {
                    history.redo.clear();
                }
                history.redo_branch = Some(branch);
                history.redo.push(entry);
            }
            store.bump_marker_revision(false);
        } else {
            store.step_subtitles(redo, revision).map_err(rejected)?;
            store.invalidate_checks();
        }
        Ok(store.snapshot())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn delta() -> MarkerDelta {
        MarkerDelta::Add(crate::scenes::markers::ManualMarker {
            at_us: 141_000_000,
            tolerance_us: 20_000,
            measured: true,
        })
    }

    fn snapshot(docs: &Documents) -> Snapshot {
        docs.apply(Action::Status, 0, 0).unwrap()
    }

    fn edit(docs: &Documents, text: &str) {
        let s = snapshot(docs);
        docs.apply_command_with_session(
            Action::Edit {
                cue_id: 1,
                start_ms: 1000,
                end_ms: 2000,
                text: text.into(),
            },
            s.generation,
            s.revision,
            Some("focus-session".into()),
        )
        .unwrap();
    }

    fn marker(docs: &Documents) {
        let s = snapshot(docs);
        docs.record_marker(7, delta(), s.generation, s.revision)
            .unwrap();
    }

    fn step(docs: &Documents, redo: bool, expect_marker: bool) -> Snapshot {
        let s = snapshot(docs);
        let applied = Cell::new(false);
        let after = docs
            .workspace_history(7, redo, s.generation, s.revision, |_| {
                applied.set(true);
                Ok(())
            })
            .unwrap();
        assert_eq!(applied.get(), expect_marker);
        assert_eq!(after.revision, s.revision + 1);
        after
    }

    fn subtitles() -> Documents {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("history.srt");
        fs::write(&path, "1\n00:00:01,000 --> 00:00:02,000\nOriginal\n").unwrap();
        let docs = Documents::default();
        docs.apply(
            Action::Open {
                path: path.to_string_lossy().into_owned(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
        docs
    }

    #[test]
    fn marker_separates_text_commits_and_restores_exact_undo_redo_order() {
        let docs = subtitles();
        edit(&docs, "First");
        marker(&docs);
        edit(&docs, "Second");
        assert_eq!(step(&docs, false, false).cues[0].text, "First");
        let before_marker = snapshot(&docs);
        assert_eq!(step(&docs, false, true).cues[0].text, "First");
        assert!(matches!(
            docs.workspace_history(
                7,
                false,
                before_marker.generation,
                before_marker.revision,
                |_| panic!("stale replay")
            ),
            Err(CommandError::StaleRevision { .. })
        ));
        let initial = step(&docs, false, false);
        assert_eq!(initial.cues[0].text, "Original");
        assert!(!initial.dirty && !initial.can_undo);
        assert_eq!(step(&docs, true, false).cues[0].text, "First");
        assert_eq!(step(&docs, true, true).cues[0].text, "First");
        let last = step(&docs, true, false);
        assert_eq!(last.cues[0].text, "Second");
        assert!(!last.can_redo);
    }

    #[test]
    fn accepted_edits_in_either_owner_retire_the_other_owners_redo_branch() {
        let docs = subtitles();
        let preview = docs.preview_since(None).unwrap().unwrap().revision;
        marker(&docs);
        assert!(!snapshot(&docs).dirty);
        assert!(docs.preview_since(Some(preview)).unwrap().is_none());
        step(&docs, false, true);
        edit(&docs, "Branch");
        let at_original = step(&docs, false, false);
        assert!(at_original.can_redo && !at_original.can_undo);
        let branch = step(&docs, true, false);
        assert!(!branch.can_redo);
        step(&docs, false, false);
        marker(&docs);
        let new_marker = snapshot(&docs);
        assert!(!new_marker.dirty && !new_marker.can_redo);
        assert!(!step(&docs, false, true).dirty);
        assert!(!step(&docs, true, true).can_redo);
    }

    #[test]
    fn quit_and_undo_after_detector_confirmation_use_the_saved_overlay() {
        use crate::scenes::Scenes;
        let docs = Documents::default();
        let scenes = Scenes::default();
        scenes
            .restore_marker_sets(7, 0.into(), Default::default(), None, || Ok(()))
            .unwrap();
        scenes
            .with_marker_replay(7, |apply| {
                marker(&docs);
                apply(delta(), true)
            })
            .unwrap();
        assert!(
            scenes
                .with_marker_exit(false, || -> Result<()> { panic!("dirty quit admitted") })
                .is_err()
        );
        assert!(scenes.with_marker_exit(true, || Ok(())).is_ok());

        // The later Full result independently identifies this exact cut.
        scenes.test_completed(7, vec![138.125, 141.], false);
        let s = snapshot(&docs);
        scenes
            .with_marker_replay(7, |apply| {
                docs.workspace_history(7, false, s.generation, s.revision, |delta| {
                    apply(delta, false)
                })
                .map_err(|e| e.message().to_owned())
            })
            .unwrap();
        assert!(scenes.marker_sets(7, 0.into()).unwrap().0.is_empty());
        assert!(scenes.with_marker_exit(false, || Ok(())).is_ok());
        let identity = serde_json::from_value(serde_json::json!({
            "size": 1, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap();
        let detector = serde_json::to_value(scenes.saved(7, &identity).unwrap().unwrap()).unwrap();
        assert_eq!(detector["cuts"], serde_json::json!([138.125, 141.0]));
    }

    #[test]
    fn media_only_history_survives_the_first_cue_and_rejects_failed_or_wrong_media_replay() {
        let docs = Documents::default();
        marker(&docs);
        let media = snapshot(&docs);
        assert!(media.can_undo && !media.can_redo && !media.dirty && !media.loaded);
        assert!(
            docs.workspace_history(8, false, media.generation, media.revision, |_| panic!(
                "wrong video"
            ))
            .is_err()
        );
        assert!(
            docs.workspace_history(7, false, media.generation, media.revision, |_| Err(
                "unavailable".into()
            ))
            .is_err()
        );
        assert_eq!(snapshot(&docs).revision, media.revision);
        let undone = step(&docs, false, true);
        assert!(undone.can_redo && !undone.can_undo);
        let restored = step(&docs, true, true);
        let first = docs
            .apply(
                Action::Create {
                    after_id: None,
                    start_ms: 1000,
                    end_ms: 2000,
                    text: "First cue".into(),
                },
                restored.generation,
                restored.revision,
            )
            .unwrap();
        assert!(first.loaded && first.dirty && first.can_undo);
        let empty = step(&docs, false, false);
        assert!(empty.cues.is_empty() && empty.can_undo);
        assert!(!step(&docs, false, true).can_undo);
        step(&docs, true, true);
        assert_eq!(step(&docs, true, false).cues[0].text, "First cue");
        docs.reset_marker_history().unwrap();
        assert!(!step(&docs, false, false).can_undo);
    }
}
