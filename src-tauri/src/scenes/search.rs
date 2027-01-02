//! One local search at a time, independent of the Quick/Full scan and markers.
use super::{Cancellation, Duration, Mutex, Result, Scenes, Tools, Worker};
use crate::{
    ipc_number::{SafeU64, finite::FiniteF64},
    media::Media,
    project::{MediaIdentity, identify},
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::Manager;
use tokio::sync::oneshot;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchRequest {
    session: SafeU64,
    sequence: SafeU64,
    start_us: SafeU64,
    end_us: SafeU64,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
struct Suggestion {
    at_us: SafeU64,
    strength: FiniteF64,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    request: SearchRequest,
    identity: MediaIdentity,
    video_stream: u32,
    candidates: Vec<Suggestion>,
}

fn verify_file(path: &Path, identity: &MediaIdentity) -> Result<()> {
    if identify(path)? != *identity {
        return Err("Media changed during scene search. Reopen the video.".into());
    }
    Ok(())
}

fn analyze(
    path: &Path,
    identity: MediaIdentity,
    video_stream: u32,
    request: SearchRequest,
    token: &Cancellation,
) -> Result<SearchResult> {
    verify_file(path, &identity)?;
    let hits = Tools::discover()
        .and_then(|tools| {
            media_analysis::scenes::selection::candidates(
                &tools,
                path,
                video_stream,
                request.start_us.get()..request.end_us.get(),
                token,
                Duration::from_secs(15),
            )
        })
        .map_err(|error| error.to_string())?;
    let candidates = hits
        .into_iter()
        .map(|hit| {
            Ok(Suggestion {
                at_us: hit.at_us.try_into()?,
                strength: hit.strength.try_into()?,
            })
        })
        .collect::<Result<_>>()?;
    Ok(SearchResult {
        request,
        identity,
        video_stream,
        candidates,
    })
}

// A Stop can overtake its Start on the blocking pool. Remember the highest
// sequence even after completion or cancellation. Sessions increase on Open.
#[derive(Default)]
struct Latest {
    key: (u64, u64),
    token: Cancellation,
}

pub(super) struct Search {
    latest: Mutex<Latest>,
    worker: Mutex<Worker>,
}

impl Default for Search {
    fn default() -> Self {
        Self {
            latest: Mutex::default(),
            worker: Mutex::new(Worker::new("scene-search")),
        }
    }
}

pub(super) struct Ticket {
    token: Cancellation,
    reply: oneshot::Receiver<Result<SearchResult>>,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        self.token.cancel();
    }
}

const UNAVAILABLE: &str = "Scene search unavailable";

impl Search {
    pub(super) fn start(
        &self,
        path: PathBuf,
        identity: MediaIdentity,
        stream: u32,
        request: SearchRequest,
    ) -> Result<Option<Ticket>> {
        self.submit(request, move |token| {
            analyze(&path, identity, stream, request, token)
        })
    }

    fn submit(
        &self,
        request: SearchRequest,
        run: impl FnOnce(&Cancellation) -> Result<SearchResult> + Send + 'static,
    ) -> Result<Option<Ticket>> {
        let key = (request.session.get(), request.sequence.get());
        if key.1 == 0 {
            return Err("Scene search sequence starts at one".into());
        }
        let mut latest = self.latest.lock().map_err(|_| UNAVAILABLE)?;
        if key <= latest.key {
            return Ok(None);
        }
        latest.token.cancel();
        let token = Cancellation::default();
        *latest = Latest {
            key,
            token: token.clone(),
        };
        let (send, reply) = oneshot::channel();
        self.worker
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .replace(token.clone(), move || {
                let _ = send.send(run(&token));
            })?;
        Ok(Some(Ticket {
            token: latest.token.clone(),
            reply,
        }))
    }

    fn cancel_through(&self, key: (u64, u64)) -> Result<()> {
        let mut latest = self.latest.lock().map_err(|_| UNAVAILABLE)?;
        if key >= latest.key {
            latest.token.cancel();
            latest.key = key;
        }
        Ok(())
    }

    pub(super) fn cancel(&self) {
        if let Ok(latest) = self.latest.lock() {
            latest.token.cancel();
        }
    }

    pub(super) fn drain(&self) -> Result<()> {
        self.cancel();
        self.worker
            .lock()
            .map_err(|_| UNAVAILABLE)?
            .cancel_and_wait()
    }

    pub(super) fn shutdown(&self) {
        self.cancel();
        if let Ok(mut worker) = self.worker.lock() {
            worker.shutdown();
        }
    }
}

impl Ticket {
    // The blocking pool and playback status round trip may delay delivery.
    // Check the file after both waits, outside the media selection lock.
    fn verify_delivery(&self, result: &SearchResult, path: &Path, stream: u32) -> Result<bool> {
        if self.token.is_cancelled() || stream != result.video_stream {
            return Ok(false);
        }
        verify_file(path, &result.identity)?;
        Ok(true)
    }

    pub(super) async fn receive(&mut self) -> Result<Option<SearchResult>> {
        let reply = (&mut self.reply).await;
        // A replaced pending task drops its sender without running.
        if self.token.is_cancelled() {
            return Ok(None);
        }
        reply.map_err(|_| "Scene search worker stopped")?.map(Some)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn scenes_search(
    app: tauri::AppHandle,
    request: SearchRequest,
) -> Result<Option<SearchResult>> {
    let session = request.session.get();
    let owner = app.clone();
    let pending = tauri::async_runtime::spawn_blocking(move || {
        let media = owner.state::<Media>();
        let (path, identity) = media.scene_source(session)?;
        let stream = media.selected_video_stream(session)?;
        media.with_current(session, |_| {
            owner.state::<crate::resync::Resync>().admit_scene(|| {
                owner
                    .state::<Scenes>()
                    .search
                    .start(path, identity, stream, request)
            })
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    let Some(mut pending) = pending else {
        return Ok(None);
    };
    let Some(result) = pending.receive().await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let media = app.state::<Media>();
        let stream = media.selected_video_stream(session)?;
        let (path, _) = media.scene_source(session)?;
        if !pending.verify_delivery(&result, &path, stream)? {
            return Ok(None);
        }
        media.with_current(session, |_| {
            if pending.token.is_cancelled() {
                return Ok(None);
            }
            Ok(Some(result))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
#[specta::specta]
pub async fn scenes_search_cancel(
    app: tauri::AppHandle,
    session: SafeU64,
    sequence: SafeU64,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Media>().with_current(session.get(), |_| {
            app.state::<Scenes>()
                .search
                .cancel_through((session.get(), sequence.get()))
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
fn example(sequence: u64) -> SearchResult {
    SearchResult {
        request: SearchRequest {
            session: 7.try_into().unwrap(),
            sequence: sequence.try_into().unwrap(),
            start_us: 1_000_000.try_into().unwrap(),
            end_us: 1_500_001.try_into().unwrap(),
        },
        identity: serde_json::from_value(serde_json::json!({
            "size": 20, "modified": "fixture", "sampleHash": "fixture"
        }))
        .unwrap(),
        video_stream: 2,
        candidates: vec![Suggestion {
            at_us: 1_000_000.try_into().unwrap(),
            strength: 10.25.try_into().unwrap(),
        }],
    }
}

#[cfg(test)]
pub(crate) fn ipc_sample() -> serde_json::Value {
    serde_json::to_value(example(1)).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const WAIT: Duration = Duration::from_secs(5);

    #[tokio::test]
    async fn latest_only_even_if_the_running_search_returns_success() {
        let scenes = Scenes::default();
        let search = &scenes.search;
        let (ready, started) = mpsc::channel();
        let (go, wait) = mpsc::channel();
        let mut running = search
            .submit(example(1).request, move |_| {
                ready.send(()).unwrap();
                wait.recv_timeout(WAIT).unwrap();
                Ok(example(1))
            })
            .unwrap()
            .unwrap();
        started.recv_timeout(WAIT).unwrap();
        let mut pending = search
            .submit(example(2).request, |_| {
                panic!("replaced pending search ran")
            })
            .unwrap()
            .unwrap();
        let mut winner = search
            .submit(example(3).request, |_| Ok(example(3)))
            .unwrap()
            .unwrap();
        search.cancel_through((7, 2)).unwrap();
        assert!(running.token.is_cancelled());
        assert!(pending.token.is_cancelled());
        assert!(
            search
                .submit(example(1).request, |_| unreachable!())
                .unwrap()
                .is_none()
        );
        go.send(()).unwrap();
        assert!(running.receive().await.unwrap().is_none());
        assert!(pending.receive().await.unwrap().is_none());
        assert_eq!(
            winner
                .receive()
                .await
                .unwrap()
                .unwrap()
                .request
                .sequence
                .get(),
            3
        );
        scenes.shutdown();
    }

    #[tokio::test]
    async fn stop_before_start_and_replacement_after_completion_retire_results() {
        let scenes = Scenes::default();
        let search = &scenes.search;
        assert!(
            search
                .submit(example(0).request, |_| unreachable!())
                .is_err()
        );
        search.cancel_through((7, 1)).unwrap();
        assert!(
            search
                .submit(example(1).request, |_| unreachable!())
                .unwrap()
                .is_none()
        );
        let mut first = search
            .submit(example(2).request, |_| Ok(example(2)))
            .unwrap()
            .unwrap();
        let result = first.receive().await.unwrap().unwrap();
        assert_eq!(result.video_stream, 2);
        // Delivery may still be waiting for the playback worker's final status.
        scenes.cancel();
        assert!(first.token.is_cancelled());
        let mut next = example(1);
        next.request.session = 8.try_into().unwrap();
        let mut ticket = search
            .submit(next.request, move |_| Ok(next))
            .unwrap()
            .unwrap();
        search.cancel_through((7, 20)).unwrap();
        assert_eq!(
            ticket
                .receive()
                .await
                .unwrap()
                .unwrap()
                .request
                .session
                .get(),
            8
        );
        scenes.shutdown();
        assert!(ticket.token.is_cancelled());
    }

    #[test]
    fn dropping_the_waiter_resync_and_shutdown_stop_the_worker() {
        for stop in ["drop", "resync", "shutdown"] {
            let scenes = Scenes::default();
            let (ready, started) = mpsc::channel();
            let (done, ended) = mpsc::channel();
            let ticket = scenes
                .search
                .submit(example(1).request, move |token| {
                    let start = std::time::Instant::now();
                    ready.send(()).unwrap();
                    while !token.is_cancelled() && start.elapsed() < WAIT {
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    done.send(token.is_cancelled()).unwrap();
                    Ok(example(1))
                })
                .unwrap()
                .unwrap();
            started.recv_timeout(WAIT).unwrap();
            match stop {
                "drop" => drop(ticket),
                "resync" => scenes.pause_for_resync().unwrap(),
                _ => scenes.shutdown(),
            }
            if stop == "drop" {
                assert!(ended.recv_timeout(WAIT).unwrap());
            } else {
                assert!(ended.try_recv().unwrap(), "must drain before returning");
            }
            scenes.shutdown();
            assert!(
                scenes
                    .search
                    .submit(example(2).request, |_| unreachable!())
                    .is_err()
            );
        }
    }

    #[tokio::test]
    async fn recheck_file_and_track_after_waiting_for_delivery() {
        let temp = tempfile::NamedTempFile::new().unwrap();
        let mut sample = example(1);
        sample.identity = identify(temp.path()).unwrap();
        let scenes = Scenes::default();
        let mut pending = scenes
            .search
            .submit(sample.request, move |_| Ok(sample))
            .unwrap()
            .unwrap();
        let result = pending.receive().await.unwrap().unwrap();
        assert!(pending.verify_delivery(&result, temp.path(), 2).unwrap());
        assert!(!pending.verify_delivery(&result, temp.path(), 1).unwrap());
        std::fs::write(temp.path(), b"changed while awaiting playback status").unwrap();
        assert!(
            pending
                .verify_delivery(&result, temp.path(), 2)
                .unwrap_err()
                .contains("Reopen")
        );
        scenes.search.cancel_through((7, 1)).unwrap();
        assert!(!pending.verify_delivery(&result, temp.path(), 2).unwrap());
        scenes.shutdown();
    }

    #[test]
    fn refuses_changed_file_before_launch_and_rejects_ipc_path_or_lossy_time() {
        let temp = tempfile::NamedTempFile::new().unwrap();
        let identity = identify(temp.path()).unwrap();
        std::fs::write(temp.path(), b"changed").unwrap();
        let request = example(1).request;
        assert!(
            analyze(temp.path(), identity, 2, request, &Cancellation::default())
                .unwrap_err()
                .contains("Reopen")
        );
        for (field, invalid) in [
            ("path", serde_json::json!("unrelated")),
            ("startUs", serde_json::json!(-1)),
            ("endUs", serde_json::json!(9007199254740992_u64)),
            ("sequence", serde_json::json!(1.25)),
        ] {
            let mut input = serde_json::to_value(request).unwrap();
            input[field] = invalid;
            assert!(serde_json::from_value::<SearchRequest>(input).is_err());
        }
    }
}
