//! Serialize accelerator publication with preference persistence. Tauri dispatches
//! menu mutations to its UI thread; callers and filesystem work stay on a
//! blocking worker. Settings owns modal admission while the transaction runs.
use crate::preferences::shortcuts::{Mode, Shortcuts};
use std::{
    collections::BTreeMap,
    sync::{LazyLock, Mutex},
};
use tauri::{Manager, menu::MenuItemKind};
#[derive(Default)]
pub(super) struct Runtime(Mutex<Shortcuts>);

/// A native accelerator fires before the focused WebView text field sees the key.
fn menu_binding<'a>(label: &str, key: Option<&'a str>, mac: bool) -> (String, Option<&'a str>) {
    #[derive(serde::Deserialize)]
    struct TextNavigationKeys {
        macos: BTreeMap<String, String>,
        other: BTreeMap<String, String>,
    }
    static KEYS: LazyLock<TextNavigationKeys> = LazyLock::new(|| {
        serde_json::from_str(include_str!(
            "../../../src/lib/workspace/text-navigation-keys.json"
        ))
        .expect("valid text navigation keys")
    });
    let keys = if mac { &KEYS.macos } else { &KEYS.other };
    let key = key.filter(|key| !key.is_empty());
    if let Some(hint) = key.and_then(|key| keys.get(key)) {
        (format!("{label} ({hint})"), None)
    } else {
        (label.to_owned(), key)
    }
}

pub(super) fn native_binding<'a>(
    id: &str,
    label: &str,
    shortcuts: &'a Shortcuts,
    mac: bool,
) -> (String, Option<&'a str>) {
    let key = |mode| shortcuts.key_for(id, mode, mac);
    let (mut title, accelerator) = menu_binding(label, key(Mode::Global), mac);
    if mac
        && matches!(id, "previousCue" | "nextCue")
        && let Some(chord) = key(Mode::Text)
    {
        // A scoped chord is a label hint only. Native accelerators run before focus routing.
        let mut parts = chord.split('+').collect::<Vec<_>>();
        let key = match parts.pop().unwrap_or_default() {
            "Up" => "↑",
            "Down" => "↓",
            "Left" => "←",
            "Right" => "→",
            "Return" | "Enter" => "↵",
            other => other,
        };
        let mut glyphs = String::new();
        for (modifier, glyph) in [("Alt", '⌥'), ("Shift", '⇧'), ("CmdOrCtrl", '⌘')] {
            if parts.contains(&modifier) {
                glyphs.push(glyph);
            }
        }
        glyphs.push_str(key);
        title.push_str(&format!(" (cue text: {glyphs})"));
    }
    (title, accelerator)
}

fn publish(app: &tauri::AppHandle, shortcuts: &Shortcuts) -> Result<(), String> {
    let menu = app.menu().ok_or("Native menu unavailable")?;
    let descriptions = super::action_descriptions().map_err(|e| e.to_string())?;
    fn find(items: Vec<MenuItemKind<tauri::Wry>>, id: &str) -> Option<MenuItemKind<tauri::Wry>> {
        for item in items {
            if item.id().as_ref() == id {
                return Some(item);
            }
            if let Some(submenu) = item.as_submenu()
                && let Some(found) = find(submenu.items().ok()?, id)
            {
                return Some(found);
            }
        }
        None
    }
    let items: Vec<_> = descriptions
        .into_iter()
        .filter(|(_, d)| d.native)
        .filter_map(|(id, description)| {
            find(menu.items().ok()?, &id).map(|item| (id, description.label, item))
        })
        .collect();
    // Clear first so a swap never temporarily installs duplicate accelerators.
    for (_, _, item) in &items {
        set(item, None)?;
    }
    for (id, label, item) in &items {
        // Preserve the attachment-specific title when changing its shortcut.
        let label = if id == "saveProject"
            && let MenuItemKind::MenuItem(item) = item
            && item
                .text()
                .map_err(|e| e.to_string())?
                .starts_with("Create Project")
        {
            "Create Project…"
        } else {
            label.as_str()
        };
        let (text, key) = native_binding(id, label, shortcuts, cfg!(target_os = "macos"));
        match item {
            MenuItemKind::MenuItem(item) => item.set_text(&text),
            MenuItemKind::Check(item) => item.set_text(&text),
            _ => continue,
        }
        .map_err(|e| e.to_string())?;
        set(item, key)?;
    }
    Ok(())
}
fn set(item: &MenuItemKind<tauri::Wry>, key: Option<&str>) -> Result<(), String> {
    match item {
        MenuItemKind::MenuItem(item) => item.set_accelerator(key),
        MenuItemKind::Check(item) => item.set_accelerator(key),
        // OS-provided Quit/Cut/Copy/Paste keep their native bindings.
        _ => Ok(()),
    }
    .map_err(|e| e.to_string())
}

