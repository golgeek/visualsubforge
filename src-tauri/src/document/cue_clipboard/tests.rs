use super::*;
use crate::document::{Action, ass_tests::ASS};
use std::cell::{Cell, RefCell};

const LATE: &str = "12\n00:00:12,000 --> 00:00:14,000\nsame\n\n";
const EARLY: &str = "15\n00:00:10,000 --> 00:00:11,000\n日本語\nété\n\n";
fn safe(n: u64) -> SafeU64 {
    n.try_into().unwrap()
}
#[derive(Default)]
struct Fake<'a> {
    text: RefCell<String>,
    failure: RefCell<Option<clipboard::Error>>,
    reads: Cell<usize>,
    hook: Option<Box<dyn Fn() + 'a>>,
}
impl Fake<'_> {
    fn text(text: &str) -> Self {
        Self {
            text: RefCell::new(text.into()),
            ..Default::default()
        }
    }
}
impl TextClipboard for Fake<'_> {
    fn read(&self) -> std::result::Result<String, clipboard::Error> {
        self.reads.set(self.reads.get() + 1);
        if let Some(f) = &self.hook {
            f();
        }
        if let Some(e) = self.failure.borrow_mut().take() {
            return Err(e);
        }
        Ok(self.text.borrow().clone())
    }
    fn write(&self, text: String) -> std::result::Result<(), clipboard::Error> {
        if let Some(f) = &self.hook {
            f();
        }
        self.text.replace(text);
        Ok(())
    }
}
fn open(name: &str, source: &str) -> (tempfile::TempDir, Documents, Snapshot) {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join(name);
    std::fs::write(&path, source).unwrap();
    let docs = Documents::default();
    let view = docs
        .apply(
            Action::Open {
                path: path.to_string_lossy().into_owned(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
    (root, docs, view)
}
fn state(docs: &Documents) -> (serde_json::Value, u64) {
    let store = docs.0.lock().unwrap();
    (
        serde_json::to_value(store.snapshot()).unwrap(),
        store.checkpoint_key().saved_state,
    )
}

#[test]
fn refused_srt_copy_preserves_clipboard_and_successful_copy_pastes() {
    for body in [
        "x".repeat(65537),
        "before\u{feff}after".into(),
        "00:00:03,000 --> 00:00:04,000".into(),
        "x".repeat(65536),
    ] {
        let (_root, docs, view) = open("sub.srt", &LATE.replace("same", &body));
        let clip = Fake::text("existing clipboard");
        let result = docs.copy_to(
            &clip,
            view.generation,
            view.revision,
            vec![safe(1)],
            LineEnding::Lf,
        );
        if body.len() == 65536 {
            result.unwrap();
            let pasted = docs
                .paste_from(&clip, view.generation, view.revision, Placement::Original)
                .unwrap();
            assert_eq!(pasted.document.cues[1].text, body);
        } else {
            assert!(result.is_err(), "copy accepted {} bytes", body.len());
            assert_eq!(&*clip.text.borrow(), "existing clipboard");
        }
    }
}

#[test]
fn copy_noncontiguous_rows_uses_document_order_and_platform_endings() {
    let third = EARLY.replace("日本語", "third");
    let (_root, docs, view) = open("sub.srt", &format!("{LATE}{EARLY}{third}"));
    let before = state(&docs);
    let clipboard = Fake {
        hook: Some(Box::new(|| {
            assert!(docs.0.try_lock().is_ok());
        })),
        ..Default::default()
    };
    for (ending, separator) in [(LineEnding::Lf, "\n"), (LineEnding::Crlf, "\r\n")] {
        let summary = docs
            .copy_to(
                &clipboard,
                view.generation,
                view.revision,
                vec![safe(3), safe(1)],
                ending,
            )
            .unwrap();
        assert_eq!(
            (summary.count, summary.start_ms.get(), summary.end_ms.get()),
            (2, 10_000, 14_000)
        );
        assert_eq!(
            *clipboard.text.borrow(),
            format!(
                "{}{}",
                LATE.replacen("12\n", "1\n", 1),
                third.replacen("15\n", "2\n", 1)
            )
            .replace('\n', separator)
        );
    }
    let copied = clipboard.text.borrow().clone();
    assert!(
        docs.copy_to(
            &clipboard,
            view.generation,
            0,
            vec![safe(99)],
            LineEnding::Lf
        )
        .is_err()
    );
    assert_eq!(*clipboard.text.borrow(), copied);
    assert_eq!(state(&docs), before);
}
#[test]
fn stale_or_replaced_identity_refuses_both_commands_before_io() {
    let (_root, docs, view) = open("sub.srt", LATE);
    let clip = Fake::text(EARLY);
    let before = state(&docs);
    for (g, r) in [(view.generation, 1), (view.generation + 1, 0)] {
        let copy = docs
            .copy_to(&clip, g, r, vec![safe(1)], LineEnding::Lf)
            .err()
            .unwrap();
        let paste = docs
            .paste_from(&clip, g, r, Placement::Original)
            .err()
            .unwrap();
        for err in [copy, paste] {
            assert!(matches!(
                (g == view.generation, err),
                (true, CommandError::StaleRevision { .. })
                    | (false, CommandError::DocumentReplaced { .. })
            ));
        }
    }
    assert_eq!(clip.reads.get(), 0);
    assert_eq!(clip.text.borrow().as_str(), EARLY);
    assert_eq!(state(&docs), before);
}
#[test]
fn one_paste_sorts_unsorted_rows_selects_fresh_ids_and_restores_real_source() {
    let original = format!("\u{feff}{LATE}{EARLY}").replace('\n', "\r\n");
    let (_root, docs, view) = open("sub.srt", &original);
    let before = state(&docs);
    let clip = Fake::text(&format!("{LATE}{LATE}{EARLY}"));
    let result = docs
        .paste_from(&clip, view.generation, 0, Placement::Original)
        .unwrap();
    let ids = result
        .document
        .cues
        .iter()
        .map(|c| c.id)
        .collect::<Vec<_>>();
    assert_eq!(ids, [2, 3, 1, 4, 5]);
    assert_eq!(result.inserted_ids, vec![safe(3), safe(4), safe(5)]);
    assert_eq!(
        (
            result.summary.count,
            result.summary.start_ms.get(),
            result.summary.end_ms.get()
        ),
        (3, 10_000, 14_000)
    );
    let bytes = || {
        let store = docs.0.lock().unwrap();
        let l = store.loaded.as_ref().unwrap();
        l.source().serialize(l.editor.document()).unwrap()
    };
    let sorted = bytes();
    assert!(result.document.dirty && result.document.can_undo);
    let restored = docs
        .apply(Action::Undo, view.generation, result.document.revision)
        .unwrap();
    assert_eq!(
        restored.cues.iter().map(|c| c.id).collect::<Vec<_>>(),
        [1, 2]
    );
    assert!(!restored.dirty && !restored.can_undo && restored.can_redo);
    assert_eq!(bytes(), original);
    assert_eq!(state(&docs).1, before.1);
    let redone = docs
        .apply(Action::Redo, view.generation, restored.revision)
        .unwrap();
    assert_eq!(redone.cues.iter().map(|c| c.id).collect::<Vec<_>>(), ids);
    assert_eq!(bytes(), sorted);
}
#[test]
fn cursor_shift_uses_first_in_transfer_order_and_rejects_negative_group() {
    let (_root, docs, view) = open("sub.srt", EARLY);
    let clip = Fake::text(&format!("{LATE}{EARLY}"));
    let before = state(&docs);
    assert!(
        docs.paste_from(
            &clip,
            view.generation,
            0,
            Placement::AtCursor { cursor_ms: safe(0) }
        )
        .is_err()
    );
    assert_eq!(state(&docs), before);
    let result = docs
        .paste_from(
            &clip,
            view.generation,
            0,
            Placement::AtCursor {
                cursor_ms: safe(60_000),
            },
        )
        .unwrap();
    assert_eq!(
        (result.summary.start_ms.get(), result.summary.end_ms.get()),
        (58_000, 62_000)
    );
    assert_eq!(
        result
            .document
            .cues
            .iter()
            .map(|c| c.start_ms)
            .collect::<Vec<_>>(),
        [10_000, 58_000, 60_000]
    );
}
#[test]
fn intervening_edit_during_read_cannot_be_overwritten() {
    let (_root, docs, view) = open("sub.srt", LATE);
    let clip = Fake {
        hook: Some(Box::new(|| {
            docs.apply(
                Action::Edit {
                    cue_id: 1,
                    start_ms: 1,
                    end_ms: 2,
                    text: "intervening".into(),
                },
                view.generation,
                0,
            )
            .unwrap();
        })),
        ..Fake::text(EARLY)
    };
    assert!(matches!(
        docs.paste_from(&clip, view.generation, 0, Placement::Original),
        Err(CommandError::StaleRevision { .. })
    ));
    let store = docs.0.lock().unwrap();
    let accepted = store.snapshot();
    assert_eq!(
        (
            accepted.revision,
            accepted.cues.len(),
            accepted.cues[0].text.as_str()
        ),
        (1, 1, "intervening")
    );
}
#[test]
fn clipboard_failures_preserve_state_and_history() {
    let (_root, docs, view) = open("sub.srt", LATE);
    let before = state(&docs);
    let clip = Fake::default();
    for (failure, kind) in [
        (clipboard::Error::Busy, "clipboardBusy"),
        (clipboard::Error::NoText, "clipboardEmpty"),
        (clipboard::Error::TooLarge, "clipboardLimit"),
        (
            clipboard::Error::Unavailable("offline".into()),
            "clipboardUnavailable",
        ),
        (
            clipboard::Error::Other("OS detail".into()),
            "clipboardFailed",
        ),
    ] {
        let diagnostic = failure.to_string();
        clip.failure.replace(Some(failure));
        let error = docs
            .paste_from(&clip, view.generation, 0, Placement::Original)
            .err()
            .unwrap();
        let wire = serde_json::to_value(&error).unwrap();
        assert_eq!(wire["kind"], "rejected");
        assert_eq!(wire["reason"]["kind"], kind);
        assert_eq!(wire["message"], diagnostic);
        assert_eq!(state(&docs), before);
    }
    clip.failure.replace(Some(clipboard::Error::ReplyLost));
    assert!(matches!(
        docs.paste_from(&clip, view.generation, 0, Placement::Original),
        Err(CommandError::OutcomeUnknown { .. })
    ));
    assert_eq!(state(&docs), before);
    for text in [
        "".to_string(),
        "x".repeat(vsf_application::srt_limits::MAX_BYTES + 1),
    ] {
        clip.text.replace(text);
        assert!(matches!(
            docs.paste_from(&clip, view.generation, 0, Placement::Original),
            Err(CommandError::Rejected {
                reason: Some(Rejection::ClipboardInput),
                ..
            })
        ));
        assert_eq!(state(&docs), before);
    }
}
#[test]
fn non_srt_sources_get_a_format_specific_refusal_before_read_or_write() {
    for (name, source, format) in [
        ("styled.ass", ASS, "ASS"),
        ("web.vtt", "WEBVTT\n\n00:01.000 --> 00:02.000\nx\n", "VTT"),
    ] {
        let (_root, docs, v) = open(name, source);
        let clip = Fake::text(EARLY);
        let before = state(&docs);
        let e = docs
            .paste_from(&clip, v.generation, 0, Placement::Original)
            .err()
            .unwrap();
        assert!(matches!(e, CommandError::Rejected { .. }) && e.message().contains(format));
        if format == "VTT" {
            let e = docs
                .copy_to(&clip, v.generation, 0, vec![safe(1)], LineEnding::Lf)
                .err()
                .unwrap();
            assert!(matches!(e, CommandError::Rejected { .. }) && e.message().contains(format));
        }
        assert_eq!(state(&docs), before);
        assert_eq!(clip.reads.get(), 0);
        assert_eq!(clip.text.borrow().as_str(), EARLY);
    }
}
#[test]
fn union_count_and_prospective_output_size_refuse_before_history_commit() {
    for (source, reason) in [
        (LATE.repeat(100_000), "100,000"),
        (
            LATE.replace(
                "same",
                &"x".repeat(vsf_application::srt_limits::MAX_BYTES - LATE.len() + 4),
            ),
            "16 MiB",
        ),
    ] {
        let (_root, docs, v) = open("limit.srt", &source);
        let clip = Fake::text(EARLY);
        let err = docs
            .paste_from(&clip, v.generation, 0, Placement::Original)
            .err()
            .unwrap();
        assert!(err.message().contains(reason), "{}", err.message());
        let store = docs.0.lock().unwrap();
        let l = store.loaded.as_ref().unwrap();
        assert_eq!(l.editor.revision(), v.revision);
        assert!(!l.editor.dirty() && !l.editor.can_undo());
        assert_eq!(l.source().serialize(l.editor.document()).unwrap(), source);
    }
}

#[test]
fn ass_copy_validates_every_selected_event_before_writing() {
    let content = "[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.23,0:00:02.34,Default,hello\nDialogue: 0,0:00:02.34,0:00:03.00,Default,unselected\nDialogue: 0,0:00:03.00,0:00:04.00,Default,00:00:00,000 --> 00:00:01,000\n";
    let (_root, docs, v) = open("selected.ass", content);
    let clip = Fake::text(EARLY);
    let before = state(&docs);
    let error = docs
        .copy_to(
            &clip,
            v.generation,
            0,
            vec![safe(3), safe(1)],
            LineEnding::Lf,
        )
        .err()
        .unwrap();
    assert!(error.message().starts_with("Cue 3: timing line"));
    assert_eq!(*clip.text.borrow(), EARLY);
    let reply = docs
        .copy_to(&clip, v.generation, 0, vec![safe(1)], LineEnding::Crlf)
        .unwrap();
    assert_eq!(reply.count, 1);
    assert!(reply.loss.unwrap().script_info);
    assert_eq!(
        *clip.text.borrow(),
        "1\r\n00:00:01,230 --> 00:00:02,340\r\nhello\r\n\r\n"
    );
    assert_eq!(state(&docs), before);
}

#[test]
fn external_dialogue_paste_is_sorted_and_undoable_as_one_edit() {
    let (_root, docs, v) = open("destination.srt", LATE);
    let before = state(&docs);
    let clip = Fake::text(
        "Comment: ignored\nDialogue: Marked=0,0:00:05.25,0:00:06.50,Default,,0,0,0,,A,B\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,earlier",
    );
    assert!(
        docs.paste_from(
            &clip,
            v.generation,
            0,
            Placement::AtCursor {
                cursor_ms: safe(1000)
            }
        )
        .is_err()
    );
    assert_eq!(state(&docs), before);
    let reply = docs
        .paste_from(&clip, v.generation, 0, Placement::Original)
        .unwrap();
    assert_eq!(reply.summary.loss.unwrap().comments, 1);
    assert_eq!(
        reply
            .document
            .cues
            .iter()
            .map(|c| c.text.as_str())
            .collect::<Vec<_>>(),
        ["earlier", "A,B", "same"]
    );
    let restored = docs
        .apply(Action::Undo, v.generation, reply.document.revision)
        .unwrap();
    assert!(!restored.dirty && !restored.can_undo && restored.can_redo);
    assert_eq!(restored.cues[0].text, "same");
}
