//! Release bytes never cross IPC. Keep one current plan, invalidated on a
//! new review, explicit cancellation or any change to the document key.
use super::*;
use crate::ipc_number::SafeU64;
use std::sync::atomic::{AtomicBool, Ordering};
use vsf_application::conversion::variants::{
    self, Plan, ReleaseRequest, ReleaseSummary, ReleaseWrite,
};

const STALE: &str = "stale";
const UNAVAILABLE: &str = "Document worker unavailable";
pub(super) struct Review {
    id: String,
    key: CheckpointKey,
    cancelled: Arc<AtomicBool>,
    plan: Option<Plan>,
}
impl Drop for Review {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release)
    }
}
impl Store {
    pub(super) fn invalidate_release(&mut self) {
        if self
            .release
            .as_ref()
            .is_some_and(|r| r.key != self.checkpoint_key())
        {
            self.release = None;
        }
    }
    fn review_mut(&mut self, id: &str) -> Result<&mut Review> {
        let key = self.checkpoint_key();
        self.release
            .as_mut()
            .filter(|r| r.id == id && r.key == key)
            .ok_or_else(|| STALE.into())
    }
    fn cancel_release(&mut self, id: &str) {
        if self.release.as_ref().is_some_and(|r| r.id == id) {
            self.release = None;
        }
    }
}

impl Documents {
    fn preview_release(
        &self,
        generation: u64,
        revision: u64,
        id: String,
        request: ReleaseRequest,
    ) -> Result<ReleaseSummary> {
        if id.is_empty() || id.len() > 100 {
            return Err(STALE.into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        let (doc, source, paths) = {
            let mut store = self.0.lock().map_err(|_| UNAVAILABLE)?;
            store
                .check_version(generation, revision)
                .map_err(|_| STALE)?;
            let loaded = store.loaded.as_ref().ok_or(STALE)?;
            let protected = loaded
                .path
                .as_deref()
                .into_iter()
                .chain(loaded.translation.protected_paths())
                .chain(loaded.review.reference.protected_paths())
                .chain(
                    loaded
                        .extracted_from
                        .as_ref()
                        .map(|o| o.media_path.as_path()),
                )
                .map(Path::to_owned)
                .collect::<Vec<_>>();
            let input = (
                loaded.editor.document().clone(),
                loaded.source().clone(),
                protected,
            );
            store.release = Some(Review {
                id: id.clone(),
                key: store.checkpoint_key(),
                cancelled: cancelled.clone(),
                plan: None,
            });
            input
        };
        let plan = variants::prepare(&doc, &source, &request, &paths, || {
            if cancelled.load(Ordering::Acquire) {
                Err(STALE.into())
            } else {
                Ok(())
            }
        })?;
        let mut store = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let review = store.review_mut(&id)?;
        if !Arc::ptr_eq(&cancelled, &review.cancelled) {
            return Err(STALE.into());
        }
        let summary = plan.summary.clone();
        if !summary.blocked {
            review.plan = Some(plan)
        }
        Ok(summary)
    }

    fn publish_release(&self, id: &str) -> Result<Vec<ReleaseWrite>> {
        let (plan, cancelled) = {
            let mut store = self.0.lock().map_err(|_| UNAVAILABLE)?;
            let review = store.review_mut(id)?;
            (review.plan.take().ok_or(STALE)?, review.cancelled.clone())
        };
        let staged = plan.stage(|| {
            if cancelled.load(Ordering::Acquire) {
                Err(STALE.into())
            } else {
                Ok(())
            }
        })?;
        // Only the last identity checks and renames run under the accepted-state lock.
        let mut store = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let review = store.review_mut(id)?;
        if !Arc::ptr_eq(&cancelled, &review.cancelled) {
            return Err(STALE.into());
        }
        store.release = None;
        Ok(staged.publish())
    }
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn release_prepare(
    documents: tauri::State<'_, Documents>,
    generation: SafeU64,
    revision: SafeU64,
    id: String,
    request: ReleaseRequest,
) -> Result<ReleaseSummary> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        docs.preview_release(generation.get(), revision.get(), id, request)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn release_publish(
    documents: tauri::State<'_, Documents>,
    id: String,
) -> Result<Vec<ReleaseWrite>> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || docs.publish_release(&id))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn release_cancel(
    documents: tauri::State<'_, Documents>,
    id: String,
) -> Result<()> {
    let docs = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        docs.0.lock().map_err(|_| UNAVAILABLE)?.cancel_release(&id);
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_current_review_can_publish_once() {
        let dir = tempfile::tempdir().unwrap();
        let docs = Documents::default();
        let file = dir.path().join("source.ass");
        let text = include_str!("../../../tests/fixtures/subtitles/station.ass");
        fs::write(&file, text).unwrap();
        let start = docs
            .apply(
                Action::Open {
                    path: file.display().to_string(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        let preview = |id: &str| {
            docs.preview_release(start.generation,start.revision,id.into(),serde_json::from_value(serde_json::json!({
            "episode":"E03","sampleId":"1","folder":dir.path(),"lossOffset":0,
            "recipe":{"files":[{"pattern":"{episode}.srt","enabled":true,"codec":"utf-8","srt":"basic"}],"scope":"all","precision":"exact"}
        })).unwrap()).unwrap()
        };
        assert!(!preview("one").blocked);
        docs.0.lock().unwrap().cancel_release("one");
        assert!(docs.publish_release("one").is_err());
        preview("two");
        preview("three");
        assert!(docs.publish_release("two").is_err());
        assert!(docs.publish_release("three").unwrap()[0].error.is_none());
        assert!(docs.publish_release("three").is_err());
        let path = dir.path().join("E03.srt");
        assert!(
            fs::read_to_string(&path)
                .unwrap()
                .contains("<b>West Gate</b>")
        );
        fs::rename(&path, dir.path().join("proof.srt")).unwrap();
        preview("four");
        let cue = &start.cues[0];
        docs.apply(
            Action::EditStyled {
                cue_id: cue.id,
                start_ms: cue.start_ms,
                end_ms: cue.end_ms,
                text: "Changed".into(),
                style: "Title".into(),
            },
            start.generation,
            start.revision,
        )
        .unwrap();
        assert!(docs.publish_release("four").is_err());
        assert!(!path.exists());
        assert_eq!(fs::read_to_string(file).unwrap(), text);
    }
}
