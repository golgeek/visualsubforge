use super::*;

#[derive(Clone, Copy, Debug)]
enum Batch {
    Retime,
    Text,
    Update,
    Replace,
}

impl Batch {
    fn edit(self, rows: &[Cue]) -> Edit {
        match self {
            Self::Retime => Edit::Retime {
                timings: rows
                    .iter()
                    .map(|c| CueTiming {
                        id: c.id,
                        start: c.start,
                        end: c.end,
                    })
                    .collect(),
            },
            Self::Text => Edit::TextBatch {
                texts: rows
                    .iter()
                    .map(|c| CueText {
                        id: c.id,
                        text: c.text.clone(),
                    })
                    .collect(),
            },
            Self::Update => Edit::UpdateBatch {
                cues: rows
                    .iter()
                    .map(|c| CueUpdate {
                        id: c.id,
                        start: c.start,
                        end: c.end,
                        text: c.text.clone(),
                    })
                    .collect(),
            },
            Self::Replace => Edit::ReplaceCues {
                cues: rows
                    .iter()
                    .map(|c| CueReplacement {
                        id: Some(c.id),
                        start: c.start,
                        end: c.end,
                        text: c.text.clone(),
                        metadata: c.metadata.clone(),
                    })
                    .collect(),
            },
        }
    }
}

fn ms(value: u64) -> Milliseconds {
    Milliseconds::new(value).unwrap()
}

fn document(size: usize) -> Document {
    Document::new(
        (1..=size as u64)
            .map(|id| Cue::new(CueId(id), ms(id * 10), ms(id * 10 + 5), "x".repeat(200)).unwrap())
            .collect(),
    )
    .unwrap()
}

fn check_batch(batch: Batch, size: usize, changed: &[usize]) {
    let original = document(size);
    let mut editor = Editor::with_properties(original.clone(), "source");
    editor.mark_saved(0).unwrap();
    let mut expected = original.clone();
    for &index in changed {
        let cue = &mut expected.cues[index];
        if !matches!(batch, Batch::Text) {
            cue.end = ms(cue.end.get() + 1);
        }
        if !matches!(batch, Batch::Retime) {
            cue.text.push('!');
        }
    }
    let outcome = editor
        .apply_edit(0, batch.edit(&expected.cues), |_| Ok(()))
        .unwrap();
    assert_eq!(outcome.created, None);
    assert_eq!(editor.document(), &expected);
    if changed.is_empty() {
        assert!(!outcome.changed);
        assert_eq!(editor.revision(), 0);
        assert!(!editor.dirty());
        assert!(!editor.undo(0).unwrap());
        assert!(!editor.redo(0).unwrap());
        assert_eq!(editor.revision(), 0);
        return;
    }

    assert!(outcome.changed);
    assert!(editor.dirty());
    assert_positional_history(&editor, &original, &expected, changed);

    assert!(editor.undo(1).unwrap());
    assert_eq!(editor.document(), &original);
    assert_eq!(*editor.properties(), "source");
    assert!(!editor.dirty());
    let rejected = editor.apply_edit(2, batch.edit(&expected.cues), |candidate| {
        assert_eq!(candidate, &expected);
        Err("reject every run".into())
    });
    assert!(matches!(rejected, Err(Error::ValidationRejected { .. })));
    assert_eq!(editor.document(), &original);
    assert!(!editor.dirty());
    assert_eq!(editor.revision(), 2);
    assert!(!editor.can_undo());
    assert!(editor.redo(2).unwrap());
    assert_eq!(editor.document(), &expected);
    assert_eq!(*editor.properties(), "source");
    assert!(editor.dirty());
    assert_eq!(editor.revision(), 3);
}

