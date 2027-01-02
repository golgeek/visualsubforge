//! Native menus/dialogs route to the same frontend operation dispatcher as buttons.
pub(crate) mod region;
mod shortcuts;
mod subtitle_matches;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "macos")]
pub(crate) use shortcuts::launch_dialog;
#[cfg(feature = "desktop-e2e")]
pub(crate) use shortcuts::menu_ready_for_snapshot;
pub(crate) use shortcuts::with_shortcuts;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    Manager,
    menu::{
        CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder,
    },
};
#[cfg(all(not(target_os = "linux"), not(feature = "desktop-e2e")))]
use tauri_plugin_dialog::DialogExt;
use tauri_specta::Event;

// WebKit receives physical shortcuts directly. These items have no accelerators.
#[cfg(target_os = "linux")]
const WEBKIT_EDIT_ITEMS: [(&str, &str, &str); 4] = [
    ("editCut", "Cut", "Cut"),
    ("editCopy", "Copy", "Copy"),
    ("editPaste", "Paste", "Paste"),
    ("editSelectAll", "Select All", "SelectAll"),
];

/// WebKitGTK exposes the live region to Orca but can omit the text insertion
/// event. Forward an already localized status through the accessibility bridge.
#[tauri::command]
#[specta::specta]
pub fn announce_status(window: tauri::WebviewWindow, message: String) {
    #[cfg(target_os = "linux")]
    {
        use gtk::glib::subclass::SignalId;
        use gtk::prelude::{ObjectExt, WidgetExt};

        if message.is_empty() || message.len() > 4096 || message.contains('\0') {
            return;
        }
        let _ = window.with_webview(move |view| {
            // ATK 2.50 added polite notifications. Older systems retain the
            // webview's live region and focus descriptions.
            if let Some(obj) = view.inner().accessible()
                && let Some(signal) = SignalId::lookup("notification", obj.type_())
            {
                const ATK_LIVE_POLITE: i32 = 1;
                obj.emit::<()>(signal, &[&message, &ATK_LIVE_POLITE]);
            }
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (window, message);
}

/// Shared native-menu/quit payload; the wire event name stays workspace-action.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub enum WorkspaceAction {
    CommandPalette,
    ShortcutSheet,
    CheckUpdates,
    ThemeSystem,
    ThemeDark,
    ThemeLight,
    DensityCompact,
    DensityComfortable,
    LayoutOptions,
    LayoutTiming,
    LayoutEditorAbove,
    LayoutReview,
    LayoutTranslation,
    LayoutBigPicture,
    Problems,
    Statistics,
    TimingGroups,
    FixAllTiming,
    FixGaps,
    FixReadingSpeed,
    SnapShots,
    ShiftCues,
    PreviousProblem,
    NextProblem,
    Find,
    Replace,
    ZoomIn,
    ZoomOut,
    FitWaveform,
    SetStart,
    SetEnd,
    Replay,
    SeekBack,
    SeekForward,
    TextTools,
    Styles,
    Fonts,
    FollowPlayhead,
    Settings,
    TimingSettings,
    Resync,
    Plugins,
    TranslationReference,
    StartReview,
    CompareOriginal,
    CompareFiles,
    EndReview,
    PreviousOpenThread,
    NextOpenThread,
    PreviousChange,
    NextChange,
    ShowOriginalTiming,
    OpenReviewPackage,
    ExportReviewPackage,
    ExportComparisonReport,
    ShowScenes,
    ScanScenes,
    CancelSceneScan,
    PreviousScene,
    NextScene,
    OpenProject,
    ImportLegacyProject,
    SaveProject,
    SaveProjectAs,
    PreviousCue,
    NextCue,
    CreateCue,
    DeleteCue,
    SplitCue,
    SplitInHalf,
    CopyCues,
    PasteCues,
    PasteCuesAtCursor,
    MergePrevious,
    MergeNext,
    MergeAsDialog,
    Apply,
    OpenMedia,
    OpenSubtitles,
    ExtractSubtitles,
    ExtractCurrentVideo,
    Save,
    SaveAs,
    ConvertSubtitles,
    ExportVariants,
    PlaceSubtitle,
    EditMotion,
    EditLyrics,
    ImportSequence,
    CloseMedia,
    CloseSubtitles,
    Undo,
    Redo,
    Play,
    RestartPlayback,
    StopPlayback,
    PlaySelectionStart,
    PlaySelectionEnd,
    PlayPreviousCue,
    PlayNextCue,
    PreviousFrame,
    NextFrame,
    PlayRange,
    ClearLoop,
    ResetLayout,
    ArrangePanels,
    Diagnostics,
    Quit,
}
impl WorkspaceAction {
    fn from_menu_id(id: &str) -> Option<Self> {
        // Standard OS menu items are not application actions.
        Self::deserialize(serde::de::value::StrDeserializer::<serde::de::value::Error>::new(id))
            .ok()
    }
}

#[derive(Default)]
pub struct ExitGate(pub AtomicBool);

#[derive(Deserialize)]
struct ActionDescription {
    native: bool,
    group: String,
    order: u32,
    label: String,
    #[cfg(test)]
    shortcut: String,
}
fn action_descriptions() -> tauri::Result<std::collections::BTreeMap<String, ActionDescription>> {
    serde_json::from_str(include_str!(
        "../../src/lib/workspace/action-descriptions.json"
    ))
    .map_err(|error| tauri::Error::Io(std::io::Error::new(std::io::ErrorKind::InvalidData, error)))
}

#[tauri::command]
#[specta::specta]
pub fn build_identity() -> &'static str {
    env!("VSF_BUILD_IDENTITY")
}

pub fn install(app: &tauri::App) -> tauri::Result<()> {
    let descriptions = action_descriptions()?;
    let description = |id: &str| {
        descriptions.get(id).ok_or_else(|| {
            tauri::Error::Io(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!("Missing action description: {id}"),
            ))
        })
    };
    let defaults = crate::preferences::shortcuts::Shortcuts::default();
    let item = |id: &str| {
        let action = description(id)?;
        let (label, key) =
            shortcuts::native_binding(id, &action.label, &defaults, cfg!(target_os = "macos"));
        let builder = MenuItemBuilder::with_id(id, label);
        let builder = if let Some(key) = key {
            builder.accelerator(shortcuts::accelerator(key))
        } else {
            builder
        };
        builder.build(app)
    };
    let about = tauri::menu::AboutMetadata {
        name: Some("VisualSubForge".into()),
        version: Some(build_identity().into()),
        // Suppress the numeric CFBundleVersion fallback in the native About panel.
        short_version: cfg!(target_os = "macos").then(String::new),
        ..Default::default()
    };
    // Keep handles to the native roles. Their generated IDs are not catalog keys.
    let mut roles = Vec::new();
    let mut role = |key, item: PredefinedMenuItem<tauri::Wry>| {
        roles.push((key, item.clone()));
        item
    };
    let about = role(
        "appAbout",
        PredefinedMenuItem::about(app, None, Some(about))?,
    );
    #[cfg(target_os = "macos")]
    let application = SubmenuBuilder::new(app, "VisualSubForge")
        .item(&about)
        .separator()
        .item(&item("settings")?)
        .separator()
        .item(&role("appHide", PredefinedMenuItem::hide(app, None)?))
        .item(&role(
            "appHideOthers",
            PredefinedMenuItem::hide_others(app, None)?,
        ))
        .item(&role(
            "appShowAll",
            PredefinedMenuItem::show_all(app, None)?,
        ))
        .separator()
        .item(&role("appQuit", PredefinedMenuItem::quit(app, None)?))
        .build()?;
    let checked_ids = [
        "translationReference",
        "showScenes",
        "showOriginalTiming",
        "diagnostics",
        "problems",
        "statistics",
        "followPlayhead",
        "layoutTiming",
        "layoutEditorAbove",
        "layoutReview",
        "layoutTranslation",
        "layoutBigPicture",
    ];
    let mut ordered: Vec<_> = descriptions.iter().collect();
    ordered.sort_by_key(|(_, action)| action.order);
    let mut groups = Vec::new();
    for name in [
        "File", "Edit", "Cue", "Playback", "Timing", "Review", "View", "Help",
    ] {
        let mut group = SubmenuBuilder::with_id(app, name, name);
        if name == "Edit" {
            group = group.item(&item("undo")?).item(&item("redo")?).separator();
            #[cfg(target_os = "linux")]
            for (id, label, _) in WEBKIT_EDIT_ITEMS {
                group = group.item(&MenuItemBuilder::with_id(id, label).build(app)?);
            }
            #[cfg(not(target_os = "linux"))]
            {
                group = group
                    .item(&role("editCut", PredefinedMenuItem::cut(app, None)?))
                    .item(&role("editCopy", PredefinedMenuItem::copy(app, None)?))
                    .item(&role("editPaste", PredefinedMenuItem::paste(app, None)?))
                    .item(&role(
                        "editSelectAll",
                        PredefinedMenuItem::select_all(app, None)?,
                    ));
            }
            group = group.separator();
        }
        for &(id, action) in &ordered {
            if (name == "Edit" && matches!(id.as_str(), "undo" | "redo"))
                || !action.native
                || action.group != name
                || id.starts_with("theme")
                || id.starts_with("density")
                || id.starts_with("layout")
                // Still accepted for old bindings through WebView key routing.
                || id == "saveProject"
                || id == "quit"
                || id == "arrangePanels"
                || id == "resetLayout"
            {
                continue;
            }
            #[cfg(target_os = "macos")]
            if id == "settings" {
                continue;
            }
            if matches!(id.as_str(), "save" | "convertSubtitles") {
                group = group.separator();
            }
            if checked_ids.contains(&id.as_str()) {
                let (label, key) = shortcuts::native_binding(
                    id,
                    &action.label,
                    &defaults,
                    cfg!(target_os = "macos"),
                );
                let check = CheckMenuItemBuilder::with_id(id, label);
                let check = if let Some(key) = key {
                    check.accelerator(shortcuts::accelerator(key))
                } else {
                    check
                };
                group = group.item(&check.build(app)?);
            } else {
                group = group.item(&item(id)?);
            }
        }
        if name == "View" {
            let mut layout = SubmenuBuilder::with_id(app, "Layout", "Layout");
            for id in [
                "layoutTiming",
                "layoutEditorAbove",
                "layoutReview",
                "layoutTranslation",
                "layoutBigPicture",
            ] {
                layout = layout
                    .item(&CheckMenuItemBuilder::with_id(id, &description(id)?.label).build(app)?);
            }
            layout = layout
                .separator()
                .item(&item("layoutOptions")?)
                .item(&item("arrangePanels")?)
                .item(&item("resetLayout")?);
            group = group.item(&layout.build()?);
            for (name, ids) in [
                ("Theme", vec!["themeSystem", "themeDark", "themeLight"]),
                ("Density", vec!["densityCompact", "densityComfortable"]),
            ] {
                let mut submenu = SubmenuBuilder::with_id(app, name, name);
                for id in ids {
                    submenu = submenu.item(
                        &CheckMenuItemBuilder::with_id(id, &description(id)?.label).build(app)?,
                    );
                }
                group = group.item(&submenu.build()?);
            }
        }
        #[cfg(not(target_os = "macos"))]
        if name == "Help" {
            group = group.separator().item(&about);
        }
        let group = group.build()?;
        groups.push(group);
    }
    let mut menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    {
        menu = menu.item(&application);
    }
    for group in &groups {
        menu = menu.item(group);
    }
    let menu = menu.build()?;
    // GTK builds headings from the model when first attached. Wait until the
    // webview supplies its resolved language. Shortcuts can load in the meantime.
    #[cfg(not(target_os = "linux"))]
    app.set_menu(menu.clone())?;
    app.manage(shortcuts::Runtime::new(descriptions, menu, roles));
    #[cfg(target_os = "macos")]
    if let Some(help) = groups.last() {
        help.set_as_help_menu_for_nsapp()?;
    }
    app.on_menu_event(|app, event| {
        #[cfg(target_os = "linux")]
        if let Some((_, _, command)) = WEBKIT_EDIT_ITEMS
            .iter()
            .find(|(id, _, _)| *id == event.id().as_ref())
        {
            use webkit2gtk::WebViewExt;
            if let Some(window) = app.get_webview_window("main")
                && let Err(error) =
                    window.with_webview(move |view| view.inner().execute_editing_command(command))
            {
                log::warn!("Could not deliver WebKit editing command {command}: {error}");
            }
            return;
        }
        if let Some(action) = WorkspaceAction::from_menu_id(event.id().as_ref()) {
            let _ = action.emit(app);
        }
    });
    Ok(())
}
#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MenuState {
    enabled: Vec<String>,
    checked: Vec<String>,
    split_in_half_reason: Option<String>,
    labels: Option<std::collections::BTreeMap<String, String>>,
}
fn sync_menu(
    items: Vec<tauri::menu::MenuItemKind<tauri::Wry>>,
    state: &MenuState,
    label: &impl Fn(&str) -> Option<String>,
) -> Result<(), String> {
    for item in items {
        let title = label(item.id().as_ref());
        let enabled = state.enabled.iter().any(|id| id == item.id().as_ref());
        match item {
            tauri::menu::MenuItemKind::Submenu(menu) => {
                if let Some(text) = title {
                    menu.set_text(text).map_err(|e| e.to_string())?;
                }
                sync_menu(menu.items().map_err(|e| e.to_string())?, state, label)?
            }
            tauri::menu::MenuItemKind::MenuItem(item) => {
                if let Some(text) = title {
                    item.set_text(text).map_err(|e| e.to_string())?;
                }
                #[cfg(target_os = "linux")]
                if WEBKIT_EDIT_ITEMS
                    .iter()
                    .any(|(id, _, _)| *id == item.id().as_ref())
                {
                    continue;
                }
                item.set_enabled(enabled).map_err(|e| e.to_string())?
            }
            tauri::menu::MenuItemKind::Check(item) => {
                if let Some(text) = title {
                    item.set_text(text).map_err(|e| e.to_string())?;
                }
                item.set_enabled(enabled).map_err(|e| e.to_string())?;
                item.set_checked(state.checked.iter().any(|id| id == item.id().as_ref()))
                    .map_err(|e| e.to_string())?;
            }
            _ => {}
        }
    }
    Ok(())
}
#[tauri::command]
#[specta::specta]
pub async fn update_menu(app: tauri::AppHandle, state: MenuState) -> Result<(), String> {
    // Shortcut publication holds the same lock while it calls the UI thread.
    // Never wait for that lock from the UI thread itself.
    tauri::async_runtime::spawn_blocking(move || shortcuts::sync(&app, state))
        .await
        .map_err(|e| e.to_string())?
}
#[derive(Debug, PartialEq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum FileChoice {
    Workspace,
    ExtractSubtitles,
    VideoFonts,
    Media,
    Subtitles,
    Font,
    Plugin,
    PluginFolder,
    SaveSubtitles,
    ReviewScenes,
    ReviewOriginal,
    ReviewRevised,
    TranslationMemory,
    CreateTranslationMemory,
    ReviewPackage,
    SaveReviewPackage,
    ComparisonReport,
    StlReport,
    ExportSrt,
    ExportAss,
    ExportSsa,
    ExportStl,
    Project,
    LegacyProject,
    SaveProject,
    ProjectFolder,
    TimingPreset,
    SaveTimingPreset,
    QualityPreset,
    SaveQualityPreset,
}
/// Only display text crosses from the UI. File types and paths stay native.
#[derive(Deserialize, specta::Type)]
pub struct FileDialogLabels {
    pub title: String,
    /// Empty for unfiltered requests.
    pub filter: String,
}

