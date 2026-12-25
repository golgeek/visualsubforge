use super::*;

#[test]
fn beta_inherits_stable_until_first_save_and_keeps_its_own_changes() {
    let dir = tempfile::tempdir().unwrap();
    let stable = settings_file(dir.path(), "0.3.1");
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    assert_eq!(stable, dir.path().join("settings-v1.json"));
    assert_eq!(beta, dir.path().join("settings-v1-0.3.2-beta.json"));

    // Model a 0.3.1 file without beta fields or the new shortcut actions.
    let mut previous = serde_json::to_value(Preferences::default()).unwrap();
    previous.as_object_mut().unwrap().remove("reviewDisplay");
    previous["reviewName"] = "Sam".into();
    previous["shortcuts"]["bindings"]
        .as_array_mut()
        .unwrap()
        .retain(|b| {
            !matches!(
                b["action"].as_str(),
                Some(
                    "exportVariants"
                        | "placeSubtitle"
                        | "editMotion"
                        | "editLyrics"
                        | "importSequence"
                )
            )
        });
    let bytes = serde_json::to_vec(&previous).unwrap();
    fs::write(&stable, &bytes).unwrap();
    assert_eq!(read(&beta).unwrap().review_name, "Sam");
    assert!(!beta.exists());

    save_consent(&beta, true).unwrap();
    let baseline = read(&beta).unwrap();
    assert_eq!(baseline.automatic_updates, Some(true));
    assert_eq!(baseline.review_name, "Sam");
    let mut draft = baseline.clone();
    draft.appearance.ui_language = Some("fr".into());
    draft.review_display.inline = true;
    draft.shortcuts = shortcuts::Shortcuts::default();
    draft.shortcuts.preset = shortcuts::Preset::Custom;
    draft
        .shortcuts
        .bindings
        .iter_mut()
        .find(|binding| binding.action == "exportVariants")
        .unwrap()
        .key = "CmdOrCtrl+Shift+F9".into();
    save_general_preferences(&beta, &baseline, &draft, |_, persist| persist()).unwrap();
    assert_eq!(fs::read(&stable).unwrap(), bytes);
    assert_eq!(
        read(&settings_file(dir.path(), "0.3.2-beta.2")).unwrap(),
        draft
    );
    assert_eq!(settings_file(dir.path(), "0.3.2"), stable);
    assert_eq!(
        settings_file(dir.path(), "Development · source archive"),
        stable
    );
    save_consent(&stable, false).unwrap();
    assert_eq!(read(&beta).unwrap(), draft);
    assert_eq!(
        read(&settings_file(dir.path(), "0.3.3-beta.1"))
            .unwrap()
            .automatic_updates,
        Some(false)
    );
}

#[test]
fn first_beta_install_does_not_create_stable_settings_or_hide_corruption() {
    let dir = tempfile::tempdir().unwrap();
    let stable = settings_file(dir.path(), "0.3.1");
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    save_consent(&beta, false).unwrap();
    assert!(!stable.exists());
    assert_eq!(read(&stable).unwrap().automatic_updates, None);
    save_consent(&stable, true).unwrap();
    fs::write(&beta, b"broken").unwrap();
    assert!(save_consent(&beta, true).is_err());
    assert_eq!(fs::read(&beta).unwrap(), b"broken");
    assert_eq!(read(&stable).unwrap().automatic_updates, Some(true));
}

#[cfg(unix)]
#[test]
fn beta_writer_refuses_a_link_to_stable_settings() {
    let dir = tempfile::tempdir().unwrap();
    let stable = settings_file(dir.path(), "0.3.1");
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    save_consent(&stable, true).unwrap();
    std::os::unix::fs::symlink(&stable, &beta).unwrap();
    assert!(save_consent(&beta, false).is_err());
    assert_eq!(read(&stable).unwrap().automatic_updates, Some(true));
}

