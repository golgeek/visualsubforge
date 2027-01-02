use super::*;
use crate::timing_review::{Input, Purpose};

pub(super) const ASS: &str = include_str!("../../../tests/fixtures/subtitles/styles.ass");
pub(super) const SSA: &str = include_str!("../../../tests/fixtures/subtitles/styles.ssa");

#[test]
fn source_properties_share_owner_history_save_and_recovery_serialization() {
    for (extension, source) in [("ass", ASS), ("ssa", SSA)] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("original.{extension}"));
        fs::write(&path, source).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        let updated = source
            .replace("sans-serif,36", "sans-serif,42")
            .replace("Red title", "New title");
        let candidate = subtitle_formats::parse(&updated, None).unwrap();
        let loaded = store.loaded.as_mut().unwrap();
        loaded
            .editor
            .apply_document(
                0,
                candidate.document,
                candidate.source,
                vsf_application::subtitle_file::validate_document,
            )
            .unwrap();
        assert_eq!(bytes(&store), updated);
        let snapshot = store.snapshot();
        assert_eq!(snapshot.revision, 1);
        assert!(snapshot.dirty && snapshot.can_undo);
        assert!(
            snapshot
                .format
                .unwrap()
                .styles
                .iter()
                .find(|s| s.name == "Title")
                .unwrap()
                .fields
                .iter()
                .any(|(name, value)| name == "Fontsize" && value == "42")
        );
        let record = crate::recovery_store::Record::new_document(
            store.loaded.as_ref().unwrap().source().format(),
            Some(path.to_string_lossy().into_owned()),
            source.into(),
            bytes(&store),
            1,
            1,
        )
        .unwrap();
        let recovery_root = root.path().join("recovery");
        let session = crate::recovery_store::Session::create(&recovery_root).unwrap();
        session.prepare(&record).unwrap().commit().unwrap();
        drop(session);
        let entries = crate::recovery_store::list(&recovery_root).unwrap();
        let mut recovered = Store {
            recovery_root: Some(recovery_root),
            ..Store::default()
        };
        recovered
            .apply(
                Action::Recover {
                    id: entries[0].id.clone(),
                    discard: true,
                },
                0,
                0,
            )
            .unwrap();
        assert_eq!(bytes(&recovered), updated);
        assert!(recovered.snapshot().requires_save_as);
        assert!(!recovered.snapshot().can_undo);
        assert!(
            apply(
                &mut store,
                Action::Save {
                    path: Some(
                        root.path()
                            .join("missing")
                            .join(format!("bad.{extension}"))
                            .to_string_lossy()
                            .into_owned()
                    )
                }
            )
            .is_err()
        );
        assert_eq!(bytes(&store), updated);
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
        let saved = root.path().join(format!("saved.{extension}"));
        apply(
            &mut store,
            Action::Save {
                path: Some(saved.to_string_lossy().into_owned()),
            },
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&saved).unwrap(), updated);
        apply(&mut store, Action::Undo).unwrap();
        assert_eq!(bytes(&store), source);
        assert!(store.snapshot().dirty);
        apply(&mut store, Action::Redo).unwrap();
        assert_eq!(bytes(&store), updated);
        assert!(!store.snapshot().dirty);
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
    }
}

