use super::*;
use crate::{
    document::Documents,
    language_tools::{Change, PersonalEdit},
};
use std::{process::Command, time::Instant};
use vsf_application::language::Language;

fn save(path: &Path, base: &Preferences, draft: &Preferences) -> SettingsResult<Preferences> {
    save_general_preferences(path, base, draft, |_, write| write()).map(|(value, _)| value)
}

#[test]
fn section_rules_and_dictionary_delta_preserve_unrelated_values() {
    let mut base = Preferences::default();
    base.personal_words.english_us = vec!["Gone".into(), "name".into()];
    let mut latest = base.clone();
    latest.personal_words.english_us = vec!["Other".into(), "name".into()];
    latest.personal_words.french.push("Français".into());
    latest.appearance.theme = appearance::Theme::Light;
    latest.show_quality_metrics = false;
    let mut draft = base.clone();
    draft.personal_words.english_us = vec!["Added".into(), "Name".into()];
    draft.show_quality_metrics = false; // already applied
    draft.review_name = "Reviewer".into(); // changed only here
    let merged = merge::merge(&latest, &base, &draft).unwrap();
    assert_eq!(merged.appearance, latest.appearance); // untouched
    assert!(!merged.show_quality_metrics);
    assert_eq!(merged.review_name, "Reviewer");
    assert_eq!(merged.personal_words.english_us, ["Other", "Added", "Name"]);
    assert_eq!(merged.personal_words.french, ["Français"]);
    assert_eq!(merge::merge(&merged, &base, &draft).unwrap(), merged);
}

#[test]
fn validates_merged_shortcuts_policy_and_word_limit_before_publication() {
    let base = Preferences::default();
    let mut draft = base.clone();
    draft
        .shortcuts
        .bindings
        .push(draft.shortcuts.bindings[0].clone());
    assert!(merge::merge(&base, &base, &draft).is_err());
    draft = base.clone();
    draft.timing.cue_gap_ms += 1;
    assert!(matches!(
        merge::merge(&base, &base, &draft),
        Err(SettingsFailure::Invalid {detail}) if detail.contains("thresholds")
    ));
    let mut latest = base.clone();
    latest.personal_words.english_us = (0..2048)
        .map(|i| {
            [i / 676, i / 26 % 26, i % 26]
                .map(|x| char::from(b'a' + x as u8))
                .into_iter()
                .collect()
        })
        .collect();
    draft = base.clone();
    draft.personal_words.french.push("encore".into());
    assert!(latest.validate().is_ok() && draft.validate().is_ok());
    assert!(matches!(
        merge::merge(&latest, &base, &draft),
        Err(SettingsFailure::Invalid {detail}) if detail.contains("2048")
    ));
}

#[test]
fn conflicting_sections_preserve_bytes_epoch_and_native_bindings() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings-v1.json");
    let base = read(&path).unwrap();
    let mut first = base.clone();
    first.shortcuts.preset = shortcuts::Preset::Custom;
    first.shortcuts.bindings.remove(0);
    first.appearance.theme = appearance::Theme::Light;
    let mut second = first.clone();
    // Both drafts edit the same binding to different valid keys.
    first.shortcuts.bindings[0].key = "CmdOrCtrl+Shift+F11".into();
    second.shortcuts.bindings[0].key = "CmdOrCtrl+Shift+F12".into();
    second.appearance.theme = appearance::Theme::System;
    second.review_name = "Rejected".into();
    save(&path, &base, &first).unwrap();
    let bytes = fs::read(&path).unwrap();
    let docs = Documents::default();
    let error = docs
        .sync_preferences(Some((0, None)), || {
            save_general_preferences(&path, &base, &second, |_, _| {
                panic!("conflict reached publication")
            })
        })
        .err()
        .unwrap();
    assert!(
        matches!(error, SettingsFailure::Conflict { sections } if sections == [SettingsSection::Appearance, SettingsSection::Shortcuts])
    );
    let stale = docs.sync_preferences(Some((1, None)), || panic!("stale epoch reached disk"));
    assert!(matches!(stale, Err(SettingsFailure::WorkspaceChanged)));
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(docs.quality_settings().unwrap().current.epoch, 0);
}