pub(crate) fn with_shortcuts<T>(
    app: &tauri::AppHandle,
    next: &Shortcuts,
    persist: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    next.validate()?;
    let runtime = app.state::<Runtime>();
    let mut current = runtime.0.lock().map_err(|_| "Shortcut state unavailable")?;
    transition(&mut current, next, |value| publish(app, value), persist)
}

fn transition<T>(
    current: &mut Shortcuts,
    next: &Shortcuts,
    mut publish: impl FnMut(&Shortcuts) -> Result<(), String>,
    persist: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if *current == *next {
        return persist();
    }
    if let Err(error) = publish(next) {
        return match publish(current) {
            Ok(()) => Err(format!("Cannot update native shortcuts: {error}")),
            Err(rollback) => Err(format!(
                "Cannot update native shortcuts: {error}; cannot restore previous accelerators: {rollback}. Restart the app."
            )),
        };
    }
    match persist() {
        Ok(value) => {
            *current = next.clone();
            Ok(value)
        }
        Err(error) => match publish(current) {
            Ok(()) => Err(error),
            Err(rollback) => Err(format!(
                "{error}; cannot restore previous accelerators: {rollback}. Restart the app."
            )),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shift_cues_and_delete_cue_publish_the_saved_primary_accelerators() {
        let mut shortcuts = Shortcuts::default();
        let descriptions = super::super::action_descriptions().unwrap();
        for (id, label, key) in [
            ("shiftCues", "Shift / Align Cues…", "CmdOrCtrl+D"),
            ("deleteCue", "Delete Cue", "CmdOrCtrl+Shift+D"),
        ] {
            assert_eq!(descriptions[id].group, "Cue");
            assert_eq!(descriptions[id].label, label);
            for mac in [false, true] {
                assert_eq!(
                    native_binding(id, label, &shortcuts, mac),
                    (label.into(), Some(key))
                );
            }
        }
        shortcuts
            .bindings
            .iter_mut()
            .find(|b| b.action == "shiftCues")
            .unwrap()
            .key
            .clear();
        assert_eq!(
            native_binding(
                "shiftCues",
                &descriptions["shiftCues"].label,
                &shortcuts,
                true
            ),
            ("Shift / Align Cues…".into(), None)
        );
    }

    #[test]
    fn transport_shortcuts_keep_saved_classic_and_custom_bindings() {
        use crate::preferences::{self, shortcuts::Preset};
        let presets: serde_json::Value = serde_json::from_str(include_str!(
            "../../../src/lib/workspace/shortcut-presets.json"
        ))
        .unwrap();
        let mut shortcuts = Shortcuts {
            preset: Preset::VisualSubSyncClassic,
            bindings: serde_json::from_value(presets["visualSubSyncClassic"].clone()).unwrap(),
        };
        for mac in [false, true] {
            assert_eq!(
                native_binding("restartPlayback", "Play from Start", &shortcuts, mac).1,
                Some("F1")
            );
            assert_eq!(
                native_binding("playRange", "Loop", &shortcuts, mac).1,
                Some("F2")
            );
            assert_eq!(
                native_binding("play", "Pause / Resume", &shortcuts, mac).1,
                None
            );
        }
        // Earlier classic profiles stored F1 on the toggle. Loading those
        // slots must not synthesize today's restart action or steal a custom F1.
        shortcuts.bindings.retain(|b| b.action != "restartPlayback");
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        for (preset, f1_action) in [
            (Preset::VisualSubSyncClassic, "play"),
            (Preset::Custom, "nextFrame"),
        ] {
            shortcuts.preset = preset;
            for binding in &mut shortcuts.bindings {
                if binding.mode == Mode::Global
                    && matches!(binding.action.as_str(), "play" | "nextFrame")
                {
                    binding.key = if binding.action == f1_action {
                        "F1"
                    } else {
                        ""
                    }
                    .into();
                }
            }
            let mut saved = preferences::read(&path).unwrap();
            saved.shortcuts = shortcuts.clone();
            preferences::write(&path, &saved).unwrap();
            let loaded = preferences::read(&path).unwrap().shortcuts;
            for mac in [false, true] {
                assert_eq!(native_binding(f1_action, "", &loaded, mac).1, Some("F1"));
                assert_eq!(
                    native_binding("restartPlayback", "Play from Start", &loaded, mac).1,
                    None
                );
            }
        }
    }

    #[test]
    fn cue_jumps_have_platform_menu_shortcuts_and_scoped_keys_stay_in_the_webview() {
        let shortcuts = Shortcuts::default();
        for (id, label, arrow, key) in [
            ("previousCue", "Edit Previous Cue", "↑", "Alt+Up"),
            ("nextCue", "Edit Next Cue", "↓", "Alt+Down"),
        ] {
            assert!(super::super::WorkspaceAction::from_menu_id(id).is_some());
            assert_eq!(
                native_binding(id, label, &shortcuts, true),
                (format!("{label} (⌥{arrow}) (cue text: ⌥⌘{arrow})"), None)
            );
            assert_eq!(
                native_binding(id, label, &shortcuts, false),
                (label.into(), Some(key))
            );
        }
    }

    #[test]
    fn text_navigation_is_shown_in_native_menus_without_intercepting_the_chord() {
        for (mac, key, hint) in [
            (true, "Alt+Left", "⌥←"),
            (true, "Alt+Shift+Right", "⌥⇧→"),
            (true, "CmdOrCtrl+Shift+Up", "⇧⌘↑"),
            (false, "CmdOrCtrl+Right", "Ctrl+→"),
            (false, "Shift+End", "Shift+End"),
        ] {
            assert_eq!(
                menu_binding("Seek", Some(key), mac),
                (format!("Seek ({hint})"), None)
            );
        }
        for mac in [false, true] {
            assert_eq!(
                menu_binding("Save", Some("CmdOrCtrl+S"), mac),
                ("Save".into(), Some("CmdOrCtrl+S"))
            );
            assert_eq!(menu_binding("Seek", None, mac), ("Seek".into(), None));
        }
        assert_eq!(
            menu_binding("Seek", Some("Alt+Left"), false),
            ("Seek".into(), Some("Alt+Left"))
        );
    }

    #[test]
    fn native_publication_and_disk_failures_restore_confirmed_bindings() {
        let initial = Shortcuts::default();
        let mut next = initial.clone();
        next.bindings
            .iter_mut()
            .find(|b| b.action == "splitCue")
            .unwrap()
            .key = "CmdOrCtrl+Shift+L".into();
        for publication_failure in [false, true] {
            let mut current = initial.clone();
            let mut published = Vec::new();
            let mut persisted = false;
            let result: Result<(), String> = transition(
                &mut current,
                &next,
                |value| {
                    published.push(value.clone());
                    if publication_failure && published.len() == 1 {
                        Err("menu failed".into())
                    } else {
                        Ok(())
                    }
                },
                || {
                    persisted = true;
                    Err("disk failed".into())
                },
            );
            assert!(result.is_err());
            assert_eq!(persisted, !publication_failure);
            assert_eq!(published, vec![next.clone(), initial.clone()]);
            assert_eq!(current, initial);
        }
        let mut current = initial.clone();
        let result = transition(&mut current, &next, |_| Ok(()), || Ok(17));
        assert_eq!(result, Ok(17));
        assert_eq!(current, next);
    }

    #[test]
    fn failed_rollback_is_explicit_and_does_not_claim_new_confirmation() {
        let mut current = Shortcuts::default();
        let before = current.clone();
        let mut next = before.clone();
        next.bindings.pop();
        let result: Result<(), String> = transition(
            &mut current,
            &next,
            |_| Err("unavailable".into()),
            || panic!("must not persist"),
        );
        assert!(
            result
                .unwrap_err()
                .contains("cannot restore previous accelerators")
        );
        assert_eq!(current, before);
    }
}