#[test]
fn line_color_requires_a_current_cue_and_survives_save_reopen_and_undo() {
    let srt = "1\n00:00:01,000 --> 00:00:03,000\nFirst\nRed title\n\n";
    for (extension, source) in [("srt", srt), ("ass", ASS), ("ssa", SSA)] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("original.{extension}"));
        let original = if extension == "srt" {
            source.to_owned()
        } else {
            source.replace("Red title", r"{\i1}First{\i0}\NRed title")
        };
        fs::write(&path, &original).unwrap();
        let docs = Documents::default();
        let snapshot = open(&mut docs.0.lock().unwrap(), &path);
        let cue = &snapshot.cues[0];
        let context = crate::text_review::FormattingContext {
            generation: snapshot.generation.try_into().unwrap(),
            revision: snapshot.revision.try_into().unwrap(),
            cue_id: cue.id.try_into().unwrap(),
            style_name: cue.style.clone().unwrap_or_default(),
        };
        let style = vsf_application::text::Format::LineColor {
            rgb: [0, 255, 255],
            extended: extension == "srt",
        };
        let at = cue.text.encode_utf16().count() as u32;
        assert!(docs.format_text(&cue.text, at, at, style, None).is_err());
        let formatted = docs
            .format_text(&cue.text, at, at, style, Some(&context))
            .unwrap();
        let expected = original.replace("Red title", r"{\1c&HFFFF00&}Red title{\1c}");
        let action = if let Some(style) = &cue.style {
            edit(style, cue.start_ms, &formatted.text)
        } else {
            Action::Edit {
                cue_id: cue.id,
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                text: formatted.text,
            }
        };
        let mut store = docs.0.lock().unwrap();
        let changed = apply(&mut store, action).unwrap();
        assert_eq!(changed.revision, snapshot.revision + 1);
        assert_eq!(bytes(&store), expected);
        apply(&mut store, Action::Save { path: None }).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), expected);
        let restored = apply(&mut store, Action::Undo).unwrap();
        assert!(!restored.can_undo);
        assert_eq!(bytes(&store), original);
        apply(&mut store, Action::Redo).unwrap();
        assert_eq!(bytes(&store), expected);
        let reopened = open(&mut Store::default(), &path);
        assert_eq!(reopened.cues[0].text, changed.cues[0].text);
    }
}

#[test]
fn line_color_uses_document_wrapping_after_a_style_change_and_reopen() {
    use vsf_application::text::Format;
    for (extension, source) in [("ass", ASS), ("ssa", SSA)] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("wrap.{extension}"));
        fs::write(&path, source).unwrap();
        let docs = Documents::default();
        let snapshot = {
            let mut store = docs.0.lock().unwrap();
            open(&mut store, &path);
            apply(&mut store, edit("Default", 1000, r"A\nB\NLast")).unwrap()
        };
        let context = crate::text_review::FormattingContext {
            generation: snapshot.generation.try_into().unwrap(),
            revision: snapshot.revision.try_into().unwrap(),
            cue_id: snapshot.cues[0].id.try_into().unwrap(),
            style_name: "Default".into(),
        };
        let color = Format::LineColor {
            rgb: [0, 0, 255],
            extended: false,
        };
        let format = |text: &str| {
            let at = text.find('B').unwrap() as u32;
            docs.format_text(text, at, at + 1, color, Some(&context))
                .unwrap()
                .text
        };
        // Both fixture headers use WrapStyle 2. A local override can turn it off or reset it.
        let colored = format(&snapshot.cues[0].text);
        assert_eq!(colored, r"A\n{\1c&HFF0000&}B{\1c}\NLast");
        assert_eq!(
            format(r"{\q0}A\nB\NLast"),
            r"{\q0}{\1c&HFF0000&}A\nB{\1c}\NLast"
        );
        assert_eq!(
            format(r"{\q0}A{\q}\nB"),
            r"{\q0}A{\q}\n{\1c&HFF0000&}B{\1c}"
        );
        {
            let mut store = docs.0.lock().unwrap();
            apply(&mut store, edit("Default", 1000, &colored)).unwrap();
            apply(&mut store, Action::Save { path: None }).unwrap();
            let undone = apply(&mut store, Action::Undo).unwrap();
            assert_eq!(undone.cues[0].text, snapshot.cues[0].text);
            assert_eq!(undone.cues[0].style.as_deref(), Some("Default"));
            let original = apply(&mut store, Action::Undo).unwrap();
            assert_eq!(original.cues[0].style.as_deref(), Some("Title"));
            assert_eq!(bytes(&store), source);
        }
        assert!(
            docs.format_text(&colored, 0, 0, color, Some(&context))
                .is_err()
        );
        let reopened = open(&mut Store::default(), &path);
        assert_eq!(reopened.cues[0].style.as_deref(), Some("Default"));
        assert_eq!(reopened.cues[0].text, colored);
    }
}

