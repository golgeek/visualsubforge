use super::*;

fn ms(n: u64) -> Milliseconds {
    Milliseconds::new(n).unwrap()
}

fn document(n: u64, text: &str) -> Document {
    Document::new(
        (1..=n)
            .map(|id| Cue::new(CueId(id), ms(10 * id), ms(10 * id + 5), text.into()).unwrap())
            .collect(),
    )
    .unwrap()
}

fn text_edit(text: String) -> Edit {
    Edit::Text {
        id: CueId(1),
        start: ms(10),
        end: ms(15),
        text,
    }
}

fn recount<P>(editor: &Editor<P>) {
    let entry_bytes = |entry: &Change<P>| {
        let mut bytes = size_of_val(entry) + size_of_val(&*entry.spans);
        if let Some(pair) = &entry.properties {
            bytes += size_of_val(&**pair);
        }
        for span in &entry.spans {
            for cues in [&span.before, &span.after] {
                bytes += size_of_val(&**cues);
                bytes += cues.iter().map(|cue| cue.text.capacity()).sum::<usize>();
            }
        }
        assert_eq!(entry.bytes, bytes);
        bytes
    };
    let redo = editor.redo.iter().map(entry_bytes).sum::<usize>();
    assert_eq!(editor.redo_bytes, redo);
    assert_eq!(
        editor.history_bytes,
        redo + editor.undo.iter().map(entry_bytes).sum::<usize>()
    );
}

#[test]
fn eviction_preserves_the_exact_oldest_reachable_document_and_saved_identity() {
    let original = document(1, "0");
    let mut probe = Editor::new(original.clone());
    probe
        .apply_edit(0, text_edit("1".into()), |_| Ok(()))
        .unwrap();
    let mut editor = Editor::with_history_budget(original, (), probe.history_bytes * 2);
    for digit in ["1", "2", "3", "4", "5"] {
        editor
            .apply_edit(editor.revision(), text_edit(digit.into()), |_| Ok(()))
            .unwrap();
        if digit == "1" {
            editor.mark_saved(editor.revision()).unwrap();
        }
        recount(&editor);
    }
    assert_eq!(editor.undo.len(), 2);
    for digit in [4, 3] {
        assert!(editor.dirty());
        assert!(editor.undo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &document(1, &digit.to_string()));
        recount(&editor);
    }
    assert!(!editor.can_undo());
    assert!(!editor.undo(editor.revision()).unwrap());
    assert!(editor.dirty());
    for digit in [4, 5] {
        assert!(editor.redo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &document(1, &digit.to_string()));
        assert!(editor.dirty());
        recount(&editor);
    }
    // Recreating the saved bytes by a new branch still has its own identity.
    editor.undo(editor.revision()).unwrap();
    editor
        .apply_edit(editor.revision(), text_edit("1".into()), |_| Ok(()))
        .unwrap();
    assert!(editor.dirty());
    editor.mark_saved(editor.revision()).unwrap();
    assert!(!editor.dirty());
    editor.undo(editor.revision()).unwrap();
    assert!(editor.dirty());
    editor.redo(editor.revision()).unwrap();
    assert!(!editor.dirty());
}

#[test]
fn coalescing_updates_the_budget_and_only_growth_can_evict() {
    let original = document(1, "a");
    let mut editor = Editor::with_history_budget(original.clone(), (), 1024);
    editor
        .apply_edit(0, text_edit("b".into()), |_| Ok(()))
        .unwrap();
    let at = Instant::now();
    let commit = |editor: &mut Editor, text| {
        editor
            .apply_text_commit(
                editor.revision(),
                text_edit(text),
                TextCommit {
                    session: TextEditSession("focus".into()),
                    at,
                },
                |_, _| Ok(()),
            )
            .unwrap();
        recount(editor);
    };
    commit(&mut editor, "c".into());
    assert_eq!(editor.undo.len(), 2);
    let mut large_capacity = String::with_capacity(4096);
    large_capacity.push('d');
    commit(&mut editor, large_capacity);
    assert!(editor.history_bytes > editor.history_budget);
    assert_eq!(editor.undo.len(), 1);
    commit(&mut editor, "e".into());
    assert!(editor.history_bytes <= editor.history_budget);
    commit(&mut editor, "b".into());
    assert_eq!(editor.history_bytes, 0);
    assert!(!editor.can_undo());
    assert!(editor.dirty());
}

#[test]
fn accounting_survives_rejection_branching_and_an_oversized_newest_entry() {
    let original = document(3, "original");
    let mut editor = Editor::with_history_budget(original.clone(), String::from("saved"), 1024);
    editor
        .apply_document(0, original.clone(), "changed".into(), |_, _| Ok(()))
        .unwrap();
    recount(&editor);
    editor
        .apply_edit(1, text_edit("small".into()), |_| Ok(()))
        .unwrap();
    recount(&editor);
    let bytes = editor.history_bytes;
    editor.undo(2).unwrap();
    assert_eq!(editor.history_bytes, bytes);
    recount(&editor);
    assert!(
        editor
            .apply_edit(3, text_edit("rejected".into()), |_| Err("reject".into()))
            .is_err()
    );
    assert_eq!(editor.history_bytes, bytes);
    recount(&editor);
    assert!(editor.redo(3).unwrap());
    assert_eq!(editor.history_bytes, bytes);
    recount(&editor);
    editor.undo(4).unwrap();
    editor
        .apply_edit(5, text_edit("x".repeat(4096)), |_| Ok(()))
        .unwrap();
    assert!(!editor.can_redo());
    assert_eq!(editor.undo.len(), 1);
    assert!(editor.history_bytes > editor.history_budget);
    recount(&editor);
    let oversized = editor.document().clone();
    editor.undo(6).unwrap();
    assert_eq!(editor.document(), &original);
    assert_eq!(editor.properties(), "changed");
    assert!(!editor.can_undo());
    recount(&editor);
    editor.redo(7).unwrap();
    assert_eq!(editor.document(), &oversized);
    recount(&editor);
}

#[test]
fn default_budget_round_trips_ten_full_ten_thousand_cue_rewrites() {
    fn state(step: u8) -> Document {
        document(10_000, &char::from(b'a' + step).to_string().repeat(200))
    }
    let mut editor = Editor::new(state(0));
    for step in 1..=10 {
        let expected = state(step);
        let texts = expected
            .cues
            .iter()
            .map(|c| CueText {
                id: c.id,
                text: c.text.clone(),
            })
            .collect();
        editor
            .apply_edit(editor.revision(), Edit::TextBatch { texts }, |_| Ok(()))
            .unwrap();
        assert_eq!(editor.document(), &expected);
    }
    assert_eq!(editor.undo.len(), 10);
    for step in (0..10).rev() {
        assert!(editor.undo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &state(step));
        assert_eq!(editor.dirty(), step != 0);
    }
    assert!(!editor.can_undo());
    for step in 1..=10 {
        assert!(editor.redo(editor.revision()).unwrap());
        assert_eq!(editor.document(), &state(step));
    }
    assert!(!editor.can_redo());
    assert_eq!(editor.revision(), 30);
    recount(&editor);
}
