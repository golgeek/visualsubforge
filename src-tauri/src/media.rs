//! Session controller for the opt-in experiment. Native ownership stays on one worker.
use serde::{Deserialize, Serialize};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU64, Ordering},
    mpsc,
};

#[cfg_attr(
    not(all(
        feature = "media-prototype",
        any(target_os = "macos", target_os = "windows", target_os = "linux")
    )),
    allow(dead_code)
)]
#[derive(Debug, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    Occlude {
        occluded: bool,
    },
    Layout {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        x: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        y: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        width: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        height: f64,
        visible: bool,
    },
    Open {
        path: String,
        hardware: bool,
    },
    Close,
    Status,
    Pause {
        paused: bool,
    },
    Seek {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        seconds: f64,
    },
    Teletext {
        preview: Option<TeletextPreview>,
    },
    PreviewPoint {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        seconds: f64,
    },
    StartRun {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        start: f64,
        #[specta(type = Option<crate::ipc_number::finite::FiniteF64>)]
        end: Option<f64>,
        looping: bool,
        audition: Audition,
    },
    RetargetRun {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        start: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        end: f64,
    },
    StopRun,
    Step {
        backwards: bool,
    },
    Track {
        id: u32,
    },
    Loop {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        start: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        end: f64,
    },
    PlaySelection {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        start: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        end: f64,
    },
    SeekToCue {
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        start: f64,
        #[specta(type = crate::ipc_number::finite::FiniteF64)]
        end: f64,
    },
    ClearPlaySelection {
        #[specta(type = Option<crate::ipc_number::finite::FiniteF64>)]
        seek: Option<f64>,
    },
    ClearLoop,
    // Private image protocol only. The caller creates its own temporary file.
    #[serde(skip)]
    #[specta(skip)]
    PlacementFrame {
        path: String,
        clock: u64,
    },
    // Private to the installed Windows smoke. Never accept output paths from IPC.
    #[cfg(all(feature = "media-prototype", target_os = "windows"))]
    #[serde(skip)]
    #[specta(skip)]
    CaptureColor {
        path: String,
    },
    Decode {
        hardware: bool,
    },
}

// Only the presentation subset of the conversion frames crosses back. Never
// accept raw ASS, native URLs or a second set of timestamps from the webview.
#[cfg_attr(not(feature = "media-prototype"), allow(dead_code))]
#[derive(Debug, Deserialize, specta::Type)]
pub struct TeletextPreview {
    pub generation: crate::ipc_number::SafeU64,
    pub revision: crate::ipc_number::SafeU64,
    pub grid: bool,
    pub frames: Vec<TeletextFrame>,
}

#[cfg_attr(not(feature = "media-prototype"), allow(dead_code))]
#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TeletextFrame {
    pub cue_id: String,
    pub rows: Vec<TeletextRow>,
}

#[cfg_attr(not(feature = "media-prototype"), allow(dead_code))]
#[derive(Debug, Deserialize, specta::Type)]
pub struct TeletextRow {
    pub row: u32,
    pub column: u32,
    pub text: String,
    pub color: u8,
    pub characters: u32,
    pub cells: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum OpenFailure {
    PreviousSurvived,
    Cleared,
    Superseded,
}

// OpenFailure describes what happened to playback. This describes why the
// replacement failed, independently of OS and decoder diagnostic text.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum OpenReason {
    Missing,
    Denied,
    Changed,
    TimedOut,
}

impl OpenReason {
    fn from_io(error: &std::io::Error) -> Option<Self> {
        match error.kind() {
            std::io::ErrorKind::NotFound => Some(Self::Missing),
            std::io::ErrorKind::PermissionDenied => Some(Self::Denied),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Audition {
    Whole,
    Start,
    End,
}

#[cfg_attr(not(feature = "media-prototype"), allow(dead_code))]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    #[default]
    Idle,
    Running,
    Paused,
}

// The shared IPC schema includes these codes on all platforms. Only
// Windows currently checks the native renderer for Profile 5 mapping.
#[cfg_attr(
    not(any(test, all(feature = "media-prototype", target_os = "windows"))),
    allow(dead_code)
)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum VideoColorWarning {
    UpdateDriver,
    UseSoftware,
    UseSdr,
}

#[derive(Clone, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub session: u64,
    pub available: bool,
    pub loaded: bool,
    pub paused: bool,
    pub loop_active: bool,
    pub run_state: RunState,
    /// Current libmpv video-output frame, unavailable until a paused seek settles.
    pub displayed_frame_seconds: Option<f64>,
    pub frame_preview_available: bool,
    pub seeking: bool,
    pub queued_audio_clock: bool,
    pub position_seconds: Option<f64>,
    pub duration_seconds: Option<f64>,
    /// Container-declared cadence for approximate editor nudges, not frame PTS.
    #[serde(default)]
    pub nominal_frame_rate: Option<f64>,
    /// Selected motion-video stream index. Audio-only media and cover art have none.
    video_stream: Option<u32>,
    #[serde(skip)]
    #[specta(skip)]
    confirmed_no_video: bool,
    pub audio_track: Option<f64>,
    pub audio_tracks: Vec<AudioTrack>,
    pub av_sync_seconds: Option<f64>,
    #[serde(with = "crate::ipc_number")]
    #[specta(type = crate::ipc_number::SafeU64)]
    pub rendered_frames: u64,
    pub swap_counter_available: bool,
    pub video_output_configured: bool,
    pub surface_above_webview: bool,
    pub hardware_decoder: Option<String>,
    pub video_color_warning: Option<VideoColorWarning>,
    #[cfg(all(feature = "media-prototype", target_os = "windows"))]
    #[serde(skip)]
    #[specta(skip)]
    color_checked: bool,
    pub decoder_drops: Option<f64>,
    pub output_drops: Option<f64>,
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_failure: Option<OpenFailure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub open_reason: Option<OpenReason>,
    pub subtitle_preview_error: Option<String>,
    #[serde(default)]
    pub subtitle_font_diagnostics: Vec<String>,
    #[serde(default)]
    pub preview_fonts_omitted: bool,
    #[serde(default, with = "crate::ipc_number::optional")]
    #[specta(type = Option<crate::ipc_number::SafeU64>)]
    pub preview_document_generation: Option<u64>,
    #[serde(default, with = "crate::ipc_number::optional")]
    #[specta(type = Option<crate::ipc_number::SafeU64>)]
    pub preview_document_revision: Option<u64>,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AudioTrack {
    id: u32,
    // The frontend supplies a localized fallback only for missing metadata.
    title: Option<String>,
    audio_ordinal: u32,
}
#[cfg(all(
    feature = "media-prototype",
    any(target_os = "macos", target_os = "windows", target_os = "linux")
))]
fn inspect_tracks(player: &mut media_player::Player) -> (Vec<AudioTrack>, bool) {
    let count = player.number(c"track-list/count").unwrap_or(0.0);
    // A missing ff-index alone does not prove audio-only input. Only certify
    // absence when the complete bounded inventory contains known non-video types.
    let mut no_video = (1.0..=256.0).contains(&count) && count.fract() == 0.0;
    let mut tracks = Vec::new();
    for index in 0..count.min(256.0) as usize {
        let property = |key: &str| std::ffi::CString::new(format!("track-list/{index}/{key}")).ok();
        let text = |player: &mut media_player::Player, key: &str| {
            property(key).and_then(|name| player.text(&name))
        };
        let number = |player: &mut media_player::Player, key: &str| {
            property(key).and_then(|name| player.number(&name))
        };
        let kind = text(player, "type");
        no_video &= matches!(kind.as_deref(), Some("audio" | "sub"));
        if kind.as_deref() != Some("audio") {
            continue;
        }
        if let (Some(id), Some(stream)) = (number(player, "id"), number(player, "ff-index")) {
            let label = text(player, "title")
                .filter(|title| !title.trim().is_empty())
                .or_else(|| text(player, "lang").filter(|lang| !lang.trim().is_empty()));
            tracks.push((stream as u32, id as u32, label));
        }
    }
    tracks.sort_by_key(|t| t.0);
    let audio = tracks
        .into_iter()
        .enumerate()
        .map(|(ordinal, (_, id, title))| AudioTrack {
            id,
            title,
            audio_ordinal: ordinal as u32,
        })
        .collect();
    (audio, no_video)
}

