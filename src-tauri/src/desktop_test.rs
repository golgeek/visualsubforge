//! Compiled only by the explicit desktop-e2e feature. No document/media mocks.
//! The runner owns this data directory and the predetermined file selections.
use crate::desktop::FileChoice;
use serde::Deserialize;
use std::{
    collections::VecDeque,
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc::Invoke, menu::MenuItemKind};

#[derive(Deserialize)]
struct Choice {
    kind: FileChoice,
    path: Option<String>,
}

// Keep test-only inspection outside the application command contract.
pub fn with_menu_probe(application: impl Fn(Invoke) -> bool) -> impl Fn(Invoke) -> bool {
    let probe: fn(Invoke) -> bool = tauri::generate_handler![desktop_menu_snapshot];
    move |invoke| {
        if invoke.message.command() == "desktop_menu_snapshot" {
            probe(invoke)
        } else {
            application(invoke)
        }
    }
}

#[derive(serde::Serialize)]
struct MenuEntry {
    parent: String,
    id: String,
    text: String,
    enabled: Option<bool>,
    checked: Option<bool>,
    predefined: bool,
}

// The driver polls until there is an attached, fully published menu.
// UI-thread mutations cannot interleave with this synchronous traversal.
#[tauri::command]
fn desktop_menu_snapshot(app: tauri::AppHandle) -> Result<Vec<MenuEntry>, String> {
    fn visit(
        entries: &mut Vec<MenuEntry>,
        parent: &str,
        items: Vec<MenuItemKind<tauri::Wry>>,
    ) -> tauri::Result<()> {
        for item in items {
            let id = item.id().as_ref().to_owned();
            let (text, enabled, checked) = match &item {
                MenuItemKind::Submenu(menu) => {
                    visit(entries, &id, menu.items()?)?;
                    (menu.text()?, None, None)
                }
                MenuItemKind::MenuItem(action) => {
                    (action.text()?, Some(action.is_enabled()?), None)
                }
                MenuItemKind::Check(check) => (
                    check.text()?,
                    Some(check.is_enabled()?),
                    Some(check.is_checked()?),
                ),
                MenuItemKind::Predefined(role) => (role.text()?, None, None),
                MenuItemKind::Icon(icon) => (icon.text()?, Some(icon.is_enabled()?), None),
            };
            entries.push(MenuEntry {
                parent: parent.to_owned(),
                id,
                text,
                enabled,
                checked,
                predefined: matches!(item, MenuItemKind::Predefined(_)),
            });
        }
        Ok(())
    }
    let mut entries = Vec::new();
    if !crate::desktop::menu_ready_for_snapshot(&app)? {
        return Ok(entries);
    }
    if let Some(menu) = app.menu() {
        menu.items()
            .and_then(|items| visit(&mut entries, "", items))
            .map_err(|error| error.to_string())?;
    }
    Ok(entries)
}

pub struct Driver {
    root: PathBuf,
    choices: Mutex<VecDeque<Choice>>,
}

impl Driver {
    pub fn from_environment() -> Result<Self, String> {
        let root =
            PathBuf::from(std::env::var_os("VSF_E2E_ROOT").ok_or("VSF_E2E_ROOT is required")?);
        if !root.is_absolute() || root.parent().is_none() {
            return Err("Desktop tests require their own absolute data directory".into());
        }
        let choices: VecDeque<Choice> =
            serde_json::from_str(&std::env::var("VSF_E2E_CHOICES").unwrap_or_else(|_| "[]".into()))
                .map_err(|e| format!("Invalid test file choices: {e}"))?;
        for choice in &choices {
            if let Some(path) = &choice.path {
                let path = Path::new(path);
                if !path.starts_with(&root) || path.components().any(|c| c == Component::ParentDir)
                {
                    return Err("Test file selections must stay in the test data directory".into());
                }
            }
        }
        Ok(Self {
            root,
            choices: Mutex::new(choices),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn choose(&self, kind: FileChoice) -> Result<Option<String>, String> {
        let mut choices = self
            .choices
            .lock()
            .map_err(|_| "Test chooser lock poisoned")?;
        let choice = choices
            .front()
            .ok_or_else(|| format!("No queued test selection for {kind:?}"))?;
        if choice.kind != kind {
            return Err(format!(
                "Expected test selection {:?}, received {kind:?}",
                choice.kind
            ));
        }
        Ok(choices.pop_front().expect("front was present").path)
    }
}
