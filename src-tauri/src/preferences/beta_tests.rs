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