#[cfg(all(feature = "media-prototype", target_os = "windows"))]
impl Status {
    // Wait for this session's selected track and configured VO. Open and
    // Close replace the status, so steady playback never polls color metadata.
    fn inspect_color(&mut self, player: &mut media_player::Player, action: &Action) {
        if matches!(action, Action::Decode { .. }) {
            self.color_checked = false;
            return;
        }
        if self.color_checked
            || self.video_stream.is_none()
            || !self.video_output_configured
            || self.seeking
        {
            return;
        }
        self.color_checked = true;
        let profile = player.number(c"current-tracks/video/dolby-vision-profile");
        let smoke = std::env::var_os("VSF_MEDIA_SMOKE").is_some();
        if profile != Some(5.0) && !smoke {
            return;
        }
        let renderer = player.text(c"current-vo");
        let matrix = player.text(c"video-out-params/colormatrix");
        let decoder = self.hardware_decoder.as_deref();
        self.video_color_warning =
            windows_color_warning(profile, renderer.as_deref(), matrix.as_deref(), decoder);
        if smoke {
            eprintln!(
                "VSF Windows video: vo={} context={} profile={} matrix={} hwdec={}",
                renderer.as_deref().unwrap_or("-"),
                player
                    .text(c"current-gpu-context")
                    .as_deref()
                    .unwrap_or("-"),
                profile.map_or_else(|| "-".into(), |p| p.to_string()),
                matrix.as_deref().unwrap_or("-"),
                decoder.unwrap_or("-"),
            );
        }
    }
}

// Profile 5 has no backward-compatible base layer. A decoded HEVC picture
// alone is unsafe to interpret as conventional YCbCr. Keep timing available.
#[cfg(any(test, all(feature = "media-prototype", target_os = "windows")))]
fn windows_color_warning(
    profile: Option<f64>,
    renderer: Option<&str>,
    matrix: Option<&str>,
    decoder: Option<&str>,
) -> Option<VideoColorWarning> {
    if profile != Some(5.0) {
        return None;
    }
    if renderer != Some("gpu-next") {
        return Some(VideoColorWarning::UpdateDriver);
    }
    if matrix == Some("dolbyvision") {
        return None;
    }
    if matches!(decoder, Some(name) if name != "no") {
        Some(VideoColorWarning::UseSoftware)
    } else {
        Some(VideoColorWarning::UseSdr)
    }
}

fn validate(action: &Action) -> Result<(), String> {
    match action {
        Action::Seek { seconds }
        | Action::PreviewPoint { seconds }
        | Action::ClearPlaySelection {
            seek: Some(seconds),
        } if !seconds.is_finite() || *seconds < 0.0 => {
            Err("Seek time must be finite and nonnegative".into())
        }
        Action::Loop { start, end }
            if !start.is_finite() || !end.is_finite() || *start < 0.0 || end <= start =>
        {
            Err("Loop requires 0 ≤ start < end".into())
        }
        Action::PlaySelection { start, end } | Action::SeekToCue { start, end }
            if !start.is_finite() || !end.is_finite() || *start < 0.0 || end <= start =>
        {
            Err("Playback selection requires 0 ≤ start < end".into())
        }
        Action::StartRun {
            start,
            end,
            audition,
            ..
        } if !start.is_finite()
            || *start < 0.0
            || end.is_some_and(|e| !e.is_finite() || e <= *start)
            || end.is_none() && *audition != Audition::Whole =>
        {
            Err("Playback requires a valid interval; endpoint auditions require a selection".into())
        }
        Action::RetargetRun { start, end }
            if !start.is_finite() || !end.is_finite() || *start < 0.0 || end <= start =>
        {
            Err("Invalid playback range".into())
        }
        Action::Track { id: 0 } => Err("Audio track IDs start at 1".into()),
        _ => Ok(()),
    }
}
#[cfg_attr(
    not(all(
        feature = "media-prototype",
        any(target_os = "macos", target_os = "windows", target_os = "linux")
    )),
    allow(dead_code)
)]
struct Request {
    action: Action,
    session: u64,
    reply: mpsc::Sender<Result<Status, String>>,
}
#[cfg_attr(not(any(test, feature = "media-prototype")), allow(dead_code))]
enum Message {
    Command(Request),
    Wake,
}
// Callback senders remain valid through core destruction. Dropping the
// application endpoint also wakes a dormant worker if startup/exit is interrupted.
struct CommandSender {
    channel: mpsc::SyncSender<Message>,
    stopping: Arc<AtomicBool>,
}
impl CommandSender {
    fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
        // A full queue already wakes recv. Shutdown must never wait for space.
        let _ = self.channel.try_send(Message::Wake);
    }
}
impl Drop for CommandSender {
    fn drop(&mut self) {
        self.stop();
    }
}
struct SelectedFile {
    path: std::path::PathBuf,
    // Set only after the decoder confirms the open.
    opened_identity: Option<crate::project::MediaIdentity>,
}

