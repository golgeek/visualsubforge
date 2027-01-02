//! One command/event registry for desktop dispatch and generated JSON contracts.
use crate::{
    desktop, document, media, preferences, project, quality_check, quality_profile, resync, scenes,
    statistics, text_review, timing_preset, timing_review, waveform, workflow_trace,
};

pub fn bindings() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new()
        .commands(tauri_specta::collect_commands![
            media::media_action,
            crate::extraction::extraction_action,
            document::document_action,
            document::codecs::encoding_samples,
            document::releases::release_prepare,
            document::releases::release_publish,
            document::releases::release_cancel,
            document::cue_clipboard::copy_cues,
            document::cue_clipboard::paste_cues,
            document::group_actions::cue_group_actions,
            document::group_actions::cue_split_midpoint,
            document::translation::translation_action,
            document::review::review_action,
            document::review::copy::copy_review_change,
            document::recovery_status,
            document::recovery_discard,
            crate::launch::take_launch_files,
            desktop::matching_subtitles,
            desktop::choose_file,
            desktop::region::system_region,
            desktop::region::system_languages,
            desktop::build_identity,
            desktop::update_menu,
            desktop::announce_status,
            crate::updates::update_check,
            crate::updates::update_consent,
            crate::updates::update_dismiss,
            crate::updates::update_open,
            preferences::preferences_get,
            preferences::preferences_resolve,
            preferences::preferences_save,
            preferences::timing_repair_options_save,
            preferences::layout_save,
            crate::recent::recent_list,
            crate::recent::recent_capture,
            crate::recent::recent_forget,
            quality_profile::quality_settings,
            quality_profile::project_quality_apply,
            crate::language_tools::language_words,
            crate::language_tools::language_words_change,
            crate::language_tools::language_notices,
            quality_check::quality_read,
            quality_check::timing_metric,
            quality_check::quality_cancel,
            document::issue_review::issue_begin,
            document::issue_review::issue_prepare,
            document::issue_review::issue_page,
            document::issue_review::issue_preview,
            document::issue_review::issue_accept,
            document::issue_review::issue_cancel,
            crate::cue_fixes::cue_fixes_start,
            crate::timing_review::timing_proposal_watch,
            crate::cue_fixes::timing_slot_wait,
            crate::cue_fixes::timing_slot_cancel_wait,
            crate::cue_fixes::cue_fixes_view,
            crate::cue_fixes::cue_fixes_cancel,
            crate::cue_fixes::cue_fixes_accept,
            statistics::statistics_start,
            statistics::statistics_view,
            statistics::statistics_cancel,
            crate::plugin_choices::plugin_inspect,
            crate::plugin_choices::plugin_manifest,
            crate::plugin_choices::plugin_choices,
            crate::plugin_choices::plugin_choices_save,
            crate::plugin_choices::automatic_choices,
            crate::plugin_choices::automatic_choices_save,
            crate::plugin_review::plugin_start,
            crate::plugin_review::plugin_view,
            crate::plugin_review::plugin_text,
            crate::plugin_review::plugin_cancel,
            crate::plugin_review::plugin_accept,
            crate::batch_timing::batch_timing_start,
            crate::batch_timing::batch_timing_view,
            crate::batch_timing::batch_timing_cancel,
            crate::batch_timing::batch_timing_accept,
            timing_review::timing_fix_start,
            timing_review::timing_fix_view,
            timing_review::timing_fix_cancel,
            timing_review::timing_fix_accept,
            crate::document::cue_end_fit::fit_cue_end,
            crate::style_review::font_families,
            crate::style_review::style_form,
            crate::style_review::style_start,
            crate::style_review::style_view,
            crate::style_review::style_cancel,
            crate::style_review::style_accept,
            crate::font_review::font_start,
            crate::font_review::font_view,
            crate::font_review::font_cancel,
            crate::font_review::font_accept,
            document::texts::block::block_start,
            document::texts::block::block_view,
            document::texts::block::block_cancel,
            document::texts::block::block_accept,
            crate::conversion_review::conversion_start,
            crate::conversion_review::conversion_view,
            crate::conversion_review::conversion_cancel,
            crate::conversion_review::conversion_publish,
            text_review::text_start,
            text_review::text_view,
            text_review::text_matches,
            text_review::text_cancel,
            text_review::text_accept,
            text_review::text_format,
            text_review::text_selection,
            text_review::cue_placement,
            text_review::lyric_review,
            text_review::motion_view,
            text_review::motion_apply,
            quality_profile::quality_profile_open,
            quality_profile::quality_profile_save,
            desktop::finish_exit,
            timing_preset::timing_preset_open,
            timing_preset::timing_preset_save,
            project::project_open,
            project::project_attach,
            project::project_restore_media_markers,
            project::project_detach,
            project::project_abort_restore,
            project::project_save,
            project::project_subtitle_reference,
            project::create::create_project,
            project::import::project_import_start,
            project::import::project_import_view,
            project::import::project_import_cancel,
            project::import::project_import_publish,
            scenes::markers::scene_marker_status,
            scenes::markers::scene_marker_target,
            scenes::markers::scene_marker_edit,
            scenes::scenes_restore,
            scenes::scenes_start,
            scenes::search::scenes_search,
            scenes::search::scenes_search_cancel,
            scenes::scenes_view,
            scenes::scenes_cancel,
            resync::resync_start,
            resync::resync_view,
            resync::resync_cancel,
            resync::resync_accept,
            waveform::waveform_start,
            waveform::waveform_view,
            workflow_trace::workflow_trace_enabled,
            workflow_trace::workflow_trace_input,
            workflow_trace::workflow_trace_acknowledgment
        ])
        .events(tauri_specta::collect_events![desktop::WorkspaceAction])
        // Preserve the existing facade's rejected-promise contract.
        .error_handling(tauri_specta::ErrorHandlingMode::Throw)
}