#[test]
fn unknown_fields_and_bindings_survive_unrelated_and_shortcut_saves() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STABLE_SETTINGS);
    let mut raw = serde_json::to_value(Preferences::default()).unwrap();
    raw["future"] = serde_json::json!({"n":42});
    raw["appearance"]["futureColor"] = "#000".into();
    raw["layout"]["review"]["foo/bar~baz"] = 11.into();
    raw["shortcuts"]["bindings"][0]["futureMode"] = true.into();
    let first = raw["shortcuts"]["bindings"][0]["action"].clone();
    let unknown = serde_json::json!({"action":"newTool","mode":"global","key":"F22"});
    raw["shortcuts"]["bindings"]
        .as_array_mut()
        .unwrap()
        .push(unknown.clone());
    fs::write(&path, serde_json::to_vec(&raw).unwrap()).unwrap();
    let profile = disk::load(&path).unwrap();
    assert!(profile.warnings.is_empty());
    assert_eq!(profile.value, Preferences::default());
    save_consent(&path, false).unwrap();
    update(&path, |p| p.shortcuts.bindings.reverse()).unwrap();
    let saved: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    assert_eq!(saved["future"], raw["future"]);
    assert_eq!(saved["appearance"]["futureColor"], "#000");
    assert_eq!(saved["layout"]["review"]["foo/bar~baz"], 11);
    let rows = saved["shortcuts"]["bindings"].as_array().unwrap();
    assert!(rows.contains(&unknown));
    assert!(
        rows.iter()
            .any(|b| b["action"] == first && b["futureMode"] == true)
    );
}