fn assert_positional_history<P>(
    editor: &Editor<P>,
    before: &Document,
    after: &Document,
    changed: &[usize],
) {
    assert_eq!(editor.undo.len(), 1);
    let spans = &editor.undo[0].spans;
    let runs: Vec<_> = changed.chunk_by(|a, b| *a + 1 == *b).collect();
    assert_eq!(spans.len(), runs.len());
    for (span, run) in spans.iter().zip(runs) {
        let index = run[0];
        let range = index..index + run.len();
        assert_eq!(span.index, index);
        assert_eq!(span.before.as_ref(), &before.cues[range.clone()]);
        assert_eq!(span.after.as_ref(), &after.cues[range]);
    }
}

const CASES: &[(usize, &[usize])] = &[
    (5, &[2]),
    (5, &[0]),
    (5, &[4]),
    (5, &[0, 4]),
    (10, &[1, 2, 4, 5, 6, 8, 9]),
    (9, &[0, 2, 4, 6, 8]),
    (5, &[0, 1, 2, 3, 4]),
    (5, &[]),
    (1, &[0]),
];

#[test]
fn batch_history_retains_only_maximal_changed_runs() {
    for batch in [Batch::Retime, Batch::Text, Batch::Update, Batch::Replace] {
        for &(size, changed) in CASES {
            check_batch(batch, size, changed);
        }
    }
}

#[test]
fn document_runs_and_properties_validate_and_travel_as_one_step() {
    for &(size, changed) in CASES {
        let original = document(size);
        let mut editor = Editor::with_properties(original.clone(), "original");
        let mut expected = original.clone();
        for &index in changed {
            expected.cues[index].text.push('!');
        }
        if changed.is_empty() {
            assert!(
                !editor
                    .apply_document(0, expected, "original", |_, _| panic!("no-op"))
                    .unwrap()
            );
            assert!(!editor.can_undo());
            assert!(!editor.dirty());
            assert_eq!(editor.revision(), 0);
            continue;
        }
        let assert_candidate = |doc: &Document, properties: &&str| {
            assert_eq!(doc, &expected);
            assert_eq!(*properties, "new");
        };
        assert!(
            editor
                .apply_document(0, expected.clone(), "new", |doc, p| {
                    assert_candidate(doc, p);
                    Ok(())
                })
                .unwrap()
        );
        assert_positional_history(&editor, &original, &expected, changed);
        editor.mark_saved(1).unwrap();
        assert!(editor.undo(1).unwrap());
        assert!(editor.dirty());
        let rejected = editor.apply_document(2, expected.clone(), "new", |doc, p| {
            assert_candidate(doc, p);
            Err("reject".into())
        });
        assert!(matches!(rejected, Err(Error::ValidationRejected { .. })));
        assert_eq!(editor.document(), &original);
        assert_eq!(*editor.properties(), "original");
        assert!(editor.dirty());
        assert_eq!(editor.revision(), 2);
        assert!(!editor.can_undo());
        assert!(editor.redo(2).unwrap());
        assert_eq!(editor.document(), &expected);
        assert_eq!(*editor.properties(), "new");
        assert!(!editor.dirty());
    }
}

#[test]
fn one_replacement_at_two_document_sizes_retains_one_cue_per_side() {
    for size in [20_000, 40_000] {
        check_batch(Batch::Replace, size, &[size / 2]);
    }
}

