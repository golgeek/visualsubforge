//! Shared application operations for desktop and headless callers.
//! Filesystem operations block; desktop adapters must dispatch them off the UI.
//! No Tauri, webview, native playback or frontend DTO dependency belongs here.
pub mod ass_preview;
pub mod ass_transfer;
pub mod ass_transfer_input;
pub mod atomic_file;
pub mod authoring;
pub mod batch_timing;
pub mod comparison;
pub mod conversion;
pub mod create_project;
pub mod cue_transfer;
pub mod document_save;
pub mod encoding;
pub mod export_files;
pub mod file_lease;
pub mod language;
pub mod legacy_project;
pub mod new_output;
pub mod placement;
pub mod plugin_files;
pub mod plugins;
pub mod quality;
pub mod regular_file;
pub mod resync;
pub mod review_file;
mod review_files;
pub mod review_package;
pub mod save_lease;
pub mod srt_limits;
pub mod stl_check;
pub mod subtitle_extraction;
pub mod subtitle_file;
mod subtitle_markup;
pub mod subtitle_operations;
pub mod subtitle_text;
pub mod text;
pub mod timing_files;
pub mod translation;
pub mod translation_memory;
pub mod translation_memory_file;

// Application policies retain their existing user-facing report messages.
type Result<T> = std::result::Result<T, String>;