#[test]
fn stale_appearance_save_publishes_merged_shortcuts_words_and_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings-v1.json");
    let a = Documents::default();
    let baseline = read(&path).unwrap();
    let mut other = baseline.clone();
    other.personal_words.french.push("Mélodie".into());
    other.shortcuts.preset = shortcuts::Preset::Custom;
    other.shortcuts.bindings.remove(0);
    other.quality = other.quality.custom("other".into(), "Other".into());
    save(&path, &baseline, &other).unwrap();
    let mut draft = baseline.clone();
    draft.appearance.theme = appearance::Theme::Light;
    let result = a
        .sync_preferences(Some((0, Some("save".into()))), || {
            save_general_preferences(&path, &baseline, &draft, |native, write| {
                assert_eq!(native, &other.shortcuts);
                write()
            })
        })
        .unwrap();
    other.appearance = draft.appearance.clone();
    assert_eq!(result.preferences, other);
    assert_eq!(a.language_words().unwrap().personal, other.personal_words);
    assert_eq!(a.quality_settings().unwrap().current.profile, other.quality);
    assert_eq!(read(&path).unwrap(), other);
    // If another process has already applied exactly the request, it owns the edit.
    assert!(
        save_general_preferences(&path, &baseline, &draft, |_, write| write())
            .unwrap()
            .1
            .is_none()
    );
}

#[test]
fn undo_preserves_already_applied_words_and_conflicts_with_a_later_edit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings-v1.json");
    let base = read(&path).unwrap();
    let mut remote = base.clone();
    remote.personal_words.french.push("Paris".into());
    save(&path, &base, &remote).unwrap();
    let mut draft = remote.clone();
    draft.review_name = "My name".into();
    draft.personal_words.english_us.push("Mine".into());
    let (merged, previous) =
        save_general_preferences(&path, &base, &draft, |_, write| write()).unwrap();
    let undo = previous.unwrap();
    assert_eq!(undo, remote);
    let mut later = merged.clone();
    later.review_name = "New name".into();
    later.personal_words.english_us.push("Newword".into());
    save(&path, &merged, &later).unwrap();
    let bytes = fs::read(&path).unwrap();
    assert!(
        matches!(save(&path, &merged, &undo), Err(SettingsFailure::Conflict { sections }) if sections == [SettingsSection::ReviewName])
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
    // Restore the section to its acknowledged value. Undo can now run from the
    // original merged baseline without removing either concurrent addition.
    let mut restored = later.clone();
    restored.review_name.clone_from(&merged.review_name);
    save(&path, &later, &restored).unwrap();
    let undone = save(&path, &merged, &undo).unwrap();
    assert_eq!(undone.personal_words.english_us, ["Newword"]);
    assert_eq!(undone.personal_words.french, ["Paris"]);
    assert_eq!(undone.review_name, base.review_name);
}

fn child(path: &Path, mode: &str) -> Command {
    let mut cmd = Command::new(std::env::current_exe().unwrap());
    cmd.args([
        "--exact",
        "preferences::writer_tests::settings_writer_child",
        "--ignored",
        "--nocapture",
    ])
    .env("VSF_SETTINGS_WRITER_PATH", path)
    .env("VSF_SETTINGS_WRITER_MODE", mode);
    cmd
}