#[test]
fn narrow_retimes_and_text_batches_keep_bounded_history_through_undo_and_redo() {
    let mut expected = document(10_000);
    let mut editor = Editor::new(expected.clone());
    editor.mark_saved(0).unwrap();
    let mut steps = Vec::new();
    for step in 0..48 {
        let index = step * 197;
        let cue = &mut expected.cues[index];
        let before = cue.clone();
        let batch = if step % 2 == 0 {
            cue.end = ms(cue.end.get() + 1);
            Batch::Retime
        } else {
            cue.text.replace_range(..1, "y");
            Batch::Text
        };
        steps.push((index, before, cue.clone()));
        assert!(
            editor
                .apply_edit(editor.revision(), batch.edit(&expected.cues), |_| Ok(()))
                .unwrap()
                .changed
        );
        assert_eq!(editor.document(), &expected);
    }
    let retained = editor
        .undo
        .iter()
        .flat_map(|entry| &entry.spans)
        .flat_map(|span| span.before.iter().chain(&span.after));
    assert_eq!(retained.clone().count(), 96);
    assert_eq!(retained.map(|cue| cue.text.len()).sum::<usize>(), 19_200);
    for (index, before, _) in steps.iter().rev() {
        expected.cues[*index] = before.clone();
        assert!(editor.undo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &expected);
        assert_eq!(editor.dirty(), editor.can_undo());
    }
    assert!(!editor.dirty());
    for (index, _, after) in &steps {
        expected.cues[*index] = after.clone();
        assert!(editor.redo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &expected);
        assert!(editor.dirty());
    }
    assert_eq!(editor.revision(), 3 * 48);
}

#[test]
fn rejected_narrow_batch_restores_the_saved_document_and_both_history_stacks() {
    let saved = document(5);
    let mut editor = Editor::with_properties(saved.clone(), "original");
    editor
        .apply_document(0, saved.clone(), "saved", |_, _| Ok(()))
        .unwrap();
    editor.mark_saved(1).unwrap();
    let mut later = saved.clone();
    later.cues[1].text = "accepted".into();
    editor
        .apply_edit(1, Batch::Text.edit(&later.cues), |_| Ok(()))
        .unwrap();
    editor.undo(2).unwrap();

    let mut candidate = saved.clone();
    candidate.cues[2].end = candidate.cues[3].end;
    let message = "cue overlaps its successor";
    let result = editor.apply_edit_with_properties(
        3,
        Batch::Retime.edit(&candidate.cues),
        |doc, properties| {
            assert_eq!(doc, &candidate);
            assert_eq!(*properties, "saved");
            if doc.cues.windows(2).any(|pair| pair[0].end > pair[1].start) {
                Err(message.into())
            } else {
                Ok(())
            }
        },
    );
    assert_eq!(
        result.err(),
        Some(Error::ValidationRejected {
            message: message.into()
        })
    );
    assert_eq!(editor.document(), &saved);
    assert_eq!(*editor.properties(), "saved");
    assert!(!editor.dirty());
    assert_eq!((editor.undo.len(), editor.redo.len()), (1, 1));
    assert!(editor.redo(3).unwrap());
    assert_eq!(editor.document(), &later);
    assert!(editor.dirty());
    assert!(editor.undo(4).unwrap());
    assert_eq!(editor.document(), &saved);
    assert!(!editor.dirty());
    assert!(editor.undo(5).unwrap());
    assert_eq!(*editor.properties(), "original");
    assert!(editor.dirty());
}

#[test]
fn replacement_checks_revision_then_kept_identity_then_cue_validity() {
    let original = document(3);
    let mut editor = Editor::new(original.clone());
    let mut rows = original.cues.clone();
    rows[1].text.push('\0');
    for (revision, id, error) in [
        (
            1,
            CueId(999),
            Error::StaleRevision {
                expected: 1,
                actual: 0,
            },
        ),
        (0, CueId(999), Error::MissingCue { id: CueId(999) }),
        (0, CueId(1), Error::InvalidCueBatch),
        (0, CueId(2), Error::InvalidText),
    ] {
        rows[1].id = id;
        assert_eq!(
            editor
                .apply_edit(revision, Batch::Replace.edit(&rows), |_| panic!(
                    "invalid proposal"
                ))
                .err(),
            Some(error)
        );
        assert_eq!(editor.document(), &original);
        assert_eq!(editor.revision(), 0);
        assert!(!editor.can_undo());
    }
}

