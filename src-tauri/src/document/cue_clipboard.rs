//! Versioned transfers of accepted SRT cues. The lock protects selection
//! capture or one editor commit. Clipboard IO and transfer parsing run outside it.
use super::{CommandError, Documents, Loaded, Snapshot, Store};
use crate::{
    clipboard::{self, ClipboardOwner, TextClipboard},
    ipc_number::SafeU64,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    sync::{Arc, MutexGuard},
};
use subtitle_core::{Cue, CueId, Document, Milliseconds};
use subtitle_formats::{Format, srt::LineEnding};
use vsf_application::{cue_transfer, subtitle_file};

type Result<T> = std::result::Result<T, CommandError>;
fn rejected(reason: impl ToString) -> CommandError {
    CommandError::Rejected {
        message: reason.to_string(),
    }
}
fn unknown(reason: impl ToString) -> CommandError {
    CommandError::OutcomeUnknown {
        message: reason.to_string(),
    }
}
fn clipboard_error(error: clipboard::Error) -> CommandError {
    match error {
        clipboard::Error::ReplyLost => unknown(error),
        _ => rejected(error),
    }
}

#[derive(Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum Placement {
    Original,
    AtCursor { cursor_ms: SafeU64 },
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CueTransferSummary {
    count: u32,
    start_ms: SafeU64,
    end_ms: SafeU64,
}
impl CueTransferSummary {
    fn of(cues: &[Cue]) -> Result<Self> {
        let first = cues
            .first()
            .ok_or_else(|| rejected("Select at least one cue"))?;
        let (start, end) = cues
            .iter()
            .fold((first.start(), first.end()), |(start, end), c| {
                (start.min(c.start()), end.max(c.end()))
            });
        Ok(Self {
            count: u32::try_from(cues.len()).map_err(rejected)?,
            start_ms: start.get().try_into().map_err(rejected)?,
            end_ms: end.get().try_into().map_err(rejected)?,
        })
    }
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CuePasteReply {
    document: Snapshot,
    inserted_ids: Vec<SafeU64>,
    #[serde(flatten)]
    summary: CueTransferSummary,
}
impl Store {
    fn transfer_document(&mut self, generation: u64, revision: u64) -> Result<&mut Loaded> {
        self.check_version(generation, revision)?;
        let loaded = self.loaded_mut().map_err(rejected)?;
        let format = loaded.source().format();
        if format != Format::Srt {
            return Err(rejected(format!(
                "Whole-cue clipboard operations require SRT. This document is {}.",
                format.extension().to_uppercase()
            )));
        }
        Ok(loaded)
    }
}
impl Documents {
    fn transfer_lock(&self) -> Result<MutexGuard<'_, Store>> {
        self.0
            .lock()
            .map_err(|_| rejected("Document worker state is unavailable"))
    }
    fn copy_to(
        &self,
        clipboard: &impl TextClipboard,
        generation: u64,
        revision: u64,
        ids: Vec<SafeU64>,
        ending: LineEnding,
    ) -> Result<CueTransferSummary> {
        let mut selected: HashSet<_> = ids.into_iter().map(|id| CueId(id.get())).collect();
        let cues = {
            let mut store = self.transfer_lock()?;
            let loaded = store.transfer_document(generation, revision)?;
            loaded
                .editor
                .document()
                .cues()
                .iter()
                .filter(|c| selected.remove(&c.id()))
                .cloned()
                .collect()
        };
        if !selected.is_empty() {
            return Err(rejected("A selected cue no longer exists"));
        }
        let document = Document::new(cues).map_err(rejected)?;
        let summary = CueTransferSummary::of(document.cues())?;
        let text = cue_transfer::write_canonical(&document, ending).map_err(rejected)?;
        clipboard.write(text).map_err(clipboard_error)?;
        Ok(summary)
    }
    fn paste_from(
        &self,
        clipboard: &impl TextClipboard,
        generation: u64,
        revision: u64,
        placement: Placement,
    ) -> Result<CuePasteReply> {
        self.transfer_lock()?
            .transfer_document(generation, revision)?;
        let text = clipboard.read().map_err(clipboard_error)?;
        let input = cue_transfer::read_srt_text(&text).map_err(rejected)?;
        let shifted;
        let cues = match placement {
            Placement::Original => input.cues(),
            Placement::AtCursor { cursor_ms } => {
                shifted = cue_transfer::shift_group(
                    input.cues(),
                    Milliseconds::new(cursor_ms.get()).map_err(rejected)?,
                )
                .map_err(rejected)?;
                &shifted
            }
        };
        let summary = CueTransferSummary::of(cues)?;
        let mut store = self.transfer_lock()?;
        let loaded = store.transfer_document(generation, revision)?;
        let plan = cue_transfer::paste_plan(loaded.editor.document(), cues).map_err(rejected)?;
        let before = loaded.editor.document().clone();
        let mut inserted_ids = Vec::new();
        // Build the wire IDs inside the editor's prospective validator. If any
        // cannot cross IPC exactly, the editor rejects before publishing history.
        loaded
            .editor
            .apply_edit_with_properties(revision, plan, |after, source| {
                subtitle_file::validate_document(after, source)?;
                inserted_ids = cue_transfer::inserted_ids(&before, after)
                    .into_iter()
                    .map(|id| SafeU64::try_from(id.0))
                    .collect::<std::result::Result<_, _>>()?;
                Ok(())
            })
            .map_err(rejected)?;
        store.invalidate_checks();
        Ok(CuePasteReply {
            document: store.snapshot(),
            inserted_ids,
            summary,
        })
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn copy_cues(
    documents: tauri::State<'_, Documents>,
    clipboard: tauri::State<'_, Arc<ClipboardOwner>>,
    generation: SafeU64,
    revision: SafeU64,
    ids: Vec<SafeU64>,
) -> Result<CueTransferSummary> {
    let documents = documents.inner().clone();
    let clipboard = clipboard.inner().clone();
    let ending = if cfg!(windows) {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    };
    tauri::async_runtime::spawn_blocking(move || {
        documents.copy_to(
            clipboard.as_ref(),
            generation.get(),
            revision.get(),
            ids,
            ending,
        )
    })
    .await
    .map_err(unknown)?
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn paste_cues(
    documents: tauri::State<'_, Documents>,
    clipboard: tauri::State<'_, Arc<ClipboardOwner>>,
    generation: SafeU64,
    revision: SafeU64,
    placement: Placement,
) -> Result<CuePasteReply> {
    let documents = documents.inner().clone();
    let clipboard = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        documents.paste_from(
            clipboard.as_ref(),
            generation.get(),
            revision.get(),
            placement,
        )
    })
    .await
    .map_err(unknown)?
}

#[cfg(test)]
mod tests;