fn wait_for(path: &Path) {
    let start = Instant::now();
    while !path.exists() {
        assert!(
            start.elapsed() < Duration::from_secs(15),
            "waiting for {}",
            path.display()
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
#[ignore = "child process entry point exercised by the overlapping writer test"]
fn settings_writer_child() {
    let path = PathBuf::from(std::env::var_os("VSF_SETTINGS_WRITER_PATH").unwrap());
    let base = read(&path).unwrap();
    let mut draft = base.clone();
    draft.review_name = "Child".into();
    draft.personal_words.english_us.push("Childword".into());
    if std::env::var("VSF_SETTINGS_WRITER_MODE").unwrap() == "timeout" {
        let start = Instant::now();
        let SettingsFailure::Detail { detail: error } = save(&path, &base, &draft).unwrap_err()
        else {
            panic!("expected lease failure")
        };
        assert!(
            error.contains("2000 ms") && error.contains("settings-v1.json"),
            "{error}"
        );
        assert!(start.elapsed() >= SETTINGS_WAIT);
    } else {
        // Confirm contention on a different process's handle before asking it to finish.
        assert!(vsf_application::save_lease::acquire(&path).is_err());
        fs::write(path.with_extension("contending"), b"").unwrap();
        save(&path, &base, &draft).unwrap();
    }
}

#[test]
fn overlapping_process_writers_keep_both_sections_and_words_and_timeout_cleanly() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings-v1.json");
    let base = Preferences::default();
    let mut mine = base.clone();
    mine.appearance.theme = appearance::Theme::Light;
    mine.personal_words.english_us.push("Parentword".into());
    let mut process = None;
    save_general_preferences(&path, &base, &mine, |_, write| {
        process = Some(child(&path, "overlap").spawn().unwrap());
        wait_for(&path.with_extension("contending"));
        write()
    })
    .unwrap();
    assert!(process.unwrap().wait().unwrap().success());
    let merged = read(&path).unwrap();
    assert_eq!(merged.review_name, "Child");
    assert_eq!(merged.appearance, mine.appearance);
    assert_eq!(
        merged.personal_words.english_us,
        ["Parentword", "Childword"]
    );
    let bytes = fs::read(&path).unwrap();
    with_writer(&path, |_, _| -> Result<()> {
        assert!(child(&path, "timeout").status().unwrap().success());
        Ok(())
    })
    .unwrap();
    assert_eq!(bytes, fs::read(&path).unwrap());
    assert!(path.with_file_name(".settings-v1.json.vsf-lock").is_file());
}

#[test]
fn dedicated_writers_wait_for_replacement_and_preserve_the_other_writer() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("settings-v1.json");
    let docs = Documents::default();
    docs.initialize_quality(Default::default()).unwrap();
    let layout = LayoutPreferences {
        active: layout::Preset::Review,
        ..Default::default()
    };
    let repair = vsf_application::quality::timing_fix::Options {
        start_tolerance_ms: 120,
        ..Default::default()
    };
    let run_writers = |contended| {
        std::thread::scope(|scope| {
            let jobs = [
                scope.spawn(|| save_layout(&path, layout.clone())),
                scope.spawn(|| save_repair_options(&path, &docs, repair)),
                scope.spawn(|| save_consent(&path, true)),
                scope.spawn(|| {
                    docs.language_words_change(
                        1,
                        Change::Remember {
                            language: Language::EnglishUs,
                            word: "Localword".into(),
                        },
                        |edit| edit.persist(&path),
                    )
                    .map_err(|error| match error {
                        crate::language_tools::WordFailure::Storage { detail } => detail,
                        other => panic!("unexpected word failure: {other:?}"),
                    })
                }),
            ];
            for job in jobs {
                let result = job.join().unwrap();
                if contended {
                    assert!(result.unwrap_err().contains("2000 ms"));
                } else {
                    result.unwrap();
                }
            }
        })
    };
    let lease = vsf_application::save_lease::acquire(&path).unwrap();
    run_writers(true);
    assert!(!path.exists());
    assert!(
        docs.language_words()
            .unwrap()
            .personal
            .english_us
            .is_empty()
    );
    let mut external = Preferences {
        review_name: "Other".into(),
        ..Default::default()
    };
    external
        .personal_words
        .english_us
        .push("Externalword".into());
    write(&path, &external).unwrap();
    drop(lease);
    run_writers(false);
    let saved = read(&path).unwrap();
    assert_eq!(saved.layout, layout);
    assert_eq!(saved.timing_repair, repair);
    assert_eq!(saved.automatic_updates, Some(true));
    assert_eq!(saved.review_name, "Other");
    assert_eq!(
        saved.personal_words.english_us,
        ["Externalword", "Localword"]
    );
    assert_eq!(
        docs.language_words().unwrap().personal,
        saved.personal_words
    );
    PersonalEdit::Forget(Language::French, "absent".into())
        .persist(&path)
        .unwrap();
    assert_eq!(read(&path).unwrap(), saved);
}

#[test]
fn review_display_roundtrips_independently_of_review_name_and_old_settings() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("settings.json");
    let base = Preferences::default();
    let mut json = serde_json::to_value(&base).unwrap();
    json.as_object_mut().unwrap().remove("reviewDisplay");
    fs::write(&path, serde_json::to_vec(&json).unwrap()).unwrap();
    assert_eq!(read(&path).unwrap(), base);
    let mut parallel = base.clone();
    parallel.review_name = "Ana".into();
    save(&path, &base, &parallel).unwrap();
    let mut draft = base.clone();
    draft.review_display.inline = true;
    draft.review_display.highlight = false;
    draft.review_display.reference = false;
    save(&path, &base, &draft).unwrap();
    let reopened = read(&path).unwrap();
    assert_eq!(reopened.review_display, draft.review_display);
    assert_eq!(reopened.review_name, "Ana");
    assert_eq!(reopened.quality, base.quality);
}