#[test]
fn draft_formatting_captures_style_defaults_and_rejects_stale_context() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("source.ass");
    fs::write(&path, ASS).unwrap();
    let docs = Documents::default();
    open(&mut docs.0.lock().unwrap(), &path);
    assert_eq!(docs.subtitle_extension().unwrap(), "ass");
    let mut context = crate::text_review::FormattingContext {
        generation: 1.try_into().unwrap(),
        revision: 0.try_into().unwrap(),
        cue_id: 1.try_into().unwrap(),
        style_name: "Title".into(),
    };
    use vsf_application::text::Format;
    assert!(
        docs.format_text("Hello tail", 0, 5, Format::Bold, None)
            .is_err()
    );
    let formatted = docs
        .format_text("Hello tail", 0, 5, Format::Bold, Some(&context))
        .unwrap();
    assert_eq!(formatted.text, r"{\b0}Hello{\b1} tail");
    context.style_name = "Default".into();
    assert_eq!(
        docs.format_text("Hello tail", 0, 5, Format::Bold, Some(&context))
            .unwrap()
            .text,
        r"{\b1}Hello{\b0} tail"
    );
    context.revision = 1.try_into().unwrap();
    assert!(
        docs.format_text("Hello tail", 0, 5, Format::Bold, Some(&context))
            .unwrap_err()
            .contains("changed")
    );
    assert_eq!(bytes(&docs.0.lock().unwrap()), ASS);
}

fn open(store: &mut Store, path: &Path) -> Snapshot {
    let previous = store.snapshot();
    store
        .apply(
            Action::Open {
                path: path.to_string_lossy().into_owned(),
                discard: true,
            },
            previous.generation,
            previous.revision,
        )
        .unwrap()
}
fn apply(store: &mut Store, action: Action) -> Result<Snapshot> {
    let previous = store.snapshot();
    store.apply(action, previous.generation, previous.revision)
}
fn bytes(store: &Store) -> String {
    let loaded = store.loaded.as_ref().unwrap();
    loaded.source().serialize(loaded.editor.document()).unwrap()
}
fn edit(style: &str, start_ms: u64, text: &str) -> Action {
    Action::EditStyled {
        cue_id: 1,
        start_ms,
        end_ms: 3000,
        text: text.into(),
        style: style.into(),
    }
}

#[test]
fn waveform_end_edit_preserves_ass_source_and_undo_restores_exact_times() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("waveform.ass");
    fs::write(&path, ASS).unwrap();
    let mut store = Store::default();
    let opened = open(&mut store, &path);
    assert_eq!(opened.format.as_ref().unwrap().time_step_ms, 10);
    // A released waveform gesture sends Edit, including for styled cues.
    let cue = &opened.cues[0];
    let end_edit = |end_ms| Action::Edit {
        cue_id: cue.id,
        start_ms: cue.start_ms,
        end_ms,
        text: cue.text.clone(),
    };
    assert!(apply(&mut store, end_edit(cue.end_ms + 1)).is_err());
    assert_eq!(store.snapshot().revision, opened.revision);
    let edited = apply(&mut store, end_edit(cue.end_ms + 10)).unwrap();
    assert_eq!(edited.revision, opened.revision + 1);
    assert_eq!(
        (edited.cues[0].start_ms, edited.cues[0].end_ms),
        (1000, 3010)
    );
    assert_eq!(
        bytes(&store),
        ASS.replace("Dialogue: Title,0:00:03.00,", "Dialogue: Title,0:00:03.01,")
    );

    let restored = apply(&mut store, Action::Undo).unwrap();
    assert_eq!(
        (restored.cues[0].start_ms, restored.cues[0].end_ms),
        (1000, 3000)
    );
    assert!(!restored.dirty && !restored.can_undo && restored.can_redo);
    assert_eq!(bytes(&store), ASS);
}

