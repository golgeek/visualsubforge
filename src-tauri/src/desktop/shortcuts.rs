//! Serialize accelerator publication with preference persistence. Tauri dispatches
//! menu mutations to its UI thread; callers and filesystem work stay on a
//! blocking worker. Settings owns modal admission while the transaction runs.
use crate::preferences::shortcuts::{Mode, Shortcuts};
use std::{
    collections::BTreeMap,
    sync::{LazyLock, Mutex},
};
use tauri::{Manager, menu::MenuItemKind};

pub(super) struct Runtime {
    current: Mutex<Published>,
    menu: tauri::menu::Menu<tauri::Wry>,
    roles: Vec<(&'static str, tauri::menu::PredefinedMenuItem<tauri::Wry>)>,
    descriptions: BTreeMap<String, super::ActionDescription>,
}

impl Runtime {
    pub(super) fn new(
        descriptions: BTreeMap<String, super::ActionDescription>,
        menu: tauri::menu::Menu<tauri::Wry>,
        roles: Vec<(&'static str, tauri::menu::PredefinedMenuItem<tauri::Wry>)>,
    ) -> Self {
        Self {
            current: Mutex::default(),
            menu,
            roles,
            descriptions,
        }
    }
}

#[derive(Default)]
struct Published {
    shortcuts: Shortcuts,
    text: MenuText,
}

#[derive(Default)]
struct MenuText {
    labels: BTreeMap<String, String>,
    split_reason: Option<String>,
}

impl MenuText {
    fn label<'a>(&'a self, id: &str, fallback: &'a str) -> &'a str {
        self.labels.get(id).map_or(fallback, String::as_str)
    }

    // The webview resolves language, partial translations and the development
    // pseudo-locale together. Only text changes here, never IDs or accelerators.
    fn update(&mut self, state: &super::MenuState) -> Result<(), String> {
        if let Some(labels) = &state.labels {
            if labels
                .values()
                .any(|label| label.trim().is_empty() || label.contains(char::is_control))
            {
                return Err("Invalid native menu label".into());
            }
            self.labels.clone_from(labels);
        }
        self.split_reason.clone_from(&state.split_in_half_reason);
        Ok(())
    }