pub struct Media {
    sender: Option<CommandSender>,
    latest: Arc<AtomicU64>,
    // Serializes file-session replacement with resync capture/acceptance.
    // Never held by the native worker or while waiting for a native reply.
    selection: std::sync::Mutex<Option<SelectedFile>>,
    stopping: Arc<AtomicBool>,
    shutdown_complete: AtomicBool,
    worker: std::sync::Mutex<Option<std::thread::JoinHandle<()>>>,
}
impl Default for Media {
    fn default() -> Self {
        Self {
            sender: None,
            latest: Arc::new(AtomicU64::new(0)),
            selection: Default::default(),
            stopping: Arc::new(AtomicBool::new(false)),
            shutdown_complete: AtomicBool::new(false),
            worker: Default::default(),
        }
    }
}
impl Media {
    // A selected-file identity for document/resync unit tests. No native player,
    // command transport, decoder or playback validation is implied.
    #[cfg(test)]
    pub(crate) fn test_selection(path: &std::path::Path) -> Self {
        Self {
            latest: Arc::new(AtomicU64::new(1)),
            selection: std::sync::Mutex::new(Some(SelectedFile {
                path: path.into(),
                opened_identity: None,
            })),
            ..Default::default()
        }
    }
    pub fn current_session(&self) -> u64 {
        self.latest.load(Ordering::Relaxed)
    }
    /// The native worker reads the FFmpeg index from the selected mpv track.
    /// Call before locking the media selection; a later with_current guards admission.
    pub(crate) fn selected_video_stream(&self, session: u64) -> Result<u32, String> {
        self.selected_marker_track(session)?
            .0
            .ok_or_else(|| "The selected media has no video track to analyze".into())
    }
    pub(crate) fn selected_marker_track(
        &self,
        session: u64,
    ) -> Result<crate::scenes::MarkerTrack, String> {
        let status = self.request(Action::Status, session)?;
        if status.session != session || !status.loaded {
            return Err("Media changed or is not ready for scene editing".into());
        }
        if status.video_stream.is_none() && !status.confirmed_no_video {
            return Err("The selected video stream could not be identified; reopen the media before editing scene changes".into());
        }
        Ok(crate::scenes::MarkerTrack(status.video_stream))
    }
    pub fn available(&self) -> bool {
        self.sender.is_some()
    }
    pub fn request(&self, action: Action, session: u64) -> Result<Status, String> {
        self.request_with_replacement(action, session, || Ok(()), |_, _| Ok(()))
    }
    fn request_with_replacement(
        &self,
        action: Action,
        session: u64,
        replace: impl FnOnce() -> Result<(), String>,
        opened: impl FnOnce(&Status, &crate::project::MediaIdentity) -> Result<(), String>,
    ) -> Result<Status, String> {
        validate(&action)?;
        let Some(sender) = &self.sender else {
            return if matches!(action, Action::Status) {
                Ok(Status::default())
            } else {
                Err(
                    "Native playback requires a supported build with --features media-prototype"
                        .into(),
                )
            };
        };
        if self.stopping.load(Ordering::Relaxed) {
            return Err("Player is shutting down".into());
        }
        if let Action::Open { path, hardware } = action {
            let mut open_reason = None;
            let canonical = std::path::Path::new(&path)
                .canonicalize()
                .map_err(|e| {
                    open_reason = OpenReason::from_io(&e);
                    format!("Cannot open media: {e}")
                })
                .and_then(|p| {
                    let identity = crate::project::identify(&p)?;
                    let path = p
                        .into_os_string()
                        .into_string()
                        .map_err(|_| "Media path is not valid UTF-8".to_owned())?;
                    Ok((path, identity))
                });
            let (canonical, identity) = match canonical {
                Ok(path) => path,
                Err(message) => {
                    return Ok(Status {
                        open_failure: Some(OpenFailure::PreviousSurvived),
                        open_reason,
                        error: Some(message),
                        ..Default::default()
                    });
                }
            };
            let session = self.reserve(Some(&path), replace)?;
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
            let mut command = Action::Open {
                path: canonical,
                hardware,
            };
            let error = loop {
                if self.current_session() != session {
                    return Ok(Status {
                        open_failure: Some(OpenFailure::Superseded),
                        ..Default::default()
                    });
                }
                match Self::exchange(sender, command, session) {
                    Ok(status) if status.session != session => {
                        return Ok(Status {
                            open_failure: Some(OpenFailure::Superseded),
                            ..Default::default()
                        });
                    }
                    Ok(status) if status.error.is_some() => break status.error.unwrap_or_default(),
                    Ok(status) if status.loaded => {
                        match crate::project::identify(std::path::Path::new(&path)) {
                            Ok(current) if current == identity => {}
                            Ok(_) => {
                                open_reason = Some(OpenReason::Changed);
                                break "Media changed while opening. Reopen the media.".into();
                            }
                            Err(error) => break format!("{error}. Reopen the media."),
                        }
                        let mut selection = self
                            .selection
                            .lock()
                            .map_err(|_| "Media selection unavailable")?;
                        if self.current_session() != session {
                            return Ok(Status {
                                open_failure: Some(OpenFailure::Superseded),
                                ..Default::default()
                            });
                        }
                        if let Err(error) = opened(&status, &identity) {
                            break error;
                        }
                        selection
                            .as_mut()
                            .ok_or("Media selection unavailable")?
                            .opened_identity = Some(identity);
                        return Ok(status);
                    }
                    Err(message) => break message,
                    _ if std::time::Instant::now() >= deadline => {
                        open_reason = Some(OpenReason::TimedOut);
                        break "Timed out loading media".into();
                    }
                    _ => {}
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
                command = Action::Status;
            };
            // Close carries the failed generation. The worker rejects it if another
            // replacement won the race before it reached the queue.
            let close = Self::exchange(sender, Action::Close, session);
            let mut selection = self
                .selection
                .lock()
                .map_err(|_| "Media selection unavailable")?;
            if self.current_session() != session {
                return Ok(Status {
                    open_failure: Some(OpenFailure::Superseded),
                    ..Default::default()
                });
            }
            *selection = None;
            let mut status = close.unwrap_or_else(|_| Status {
                session,
                available: true,
                paused: true,
                ..Default::default()
            });
            status.error = Some(error);
            status.open_failure = Some(OpenFailure::Cleared);
            status.open_reason = open_reason;
            return Ok(status);
        }
        let session = if matches!(action, Action::Close) {
            self.reserve(None, replace)?
        } else {
            session
        };
        Self::exchange(sender, action, session)
    }
    fn reserve(
        &self,
        path: Option<&str>,
        replace: impl FnOnce() -> Result<(), String>,
    ) -> Result<u64, String> {
        let mut selection = self
            .selection
            .lock()
            .map_err(|_| "Media selection unavailable")?;
        let next = self
            .latest
            .load(Ordering::Relaxed)
            .checked_add(1)
            .filter(|id| *id <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or("Media session identities exhausted")?;
        // Media selection -> document is the same order used by project
        // attachment and proposal acceptance. Reset before publishing the
        // new session, so a late Open reply cannot erase an attached policy.
        replace()?;
        *selection = path.map(|path| SelectedFile {
            path: path.into(),
            opened_identity: None,
        });
        self.latest.store(next, Ordering::Relaxed);
        Ok(next)
    }
    fn exchange(sender: &CommandSender, action: Action, session: u64) -> Result<Status, String> {
        let (reply, response) = mpsc::channel();
        sender
            .channel
            .send(Message::Command(Request {
                action,
                session,
                reply,
            }))
            .map_err(|_| "Player command queue is closed")?;
        response
            .recv()
            .map_err(|_| String::from("Player worker stopped"))?
    }
    pub(crate) fn with_current<T>(
        &self,
        session: u64,
        operation: impl FnOnce(&std::path::Path) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_context(session, |path| {
            operation(path.ok_or("Open the target video first")?)
        })
    }
    /// Serialize operations that also support an intentionally media-free workspace.
    pub(crate) fn with_context<T>(
        &self,
        session: u64,
        operation: impl FnOnce(Option<&std::path::Path>) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_selection(session, |selected| {
            operation(selected.map(|file| file.path.as_path()))
        })
    }

    pub(crate) fn scene_source(
        &self,
        session: u64,
    ) -> Result<(std::path::PathBuf, crate::project::MediaIdentity), String> {
        self.with_selection(session, |selected| {
            let file = selected.ok_or("Open the target video first")?;
            let identity = file
                .opened_identity
                .clone()
                .ok_or("Wait until the media has opened")?;
            Ok((file.path.clone(), identity))
        })
    }

    fn with_selection<T>(
        &self,
        session: u64,
        operation: impl FnOnce(Option<&SelectedFile>) -> Result<T, String>,
    ) -> Result<T, String> {
        let selection = self
            .selection
            .lock()
            .map_err(|_| "Media selection unavailable")?;
        if self.stopping.load(Ordering::Relaxed) || self.current_session() != session {
            return Err("Media changed or is shutting down".into());
        }
        operation(selection.as_ref())
    }

    pub fn shutdown_complete(&self) -> bool {
        self.shutdown_complete.load(Ordering::Acquire)
    }
    pub fn begin_shutdown(&self) -> bool {
        !self.stopping.swap(true, Ordering::AcqRel)
    }
    pub fn shutdown(&self) {
        self.stopping.store(true, Ordering::Release);
        if let Some(sender) = &self.sender {
            sender.stop();
        }
        if let Ok(mut worker) = self.worker.lock()
            && let Some(worker) = worker.take()
        {
            let _ = worker.join();
        }
        self.shutdown_complete.store(true, Ordering::Release);
    }
}
#[cfg(all(
    feature = "media-prototype",
    any(target_os = "macos", target_os = "windows", target_os = "linux")
))]
impl Media {
    // Diagnostic coordination only: reserve-before-send is the cancellation boundary.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    pub(super) fn latest_generation(&self) -> u64 {
        self.latest.load(Ordering::Relaxed)
    }
    pub fn start(
        surface: media_player::Surface,
        documents: crate::document::Documents,
    ) -> Result<Self, String> {
        let (sender, receiver) = mpsc::sync_channel::<Message>(16);
        let wake_sender = sender.clone();
        let latest = Arc::new(AtomicU64::new(0));
        let stopping = Arc::new(AtomicBool::new(false));
        let newest = latest.clone();
        let stop = stopping.clone();
        let worker = std::thread::Builder::new()
            .name("media-control".into())
            .spawn(move || {
                let mut player: Option<media_player::Player> = None;
                // Engine lifetime and file-session lifetime are independent.
                let mut active_session = false;
                let mut preview = crate::subtitle_preview::Renderer::default();
                let mut selection = crate::media_selection::SelectionPlayback::default();
                let mut frame_origin = 0;
                let mut status = Status {
                    available: true,
                    swap_counter_available: cfg!(target_os = "macos"),
                    surface_above_webview: cfg!(any(
                        target_os = "windows",
                        target_os = "linux",
                        all(target_os = "macos", feature = "macos-angle")
                    )),
                    paused: true,
                    ..Default::default()
                };
                while !stop.load(Ordering::Relaxed) {
                    preview.reset(status.session);
                    if active_session
                        && status.loaded
                        && status.session == newest.load(Ordering::Relaxed)
                        && let Some(player) = &mut player
                    {
                        preview.reconcile(player, &documents);
                        status.subtitle_preview_error = preview.error.clone();
                        status.subtitle_font_diagnostics = player.font_diagnostics();
                        status.preview_fonts_omitted = preview.fonts_omitted;
                        let revision = preview.revision().filter(|_| preview.error.is_none());
                        status.preview_document_generation = revision.map(|r| r.0);
                        status.preview_document_revision = revision.map(|r| r.1);
                    }
                    let Ok(message) = receiver.recv() else { break };
                    if stop.load(Ordering::Acquire) {
                        break;
                    }
                    // A wake can coalesce with a full command queue. Drain on
                    // either kind of message, including between file sessions.
                    if let Some(engine) = &mut player
                        && let Some(error) = engine.event_error()
                        && active_session
                    {
                        status.error = Some(error);
                        status.loaded = false;
                    }
                    let Message::Command(request) = message else {
                        continue;
                    };
                    if std::env::var_os("VSF_MEDIA_SMOKE").is_some()
                        && !matches!(request.action, Action::Status | Action::Teletext { .. })
                    {
                        eprintln!(
                            "VSF action: {:?}, session={}",
                            request.action, request.session
                        );
                    }
                    let result = (|| {
                        if !matches!(
                            request.action,
                            Action::Status | Action::Layout { .. } | Action::Occlude { .. }
                        ) && request.session != newest.load(Ordering::Relaxed)
                        {
                            return Err("Superseded media session".into());
                        }
                        if active_session
                            && !matches!(request.action, Action::Open { .. } | Action::Close)
                            && let Some(active) = &mut player
                        {
                            selection.finish_if_drained(active)?;
                        }
                        match &request.action {
                            Action::Occlude { occluded } => surface.occlude(*occluded)?,
                            Action::Open { path, hardware } => {
                                selection = Default::default();
                                active_session = false;
                                status = Status {
                                    session: request.session,
                                    available: true,
                                    swap_counter_available: cfg!(target_os = "macos"),
                                    surface_above_webview: cfg!(any(
                                        target_os = "windows",
                                        target_os = "linux",
                                        all(target_os = "macos", feature = "macos-angle")
                                    )),
                                    paused: true,
                                    ..Default::default()
                                };
                                if player
                                    .as_ref()
                                    .is_some_and(|engine| engine.renderer_error().is_some())
                                {
                                    player = None;
                                }
                                if let Some(engine) = &mut player
                                    && let Err(error) = engine.unload()
                                {
                                    player = None; // failed engines are never reused
                                    return Err(error);
                                }
                                if player.is_none() {
                                    let sender = wake_sender.clone();
                                    player =
                                        Some(media_player::Player::new(&surface, move || {
                                            let _ = sender.try_send(Message::Wake);
                                        })?);
                                }
                                status.frame_preview_available = player.as_mut().is_some_and(|p| {
                                    p.number(c"vsf-frame-preview-version") == Some(1.0)
                                });
                                status.queued_audio_clock = player.as_mut().is_some_and(|engine| {
                                    engine.text(c"vsf-audio-clock-version").as_deref() == Some("1")
                                });
                                let next = player.as_mut().ok_or("Player initialization failed")?;
                                // Provisional Mac preview font: the default family on this
                                // development build has no working Japanese fallback.
                                #[cfg(target_os = "macos")]
                                next.command(&["set", "sub-font", "Hiragino Sans"])?;
                                frame_origin = next.frames();
                                // Choose before load: switching after the first frame retains
                                // software decoder allocations even in a hardware session.
                                next.command(&[
                                    "set",
                                    "hwdec",
                                    if *hardware { "auto-copy" } else { "no" },
                                ])?;
                                // Accepted documents alone own subtitle presentation, including
                                // the first frame when there is no document. Keep attachments
                                // available to libass while disabling automatic track selection.
                                next.command(&["set", "sid", "no"])?;
                                next.command(&["set", "secondary-sid", "no"])?;
                                next.command(&["set", "sub-auto", "no"])?;
                                next.command(&["loadfile", path, "replace"])?;
                                if request.session != newest.load(Ordering::Relaxed) {
                                    return Err("Superseded media session".into());
                                }
                                next.presenting(true);
                                active_session = true;
                            }
                            Action::Close => {
                                selection = Default::default();
                                active_session = false;
                                status = Status {
                                    session: request.session,
                                    available: true,
                                    swap_counter_available: cfg!(target_os = "macos"),
                                    surface_above_webview: cfg!(any(
                                        target_os = "windows",
                                        target_os = "linux",
                                        all(target_os = "macos", feature = "macos-angle")
                                    )),
                                    paused: true,
                                    ..Default::default()
                                };
                                if player
                                    .as_ref()
                                    .is_some_and(|engine| engine.renderer_error().is_some())
                                {
                                    player = None;
                                }
                                if let Some(engine) = &mut player
                                    && let Err(error) = engine.unload()
                                {
                                    player = None;
                                    return Err(error);
                                }
                            }
                            Action::Layout {
                                x,
                                y,
                                width,
                                height,
                                visible,
                            } => {
                                surface.layout(*x, *y, *width, *height, *visible)?;
                            }
                            Action::Status => {}
                            action => {
                                if request.session != status.session {
                                    return Err("Stale media session".into());
                                }
                                if !active_session {
                                    return Err("No media is open".into());
                                }
                                let active = player.as_mut().ok_or("No media is open")?;
                                match action {
                                    Action::Teletext { preview: selection } => {
                                        preview.teletext(
                                            active,
                                            &documents,
                                            selection.as_ref(),
                                            status.duration_seconds.unwrap_or_default(),
                                        )?;
                                    }
                                    Action::PlacementFrame { path, clock } => {
                                        if !active.paused()
                                            || active.seeking()
                                            || status.video_stream.is_none()
                                            || crate::media_transport::position(
                                                active,
                                                status.queued_audio_clock,
                                            )
                                            .is_none_or(|t| (t * 1000.).round() as u64 != *clock)
                                        {
                                            return Err("The playback frame changed".into());
                                        }
                                        active.command(&["screenshot-to-file", path, "video"])?;
                                    }
                                    Action::Pause { paused } => selection.pause(active, *paused)?,
                                    Action::Seek { seconds } => selection.seek(active, *seconds)?,
                                    Action::StartRun {
                                        start,
                                        end,
                                        looping,
                                        audition,
                                    } => selection
                                        .start(active, *start, *end, *looping, *audition)?,
                                    Action::RetargetRun { start, end } => selection.retarget(
                                        active,
                                        *start,
                                        *end,
                                        status.queued_audio_clock,
                                    )?,
                                    Action::StopRun => selection.stop(active)?,
                                    Action::PreviewPoint { seconds } => {
                                        selection.preview(active, *seconds)?
                                    }
                                    Action::PlaySelection { start, end } => selection.play(
                                        active,
                                        *start,
                                        *end,
                                        status.queued_audio_clock,
                                    )?,
                                    Action::SeekToCue { start, end } => {
                                        selection.seek_to_cue(active, *start, *end)?
                                    }
                                    Action::ClearPlaySelection { seek } => {
                                        selection.clear_selection(active, *seek)?
                                    }
                                    Action::Step { backwards } => {
                                        selection.cancel(active)?;
                                        active.command(&[if *backwards {
                                            "frame-back-step"
                                        } else {
                                            "frame-step"
                                        }])?
                                    }
                                    Action::Track { id } => {
                                        active.command(&["set", "aid", &id.to_string()])?
                                    }
                                    Action::Loop { start, end } => {
                                        selection.cancel(active)?;
                                        active.command(&[
                                            "set",
                                            "ab-loop-a",
                                            &start.to_string(),
                                        ])?;
                                        if let Err(error) =
                                            active.command(&["set", "ab-loop-b", &end.to_string()])
                                        {
                                            let _ = active.command(&["set", "ab-loop-a", "no"]);
                                            return Err(error);
                                        }
                                    }
                                    #[cfg(target_os = "windows")]
                                    Action::CaptureColor { path } => {
                                        active.command(&["screenshot-to-file", path, "video"])?;
                                    }
                                    Action::Decode { hardware } => active.command(&[
                                        "set",
                                        "hwdec",
                                        if *hardware { "auto-copy" } else { "no" },
                                    ])?,
                                    Action::ClearLoop => {
                                        crate::media_transport::clear_loop(
                                            active,
                                            status.queued_audio_clock,
                                        )?;
                                        selection.cleared_loop();
                                    }
                                    _ => unreachable!(),
                                }
                            }
                        }
                        if active_session && let Some(active) = &mut player {
                            if let Some(error) = active.event_error() {
                                status.error = Some(error);
                            }
                            status.position_seconds =
                                crate::media_transport::position(active, status.queued_audio_clock);
                            status.duration_seconds = active.number(c"duration");
                            status.nominal_frame_rate = active
                                .number(c"container-fps")
                                .filter(|rate| *rate >= 1.0 && *rate <= 1000.0);
                            status.audio_track = active.number(c"aid");
                            status.av_sync_seconds = active.signed_number(c"avsync");
                            // Headers/duration and renderer updates can precede
                            // FILE_LOADED and track selection on replacement.
                            status.loaded = active.file_loaded()
                                && status.duration_seconds.is_some()
                                && status.error.is_none();
                            status.video_stream =
                                if status.loaded && !active.flag(c"current-tracks/video/image") {
                                    active
                                        .number(c"current-tracks/video/ff-index")
                                        .filter(|n| {
                                            n.fract() == 0. && (0. ..=u32::MAX as f64).contains(n)
                                        })
                                        .map(|n| n as u32)
                                } else {
                                    None
                                };
                            if status.loaded && status.audio_tracks.is_empty() {
                                let (tracks, no_video) = inspect_tracks(active);
                                status.confirmed_no_video = status.video_stream.is_none()
                                    && (no_video || active.flag(c"current-tracks/video/image"));
                                status.audio_tracks = tracks;
                            }
                            status.loop_active = status.loaded
                                && active.number(c"ab-loop-a").is_some()
                                && active.number(c"ab-loop-b").is_some();
                            status.paused = active.paused();
                            status.seeking = active.seeking();
                            status.run_state = selection.state(active);
                            status.displayed_frame_seconds = if status.video_stream.is_some()
                                && status.paused
                                && !status.seeking
                                && !matches!(
                                    request.action,
                                    Action::PreviewPoint { .. }
                                        | Action::Step { .. }
                                        | Action::Seek { .. }
                                ) {
                                active.number(c"video-frame-info/vsf-pts")
                            } else {
                                None
                            };
                            status.rendered_frames = active.frames().saturating_sub(frame_origin);
                            status.video_output_configured = active.flag(c"vo-configured");
                            status.hardware_decoder = active.text(c"hwdec-current");
                            #[cfg(target_os = "windows")]
                            status.inspect_color(active, &request.action);
                            status.decoder_drops = active.number(c"decoder-frame-drop-count");
                            status.output_drops = active.number(c"frame-drop-count");
                        }
                        Ok(status.clone())
                    })();
                    if matches!(request.action, Action::Open { .. })
                        && request.session == status.session
                        && let Err(error) = &result
                    {
                        active_session = false;
                        // A superseded or partially failed load must not keep playing.
                        if let Some(engine) = &mut player
                            && engine.unload().is_err()
                        {
                            player = None;
                        }
                        status.error = Some(error.clone());
                    }
                    let _ = request.reply.send(result);
                }
                drop(player); // renderer joins before main-thread drawable cleanup
                drop(surface);
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            sender: Some(CommandSender {
                channel: sender,
                stopping: stopping.clone(),
            }),
            latest,
            selection: Default::default(),
            stopping,
            shutdown_complete: AtomicBool::new(false),
            worker: std::sync::Mutex::new(Some(worker)),
        })
    }
}