#[test]
fn ass_ssa_edit_style_save_reopen_and_history_preserve_opaque_content() {
    for (extension, source) in [("ass", ASS), ("ssa", SSA)] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("original.{extension}"));
        fs::write(&path, source).unwrap();
        let mut store = Store::default();
        let snapshot = open(&mut store, &path);
        assert_eq!(snapshot.format.as_ref().unwrap().name, extension);
        assert_eq!(snapshot.format.as_ref().unwrap().styles.len(), 2);
        assert_eq!(snapshot.cues[0].style.as_deref(), Some("Title"));
        assert_eq!(snapshot.cues[0].actor.as_deref(), Some("actor"));
        apply(&mut store, Action::Save { path: None }).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
        let snapshot = apply(&mut store, edit("Default", 1010, "{\\b1}Edited\n世界")).unwrap();
        assert_eq!(snapshot.revision, 1);
        assert_eq!(snapshot.cues[0].text, "{\\b1}Edited\\N世界");
        assert_eq!(snapshot.cues[0].style.as_deref(), Some("Default"));
        assert_eq!(snapshot.cues[0].actor.as_deref(), Some("actor"));
        let changed = bytes(&store);
        let expected = source.replace("Red title", "{\\b1}Edited\\N世界");
        let expected = if extension == "ass" {
            expected.replace(
                "Dialogue: Title,0:00:03.00,0:00:01.00,",
                "Dialogue: Default,0:00:03.00,0:00:01.01,",
            )
        } else {
            expected.replace(
                "Dialogue: Marked=0,0:00:01.00,0:00:03.00,Title,",
                "Dialogue: Marked=0,0:00:01.01,0:00:03.00,Default,",
            )
        };
        assert_eq!(changed, expected);
        assert!(changed.contains("Opaque: exact bytes,untouched"));
        assert!(changed.contains("Comment:"));
        apply(&mut store, Action::Undo).unwrap();
        assert_eq!(bytes(&store), source);
        apply(&mut store, Action::Redo).unwrap();
        assert_eq!(bytes(&store), changed);
        let copy = root.path().join(format!("copy.{extension}"));
        apply(
            &mut store,
            Action::Save {
                path: Some(copy.to_string_lossy().into_owned()),
            },
        )
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), source);
        assert_eq!(fs::read_to_string(&copy).unwrap(), changed);
        open(&mut store, &copy);
        assert_eq!(bytes(&store), changed);
        assert_eq!(store.snapshot().cues[0].style.as_deref(), Some("Default"));
    }
}

#[test]
fn rejected_format_grid_style_open_and_save_preserve_history_and_files() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("source.ass");
    fs::write(&path, ASS).unwrap();
    let mut store = Store::default();
    open(&mut store, &path);
    apply(&mut store, edit("Default", 1010, "Change")).unwrap();
    apply(&mut store, Action::Undo).unwrap();
    for action in [edit("missing", 1000, "No"), edit("Title", 1001, "No")] {
        assert!(apply(&mut store, action).is_err());
        assert_eq!(bytes(&store), ASS);
        assert!(store.snapshot().can_redo);
    }
    apply(&mut store, Action::Redo).unwrap();
    let key = store.checkpoint_key();
    let accepted = bytes(&store);
    let wrong = root.path().join("destination.srt");
    fs::write(&wrong, "do not overwrite").unwrap();
    assert!(
        apply(
            &mut store,
            Action::Save {
                path: Some(wrong.to_string_lossy().into_owned())
            }
        )
        .unwrap_err()
        .contains(".ass")
    );
    assert!(
        apply(
            &mut store,
            Action::Open {
                path: wrong.to_string_lossy().into_owned(),
                discard: true
            }
        )
        .is_err()
    );
    assert_eq!(bytes(&store), accepted);
    assert!(store.checkpoint_key() == key);
    assert_eq!(fs::read_to_string(&wrong).unwrap(), "do not overwrite");
    assert_eq!(fs::read_to_string(&path).unwrap(), ASS);
    fs::write(&path, "external change").unwrap();
    assert!(
        apply(&mut store, Action::Save { path: None })
            .unwrap_err()
            .contains("changed on disk")
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), "external change");
}

#[test]
fn recovery_retains_both_formats_and_requires_explicit_save_as() {
    for (format, original) in [
        (subtitle_formats::Format::Ass, ASS),
        (subtitle_formats::Format::Ssa, SSA),
    ] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("source.{}", format.extension()));
        fs::write(&path, original).unwrap();
        let mut store = Store::default();
        open(&mut store, &path);
        apply(&mut store, edit("Default", 1000, "{\\i1}Recovered 世界")).unwrap();
        let accepted = bytes(&store);
        let recovery = root.path().join("recovery");
        let session = crate::recovery_store::Session::create(&recovery).unwrap();
        let record = crate::recovery_store::Record::new_document(
            format,
            Some(path.to_string_lossy().into_owned()),
            original.into(),
            accepted.clone(),
            1,
            1,
        )
        .unwrap();
        session.write(Some(&record)).unwrap();
        drop(session);
        let entries = crate::recovery_store::list(&recovery).unwrap();
        let mut restored = Store {
            recovery_root: Some(recovery.clone()),
            ..Store::default()
        };
        apply(
            &mut restored,
            Action::Recover {
                id: entries[0].id.clone(),
                discard: false,
            },
        )
        .unwrap();
        assert!(restored.snapshot().requires_save_as);
        assert_eq!(bytes(&restored), accepted);
        assert_eq!(restored.snapshot().format.unwrap().name, format.extension());
        assert!(apply(&mut restored, Action::Save { path: None }).is_err());
        let copy = root
            .path()
            .join(format!("recovered.{}", format.extension()));
        apply(
            &mut restored,
            Action::Save {
                path: Some(copy.to_string_lossy().into_owned()),
            },
        )
        .unwrap();
        assert_eq!(fs::read_to_string(copy).unwrap(), accepted);
        assert_eq!(fs::read_to_string(path).unwrap(), original);
        assert_eq!(crate::recovery_store::list(&recovery).unwrap().len(), 1);
    }
}