    fn binding<'a>(
        &self,
        id: &str,
        fallback: &str,
        shortcuts: &'a Shortcuts,
        mac: bool,
    ) -> (String, Option<&'a str>) {
        let (mut title, key) = binding_with_hint(
            id,
            self.label(id, fallback),
            shortcuts,
            mac,
            self.label("cueText", "cue text"),
        );
        if id == "splitInHalf"
            && let Some(reason) = &self.split_reason
        {
            title.push_str(" — ");
            title.push_str(reason);
        }
        // Native menu frameworks treat a single ampersand as a mnemonic.
        (title.replace('&', "&&"), key)
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn launch_dialog(
    app: &tauri::AppHandle,
    failure: &crate::launch::LaunchFailure,
) -> (String, String) {
    let runtime = app.try_state::<Runtime>();
    let current = runtime.as_ref().and_then(|state| state.current.lock().ok());
    failure.dialog(|key| {
        current
            .as_ref()?
            .text
            .labels
            .get(&format!("launch.{key}"))
            .cloned()
    })
}

// Menu publication calls the UI thread once per item. A test probe on that
// thread can run between two calls. Never block it on the publishing worker.
#[cfg(feature = "desktop-e2e")]
pub(crate) fn menu_ready_for_snapshot(app: &tauri::AppHandle) -> Result<bool, String> {
    let runtime = app.state::<Runtime>();
    match runtime.current.try_lock() {
        Ok(current) => Ok(!current.text.labels.is_empty()),
        Err(std::sync::TryLockError::WouldBlock) => Ok(false),
        Err(std::sync::TryLockError::Poisoned(_)) => Err("Shortcut state unavailable".into()),
    }
}

pub(super) fn sync(app: &tauri::AppHandle, state: super::MenuState) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
    let mut current = runtime
        .current
        .lock()
        .map_err(|_| "Shortcut state unavailable")?;
    current.text.update(&state)?;
    let label = |id: &str| {
        // Only the split reason can change independently of startup and binding edits.
        if state.labels.is_none() && id != "splitInHalf" {
            return None;
        }
        match runtime.descriptions.get(id) {
            Some(action) => {
                let (text, _) = current.text.binding(
                    id,
                    &action.label,
                    &current.shortcuts,
                    cfg!(target_os = "macos"),
                );
                Some(text)
            }
            None => current
                .text
                .labels
                .get(id)
                .map(|title| title.replace('&', "&&")),
        }
    };
    for (key, role) in &runtime.roles {
        if let Some(text) = label(key) {
            role.set_text(text).map_err(|e| e.to_string())?;
        }
    }
    super::sync_menu(
        runtime.menu.items().map_err(|e| e.to_string())?,
        &state,
        &label,
    )?;
    #[cfg(target_os = "linux")]
    if state.labels.is_some() && app.menu().is_none() {
        app.set_menu(runtime.menu.clone())
            .map_err(|e| e.to_string())?;
        if let Some(window) = app.get_webview_window("main") {
            app.run_on_main_thread(move || fit_headings(&window))
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// A wide GTK menu bar otherwise raises the minimum window width. Let the
// headings share available space while preserving full accessible names.
#[cfg(target_os = "linux")]
fn fit_headings(window: &tauri::WebviewWindow) {
    use gtk::prelude::*;
    let Ok(container) = window.default_vbox() else {
        return;
    };
    let Some(bar) = container
        .children()
        .into_iter()
        .find_map(|child| child.downcast::<gtk::MenuBar>().ok())
    else {
        return;
    };
    let css = gtk::CssProvider::new();
    let _ = css.load_from_data(b"menuitem {padding-left: 4px; padding-right: 4px;}");
    for item in bar.children() {
        item.style_context()
            .add_provider(&css, gtk::STYLE_PROVIDER_PRIORITY_APPLICATION);
        if let Some(label) = item
            .downcast_ref::<gtk::MenuItem>()
            .and_then(|i| i.child())
            .and_then(|b| b.downcast::<gtk::Box>().ok())
            .and_then(|b| {
                b.children()
                    .into_iter()
                    .find_map(|l| l.downcast::<gtk::Label>().ok())
            })
        {
            label.set_ellipsize(gtk::pango::EllipsizeMode::End);
            item.set_has_tooltip(true);
            item.connect_query_tooltip(move |_, _, _, _, tooltip| {
                if gtk::grab_get_current().is_some()
                    || !label.layout().is_some_and(|layout| layout.is_ellipsized())
                {
                    return false;
                }
                tooltip.set_text(Some(&label.text()));
                true
            });
        }
    }
}

/// Preferences accept both spellings. Tauri silently drops an accelerator
/// when muda cannot parse it, including a chord ending in "Return".
pub(super) fn accelerator(key: &str) -> String {
    key.replace("Return", "Enter")
}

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
    binding_with_hint(id, label, shortcuts, mac, "cue text")
}

fn binding_with_hint<'a>(
    id: &str,
    label: &str,
    shortcuts: &'a Shortcuts,
    mac: bool,
    cue_text: &str,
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
        title.push_str(&format!(" ({cue_text}: {glyphs})"));
    }
    (title, accelerator)
}

fn publish(app: &tauri::AppHandle, shortcuts: &Shortcuts, labels: &MenuText) -> Result<(), String> {
    let runtime = app.state::<Runtime>();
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
    let items: Vec<_> = runtime
        .descriptions
        .iter()
        .filter(|(_, d)| d.native)
        .filter_map(|(id, description)| {
            find(runtime.menu.items().ok()?, id).map(|item| (id, &description.label, item))
        })
        .collect();
    // Clear first so a swap never temporarily installs duplicate accelerators.
    for (_, _, item) in &items {
        set(item, None)?;
    }
    for (id, label, item) in &items {
        let (text, key) = labels.binding(id, label, shortcuts, cfg!(target_os = "macos"));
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
    let key = key.map(accelerator);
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
    let mut current = runtime
        .current
        .lock()
        .map_err(|_| "Shortcut state unavailable")?;
    let Published { shortcuts, text } = &mut *current;
    transition(shortcuts, next, |value| publish(app, value, text), persist)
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
    fn resolved_menu_labels_survive_shortcut_updates_and_reason_changes() {
        let labels = BTreeMap::from([
            ("File".into(), "Fichier".into()),
            ("cueText".into(), "texte du sous-titre".into()),
            (
                "previousCue".into(),
                "Modifier le sous-titre précédent".into(),
            ),
            ("splitInHalf".into(), "Scinder en deux".into()),
            ("splitCue".into(), "Scinder à la tête de lecture".into()),
        ]);
        let mut state = super::super::MenuState {
            enabled: vec![],
            checked: vec![],
            split_in_half_reason: Some("Sélectionnez un seul sous-titre".into()),
            labels: Some(labels),
        };
        let mut text = MenuText::default();
        let mut shortcuts = Shortcuts::default();
        text.update(&state).unwrap();
        assert_eq!(text.label("File", "File"), "Fichier");
        assert_eq!(text.label("missing", "Fallback"), "Fallback");
        assert_eq!(
            text.binding("previousCue", "", &shortcuts, true),
            (
                "Modifier le sous-titre précédent (⌥↑) (texte du sous-titre: ⌥⌘↑)".into(),
                None
            )
        );
        assert_eq!(
            text.binding("splitInHalf", "", &shortcuts, false).0,
            "Scinder en deux — Sélectionnez un seul sous-titre"
        );
        state.labels = None;
        state.split_in_half_reason = None;
        text.update(&state).unwrap();
        shortcuts
            .bindings
            .iter_mut()
            .find(|b| b.action == "splitCue" && b.mode == Mode::Global)
            .unwrap()
            .key = "CmdOrCtrl+Shift+L".into();
        assert_eq!(
            text.binding("splitCue", "", &shortcuts, false),
            (
                "Scinder à la tête de lecture".into(),
                Some("CmdOrCtrl+Shift+L")
            )
        );
        assert_eq!(
            text.binding("splitInHalf", "", &shortcuts, false).0,
            "Scinder en deux"
        );
        state.labels = Some(BTreeMap::from([("File".into(), "File\tCtrl+X".into())]));
        assert!(text.update(&state).is_err());
        assert_eq!(text.label("File", "File"), "Fichier");
    }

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
    fn return_uses_native_enter_without_rewriting_the_saved_binding() {
        let shortcuts = Shortcuts::default();
        for mac in [false, true] {
            for (id, saved, native) in [
                ("play", "CmdOrCtrl+Alt+Return", "CmdOrCtrl+Alt+Enter"),
                ("apply", "CmdOrCtrl+Return", "CmdOrCtrl+Enter"),
            ] {
                let key = native_binding(id, "", &shortcuts, mac).1.unwrap();
                assert_eq!(accelerator(key), native);
                assert_eq!(shortcuts.key_for(id, Mode::Global, mac), Some(saved));
            }
        }
        assert_eq!(accelerator("Alt+Enter"), "Alt+Enter");
        assert_eq!(accelerator("CmdOrCtrl+S"), "CmdOrCtrl+S");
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
