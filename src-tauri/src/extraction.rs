//! One bounded analysis worker; immutable results await explicit guarded adoption.
use crate::{
    analysis_worker::Worker,
    document::{Documents, Snapshot, extraction::ExtractionCapture},
};
use media_analysis::{
    Cancellation, Tools,
    subtitle_tracks::{self, Listing, Track, TrackRestriction},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use vsf_application::subtitle_extraction::{self, Prepared, Provenance};
type Result<T> = std::result::Result<T, ExtractionFailure>;

/// The worker and synchronous commands share a failure contract. Preserve
/// tool and filesystem details without classifying their English wording.
#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(tag = "kind", content = "detail", rename_all = "camelCase")]
pub enum ExtractionFailure {
    SourceChanged(String),
    ToolsUnavailable(String),
    ReadFailed(String),
    ExtractFailed(String),
    DocumentFailed(String),
    Unavailable(String),
}

impl From<&str> for ExtractionFailure {
    fn from(detail: &str) -> Self {
        Self::Unavailable(detail.to_owned())
    }
}

#[derive(Deserialize, specta::Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ExtractionAction {
    List {
        path: String,
    },
    Start {
        listing_id: u32,
        index: u32,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        generation: u64,
        #[serde(with = "crate::ipc_number")]
        #[specta(type = crate::ipc_number::SafeU64)]
        revision: u64,
        discard: bool,
    },
    View {
        id: u32,
    },
    Cancel {
        id: u32,
    },
    Accept {
        id: u32,
    },
}
#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExtractionReply {
    id: u32,
    status: String,
    listing: Option<Listing>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    track_restrictions: BTreeMap<u32, TrackRestriction>,
    error: Option<ExtractionFailure>,
    snapshot: Option<Snapshot>,
    provenance: Option<Provenance>,
    cue_count: u32,
    font_count: u32,
    repaired_cues: Vec<u32>,
}
fn source_changed() -> ExtractionFailure {
    ExtractionFailure::SourceChanged("Media or subtitle stream changed".into())
}
#[derive(Clone, PartialEq)]
struct MediaVersion {
    requested: PathBuf,
    canonical: PathBuf,
    identity: crate::project::MediaIdentity,
    #[cfg(unix)]
    file: Arc<same_file::Handle>,
    #[cfg(windows)]
    volume: u64,
    #[cfg(windows)]
    file_index: u64,
    #[cfg(windows)]
    created: Option<u64>,
    #[cfg(unix)]
    changed: (i64, i64),
}
impl MediaVersion {
    fn capture(requested: PathBuf) -> std::result::Result<Self, String> {
        let canonical = requested.canonicalize().map_err(|e| e.to_string())?;
        #[cfg(windows)]
        let info = std::fs::File::open(&canonical)
            .and_then(winapi_util::file::information)
            .map_err(|e| e.to_string())?;
        #[cfg(unix)]
        let file = same_file::Handle::from_path(&canonical).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        let changed = {
            use std::os::unix::fs::MetadataExt;
            let metadata = file.as_file().metadata().map_err(|e| e.to_string())?;
            (metadata.ctime(), metadata.ctime_nsec())
        };
        let identity = crate::project::identify(&canonical)?;
        Ok(Self {
            requested,
            canonical,
            identity,
            #[cfg(windows)]
            volume: info.volume_serial_number(),
            #[cfg(windows)]
            file_index: info.file_index(),
            #[cfg(windows)]
            created: info.creation_time(),
            #[cfg(unix)]
            file: Arc::new(file),
            #[cfg(unix)]
            changed,
        })
    }
    fn verify(&self) -> Result<()> {
        if Self::capture(self.requested.clone()).as_ref().ok() == Some(self) {
            Ok(())
        } else {
            Err(source_changed())
        }
    }
}
fn verify_stream(listed: &Track, extracted: &Track) -> Result<()> {
    if listed == extracted {
        Ok(())
    } else {
        Err(source_changed())
    }
}
enum Request {
    List(PathBuf),
    Extract {
        listing_id: u32,
        index: u32,
        capture: ExtractionCapture,
    },
}
struct Job {
    version: Option<MediaVersion>,
    id: u32,
    cancel: Cancellation,
    capture: Option<ExtractionCapture>,
    listing: Option<Listing>,
    result: Option<Prepared>,
    status: String,
    error: Option<ExtractionFailure>,
}
impl Job {
    fn reply(&self) -> ExtractionReply {
        ExtractionReply {
            id: self.id,
            status: self.status.clone(),
            listing: self.listing.clone(),
            track_restrictions: self
                .listing
                .iter()
                .flat_map(|listing| &listing.tracks)
                .filter(|track| track.unavailable.is_some())
                .filter_map(|track| {
                    TrackRestriction::for_codec(&track.codec).map(|reason| (track.index, reason))
                })
                .collect(),
            error: self.error.clone(),
            snapshot: None,
            provenance: self.result.as_ref().map(|p| p.provenance.clone()),
            cue_count: self
                .result
                .as_ref()
                .map_or(0, |p| p.parsed.document.cues().len() as u32),
            font_count: self.result.as_ref().map_or(0, |p| p.font_count),
            repaired_cues: self
                .result
                .as_ref()
                .map_or_else(Vec::new, |p| p.repaired_cues.clone()),
        }
    }
}
#[derive(Clone)]
pub struct Extraction {
    worker: Arc<Mutex<Worker>>,
    state: Arc<Mutex<Option<Job>>>,
}
impl Default for Extraction {
    fn default() -> Self {
        Self {
            worker: Arc::new(Mutex::new(Worker::new("subtitle-extraction"))),
            state: Arc::default(),
        }
    }
}
impl Extraction {
    pub fn shutdown(&self) {
        if let Ok(mut worker) = self.worker.lock() {
            worker.shutdown();
        }
    }
    fn apply(&self, documents: &Documents, action: ExtractionAction) -> Result<ExtractionReply> {
        match action {
            ExtractionAction::List { path } => self.start(Request::List(path.into())),
            ExtractionAction::Start {
                listing_id,
                index,
                generation,
                revision,
                discard,
            } => {
                let capture = documents
                    .capture_extraction(generation, revision, discard)
                    .map_err(ExtractionFailure::DocumentFailed)?;
                self.start(Request::Extract {
                    listing_id,
                    index,
                    capture,
                })
            }
            ExtractionAction::View { id }
            | ExtractionAction::Cancel { id }
            | ExtractionAction::Accept { id } => {
                let mut state = self
                    .state
                    .lock()
                    .map_err(|_| "Extraction state unavailable")?;
                let job = state
                    .as_mut()
                    .filter(|j| j.id == id)
                    .ok_or("Extraction job expired")?;
                if matches!(action, ExtractionAction::Cancel { .. }) {
                    job.cancel.cancel();
                    job.result = None;
                    job.status = "cancelled".into();
                }
                let mut reply = job.reply();
                if matches!(action, ExtractionAction::Accept { .. }) {
                    if job.cancel.is_cancelled() {
                        return Err("Extraction cancelled".into());
                    }
                    job.version.as_ref().ok_or_else(source_changed)?.verify()?;
                    let prepared = job.result.take().ok_or("Extraction is not ready")?;
                    reply.snapshot = Some(
                        documents
                            .accept_extraction(
                                job.capture.as_ref().ok_or("Missing extraction context")?,
                                prepared,
                            )
                            .map_err(ExtractionFailure::DocumentFailed)?,
                    );
                    job.status = "accepted".into();
                    reply.status = job.status.clone();
                }
                Ok(reply)
            }
        }
    }
    fn start(&self, request: Request) -> Result<ExtractionReply> {
        let mut worker = self
            .worker
            .lock()
            .map_err(|_| "Extraction worker unavailable")?;
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Extraction state unavailable")?;
        let id = match state.as_ref() {
            Some(job) => job
                .id
                .checked_add(1)
                .ok_or("Extraction job IDs exhausted; restart the app")?,
            None => 1,
        };
        let (path, selected, capture) = match request {
            Request::List(path) => (path, None, None),
            Request::Extract {
                listing_id,
                index,
                capture,
            } => {
                let listed = state
                    .as_ref()
                    .filter(|job| job.id == listing_id && job.status == "ready")
                    .ok_or_else(source_changed)?;
                let version = listed.version.as_ref().ok_or_else(source_changed)?.clone();
                let track = listed
                    .listing
                    .as_ref()
                    .and_then(|list| {
                        list.tracks
                            .iter()
                            .find(|t| t.index == index && t.unavailable.is_none())
                    })
                    .ok_or_else(source_changed)?
                    .clone();
                (
                    version.requested.clone(),
                    Some((version, track)),
                    Some(capture),
                )
            }
        };
        if let Some(job) = state.as_mut() {
            job.cancel.cancel();
        }
        let cancel = Cancellation::default();

        let job = Job {
            id,
            cancel: cancel.clone(),
            capture,
            version: None,
            listing: None,
            result: None,
            status: "running".into(),
            error: None,
        };
        let reply = job.reply();
        let shared = self.state.clone();
        worker
            .replace(cancel.clone(), move || {
                let result = (|| -> Result<(MediaVersion, Option<Listing>, Option<Prepared>)> {
                    let tools = Tools::discover()
                        .map_err(|e| ExtractionFailure::ToolsUnavailable(e.to_string()))?;
                    if let Some((version, track)) = selected {
                        version.verify()?;
                        let extracted = subtitle_tracks::extract(
                            &tools,
                            &version.canonical,
                            track.index,
                            &cancel,
                            Duration::from_secs(1800),
                        )
                        .map_err(|e| ExtractionFailure::ExtractFailed(e.to_string()))?;
                        verify_stream(&track, &extracted.track)?;
                        version.verify()?;
                        let prepared = subtitle_extraction::prepare(&version.canonical, extracted)
                            .map_err(ExtractionFailure::ExtractFailed)?;
                        Ok((version, None, Some(prepared)))
                    } else {
                        let version =
                            MediaVersion::capture(path).map_err(ExtractionFailure::ReadFailed)?;
                        let listing = subtitle_tracks::list(
                            &tools,
                            &version.canonical,
                            &cancel,
                            Duration::from_secs(30),
                        )
                        .map_err(|e| ExtractionFailure::ReadFailed(e.to_string()))?;
                        version.verify()?;
                        Ok((version, Some(listing), None))
                    }
                })();
                if let Ok(mut state) = shared.lock()
                    && let Some(job) = state
                        .as_mut()
                        .filter(|job| job.id == id && !cancel.is_cancelled())
                {
                    match result {
                        Ok((version, listing, result)) => {
                            job.version = Some(version);
                            job.listing = listing;
                            job.result = result;
                            job.status = "ready".into();
                        }
                        Err(error) => {
                            job.error = Some(error);
                            job.status = "failed".into();
                        }
                    }
                }
            })
            .map_err(ExtractionFailure::Unavailable)?;
        *state = Some(job);
        Ok(reply)
    }
}
#[tauri::command]
#[specta::specta]
pub async fn extraction_action(
    extraction: tauri::State<'_, Extraction>,
    documents: tauri::State<'_, Documents>,
    action: ExtractionAction,
) -> Result<ExtractionReply> {
    // All service entry points execute off the UI thread. Worker waits and joins
    // never occur while holding the document lock.
    let extraction = extraction.inner().clone();
    let documents = documents.inner().clone();
    tauri::async_runtime::spawn_blocking(move || extraction.apply(&documents, action))
        .await
        .map_err(|e| ExtractionFailure::Unavailable(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expired_job_does_not_change_the_document() {
        let docs = Documents::default();
        let service = Extraction::default();
        let result = service.apply(&docs, ExtractionAction::Accept { id: 1 });
        assert!(matches!(result, Err(ExtractionFailure::Unavailable(_))));
        assert!(docs.capture_extraction(0, 0, false).is_ok());
        service.shutdown();
    }

    #[test]
    fn restrictions_use_stream_indices_and_preserve_original_details() {
        let track = |index, codec: &str, reason: Option<&str>| Track {
            index,
            codec: codec.into(),
            language: None,
            title: None,
            default: false,
            forced: false,
            hearing_impaired: false,
            unavailable: reason.map(str::to_owned),
        };
        let listing = Listing {
            tracks: vec![
                track(2, "webvtt", None),
                track(5, "dvd_subtitle", Some("Picture-based: needs OCR")),
                track(7, "dvb_teletext", Some("Teletext isn't supported")),
                track(9, "custom", Some("Unsupported subtitle codec: custom")),
            ],
            fonts: vec![],
            font_count: 0,
        };
        let mut job = Job {
            version: None,
            id: 1,
            cancel: Cancellation::default(),
            capture: None,
            listing: Some(listing),
            result: None,
            status: "ready".into(),
            error: None,
        };
        let reply = serde_json::to_value(job.reply()).unwrap();
        assert_eq!(
            reply["trackRestrictions"],
            serde_json::json!({"5":"picture","7":"teletext","9":"unsupportedCodec"})
        );
        assert_eq!(
            reply["listing"]["tracks"][3]["unavailable"],
            "Unsupported subtitle codec: custom"
        );
        job.listing = None;
        assert!(
            serde_json::to_value(job.reply())
                .unwrap()
                .get("trackRestrictions")
                .is_none()
        );
    }
    #[test]
    #[ignore = "requires FFmpeg and ffprobe"]
    fn chooser_refuses_real_remux_before_extraction_and_before_acceptance() {
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("video.mkv");
        let input = dir.path().join("cue.srt");
        let remux = |lang, text| {
            std::fs::write(
                &input,
                format!("1\n00:00:01,000 --> 00:00:02,000\n{text}\n"),
            )
            .unwrap();
            assert!(
                std::process::Command::new("ffmpeg")
                    .args(["-y", "-v", "error", "-i"])
                    .arg(&input)
                    .args([
                        "-c:s",
                        "copy",
                        "-metadata:s:s:0",
                        &format!("language={lang}")
                    ])
                    .arg(&video)
                    .status()
                    .unwrap()
                    .success()
            );
        };
        let service = Extraction::default();
        let docs = Documents::default();
        let wait = |action| {
            let mut r = service.apply(&docs, action).unwrap();
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while r.status == "running" {
                assert!(std::time::Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(5));
                r = service
                    .apply(&docs, ExtractionAction::View { id: r.id })
                    .unwrap();
            }
            r
        };
        let list = || {
            wait(ExtractionAction::List {
                path: video.to_string_lossy().into(),
            })
        };
        let start = |listing_id| {
            wait(ExtractionAction::Start {
                listing_id,
                index: 0,
                generation: 0,
                revision: 0,
                discard: true,
            })
        };
        remux("fra", "Bonjour");
        let french = list();
        assert_eq!(
            french.listing.unwrap().tracks[0].language.as_deref(),
            Some("fra")
        );
        remux("eng", "Hello");
        let failed = start(french.id);
        assert_eq!(failed.status, "failed");
        assert!(matches!(
            failed.error,
            Some(ExtractionFailure::SourceChanged(_))
        ));
        let english = list();
        assert_eq!(
            english.listing.unwrap().tracks[0].language.as_deref(),
            Some("eng")
        );
        let prepared = start(english.id);
        assert_eq!(prepared.status, "ready");
        remux("fra", "Salut");
        assert!(matches!(
            service.apply(&docs, ExtractionAction::Accept { id: prepared.id }),
            Err(ExtractionFailure::SourceChanged(_))
        ));
        assert!(docs.capture_extraction(0, 0, false).is_ok());
        service.shutdown();
    }
    #[test]
    fn chooser_detects_replaced_media_and_same_index_language_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("movie.mkv");
        std::fs::write(&path, b"original").unwrap();
        let listed = MediaVersion::capture(path.clone()).unwrap();
        listed.verify().unwrap();
        // Even a byte-identical file at the same path with a restored mtime
        // represents a new chooser input.
        let copy = dir.path().join("next.mkv");
        std::fs::copy(&path, &copy).unwrap();
        let modified = path.metadata().unwrap().modified().unwrap();
        std::fs::File::options()
            .write(true)
            .open(&copy)
            .unwrap()
            .set_modified(modified)
            .unwrap();
        std::fs::rename(&copy, &path).unwrap();
        assert!(listed.verify().is_err());
        let listed = MediaVersion::capture(path.clone()).unwrap();
        let track = Track {
            index: 1,
            codec: "subrip".into(),
            language: Some("fra".into()),
            title: None,
            default: true,
            forced: false,
            hearing_impaired: false,
            unavailable: None,
        };
        assert!(
            verify_stream(
                &track,
                &Track {
                    language: Some("eng".into()),
                    ..track.clone()
                }
            )
            .is_err()
        );
        std::fs::write(&path, b"replaced").unwrap();
        assert!(listed.verify().is_err());
    }
}