#[test]
fn structural_edits_retain_metadata_and_reject_timed_effects() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("source.ass");
    fs::write(&path, ASS).unwrap();
    let mut store = Store::default();
    open(&mut store, &path);
    apply(
        &mut store,
        Action::Split {
            cue_id: 1,
            at_ms: 2000,
        },
    )
    .unwrap();
    let cues = store.snapshot().cues;
    assert_eq!(cues[0].style, cues[1].style);
    let new_id = cues[1].id;
    apply(
        &mut store,
        Action::Merge {
            first_id: 1,
            second_id: new_id,
        },
    )
    .unwrap();
    assert_eq!(store.snapshot().cues[0].text, "Red title\\N{\\r}Red title");
    apply(&mut store, edit("Title", 1000, "{\\k40}Karaoke")).unwrap();
    let before = bytes(&store);
    assert!(
        apply(
            &mut store,
            Action::Split {
                cue_id: 1,
                at_ms: 2000
            }
        )
        .unwrap_err()
        .contains("cue-relative")
    );
    assert_eq!(bytes(&store), before);
    apply(
        &mut store,
        Action::Create {
            after_id: Some(2),
            start_ms: 5000,
            end_ms: 6000,
            text: "New\nline".into(),
        },
    )
    .unwrap();
    let snapshot = store.snapshot();
    assert_eq!(
        snapshot.cues.last().unwrap().style.as_deref(),
        Some("Default")
    );
    assert_eq!(snapshot.cues.last().unwrap().text, "New\\Nline");
}

#[test]
fn unchanged_style_retains_field_whitespace_and_pathless_projects_have_no_format_reference() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("source.ass");
    let original = ASS.replace("Dialogue: Title,", "Dialogue:  Title  ,");
    fs::write(&path, &original).unwrap();
    let docs = Documents::default();
    {
        let mut store = docs.0.lock().unwrap();
        let opened = open(&mut store, &path);
        let style = opened.cues[0].style.as_deref().unwrap();
        apply(&mut store, edit(style, 1000, "Changed")).unwrap();
        assert!(bytes(&store).contains("Dialogue:  Title  ,"));
    }
    docs.with_project_subtitle(Some(&path.canonicalize().unwrap()), |_, format, _, _, _| {
        assert_eq!(format, Some(subtitle_formats::Format::Ass));
        Ok(())
    })
    .unwrap();
    {
        let mut store = docs.0.lock().unwrap();
        apply(&mut store, Action::Close { discard: true }).unwrap();
        apply(
            &mut store,
            Action::Create {
                after_id: None,
                start_ms: 0,
                end_ms: 1000,
                text: "Untitled".into(),
            },
        )
        .unwrap();
    }
    docs.with_project_subtitle(None, |_, format, _, _, _| {
        assert!(format.is_none());
        Ok(())
    })
    .unwrap();
}