#[test]
fn bad_fields_are_isolated_and_backed_up_before_any_write() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STABLE_SETTINGS);
    let raw = serde_json::json!({"version":6,"appearance":{"theme":"green","uiLanguage":"fr"},"reviewName":"Sam","automaticUpdates":"yes","reviewDisplay":{"speed":false},"timingRepair":null});
    let bytes = serde_json::to_vec(&raw).unwrap();
    fs::write(&path, &bytes).unwrap();
    let (p, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
    assert_eq!(p.appearance.ui_language.as_deref(), Some("fr"));
    assert_eq!(p.review_name, "Sam");
    assert!(!p.review_display.speed);
    assert_eq!(p.automatic_updates, None);
    assert_eq!(
        r.warnings,
        ["/appearance/theme", "/automaticUpdates", "/timingRepair"]
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
    save_consent(&path, false).unwrap();
    assert_eq!(
        fs::read(path.with_extension(format!("{}.bak", &disk::digest(&bytes)[..16]))).unwrap(),
        bytes
    );
    assert!(disk::load(&path).unwrap().warnings.is_empty());
}

#[test]
fn damaged_and_newer_files_require_an_explicit_current_decision() {
    for (bytes, problem) in [
        (b"oops".as_slice(), "damaged"),
        (br#"{"version":99}"#, "unsupported"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(STABLE_SETTINGS);
        fs::write(&path, bytes).unwrap();
        let (p, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
        assert_eq!(p, Preferences::default());
        assert_eq!(r.problem, problem);
        assert!(save_consent(&path, true).is_err());
        assert!(promotion::prepare(&path, "0.3.2", Some(("old", &[]))).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        promotion::prepare(&path, "0.3.2", Some((&r.token, &[]))).unwrap();
        assert_eq!(read(&path).unwrap(), Preferences::default());
        assert_eq!(
            fs::read(path.with_extension(format!("{}.bak", &disk::digest(bytes)[..16]))).unwrap(),
            bytes
        );
    }
}

#[test]
fn promotion_merges_the_latest_eligible_trial_once_including_skipped_releases() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STABLE_SETTINGS);
    save_consent(&path, true).unwrap();
    for (identity, name) in [
        ("0.3.1-beta.1", "Old"),
        ("0.3.2-beta.1", "Sam"),
        ("0.4.0-beta.1", "Later"),
    ] {
        let beta = settings_file(dir.path(), identity);
        promotion::prepare(&beta, identity, None).unwrap();
        update(&beta, |p| {
            p.review_name = name.into();
            p.appearance.ui_language = Some("fr".into());
            p.automatic_updates = Some(false);
            p.personal_words.french = vec!["Élodiex".into()];
        })
        .unwrap();
    }
    update(&path, |p| {
        p.appearance.theme = appearance::Theme::Light;
        p.personal_words.english_us = vec!["Lanex".into()];
    })
    .unwrap();
    let before = fs::read(&path).unwrap();
    promotion::prepare(&path, "Development · source archive", None).unwrap();
    assert_eq!(fs::read(&path).unwrap(), before);
    let (saved, report) = promotion::prepare(&path, "0.3.3", None).unwrap();
    assert!(report.conflicts.is_empty());
    assert_eq!(saved.review_name, "Sam");
    assert_eq!(saved.appearance.theme, appearance::Theme::Light);
    assert_eq!(saved.appearance.ui_language.as_deref(), Some("fr"));
    assert_eq!(saved.automatic_updates, Some(false));
    assert_eq!(saved.personal_words.english_us, ["Lanex"]);
    assert_eq!(saved.personal_words.french, ["Élodiex"]);
    assert_eq!(
        fs::read(path.with_extension(format!("{}.bak", &disk::digest(&before)[..16]))).unwrap(),
        before
    );
    update(&path, |p| p.review_name = "Keep".into()).unwrap();
    let latest = fs::read(&path).unwrap();
    assert_eq!(
        promotion::prepare(&path, "0.3.4", None)
            .unwrap()
            .0
            .review_name,
        "Keep"
    );
    assert_eq!(fs::read(&path).unwrap(), latest);
}

#[test]
fn approval_is_per_conflict_and_rechecked_against_both_files() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STABLE_SETTINGS);
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    update(&beta, |p| {
        p.review_name = "Beta".into();
        p.appearance.ui_language = Some("fr".into());
        p.automatic_updates = Some(true);
    })
    .unwrap();
    update(&path, |p| {
        p.review_name = "Stable".into();
        p.appearance.ui_language = Some("en".into());
        p.automatic_updates = Some(false);
    })
    .unwrap();
    let before = fs::read(&path).unwrap();
    let (_, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
    assert_eq!(r.conflicts[0].0, "uiLanguage");
    assert_eq!(
        r.conflicts[1],
        (
            "reviewName".into(),
            r#""Stable""#.into(),
            r#""Beta""#.into()
        )
    );
    assert_eq!(fs::read(&path).unwrap(), before);
    update(&beta, |p| p.review_name = "Sam".into()).unwrap();
    let choices = ["reviewName".into()];
    assert!(promotion::prepare(&path, "0.3.2", Some((&r.token, &choices))).is_err());
    let (_, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
    update(&path, |p| p.zoom_waveform_to_cue = false).unwrap();
    assert!(promotion::prepare(&path, "0.3.2", Some((&r.token, &choices))).is_err());
    let (_, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
    promotion::prepare(&path, "0.3.2", Some((&r.token, &choices))).unwrap();
    let p = read(&path).unwrap();
    assert_eq!(p.review_name, "Sam");
    assert_eq!(p.appearance.ui_language.as_deref(), Some("en"));
    assert!(!p.zoom_waveform_to_cue);
    assert_eq!(p.automatic_updates, Some(false));
    assert!(promotion::prepare(&path, "0.3.2", Some((&r.token, &choices))).is_err());
}

#[test]
fn concurrent_stable_launches_share_one_import_and_one_backup() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join(STABLE_SETTINGS);
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    save_consent(&path, false).unwrap();
    update(&beta, |p| p.review_name = "Sam".into()).unwrap();
    let start = std::sync::Barrier::new(3);
    std::thread::scope(|scope| {
        for _ in 0..3 {
            scope.spawn(|| {
                start.wait();
                let (p, r) = promotion::prepare(&path, "0.3.2", None).unwrap();
                assert!(r.conflicts.is_empty() && r.problem.is_empty());
                assert_eq!(p.review_name, "Sam");
            });
        }
    });
    let count = fs::read_dir(dir.path())
        .unwrap()
        .filter(|entry| {
            entry
                .as_ref()
                .unwrap()
                .path()
                .extension()
                .is_some_and(|ext| ext == "bak")
        })
        .count();
    assert_eq!(count, 1);
}

#[test]
fn older_defaults_with_missing_empty_shortcuts_do_not_conflict_with_beta_edits() {
    let dir = tempfile::tempdir().unwrap();
    let stable = dir.path().join(STABLE_SETTINGS);
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    update(&beta, |p| {
        p.shortcuts.preset = shortcuts::Preset::Custom;
        let key = p
            .shortcuts
            .bindings
            .iter_mut()
            .find(|b| b.action == "exportVariants")
            .unwrap();
        key.key = "CmdOrCtrl+Shift+F9".into();
    })
    .unwrap();
    update(&stable, |p| {
        p.shortcuts.bindings.retain(|b| {
            !matches!(
                b.action.as_str(),
                "exportVariants" | "placeSubtitle" | "editMotion" | "editLyrics" | "importSequence"
            )
        });
    })
    .unwrap();
    let (merged, report) = promotion::prepare(&stable, "0.3.2", None).unwrap();
    assert!(report.conflicts.is_empty());
    assert_eq!(merged.shortcuts, read(&beta).unwrap().shortcuts);
}

#[test]
fn a_mac_only_assignment_is_a_real_shortcut_change() {
    let dir = tempfile::tempdir().unwrap();
    let stable = dir.path().join(STABLE_SETTINGS);
    let beta = settings_file(dir.path(), "0.3.2-beta.1");
    for (path, key) in [
        (&beta, "CmdOrCtrl+Shift+F9"),
        (&stable, "CmdOrCtrl+Shift+F8"),
    ] {
        update(path, |p| {
            let b = p
                .shortcuts
                .bindings
                .iter_mut()
                .find(|b| b.action == "exportVariants")
                .unwrap();
            b.mac_key = Some(key.into());
        })
        .unwrap();
    }
    let (_, report) = promotion::prepare(&stable, "0.3.2", None).unwrap();
    assert_eq!(report.conflicts[0].0, "shortcuts");
}

#[test]
fn skipping_stable_carries_beta_edits_through_to_the_next_stable() {
    let dir = tempfile::tempdir().unwrap();
    let stable = dir.path().join(STABLE_SETTINGS);
    let old = settings_file(dir.path(), "0.3.2-beta.2");
    let id = "0.3.3-beta.1";
    let next = settings_file(dir.path(), id);
    save_consent(&stable, true).unwrap();
    update(&old, |p| {
        p.appearance.ui_language = Some("fr".into());
        p.automatic_updates = Some(false);
        p.personal_words.french = vec!["Élodiex".into()];
    })
    .unwrap();
    update(&stable, |p| p.appearance.theme = appearance::Theme::Light).unwrap();
    let original = fs::read(&stable).unwrap();
    let trial = fs::read(&old).unwrap();
    let (merged, r) = promotion::prepare(&next, id, None).unwrap();
    assert!(r.new_beta && r.conflicts.is_empty());
    assert_eq!(merged.appearance.ui_language.as_deref(), Some("fr"));
    assert_eq!(merged.appearance.theme, appearance::Theme::Light);
    assert_eq!(merged.automatic_updates, Some(false));
    assert_eq!(
        read(&promotion::baseline(&next)).unwrap(),
        read(&stable).unwrap()
    );
    assert_eq!(fs::read(&stable).unwrap(), original);
    assert_eq!(fs::read(&old).unwrap(), trial);
    update(&next, |p| p.review_name = "New".into()).unwrap();
    update(&stable, |p| p.appearance.theme = appearance::Theme::Dark).unwrap();
    let (again, r) = promotion::prepare(&next, "0.3.3-beta.2", None).unwrap();
    assert!(r.source.is_empty());
    assert_eq!(again.review_name, "New");
    let (final_value, r) = promotion::prepare(&stable, "0.3.3", None).unwrap();
    assert!(r.conflicts.is_empty());
    assert_eq!(r.source, "0.3.3");
    assert_eq!(final_value.review_name, "New");
    assert_eq!(final_value.appearance.theme, appearance::Theme::Dark);
    assert_eq!(final_value.appearance.ui_language.as_deref(), Some("fr"));
    assert_eq!(final_value.personal_words.french, ["Élodiex"]);
    assert_eq!(final_value.automatic_updates, Some(false));
    let future = settings_file(dir.path(), "0.4.0-beta.1");
    let (_, r) = promotion::prepare(&future, "0.4.0-beta.1", None).unwrap();
    assert!(r.source.is_empty() && !future.exists());
}

#[test]
fn new_beta_waits_for_current_conflict_choices_and_preserves_both_inputs() {
    let dir = tempfile::tempdir().unwrap();
    let stable = dir.path().join(STABLE_SETTINGS);
    let old = settings_file(dir.path(), "0.3.2-beta.1");
    let id = "0.3.3-beta.1";
    let next = settings_file(dir.path(), id);
    update(&old, |p| {
        p.review_name = "Beta".into();
        p.layout.active = layout::Preset::Review;
    })
    .unwrap();
    update(&stable, |p| p.review_name = "Stable".into()).unwrap();
    let (_, r) = promotion::prepare(&next, id, None).unwrap();
    assert!(r.new_beta && r.imports_layout);
    assert_eq!(r.conflicts[0].0, "reviewName");
    assert!(save_consent(&next, false).is_err());
    assert!(!next.exists());
    update(&stable, |p| p.layout.active = layout::Preset::Translation).unwrap();
    assert!(promotion::prepare(&next, id, Some((&r.token, &[]))).is_err());
    let before = fs::read(&stable).unwrap();
    let trial = fs::read(&old).unwrap();
    let (_, r) = promotion::prepare(&next, id, None).unwrap();
    assert!(!r.imports_layout);
    let choices = ["layout".into()];
    let (merged, applied) = promotion::prepare(&next, id, Some((&r.token, &choices))).unwrap();
    assert!(applied.imports_layout);
    assert_eq!(merged.layout.active, layout::Preset::Review);
    assert_eq!(merged.review_name, "Stable");
    assert_eq!(read(&next).unwrap(), merged);
    assert_eq!(fs::read(&stable).unwrap(), before);
    assert_eq!(fs::read(&old).unwrap(), trial);
    assert!(promotion::prepare(&next, id, Some((&r.token, &choices))).is_err());
}

#[test]
fn concurrent_new_beta_launches_share_a_profile_without_creating_stable_settings() {
    let dir = tempfile::tempdir().unwrap();
    let old = settings_file(dir.path(), "0.3.2-beta.1");
    let id = "0.3.3-beta.1";
    let next = settings_file(dir.path(), id);
    update(&old, |p| p.review_name = "Sam".into()).unwrap();
    let start = std::sync::Barrier::new(3);
    std::thread::scope(|scope| {
        for _ in 0..3 {
            scope.spawn(|| {
                start.wait();
                let (p, r) = promotion::prepare(&next, id, None).unwrap();
                assert!(r.conflicts.is_empty() && r.problem.is_empty());
                assert_eq!(p.review_name, "Sam");
            });
        }
    });
    assert_eq!(read(&next).unwrap(), read(&old).unwrap());
    assert_eq!(
        read(&promotion::baseline(&next)).unwrap(),
        Preferences::default()
    );
    assert!(!dir.path().join(STABLE_SETTINGS).exists());
}
