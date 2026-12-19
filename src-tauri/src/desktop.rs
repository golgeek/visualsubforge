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
    menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder},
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
    Save,
    SaveAs,
    ConvertSubtitles,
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
            builder.accelerator(key)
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
    #[cfg(target_os = "macos")]
    let application = SubmenuBuilder::new(app, "VisualSubForge")
        .about(Some(about))
        .separator()
        .item(&item("settings")?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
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
    for name in ["File", "Edit", "Cue", "Playback", "Review", "View", "Help"] {
        let mut group = SubmenuBuilder::with_id(app, name, name);
        if name == "Edit" {
            group = group.item(&item("undo")?).item(&item("redo")?).separator();
            #[cfg(target_os = "linux")]
            for (id, label, _) in WEBKIT_EDIT_ITEMS {
                group = group.item(&MenuItemBuilder::with_id(id, label).build(app)?);
            }
            #[cfg(not(target_os = "linux"))]
            {
                group = group.cut().copy().paste().select_all();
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
                    check.accelerator(key)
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
            group = group.separator().about(Some(about.clone()));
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
    app.manage(shortcuts::Runtime::new(descriptions, menu));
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
    ReviewOriginal,
    ReviewRevised,
    ReviewPackage,
    SaveReviewPackage,
    ComparisonReport,
    ExportSrt,
    ExportAss,
    ExportSsa,
    Project,
    LegacyProject,
    SaveProject,
    ProjectFolder,
    TimingPreset,
    SaveTimingPreset,
    QualityPreset,
    SaveQualityPreset,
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

#[tauri::command]
#[specta::specta]
pub async fn choose_file(
    app: tauri::AppHandle,
    kind: FileChoice,
    current: Option<String>,
) -> Result<Option<String>, String> {
    let subtitle_extension = if matches!(kind, FileChoice::SaveSubtitles) {
        let documents = app.state::<crate::document::Documents>().inner().clone();
        tauri::async_runtime::spawn_blocking(move || documents.subtitle_extension())
            .await
            .map_err(|e| e.to_string())??
    } else {
        match kind {
            FileChoice::ExportAss => "ass",
            FileChoice::ExportSsa => "ssa",
            _ => "srt",
        }
    };
    #[cfg(feature = "desktop-e2e")]
    {
        let _ = (current, subtitle_extension);
        app.state::<crate::desktop_test::Driver>().choose(kind)
    }

    #[cfg(all(target_os = "linux", not(feature = "desktop-e2e")))]
    return crate::linux_dialog::choose_file(app, kind, current, subtitle_extension).await;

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
            FileChoice::ExportSrt | FileChoice::ExportAss | FileChoice::ExportSsa
        ) {
            dialog = dialog.set_file_name(format!("Converted.{subtitle_extension}"));
        }
        let picked = match kind {
            FileChoice::QualityPreset => dialog
                .set_title("Import Quality Profile")
                .add_filter("VSF quality profile", &["vsfpreset", "json"])
                .blocking_pick_file(),
            FileChoice::SaveQualityPreset => dialog
                .set_title("Export Quality Profile")
                .add_filter("VSF quality profile", &["vsfpreset"])
                .blocking_save_file(),
            FileChoice::TimingPreset => dialog
                .set_title("Import Timing Preset")
                .add_filter("Timing presets", &["vsfpreset", "json", "ini"])
                .blocking_pick_file(),
            FileChoice::SaveTimingPreset => dialog
                .set_title("Export Timing Preset")
                .add_filter("VSF timing preset", &["vsfpreset"])
                .blocking_save_file(),
            FileChoice::Project => dialog
                .set_title("Open VSF Project")
                .add_filter("VSF project", &["vsfproject"])
                .blocking_pick_file(),
            FileChoice::LegacyProject => dialog
                .set_title("Import VisualSubSync Project")
                .add_filter("VisualSubSync project", &["vssprj"])
                .blocking_pick_file(),
            FileChoice::PluginFolder => {
                dialog.set_title("Import VSS Folder").blocking_pick_folder()
            }
            FileChoice::ProjectFolder => dialog
                .set_title("Choose Project Folder")
                .blocking_pick_folder(),
            FileChoice::SaveProject => dialog
                .set_title("Save VSF Project As")
                .add_filter("VSF project", &["vsfproject"])
                .blocking_save_file(),
            FileChoice::Workspace => dialog
                .set_title("Open video, subtitles or project")
                .blocking_pick_file(),
            FileChoice::ExtractSubtitles => dialog
                .set_title("Open Subtitles from Video")
                .blocking_pick_file(),
            FileChoice::VideoFonts => dialog
                .set_title("Embed Fonts from Video")
                .blocking_pick_file(),
            FileChoice::Media => dialog.set_title("Open Media").blocking_pick_file(),
            FileChoice::Font => dialog
                .set_title("Choose Font Attachment")
                .add_filter("Single fonts", &["ttf", "otf"])
                .blocking_pick_file(),
            FileChoice::Plugin => dialog
                .set_title("Choose Subtitle Plugin Manifest")
                .add_filter("Plugin manifest", &["json"])
                .blocking_pick_file(),
            FileChoice::ReviewPackage => dialog
                .set_title("Open Review Package")
                .add_filter("Review package or report", &["vsfreview", "html"])
                .blocking_pick_file(),
            FileChoice::SaveReviewPackage => dialog
                .set_title("Export Review Package")
                .add_filter("Review package", &["vsfreview"])
                .blocking_save_file(),
            FileChoice::ComparisonReport => dialog
                .set_title("Export Comparison Report")
                .add_filter("HTML report", &["html"])
                .blocking_save_file(),
            FileChoice::ReviewOriginal => dialog
                .set_title("Compare: choose original")
                .add_filter("Subtitles", &["srt", "ass", "ssa", "vtt"])
                .blocking_pick_file(),
            FileChoice::ReviewRevised => dialog
                .set_title("Compare: choose revised")
                .add_filter("Subtitles", &["srt", "ass", "ssa", "vtt"])
                .blocking_pick_file(),
            FileChoice::Subtitles => dialog
                .set_title("Open Subtitles")
                .add_filter("Subtitles", &["srt", "ass", "ssa", "vtt"])
                .blocking_pick_file(),
            FileChoice::SaveSubtitles => dialog
                .set_title("Save Subtitles As")
                .add_filter("Subtitles (same format)", &[subtitle_extension])
                .blocking_save_file(),
            FileChoice::ExportSrt | FileChoice::ExportAss | FileChoice::ExportSsa => dialog
                .set_title("Export Converted Subtitles to a New File")
                .add_filter("Converted subtitles", &[subtitle_extension])
                .blocking_save_file(),
        };
        picked
            .map(|p| {
                p.into_path()
                    .map(|p| p.to_string_lossy().into_owned())
                    .map_err(|e| e.to_string())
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