#[test]
fn styled_timing_workers_capture_format_and_accept_serializable_undoable_proposals() {
    use crate::{quality_profile::Policy, scenes::Scenes, timing_review::Phase};
    use std::time::{Duration, Instant};
    use vsf_application::quality::Profile;
    fn policy(p: Profile) -> Policy {
        let timing = crate::timing_preset::Settings {
            cue_gap_ms: p.timing.cue_gap_ms,
            scene_before_ms: p.timing.scene_before_ms,
            scene_after_ms: p.timing.scene_after_ms,
            ..Default::default()
        };
        Policy::new(p, timing).unwrap()
    }
    for (extension, source) in [("ass", ASS), ("ssa", SSA)] {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(format!("timing.{extension}"));
        let parsed = subtitle_formats::parse(source, None).unwrap();
        let cues = parsed
            .document
            .cues()
            .iter()
            .zip([(1000, 2000), (2050, 3000)])
            .map(|(c, (start, end))| {
                subtitle_core::Cue::new(
                    c.id(),
                    Milliseconds::new(start).unwrap(),
                    Milliseconds::new(end).unwrap(),
                    c.text().into(),
                )
                .unwrap()
                .with_metadata(c.metadata().unwrap().clone())
            })
            .collect();
        let original = parsed
            .source
            .serialize(&subtitle_core::Document::new(cues).unwrap())
            .unwrap();
        fs::write(&path, &original).unwrap();
        let docs = Documents::default();
        open(&mut docs.0.lock().unwrap(), &path);
        let mut p = Profile::default().custom("ass-owner-timing".into(), "ASS owner timing".into());
        p.rules.duration.enabled = false;
        p.rules.speed.enabled = false;
        p.timing.cue_gap_ms = 83;
        p.timing.scene_before_ms = 0;
        p.timing.scene_after_ms = 0;
        docs.apply_quality_defaults(
            docs.quality_context().unwrap().epoch,
            policy(p.clone()),
            || Ok(()),
        )
        .unwrap();
        let scenes = Scenes::default();
        let captured = scenes.capture_quality(0, false).unwrap();
        let id = docs
            .timing_fix_start(1, 0, captured, Input::preset(true, false, false))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let v = docs.timing_fix_view(id, 0, 100).unwrap();
            if v.phase == crate::timing_review::Phase::Reviewing {
                assert_eq!(v.changed, 1);
                break;
            }
            assert_eq!(
                v.phase,
                crate::timing_review::Phase::Preparing,
                "{:?}",
                v.error
            );
            assert!(Instant::now() < deadline);
            std::thread::yield_now();
        }
        assert_eq!(
            docs.timing_repair_accept(id, Purpose::Fix).unwrap().cues[0].end_ms,
            1960
        );
        apply(&mut docs.0.lock().unwrap(), Action::Undo).unwrap();
        assert_eq!(bytes(&docs.0.lock().unwrap()), original);

        p.rules.duration.enabled = true;
        p.rules.duration.minimum_ms = 1103;
        docs.apply_quality_defaults(
            docs.quality_context().unwrap().epoch,
            policy(p.clone()),
            || Ok(()),
        )
        .unwrap();
        let snapshot = docs.apply(Action::Status, 0, 0).unwrap();
        let id = docs
            .timing_fix_start(
                snapshot.generation,
                snapshot.revision,
                scenes.capture_quality(0, false).unwrap(),
                Input::preset(false, true, false),
            )
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let v = docs.timing_fix_view(id, 0, 100).unwrap();
            if v.phase == Phase::Reviewing {
                assert_eq!(v.changed, 1);
                break;
            }
            assert_eq!(v.phase, Phase::Preparing, "{:?}", v.error);
            assert!(Instant::now() < deadline);
            std::thread::yield_now();
        }
        assert_eq!(
            docs.timing_repair_accept(id, Purpose::Fix).unwrap().cues[1].end_ms,
            3160
        );
        apply(&mut docs.0.lock().unwrap(), Action::Undo).unwrap();
        assert_eq!(bytes(&docs.0.lock().unwrap()), original);

        p.rules.duration.enabled = false;
        p.timing.scene_before_ms = 2;
        p.timing.scene_after_ms = 3;
        docs.apply_quality_defaults(docs.quality_context().unwrap().epoch, policy(p), || Ok(()))
            .unwrap();
        scenes.test_completed(7, vec![1.0], false);
        let snapshot = docs.apply(Action::Status, 0, 0).unwrap();
        let id = docs
            .timing_fix_start(
                snapshot.generation,
                snapshot.revision,
                scenes.capture_quality(7, true).unwrap(),
                Input::preset(false, false, true),
            )
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let v = docs.timing_fix_view(id, 0, 100).unwrap();
            if v.phase == Phase::Reviewing {
                assert_eq!(v.changed, 1);
                break;
            }
            assert_eq!(v.phase, Phase::Preparing, "{:?}", v.error);
            assert!(Instant::now() < deadline);
            std::thread::yield_now();
        }
        assert_eq!(
            docs.timing_repair_accept(id, Purpose::Fix).unwrap().cues[0].start_ms,
            1010
        );
        apply(&mut docs.0.lock().unwrap(), Action::Undo).unwrap();
        assert_eq!(bytes(&docs.0.lock().unwrap()), original);
    }
}

