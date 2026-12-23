use super::*;
use crate::clipboard::{ClipboardOwner, TextClipboard};

impl Documents {
    pub(super) fn copy_review_to(
        &self,
        clipboard: &impl TextClipboard,
        key: ReviewKey,
        index: u32,
        include_discussion: bool,
        reference_epoch: Option<SafeU64>,
    ) -> Result<()> {
        let index = index as usize;
        let (row, discussion, file) = {
            let mut store = self.0.lock().map_err(|_| "Document unavailable")?;
            let row = store
                .comparison(key)?
                .changes
                .get(index)
                .ok_or("Unknown comparison row")?
                .clone();
            let discussion = if include_discussion {
                let threads = &store
                    .loaded
                    .as_ref()
                    .ok_or("Open subtitles")?
                    .review
                    .discussion
                    .threads;
                let positions = store
                    .review
                    .job
                    .as_ref()
                    .and_then(|job| job.threads.as_ref())
                    .ok_or("Wait for discussion")?;
                positions
                    .row(index)
                    .iter()
                    .map(|&i| threads[i].clone())
                    .collect::<Vec<_>>()
            } else {
                Vec::new()
            };
            let file = reference_epoch
                .map(|epoch| store.review_reference(epoch))
                .transpose()?;
            (row, discussion, file)
        };
        let reference = match file {
            Some(file) => {
                engine::ReferenceContext::new(&file.reference, file.offset).lines(&row)?
            }
            None => Vec::new(),
        };
        let text = engine::quote(&row, &discussion, &reference);
        if text.len() > vsf_application::srt_limits::MAX_BYTES {
            return Err("Change exceeds clipboard limit".into());
        }
        // Never hold the document lock while writing to the platform clipboard.
        {
            let store = self.0.lock().map_err(|_| "Document unavailable")?;
            store.check_review_key(key)?;
            if let Some(epoch) = reference_epoch {
                store.review_reference(epoch)?;
            }
        }
        clipboard.write(text).map_err(|e| e.to_string())
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn copy_review_change(
    documents: tauri::State<'_, Documents>,
    clipboard: tauri::State<'_, Arc<ClipboardOwner>>,
    key: ReviewKey,
    index: u32,
    include_discussion: bool,
    reference_epoch: Option<SafeU64>,
) -> Result<()> {
    let documents = documents.inner().clone();
    let clipboard = clipboard.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        documents.copy_review_to(
            clipboard.as_ref(),
            key,
            index,
            include_discussion,
            reference_epoch,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