#[test]
#[ignore = "explicit generator entry point; run npm run ipc:generate or ipc:check"]
fn export_bindings() {
    let directory = std::path::PathBuf::from(
        std::env::var_os("VSF_BINDINGS_DIR").expect("generator supplies a temporary directory"),
    );
    bindings()
        .export(
            specta_typescript::Typescript::default()
                .layout(specta_typescript::Layout::ModulePrefixedName),
            directory.join("ipc.ts"),
        )
        .unwrap();

    // Compile actual Serde output against the generated declaration. Keep the
    // fixture readable; it checks renaming and serialization, not just derives.
    let preset: timing_preset::Preset = serde_json::from_value(serde_json::json!({
        "version": 1,
        "name": "Contract sample",
        "timing": timing_preset::Settings::default(),
    }))
    .unwrap();
    let mut sample = format!(
        "// Generated from Rust Serde output; do not edit.\n\
         import type {{ TimingPreset, DocumentAction, DocumentCommandError, DocumentSnapshot, RecoveryStatus, OpenedProject, SceneView, SceneSearchResult, WaveformView, WorkspaceAction, MediaStatus, Preferences, ResyncView, QualityProfile, QualityView, TimingFixInput, TimingFixView, BatchTimingView, StatisticsView, TextView, StyleForm, StyleReview, FontReview, ConversionReview, LegacyImportReview, TranslationAction, TranslationReply, PluginInput, PluginReview, PluginTextChunk }} from '../../src/lib/client';\n\
         export const preset = {} satisfies TimingPreset;\n",
        serde_json::to_string_pretty(&preset).unwrap(),
    );
    let mut samples = document::ipc_tests::samples();
    samples.extend(document::preset_samples());
    samples.extend(document::style_ipc_samples());
    samples.extend(document::font_ipc_samples());
    samples.extend(document::conversion_ipc_samples());
    samples.extend(project::import::ipc_samples());
    samples.extend(project::translation_ipc_samples());
    samples.extend(document::translation::ipc_samples());
    samples.extend(document::plugin_ipc_samples());
    let fix_view = document::timing_fix_ipc_sample();
    let input = timing_review::Input {
        toggled: vec![0],
        toggled_against: Some(serde_json::from_value(fix_view["sceneSnapshot"].clone()).unwrap()),
        ..timing_review::Input::preset(false, false, true)
    };
    samples.push((
        "timingFixInput",
        "TimingFixInput",
        serde_json::to_value(input).unwrap(),
    ));
    samples.extend([
        (
            "statisticsView",
            "StatisticsView",
            document::statistics_ipc_sample(),
        ),
        ("qualityView", "QualityView", document::quality_ipc_sample()),
        ("timingFixView", "TimingFixView", fix_view),
        (
            "batchTimingView",
            "BatchTimingView",
            document::batch_ipc_sample(),
        ),
        ("textView", "TextView", document::text_ipc_sample()),
        ("openedProject", "OpenedProject", project::ipc_sample()),
        ("sceneView", "SceneView", scenes::ipc_sample()),
        (
            "sceneSearch",
            "SceneSearchResult",
            scenes::search::ipc_sample(),
        ),
        ("waveformView", "WaveformView", waveform::ipc_sample()),
        ("resyncView", "ResyncView", resync::ipc_sample()),
        (
            "workspaceActions",
            "WorkspaceAction[]",
            desktop::ipc_sample(),
        ),
        (
            "mediaStatus",
            "MediaStatus",
            serde_json::to_value(media::Status::default()).unwrap(),
        ),
        (
            "preferences",
            "Preferences",
            serde_json::to_value(preferences::Preferences::default()).unwrap(),
        ),
    ]);
    for (name, ty, value) in samples {
        sample.push_str(&format!(
            "export const {name} = {} satisfies {ty};\n",
            serde_json::to_string_pretty(&value).unwrap(),
        ));
    }
    sample.push_str(&format!(
        "export const builtinQualityProfiles = {} satisfies QualityProfile[];\n",
        serde_json::to_string_pretty(&quality_profile::Profile::builtins()).unwrap()
    ));
    std::fs::write(directory.join("ipc-contract-samples.ts"), sample).unwrap();
    // Historical summaries store a fingerprint and a name, without an ID.
    // Export only the identity needed to recognize exact bundled revisions.
    let names = quality_profile::Profile::builtins()
        .into_iter()
        .map(|profile| {
            serde_json::json!({
                "hash": profile.fingerprint().unwrap(),
                "id": profile.id, "revision": profile.revision, "name": profile.name
            })
        })
        .collect::<Vec<_>>();
    std::fs::write(directory.join("quality-defaults.ts"), format!(
        "// Generated from Rust profiles; do not edit.\nimport type {{ QualityProfile }} from '../client';\nexport const defaultQualityProfile = {} satisfies QualityProfile;\nexport const builtinProfileNames = {} as const;\n",
        serde_json::to_string_pretty(&quality_profile::Profile::default()).unwrap(),
        serde_json::to_string_pretty(&names).unwrap(),
    )).unwrap();
}