#[tauri::command]
#[specta::specta]
pub async fn media_action(
    app: tauri::AppHandle,
    action: Action,
    session: crate::ipc_number::SafeU64,
    discard_marker_revision: Option<crate::ipc_number::SafeU64>,
) -> Result<Status, String> {
    use tauri::Manager;
    let session = session.get();
    tauri::async_runtime::spawn_blocking(move || {
        if matches!(action, Action::Track { .. }) {
            app.state::<crate::waveform::Waveforms>().cancel();
        }
        let media = app.state::<Media>();
        media.request_with_replacement(
            action,
            session,
            || {
                // reserve holds the selection lock while every correction edit,
                // project attachment and marker history replay enters through it.
                if media.current_session() != session {
                    return Err("Media changed before replacement; reopen the operation".into());
                }
                app.state::<crate::scenes::Scenes>()
                    .check_marker_replacement(
                        session,
                        discard_marker_revision.map(|revision| revision.get()),
                    )?;
                app.state::<crate::document::Documents>()
                    .reset_marker_history()?;
                app.state::<crate::document::Documents>().reset_quality()?;
                app.state::<crate::resync::Resync>().cancel_current();
                app.state::<crate::waveform::Waveforms>().cancel();
                app.state::<crate::scenes::Scenes>().cancel();
                Ok(())
            },
            |status, identity| {
                app.state::<crate::scenes::Scenes>().bind_source(
                    status.session,
                    identity,
                    status.video_stream,
                    status.confirmed_no_video,
                )
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn teletext_accepts_prepared_rows_or_restores_the_original_track() {
        let preview = serde_json::json!({"kind":"teletext", "preview":{
            "generation":3,"revision":5,"grid":true,"frames":[{"cueId":"4","rows":[
                {"row":22,"column":4,"text":"Été","color":3,"characters":3,"bytes":9,"cells":7}
            ]}]
        }});
        assert!(serde_json::from_value::<Action>(preview).is_ok());
        assert!(serde_json::from_str::<Action>(r#"{"kind":"teletext","preview":null}"#).is_ok());
    }

    #[test]
    fn profile_5_requires_both_the_renderer_and_the_frame_mapping() {
        let next = Some("gpu-next");
        let mapped = Some("dolbyvision");
        let hardware = Some("d3d11va-copy");
        for profile in [None, Some(8.0)] {
            assert_eq!(
                windows_color_warning(profile, Some("gpu"), None, hardware),
                None
            );
        }
        let profile = Some(5.0);
        for decoder in [hardware, Some("no")] {
            assert_eq!(windows_color_warning(profile, next, mapped, decoder), None);
            assert_eq!(
                windows_color_warning(profile, Some("gpu"), mapped, decoder),
                Some(VideoColorWarning::UpdateDriver)
            );
        }
        assert_eq!(
            windows_color_warning(profile, next, Some("bt.2020-ncl"), hardware),
            Some(VideoColorWarning::UseSoftware)
        );
        assert_eq!(
            windows_color_warning(profile, next, None, Some("no")),
            Some(VideoColorWarning::UseSdr)
        );
    }
    #[test]
    fn shutdown_is_started_once_and_final_exit_is_permitted() {
        let media = Media::default();
        assert!(!media.shutdown_complete());
        assert!(media.begin_shutdown());
        assert!(!media.begin_shutdown());
        assert!(!media.shutdown_complete());
        media.shutdown();
        assert!(media.shutdown_complete());
        assert!(!media.begin_shutdown());
    }
    #[test]
    fn shutdown_wakes_a_worker_waiting_without_a_player() {
        let (sender, receiver) = mpsc::sync_channel(1);
        let (observed, result) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let woke = matches!(
                receiver.recv_timeout(std::time::Duration::from_secs(2)),
                Ok(Message::Wake)
            );
            observed.send(woke).unwrap();
        });
        let media = Media {
            sender: Some(CommandSender {
                channel: sender,
                stopping: Default::default(),
            }),
            worker: std::sync::Mutex::new(Some(worker)),
            ..Media::default()
        };
        media.shutdown();
        assert!(result.recv().unwrap());
    }
    #[test]
    fn selection_guard_serializes_replacement_and_rejects_old_or_closed_sessions() {
        use std::time::Duration;
        let scenes = crate::scenes::Scenes::default();
        let wait = Duration::from_secs(5);
        let (sender, receiver) = mpsc::sync_channel::<Message>(2);
        let media = Media {
            sender: Some(CommandSender {
                channel: sender,
                stopping: Default::default(),
            }),
            ..Media::test_selection(std::path::Path::new("first.mkv"))
        };
        // Controlled command acknowledgments; this tests selection ownership,
        // not native loading, rendering or audio.
        let replies = std::thread::spawn(move || {
            for _ in 0..2 {
                let Message::Command(request) = receiver.recv_timeout(wait).unwrap() else {
                    panic!("expected command")
                };
                request
                    .reply
                    .send(Ok(Status {
                        session: request.session,
                        loaded: true,
                        video_stream: Some(3),
                        ..Default::default()
                    }))
                    .unwrap();
            }
        });
        std::thread::scope(|scope| {
            let (locked, locked_rx) = mpsc::channel();
            let (release, release_rx) = mpsc::channel();
            let selected = &media;
            let guard = scope.spawn(move || {
                selected.with_current(1, |path| {
                    assert_eq!(path, std::path::Path::new("first.mkv"));
                    locked.send(()).unwrap();
                    release_rx.recv_timeout(wait).unwrap();
                    Ok(())
                })
            });
            locked_rx.recv_timeout(wait).unwrap();
            let replacement = scope.spawn(|| {
                media.request_with_replacement(
                    Action::Open {
                        path: "Cargo.toml".into(),
                        hardware: false,
                    },
                    1,
                    || Ok(()),
                    |status, identity| {
                        scenes.bind_source(
                            status.session,
                            identity,
                            status.video_stream,
                            status.confirmed_no_video,
                        )
                    },
                )
            });
            assert_eq!(media.current_session(), 1);
            assert!(!replacement.is_finished());
            release.send(()).unwrap();
            guard.join().unwrap().unwrap();
            assert_eq!(replacement.join().unwrap().unwrap().session, 2);
        });
        let snapshot = scenes.capture_quality(2, true).unwrap().snapshot;
        assert_eq!(snapshot.video_stream, Some(3));
        assert_eq!(snapshot.identity, Some(media.scene_source(2).unwrap().1));
        assert_eq!(
            snapshot.coverage,
            crate::scenes::SnapshotCoverage::Unavailable
        );
        assert!(media.with_current(1, |_| Ok(())).is_err());
        media
            .with_current(2, |path| {
                assert_eq!(path, std::path::Path::new("Cargo.toml"));
                Ok(())
            })
            .unwrap();
        assert_eq!(media.request(Action::Close, 2).unwrap().session, 3);
        assert!(media.with_current(3, |_| Ok(())).is_err());
        replies.join().unwrap();
    }

    #[test]
    fn media_path_reasons_are_independent_of_diagnostic_text() {
        use std::io::{Error, ErrorKind};
        for (kind, expected) in [
            (ErrorKind::PermissionDenied, Some(OpenReason::Denied)),
            (ErrorKind::NotFound, Some(OpenReason::Missing)),
            (ErrorKind::InvalidInput, None),
        ] {
            assert_eq!(OpenReason::from_io(&Error::new(kind, "Échec")), expected);
        }
    }

    #[test]
    fn a_missing_path_preserves_selection_and_decoder_refusal_clears_it() {
        let (channel, receiver) = mpsc::sync_channel(3);
        let media = Media {
            sender: Some(CommandSender {
                channel,
                stopping: Default::default(),
            }),
            ..Media::test_selection(std::path::Path::new("prior.mkv"))
        };
        let open = |path: &str| Action::Open {
            path: path.into(),
            hardware: false,
        };
        let result = media
            .request_with_replacement(
                open("absent-media.mkv"),
                1,
                || panic!("preflight retired media"),
                |_, _| panic!("preflight opened media"),
            )
            .unwrap();
        assert_eq!(result.open_failure, Some(OpenFailure::PreviousSurvived));
        assert_eq!(result.open_reason, Some(OpenReason::Missing));
        assert_eq!(
            serde_json::to_value(&result).unwrap()["openReason"],
            "missing"
        );
        assert!(result.error.is_some());
        assert_eq!(media.current_session(), 1);
        assert!(media.with_current(1, |_| Ok(())).is_ok());
        std::thread::scope(|scope| {
            let attempt = scope.spawn(|| media.request(open("Cargo.toml"), 1).unwrap());
            let Message::Command(request) = receiver.recv().unwrap() else {
                panic!()
            };
            request
                .reply
                .send(Err("decoder refused file".into()))
                .unwrap();
            let Message::Command(cleanup) = receiver.recv().unwrap() else {
                panic!()
            };
            assert!(matches!(cleanup.action, Action::Close));
            cleanup
                .reply
                .send(Ok(Status {
                    session: cleanup.session,
                    ..Default::default()
                }))
                .unwrap();
            let failed = attempt.join().unwrap();
            assert_eq!(failed.open_failure, Some(OpenFailure::Cleared));
            assert_eq!(failed.error.as_deref(), Some("decoder refused file"));
            assert!(
                serde_json::to_value(failed)
                    .unwrap()
                    .get("openReason")
                    .is_none()
            );
            assert!(media.with_current(2, |_| Ok(())).is_err());
        });
    }

    #[test]
    fn late_decoder_refusal_cannot_clear_a_newer_selection() {
        let (channel, receiver) = mpsc::sync_channel(3);
        let media = Media {
            sender: Some(CommandSender {
                channel,
                stopping: Default::default(),
            }),
            ..Media::default()
        };
        std::thread::scope(|scope| {
            let open = |path: &str| {
                media
                    .request(
                        Action::Open {
                            path: path.into(),
                            hardware: false,
                        },
                        0,
                    )
                    .unwrap()
            };
            let first = scope.spawn(move || open("Cargo.toml"));
            let Message::Command(old) = receiver.recv().unwrap() else {
                panic!()
            };
            let second = scope.spawn(move || open("build.rs"));
            let Message::Command(new) = receiver.recv().unwrap() else {
                panic!()
            };
            new.reply
                .send(Ok(Status {
                    session: new.session,
                    loaded: true,
                    ..Default::default()
                }))
                .unwrap();
            assert!(second.join().unwrap().loaded);
            old.reply.send(Err("late error".into())).unwrap();
            let Message::Command(cleanup) = receiver.recv().unwrap() else {
                panic!()
            };
            assert_eq!(cleanup.session, old.session);
            cleanup
                .reply
                .send(Err("Superseded media session".into()))
                .unwrap();
            assert_eq!(
                first.join().unwrap().open_failure,
                Some(OpenFailure::Superseded)
            );
            assert!(media.with_current(new.session, |_| Ok(())).is_ok());
        });
    }

    #[test]
    fn run_commands_validate_selection_and_cursor_modes_before_worker_admission() {
        let start = |end, audition| Action::StartRun {
            start: 1.0,
            end,
            looping: false,
            audition,
        };
        assert!(validate(&start(None, Audition::Whole)).is_ok());
        assert!(validate(&start(None, Audition::End)).is_err());
        assert!(validate(&start(Some(1.01), Audition::Start)).is_ok());
        assert!(validate(&start(Some(1.0), Audition::Whole)).is_err());
        assert!(
            validate(&Action::RetargetRun {
                start: 0.,
                end: f64::NAN
            })
            .is_err()
        );
        assert!(
            validate(&Action::PreviewPoint {
                seconds: f64::INFINITY
            })
            .is_err()
        );
    }

    #[test]
    fn reject_invalid_times_and_tracks() {
        assert!(validate(&Action::Seek { seconds: f64::NAN }).is_err());
        assert!(validate(&Action::Seek { seconds: -1.0 }).is_err());
        assert!(
            validate(&Action::Loop {
                start: 2.0,
                end: 1.0
            })
            .is_err()
        );
        assert!(
            validate(&Action::Loop {
                start: 0.0,
                end: f64::INFINITY
            })
            .is_err()
        );
        assert!(validate(&Action::Track { id: 0 }).is_err());
        assert!(
            validate(&Action::Loop {
                start: 0.0,
                end: 1.0
            })
            .is_ok()
        );
    }
}