#[test]
fn trailing_style_padding_can_be_preserved_or_explicitly_repaired() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("padded.ass");
    let source = ASS.replace("Dialogue: Title,", "Dialogue: \tTitle ,");
    fs::write(&path, &source).unwrap();
    let mut store = Store::default();
    assert_eq!(
        open(&mut store, &path).cues[0].style.as_deref(),
        Some("Title ")
    );
    apply(&mut store, edit("Title ", 1000, "edited text")).unwrap();
    assert_eq!(bytes(&store), source.replace("Red title", "edited text"));
    apply(&mut store, Action::Undo).unwrap();
    apply(&mut store, edit("Title", 1000, "Red title")).unwrap();
    let expected = source.replace("Dialogue: \tTitle ,", "Dialogue: \tTitle,");
    assert_eq!(bytes(&store), expected);
    apply(&mut store, Action::Undo).unwrap();
    assert_eq!(bytes(&store), source);
    apply(&mut store, Action::Redo).unwrap();
    apply(&mut store, Action::Save { path: None }).unwrap();
    assert_eq!(
        open(&mut store, &path).cues[0].style.as_deref(),
        Some("Title")
    );
    assert_eq!(bytes(&store), expected);
}

#[test]
fn actor_snapshot_reads_the_alias_and_prefers_a_declared_name() {
    for (column, value, expected) in [
        ("Actor", "   Alice ", "Alice "),
        ("Actor, Name", "Bob, Alice", "Alice"),
        ("Name, Actor", ",Bob", ""),
    ] {
        let source = format!(
            "[Script Info]\nScriptType: v4.00+\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default,Sans\n[Events]\nFormat: Start, End, Style, {column}, Text\nDialogue: 0:00:01.00,0:00:02.00,Default,{value},Caption\n"
        );
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("actor.ass");
        fs::write(&path, &source).unwrap();
        let mut store = Store::default();
        assert_eq!(
            open(&mut store, &path).cues[0].actor.as_deref(),
            Some(expected)
        );
        assert_eq!(bytes(&store), source);
    }
}

#[test]
fn selection_is_a_draft_until_one_edit_and_preserves_every_other_record() {
    use vsf_application::text::selection::{Property, Selection};
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("source.ass");
    fs::write(&path, ASS).unwrap();
    let docs = Documents::default();
    open(&mut docs.0.lock().unwrap(), &path);
    let context = crate::text_review::FormattingContext {
        generation: 1.try_into().unwrap(),
        revision: 0.try_into().unwrap(),
        cue_id: 1.try_into().unwrap(),
        style_name: "Title".into(),
    };
    let prepare = || {
        docs.selection(
            &context,
            Selection {
                text: "Red title",
                start: 0,
                end: 3,
                visible: false,
                change: Some((Property::Fill, Some("#3366EE"))),
            },
        )
    };
    let result = prepare().unwrap().result.unwrap();
    let expected = ASS.replace("Red title", r"{\1c&HEE6633&}Red{\1c&H0000FF&} title");
    {
        let mut store = docs.0.lock().unwrap();
        assert_eq!(bytes(&store), ASS);
        assert!(!store.snapshot().can_undo);
        apply(&mut store, edit("Title", 1000, &result.text)).unwrap();
        assert_eq!(bytes(&store), expected);
    }
    assert!(prepare().is_err());
    let mut store = docs.0.lock().unwrap();
    apply(&mut store, Action::Undo).unwrap();
    assert_eq!(bytes(&store), ASS);
    assert!(!store.snapshot().can_undo);
    apply(&mut store, Action::Redo).unwrap();
    apply(&mut store, Action::Save { path: None }).unwrap();
    let mut reopened = Store::default();
    open(&mut reopened, &path);
    assert_eq!(bytes(&reopened), expected);
}