impl FileDialogLabels {
    fn validate(&self, kind: &FileChoice) -> Result<(), String> {
        let unfiltered = matches!(
            kind,
            FileChoice::Workspace
                | FileChoice::ExtractSubtitles
                | FileChoice::VideoFonts
                | FileChoice::Media
                | FileChoice::ProjectFolder
                | FileChoice::PluginFolder
        );
        let valid = |s: &str| !s.trim().is_empty() && !s.chars().any(char::is_control);
        let valid_filter = if unfiltered {
            self.filter.is_empty()
        } else {
            valid(&self.filter)
        };
        if !valid(&self.title) || !valid_filter {
            return Err("Invalid file picker labels".into());
        }
        Ok(())
    }
}

#[test]
fn file_picker_labels_cannot_hide_a_filter_or_pass_control_characters() {
    let labels = |title: &str, filter: &str| FileDialogLabels {
        title: title.into(),
        filter: filter.into(),
    };
    assert!(
        labels("Fichier · 東京", "Sous-titres")
            .validate(&FileChoice::Subtitles)
            .is_ok()
    );
    assert!(
        labels("Ouvrir", "")
            .validate(&FileChoice::Workspace)
            .is_ok()
    );
    assert!(
        labels("Ouvrir", "")
            .validate(&FileChoice::Subtitles)
            .is_err()
    );
    assert!(
        labels("Ouvrir", " ")
            .validate(&FileChoice::Subtitles)
            .is_err()
    );
    assert!(
        labels("Nul\0", "")
            .validate(&FileChoice::Workspace)
            .is_err()
    );
    assert!(
        labels("Ouvrir", "Multi\nligne")
            .validate(&FileChoice::SaveProject)
            .is_err()
    );
}