#[test]
fn ordered_batches_reject_length_and_row_identity_before_validating_that_row() {
    let original = document(3);
    let mut editor = Editor::new(original.clone());
    for (batch, error) in [
        (Batch::Retime, Error::InvalidRetiming),
        (Batch::Text, Error::InvalidTextBatch),
        (Batch::Update, Error::InvalidCueBatch),
    ] {
        let mut rows = original.cues.clone();
        rows[0].id = CueId(9);
        rows[0].end = rows[0].start;
        rows[0].text.push('\0');
        for slice in [&rows[..2], &rows] {
            assert_eq!(
                editor
                    .apply_edit(0, batch.edit(slice), |_| panic!("invalid proposal"))
                    .err(),
                Some(error.clone())
            );
        }
        rows[0].id = original.cues[0].id;
        let invalid = if matches!(batch, Batch::Text) {
            Error::InvalidText
        } else {
            Error::InvalidTimeRange {
                start: rows[0].start,
                end: rows[0].end,
            }
        };
        assert_eq!(
            editor
                .apply_edit(0, batch.edit(&rows), |_| panic!("invalid proposal"))
                .err(),
            Some(invalid)
        );
    }
}

#[test]
fn replacement_insert_and_delete_trim_equal_neighbors_and_preserve_allocated_ids() {
    let original = document(3);
    let mut editor = Editor::new(original.clone());
    let Edit::ReplaceCues { mut cues } = Batch::Replace.edit(&original.cues) else {
        unreachable!()
    };
    cues.insert(
        1,
        CueReplacement {
            id: None,
            start: ms(16),
            end: ms(19),
            text: "inserted".into(),
            metadata: None,
        },
    );
    let inserted = editor
        .apply_edit(0, Edit::ReplaceCues { cues }, |_| Ok(()))
        .unwrap();
    assert_eq!(inserted.created, Some(CueId(4)));
    let [entry] = editor.undo[0].spans.as_ref() else {
        panic!("expected one structural span")
    };
    assert_eq!(
        (entry.index, entry.before.len(), entry.after.len()),
        (1, 0, 1)
    );
    let expanded = editor.document().clone();
    editor
        .apply_edit(1, Batch::Replace.edit(&original.cues), |_| Ok(()))
        .unwrap();
    let [entry] = editor.undo[1].spans.as_ref() else {
        panic!("expected one structural span")
    };
    assert_eq!(
        (entry.index, entry.before.len(), entry.after.len()),
        (1, 1, 0)
    );
    assert_eq!(editor.document(), &original);
    editor.undo(2).unwrap();
    assert_eq!(editor.document(), &expanded);
    editor.undo(3).unwrap();
    assert_eq!(editor.document(), &original);
    assert!(!editor.dirty());
    assert_eq!(
        editor
            .create(4, None, ms(1), ms(2), "fresh".into())
            .unwrap(),
        CueId(5)
    );
}

#[test]
fn structural_replacements_retain_interior_neighbors() {
    let original = document(8);
    for reorder in [false, true] {
        let mut editor = Editor::new(original.clone());
        let Edit::ReplaceCues { mut cues } = Batch::Replace.edit(&original.cues) else {
            unreachable!()
        };
        cues[6].text.push('!');
        if reorder {
            cues.swap(1, 2);
        } else {
            cues.insert(
                1,
                CueReplacement {
                    id: None,
                    start: ms(1),
                    end: ms(2),
                    text: "new".into(),
                    metadata: None,
                },
            );
        }
        editor
            .apply_edit(0, Edit::ReplaceCues { cues }, |_| Ok(()))
            .unwrap();
        let expanded = editor.document().clone();
        let [span] = editor.undo[0].spans.as_ref() else {
            panic!("one structural span")
        };
        assert_eq!(span.index, 1);
        assert_eq!(span.before.as_ref(), &original.cues[1..7]);
        assert_eq!(
            span.after.as_ref(),
            &expanded.cues[1..expanded.cues.len() - 1]
        );
        editor.undo(1).unwrap();
        assert_eq!(editor.document(), &original);
        editor.redo(2).unwrap();
        assert_eq!(editor.document(), &expanded);
    }
}
