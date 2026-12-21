//! Project corrections use the selected FFmpeg stream and a digest of the whole
//! video. Detector caches keep their older, independently validated identity.
use super::*;
use crate::scenes::{MarkerSets, MarkerTrack};
use ring::digest::{Context, SHA256};

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManualMarkers {
    pub(super) video_stream: MarkerTrack,
    pub(super) sha256: String,
    pub(super) sets: MarkerSets,
}
impl ManualMarkers {
    pub(super) fn validate(&self) -> Result<()> {
        if self.sha256.len() != 64
            || !self
                .sha256
                .bytes()
                .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
            || self.sets.is_empty()
        {
            return Err("Invalid manual scene marker identity or empty corrections".into());
        }
        self.sets.validate()
    }
}

/// Called on blocking workers. Limit the read to the captured length plus one
/// so a growing file cannot keep the hash job alive indefinitely.
pub(crate) fn marker_media_digest(path: &Path, expected: &MediaIdentity) -> Result<String> {
    if &identify(path)? != expected {
        return Err("Media changed; reopen it before editing scene changes".into());
    }
    let (file, _) = open_regular_file(path).map_err(|e| format!("Cannot hash media: {e:?}"))?;
    let mut digest = Context::new(&SHA256);
    let mut input = file.take(expected.size + 1);
    let mut buffer = [0; 65536];
    let mut copied = 0u64;
    loop {
        let count = input
            .read(&mut buffer)
            .map_err(|e| format!("Cannot hash media: {e}"))?;
        if count == 0 {
            break;
        }
        digest.update(&buffer[..count]);
        copied += count as u64;
    }
    if copied != expected.size || &identify(path)? != expected {
        return Err("Media changed while verifying manual scene changes".into());
    }
    Ok(digest
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

impl ManualMarkers {
    pub(super) fn verify_selected(&self, media: &crate::media::Media, session: u64) -> Result<()> {
        if media.selected_marker_track(session)? != self.video_stream {
            return Err("Saved scene changes belong to another video track. Open without media or select the original track.".into());
        }
        let (path, identity) = media.scene_source(session)?;
        if !self.matches(&path, &identity)? {
            return Err("The opened video differs from the video with saved scene changes".into());
        }
        Ok(())
    }
    pub(super) fn matches(&self, path: &Path, identity: &MediaIdentity) -> Result<bool> {
        Ok(marker_media_digest(path, identity)? == self.sha256)
    }
}

#[derive(Default)]
pub(super) struct SaveCapture {
    pub(super) manual_markers: Option<ManualMarkers>,
    pub(super) checkpoint: Option<(MarkerTrack, MarkerSets)>,
    pub(super) identity_changed: bool,
    pub(super) retain_saved_markers: bool,
}

pub(super) enum CaptureDecision {
    Ready(SaveCapture),
    MediaChanged(MediaIdentity),
}

pub(super) fn capture_for_save(
    scenes: &crate::scenes::Scenes,
    player: &crate::media::Media,
    session: u64,
    current: Option<&MediaIdentity>,
    confirmed: Option<&MediaIdentity>,
) -> Result<CaptureDecision> {
    let Some(stream) = scenes.marker_source(session)? else {
        return Ok(CaptureDecision::Ready(SaveCapture::default()));
    };
    if player.selected_marker_track(session)? != stream {
        return Err("Media track changed before saving manual scene changes".into());
    }
    let (path, opened) = player.scene_source(session)?;
    let (sets, digest) = scenes.marker_sets(session, stream)?;
    let current = current.ok_or("Marker media is no longer open")?;
    capture_bound_sets(stream, sets, digest, &opened, current, confirmed, || {
        marker_media_digest(&path, current)
    })
}

fn capture_bound_sets(
    stream: MarkerTrack,
    sets: MarkerSets,
    digest: Option<String>,
    opened: &MediaIdentity,
    current: &MediaIdentity,
    confirmed: Option<&MediaIdentity>,
    hash: impl FnOnce() -> Result<String>,
) -> Result<CaptureDecision> {
    let identity_changed = opened != current;
    // A last-marker removal still changes the published record.
    if identity_changed
        && let Some(expected) = digest.as_deref()
        && hash()? != expected
    {
        if confirmed != Some(current) {
            return Ok(CaptureDecision::MediaChanged(current.clone()));
        }
        return Ok(CaptureDecision::Ready(SaveCapture {
            retain_saved_markers: true,
            identity_changed,
            ..Default::default()
        }));
    }
    let manual_markers = if sets.is_empty() {
        None
    } else {
        Some(ManualMarkers {
            video_stream: stream,
            sha256: digest.ok_or("Missing identity for manual scene changes")?,
            sets: sets.clone(),
        })
    };
    Ok(CaptureDecision::Ready(SaveCapture {
        manual_markers,
        checkpoint: Some((stream, sets)),
        identity_changed,
        retain_saved_markers: false,
    }))
}

/// All writes use the captured sets as the checkpoint. An error, a deferred
/// reference decision or a subtitle-only partial publication keeps them dirty.
pub(super) fn publish_with_checkpoint<T>(
    scenes: &crate::scenes::Scenes,
    session: u64,
    checkpoint: Option<(MarkerTrack, MarkerSets)>,
    publish: impl FnOnce() -> Result<T>,
    was_published: impl FnOnce(&T) -> bool,
) -> Result<T> {
    let outcome = publish()?;
    if was_published(&outcome)
        && let Some((stream, sets)) = checkpoint
    {
        scenes.mark_sets_saved(session, stream, &sets)?;
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs::FileTimes,
        io::{Seek, SeekFrom, Write},
    };

    #[test]
    fn marker_save_only_hashes_changed_identity_and_requires_consent_for_replacement() {
        let dir = tempfile::tempdir().unwrap();
        let project = super::super::tests::fixture(dir.path());
        let source = dir.path().join("clip.mkv");
        let marker = correction(&project, &source);
        let opened = project.media_identity.as_ref().unwrap();
        let path = dir.path().join("initial.vsfproject");
        let mut saved = project.clone();
        saved.manual_markers = Some(marker.clone());
        saved.version = saved.version_for_save();
        super::super::write(&path, &saved).unwrap();
        let before = fs::read(&path).unwrap();
        let decide =
            |current: &MediaIdentity, confirmed: Option<&MediaIdentity>, calls: &mut usize| {
                capture_bound_sets(
                    marker.video_stream,
                    marker.sets.clone(),
                    Some(marker.sha256.clone()),
                    opened,
                    current,
                    confirmed,
                    || {
                        *calls += 1;
                        marker_media_digest(&source, current)
                    },
                )
                .unwrap()
            };
        let mut calls = 0;
        assert!(matches!(
            decide(opened, None, &mut calls),
            CaptureDecision::Ready(_)
        ));
        assert_eq!(calls, 0);
        fs::write(&source, b"different media").unwrap();
        let changed = identify(&source).unwrap();
        assert!(
            matches!(decide(&changed, None, &mut calls), CaptureDecision::MediaChanged(id) if id == changed)
        );
        assert_eq!(calls, 1);
        assert_eq!(fs::read(path).unwrap(), before);
        let CaptureDecision::Ready(capture) = decide(&changed, Some(&changed), &mut calls) else {
            panic!("confirmed omission")
        };
        assert!(capture.manual_markers.is_none());
        assert!(capture.retain_saved_markers);
        assert!(capture.checkpoint.is_none());
    }

    #[test]
    fn marker_partial_save_retains_published_record_and_live_edit_baseline() {
        use crate::scenes::{MarkerDelta, Scenes};
        let dir = tempfile::tempdir().unwrap();
        let mut project = super::super::tests::fixture(dir.path());
        let source = dir.path().join("clip.mkv");
        let path = dir.path().join("saved.vsfproject");
        let original = fs::read(&source).unwrap();
        let saved = correction(&project, &source);
        let session = 3;
        let scenes = Scenes::default();
        scenes
            .restore_marker_sets(
                session,
                saved.video_stream,
                saved.sets.clone(),
                Some(saved.sha256.clone()),
                || Ok(()),
            )
            .unwrap();
        project.manual_markers = Some(saved.clone());
        project.marker_session = Some(session);
        project.version = project.version_for_save();
        let projects = Projects::default();
        let token = projects.save(&path, None, &project).unwrap().token;
        let record = || {
            let json: serde_json::Value =
                serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            serde_json::to_vec(&json["manualMarkers"]).unwrap()
        };
        let before = record();
        let edit = MarkerDelta::Unbind(saved.sets.added[0]);
        scenes
            .with_marker_replay(session, |apply| apply(edit, true))
            .unwrap();
        fs::write(&source, b"replacement").unwrap();
        let current = identify(&source).unwrap();
        let (sets, digest) = scenes.marker_sets(session, saved.video_stream).unwrap();
        let CaptureDecision::Ready(capture) = capture_bound_sets(
            saved.video_stream,
            sets,
            digest,
            project.media_identity.as_ref().unwrap(),
            &current,
            Some(&current),
            || marker_media_digest(&source, &current),
        )
        .unwrap() else {
            panic!("confirmed partial save")
        };
        project.retain_saved_markers = capture.retain_saved_markers;
        project.manual_markers = capture.manual_markers;
        project.media_identity = Some(current.clone());
        project.position_seconds = 5.0;
        project.version = project.version_for_save();
        publish_with_checkpoint(
            &scenes,
            session,
            capture.checkpoint,
            || {
                projects
                    .save(&path, Some(token), &project)
                    .map_err(|error| error.to_string())
            },
            |_| true,
        )
        .unwrap();
        assert_eq!(record(), before);
        assert!(scenes.check_marker_replacement(session, None).is_err());
        scenes
            .with_marker_replay(session, |apply| apply(edit, false))
            .unwrap();
        scenes.check_marker_replacement(session, None).unwrap();

        assert_eq!(projects.open(&path).unwrap().token, 0);
        let confirmed = projects
            .open_review_with(
                &path,
                &Default::default(),
                &Default::default(),
                Some(&MediaChoice::Confirm {
                    path: source.to_string_lossy().into_owned(),
                    identity: current,
                }),
            )
            .unwrap();
        assert!(projects.staged_markers(confirmed.token).unwrap().is_none());
        fs::write(&source, original).unwrap();
        let restored = projects.open(&path).unwrap();
        assert_eq!(super::super::read(&path).unwrap().position_seconds, 5.0);
        let staged = projects.staged_markers(restored.token).unwrap().unwrap();
        assert_eq!(staged.sha256, saved.sha256);
        assert_eq!(staged.sets, saved.sets);
    }

    fn correction(project: &Project, path: &Path) -> ManualMarkers {
        ManualMarkers {
            video_stream: 2.into(),
            sha256: marker_media_digest(path, project.media_identity.as_ref().unwrap()).unwrap(),
            sets: serde_json::from_value(serde_json::json!({
                "added": [{"atUs": 141_000_000, "toleranceUs": 20_833, "measured":true}],
                "removed": [151_417_000]
            }))
            .unwrap(),
        }
    }

    #[test]
    fn delayed_marker_verification_allows_recent_capture_and_newer_open() {
        use std::{sync::mpsc, thread, time::Duration};

        let dir = tempfile::tempdir().unwrap();
        let mut project = super::super::tests::fixture(dir.path());
        let active_path = dir.path().join("active.vsfproject");
        let latest_path = dir.path().join("latest.vsfproject");
        let slow_path = dir.path().join("markers.vsfproject");
        super::super::write(&active_path, &project).unwrap();
        super::super::write(&latest_path, &project).unwrap();
        project.manual_markers = Some(correction(&project, &dir.path().join("clip.mkv")));
        project.version = project.version_for_save();
        super::super::write(&slow_path, &project).unwrap();

        let projects = Projects::default();
        let active = projects.open(&active_path).unwrap();
        projects.attach(active.token).unwrap();
        let (started, verifying) = mpsc::channel();
        let (resume, paused) = mpsc::channel();
        let timeout = Duration::from_secs(10);
        thread::scope(|scope| {
            let slow = scope.spawn(|| {
                projects.open_with_verifier(
                    &slow_path,
                    &Default::default(),
                    &Default::default(),
                    None,
                    move |markers, path, identity| {
                        started.send(()).unwrap();
                        paused
                            .recv_timeout(timeout)
                            .expect("project operations blocked during verification");
                        markers.matches(path, identity)
                    },
                )
            });
            verifying.recv_timeout(timeout).unwrap();
            let captured = projects.recent_paths(Some(active.token)).unwrap().unwrap();
            assert_eq!(captured.path, active_path.canonicalize().unwrap());
            let latest = projects.open(&latest_path).unwrap();
            resume.send(()).unwrap();
            assert!(matches!(
                slow.join().unwrap(),
                Err(crate::project::ProjectOpenFailure::Replaced)
            ));
            let attached = projects.attach(latest.token).unwrap();
            assert_eq!(
                Path::new(&attached.path),
                latest_path.canonicalize().unwrap()
            );
        });
    }

    #[test]
    fn manual_corrections_reopen_independently_of_cache_and_mtime() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = super::super::tests::fixture(dir.path());
        let video = dir.path().join("clip.mkv");
        let path = dir.path().join("markers.vsfproject");
        project.manual_markers = Some(correction(&project, &video));
        assert!(project.validate().is_err());
        project.version = project.version_for_save();
        assert_eq!(project.version, 6);
        super::super::write(&path, &project).unwrap();
        let bytes = fs::read(&path).unwrap();
        let new_time = std::time::UNIX_EPOCH + std::time::Duration::from_secs(10);
        fs::File::options()
            .write(true)
            .open(&video)
            .unwrap()
            .set_times(FileTimes::new().set_modified(new_time))
            .unwrap();
        let loaded = super::super::read(&path).unwrap();
        assert!(loaded.scenes.is_none());
        assert_ne!(project.media_identity, loaded.media_identity);
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let projects = Projects::default();
        let open = projects.open(&path).unwrap();
        let staged = projects.staged_markers(open.token).unwrap().unwrap();
        assert_eq!(staged.video_stream, 2.into());
        assert_eq!(staged.sets.added[0].at_us, 141_000_000);
        assert_eq!(staged.sets.removed, [151_417_000]);

        let skipped = projects
            .open_review_with(
                &path,
                &ReferenceOverride::default(),
                &Default::default(),
                Some(&MediaChoice::Skip),
            )
            .unwrap();
        assert!(projects.staged_markers(skipped.token).unwrap().is_none());
        let attachment = projects.attach(skipped.token).unwrap();
        let copy = dir.path().join("offline.vsfproject");
        let mut unverified = loaded.clone();
        unverified.marker_session = Some(4);
        unverified.manual_markers = None;
        assert!(
            projects
                .save(&copy, Some(attachment.token), &unverified)
                .is_err()
        );
        assert!(!copy.exists());
        let mut offline = loaded.clone();
        offline.media_path = None;
        offline.media_identity = None;
        offline.position_seconds = 0.;
        offline.manual_markers = None;
        projects
            .save(&copy, Some(attachment.token), &offline)
            .unwrap();
        let reopened = super::super::read(&copy).unwrap();
        assert_eq!(reopened.manual_markers.unwrap().sets, staged.sets);
    }

    #[test]
    fn failed_marker_save_keeps_both_the_saved_bytes_and_the_dirty_edit() {
        use crate::scenes::{MarkerDelta, Scenes};

        let dir = tempfile::tempdir().unwrap();
        let mut project = super::super::tests::fixture(dir.path());
        let path = dir.path().join("media-only.vsfproject");
        let projects = Projects::default();
        let token = projects.save(&path, None, &project).unwrap().token;
        let before = fs::read(&path).unwrap();

        let markers = correction(&project, &dir.path().join("clip.mkv"));
        let scenes = Scenes::default();
        let stream = markers.video_stream;
        let session = 17;
        scenes
            .restore_marker_sets(
                session,
                stream,
                MarkerSets::default(),
                Some(markers.sha256.clone()),
                || Ok(()),
            )
            .unwrap();
        scenes
            .with_marker_replay(session, |apply| {
                apply(MarkerDelta::Add(markers.sets.added[0]), true)
            })
            .unwrap();
        let (sets, _) = scenes.marker_sets(session, stream).unwrap();
        project.manual_markers = Some(ManualMarkers {
            sets: sets.clone(),
            ..markers
        });
        project.version = project.version_for_save();
        let save = |destination: &Path| {
            publish_with_checkpoint(
                &scenes,
                session,
                Some((stream, sets.clone())),
                || {
                    projects
                        .save(destination, Some(token), &project)
                        .map_err(|error| error.to_string())
                },
                |_| true,
            )
        };
        assert!(save(&dir.path().join("missing-dir/save.vsfproject")).is_err());
        assert_eq!(fs::read(&path).unwrap(), before);
        let restore = || scenes.restore_marker_sets(session, stream, sets.clone(), None, || Ok(()));
        assert!(restore().unwrap_err().contains("Save or discard"));
        save(&path).unwrap();
        assert!(restore().is_ok());
        assert_ne!(fs::read(&path).unwrap(), before);
        assert_eq!(
            super::super::read(&path)
                .unwrap()
                .manual_markers
                .unwrap()
                .sets,
            sets
        );
    }

    #[test]
    fn changed_unsampled_bytes_with_the_same_timestamp_cannot_adopt_corrections() {
        let dir = tempfile::tempdir().unwrap();
        let mut project = super::super::tests::fixture(dir.path());
        let path = dir.path().join("clip.mkv");
        let mut file = fs::OpenOptions::new().write(true).open(&path).unwrap();
        file.set_len(500_000).unwrap();
        project.media_identity = Some(identify(&path).unwrap());
        project.manual_markers = Some(correction(&project, &path));
        project.version = 6;
        let project_path = dir.path().join("original.vsfproject");
        super::super::write(&project_path, &project).unwrap();
        let modified = file.metadata().unwrap().modified().unwrap();
        file.seek(SeekFrom::Start(100_000)).unwrap();
        file.write_all(b"a replacement outside the three samples")
            .unwrap();
        file.set_times(FileTimes::new().set_modified(modified))
            .unwrap();
        assert_eq!(
            project.media_identity.as_ref(),
            Some(&identify(&path).unwrap())
        );
        let issue = resolve_media(&mut project, dir.path(), None).unwrap();
        assert_eq!(
            issue.reason,
            crate::project::FileIssueReason::MarkerMismatch
        );
        assert!(super::super::read(&project_path).is_err());
        let confirmed = MediaChoice::Confirm {
            path: issue.path,
            identity: issue.identity.unwrap(),
        };
        assert!(resolve_media(&mut project, dir.path(), Some(&confirmed)).is_none());
        assert!(project.manual_markers.is_none());
        assert_eq!(project.version_for_save(), 1);
        assert!(
            fs::read_to_string(&project_path)
                .unwrap()
                .contains("manualMarkers")
        );
    }
}
