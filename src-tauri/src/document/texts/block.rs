//! A block import shares admission, retirement and shutdown with style reviews.
use super::*;
use crate::ipc_number::SafeU64;
use vsf_application::authoring::block::{self, BlockRequest, BlockSummary};
const STALE: &str = "stale";
const BUSY: &str = "Document state unavailable";
impl Documents {
    fn start_block(
        &self,
        generation: u64,
        revision: u64,
        path: String,
        request: BlockRequest,
    ) -> Result<u64> {
        let mut store = self.0.lock().map_err(|_| BUSY)?;
        let key = store.quality_key()?;
        if !key.loaded || generation != key.generation.get() || revision != key.revision.get() {
            return Err(STALE.into());
        }
        store.texts.ensure_idle()?;
        let loaded = store.loaded.as_ref().ok_or(STALE)?;
        if path.is_empty() || path.len() > 32768 || loaded.path.as_deref() == Some(Path::new(&path))
        {
            return Err("sequenceFile".into());
        }
        let doc = loaded.editor.document().clone();
        let source = loaded.source().clone();
        let profile = store.quality.context().profile;
        store
            .texts
            .launch(key, Request::Block, profile, move |cancel| {
                let start = Instant::now();
                let check = || {
                    if cancel.load(Ordering::Relaxed) || start.elapsed() > Duration::from_secs(15) {
                        Err("sequenceTimeout".into())
                    } else {
                        Ok(())
                    }
                };
                check()?;
                let bytes = vsf_application::subtitle_file::read(Path::new(&path))
                    .map_err(|_| "sequenceFile")?;
                let plan = block::propose(&doc, &source, &bytes, &request, check)?;
                Ok(Prepared::Block(Box::new(plan)))
            })
    }

    fn view_block(&self, id: u64) -> Result<Option<BlockSummary>> {
        let mut store = self.0.lock().map_err(|_| BUSY)?;
        let job = store.block_job(id)?;
        match job.proposal.as_ref() {
            Some(Prepared::Block(plan)) => Ok(Some(plan.summary.clone())),
            None if job.worker.is_some() => Ok(None),
            _ => Err(job.diagnostic().unwrap_or_else(|| STALE.into())),
        }
    }

    fn accept_block(&self, id: u64, keep_coordinates: bool) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| BUSY)?;
        let job = store.block_job(id)?;
        let revision = job.key.revision.get();
        let Some(Prepared::Block(plan)) = job.proposal.take() else {
            return Err(STALE.into());
        };
        plan.accept(&mut store.loaded_mut()?.editor, revision, keep_coordinates)?;
        if let Some(job) = &mut store.texts.job {
            job.accepted = true
        }
        store.invalidate_checks();
        Ok(store.snapshot())
    }
}
impl Store {
    fn block_job(&mut self, id: u64) -> Result<&mut Job> {
        let key = self.quality_key()?;
        self.texts.invalidate(key);
        if self.texts.closed {
            return Err(STALE.into());
        }
        let job = self
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id && matches!(j.operation, Request::Block))
            .ok_or(STALE)?;
        job.refresh();
        if job.stale || job.accepted || job.cancel.load(Ordering::Relaxed) || job.key != key {
            return Err(STALE.into());
        }
        Ok(job)
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn block_start(
    documents: tauri::State<'_, Documents>,
    generation: SafeU64,
    revision: SafeU64,
    path: String,
    request: BlockRequest,
) -> Result<SafeU64> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        docs.start_block(generation.get(), revision.get(), path, request)?
            .try_into()
            .map_err(str::to_owned)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn block_view(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
) -> Result<Option<BlockSummary>> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || docs.view_block(id.get()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn block_cancel(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
) -> Result<()> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = docs.0.lock().map_err(|_| BUSY)?;
        if let Some(job) = store
            .texts
            .job
            .as_mut()
            .filter(|j| j.id == id.get() && matches!(j.operation, Request::Block))
        {
            job.cancel()
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn block_accept(
    documents: tauri::State<'_, Documents>,
    id: SafeU64,
    keep_coordinates: bool,
) -> Result<Snapshot> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || docs.accept_block(id.get(), keep_coordinates))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn captured_source_is_independent_and_can_only_be_accepted_once() {
        let root = tempfile::tempdir().unwrap();
        let destination = root.path().join("destination.ass");
        let source = root.path().join("source.ass");
        const STATION: &str = include_str!("../../../../tests/fixtures/subtitles/station.ass");
        const INCOMING: &str =
            include_str!("../../../../tests/fixtures/subtitles/embedded-font.ass");
        fs::write(&destination, STATION).unwrap();
        fs::write(&source, INCOMING).unwrap();
        let docs = Documents::default();
        let start = docs
            .apply(
                Action::Open {
                    path: destination.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        let review = || {
            let id = docs
                .start_block(
                    start.generation,
                    start.revision,
                    source.to_string_lossy().into_owned(),
                    BlockRequest {
                        first: 1,
                        last: 3,
                        reference_ms: 1000,
                        destination_ms: 17000,
                        layer_offset: 0,
                        reuse_styles: false,
                    },
                )
                .unwrap();
            let deadline = Instant::now() + Duration::from_secs(15);
            while docs.view_block(id).unwrap().is_none() {
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(5));
            }
            id
        };
        let old = review();
        let current = review();
        assert!(docs.accept_block(old, false).is_err());
        fs::write(&source, "later revision").unwrap();
        let accepted = docs.accept_block(current, false).unwrap();
        assert!(docs.accept_block(current, false).is_err());
        assert_eq!(accepted.cues.len(), 8);
        assert!(accepted.dirty && accepted.can_undo);
        let copy = root.path().join("new.ass");
        let saved = docs
            .apply(
                Action::Save {
                    path: Some(copy.to_string_lossy().into_owned()),
                },
                accepted.generation,
                accepted.revision,
            )
            .unwrap();
        let text = fs::read_to_string(&copy).unwrap();
        assert!(text.contains("Keep this comment"));
        assert!(!text.contains("[Fonts]"));
        let restored = docs
            .apply(Action::Undo, saved.generation, saved.revision)
            .unwrap();
        assert_eq!(restored.cues.len(), 6);
        assert_eq!(fs::read_to_string(&destination).unwrap(), STATION);
        assert_eq!(fs::read_to_string(&source).unwrap(), "later revision");
    }
}