#[tauri::command]
#[specta::specta]
pub async fn matching_subtitles(
    app: tauri::AppHandle,
    session: crate::ipc_number::SafeU64,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<crate::media::Media>();
        let session = session.get();
        let video = media.with_current(session, |path| Ok(path.to_owned()))?;
        // Drop the selection lock before any directory I/O.
        let files = subtitle_matches::discover(&video, || media.current_session() == session);
        media.with_current(session, |_| Ok(files))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Keep the same IPC schema on every platform, including the test driver.
#[derive(Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
#[cfg_attr(
    any(not(target_os = "linux"), feature = "desktop-e2e"),
    allow(dead_code)
)]
pub enum FileDialogFailure {
    Unavailable(String),
    Portal(String),
    Incomplete(String),
    InvalidSelection(String),
}

impl From<String> for FileDialogFailure {
    fn from(detail: String) -> Self {
        Self::Unavailable(detail)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn choose_file(
    app: tauri::AppHandle,
    kind: FileChoice,
    current: Option<String>,
    labels: FileDialogLabels,
) -> Result<Option<String>, FileDialogFailure> {
    labels.validate(&kind)?;
    let subtitle_extension = if matches!(kind, FileChoice::SaveSubtitles) {
        let documents = app.state::<crate::document::Documents>().inner().clone();
        tauri::async_runtime::spawn_blocking(move || documents.subtitle_extension())
            .await
            .map_err(|e| e.to_string())??
    } else {
        match kind {
            FileChoice::ExportAss => "ass",
            FileChoice::ExportSsa => "ssa",
            FileChoice::ExportStl => "stl",
            _ => "srt",
        }
    };
    #[cfg(feature = "desktop-e2e")]
    {
        let _ = (current, subtitle_extension);
        app.state::<crate::desktop_test::Driver>()
            .choose(kind)
            .map_err(Into::into)
    }

    #[cfg(all(target_os = "linux", not(feature = "desktop-e2e")))]
    return crate::linux_dialog::choose_file(app, kind, current, subtitle_extension, labels).await;

    #[cfg(all(not(target_os = "linux"), not(feature = "desktop-e2e")))]
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app.dialog().file();
        if let Some(window) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&window);
        }
        if matches!(kind, FileChoice::ProjectFolder | FileChoice::PluginFolder) {
            if let Some(folder) = current.as_deref() {
                dialog = dialog.set_directory(folder);
            }
        } else if let Some(current) = current {
            let path = std::path::Path::new(&current);
            if let Some(parent) = path.parent() {
                dialog = dialog.set_directory(parent);
            }
            if let Some(name) = path.file_name() {
                dialog = dialog.set_file_name(name.to_string_lossy());
            }
        } else if matches!(kind, FileChoice::SaveSubtitles) {
            dialog = dialog.set_file_name(format!("Untitled.{subtitle_extension}"));
        } else if matches!(
            kind,
            FileChoice::ExportSrt
                | FileChoice::ExportAss
                | FileChoice::ExportSsa
                | FileChoice::ExportStl
        ) {
            dialog = dialog.set_file_name(format!("Converted.{subtitle_extension}"));
        }
        let dialog = dialog.set_title(labels.title);
        let filter = labels.filter.as_str();
        let picked = match kind {
            FileChoice::QualityPreset => dialog
                .add_filter(filter, &["vsfpreset", "json"])
                .blocking_pick_file(),
            FileChoice::TimingPreset => dialog
                .add_filter(filter, &["vsfpreset", "json", "ini"])
                .blocking_pick_file(),
            FileChoice::SaveQualityPreset | FileChoice::SaveTimingPreset => dialog
                .add_filter(filter, &["vsfpreset"])
                .blocking_save_file(),
            FileChoice::Project => dialog
                .add_filter(filter, &["vsfproject"])
                .blocking_pick_file(),
            FileChoice::LegacyProject => {
                dialog.add_filter(filter, &["vssprj"]).blocking_pick_file()
            }
            FileChoice::PluginFolder | FileChoice::ProjectFolder => dialog.blocking_pick_folder(),
            FileChoice::SaveProject => dialog
                .add_filter(filter, &["vsfproject"])
                .blocking_save_file(),
            FileChoice::Workspace
            | FileChoice::ExtractSubtitles
            | FileChoice::VideoFonts
            | FileChoice::Media => dialog.blocking_pick_file(),
            FileChoice::Font => dialog
                .add_filter(filter, &["ttf", "otf"])
                .blocking_pick_file(),
            FileChoice::Plugin => dialog.add_filter(filter, &["json"]).blocking_pick_file(),
            FileChoice::TranslationMemory => {
                dialog.add_filter(filter, &["vsftm"]).blocking_pick_file()
            }
            FileChoice::CreateTranslationMemory => dialog
                .add_filter(filter, &["vsftm"])
                .set_file_name("Series.vsftm")
                .blocking_save_file(),
            FileChoice::ReviewPackage => dialog
                .add_filter(filter, &["vsfreview", "html"])
                .blocking_pick_file(),
            FileChoice::SaveReviewPackage => dialog
                .add_filter(filter, &["vsfreview"])
                .blocking_save_file(),
            FileChoice::StlReport => dialog.add_filter(filter, &["json"]).blocking_save_file(),
            FileChoice::ComparisonReport => {
                dialog.add_filter(filter, &["html"]).blocking_save_file()
            }
            FileChoice::ReviewScenes => dialog
                .add_filter(filter, &["scenechange"])
                .blocking_pick_file(),
            FileChoice::Subtitles => dialog
                .add_filter(filter, &["srt", "ass", "ssa", "vtt", "stl"])
                .blocking_pick_file(),
            FileChoice::ReviewOriginal | FileChoice::ReviewRevised => dialog
                .add_filter(filter, &["srt", "ass", "ssa", "vtt"])
                .blocking_pick_file(),
            FileChoice::SaveSubtitles
            | FileChoice::ExportSrt
            | FileChoice::ExportAss
            | FileChoice::ExportSsa
            | FileChoice::ExportStl => dialog
                .add_filter(filter, &[subtitle_extension])
                .blocking_save_file(),
        };
        picked
            .map(|p| {
                p.into_path()
                    .map(|p| p.to_string_lossy().into_owned())
                    .map_err(|e| FileDialogFailure::InvalidSelection(e.to_string()))
            })
            .transpose()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub async fn finish_exit(
    app: tauri::AppHandle,
    generation: crate::ipc_number::SafeU64,
    revision: crate::ipc_number::SafeU64,
    discard: bool,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::scenes::Scenes>()
            .with_marker_exit(discard, || {
                app.state::<crate::document::Documents>().approve_exit(
                    generation.get(),
                    revision.get(),
                    discard,
                )
            })?;
        app.state::<std::sync::Arc<crate::clipboard::ClipboardOwner>>()
            .shutdown();
        app.state::<crate::resync::Resync>().shutdown();
        app.state::<crate::extraction::Extraction>().shutdown();
        app.state::<crate::project::Projects>().imports.shutdown()?;
        app.state::<crate::document::Documents>()
            .shutdown_quality()?;
        app.state::<crate::waveform::Waveforms>().shutdown();
        app.state::<crate::scenes::Scenes>().shutdown();
        app.state::<ExitGate>().0.store(true, Ordering::Release);
        app.exit(0);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    let values = serde_json::to_value(
        action_descriptions()
            .unwrap()
            .into_iter()
            .filter(|(_, description)| description.native)
            .map(|(id, _)| id)
            .collect::<Vec<_>>(),
    )
    .unwrap();
    let actions: Vec<WorkspaceAction> = serde_json::from_value(values.clone()).unwrap();
    assert_eq!(serde_json::to_value(actions).unwrap(), values);
    values
}

#[test]
fn workspace_event_preserves_name_and_native_menu_payloads() {
    assert_eq!(WorkspaceAction::NAME, "workspace-action");
    for value in ipc_sample().as_array().unwrap() {
        assert!(WorkspaceAction::from_menu_id(value.as_str().unwrap()).is_some());
    }
    assert!(WorkspaceAction::from_menu_id("os-unknown").is_none());
}

#[test]
fn shared_action_descriptions_preserve_native_labels_and_accelerators() {
    let descriptions = action_descriptions().expect("valid bundled action descriptions");
    for value in ipc_sample().as_array().unwrap() {
        let id = value.as_str().unwrap();
        assert!(!descriptions[id].label.is_empty(), "{id}");
    }
    assert_eq!(descriptions["save"].label, "Save");
    assert_eq!(descriptions["save"].shortcut, "CmdOrCtrl+S");
    assert_eq!(descriptions["splitCue"].shortcut, "CmdOrCtrl+Shift+K");
    assert_eq!(descriptions["play"].shortcut, "CmdOrCtrl+Alt+Return");
    assert_eq!(descriptions["convertSubtitles"].label, "Export Subtitles…");
}
