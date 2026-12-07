//! Compose versioned cue-end fitting with document, media and scene ownership.
use super::{CommandError, Documents, Result, Snapshot};
use crate::{
    ipc_number::SafeU64,
    media::{Action, Media},
    scenes::{SceneSnapshot, Scenes},
};
use serde::{Deserialize, Serialize};
use subtitle_core::{CueId, Edit, Milliseconds};
use tauri::Manager;
use vsf_application::quality::{Evaluation, timing_fix};

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CueEndFitConfirmation {
    cue_id: SafeU64,
    profile_epoch: SafeU64,
    scene_snapshot: SceneSnapshot,
    end_ms: SafeU64,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CueEndFitReply {
    document: Option<Snapshot>,
    confirmation: Option<CueEndFitConfirmation>,
    message: String,
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn fit_cue_end(
    app: tauri::AppHandle,
    session: SafeU64,
    generation: SafeU64,
    revision: SafeU64,
    cue_id: SafeU64,
    confirmation: Option<CueEndFitConfirmation>,
) -> std::result::Result<CueEndFitReply, CommandError> {
    tauri::async_runtime::spawn_blocking(move || {
        fit_in_context(
            &app.state::<Documents>(),
            &app.state::<Media>(),
            &app.state::<Scenes>(),
            session.get(),
            (generation.get(), revision.get()),
            CueId(cue_id.get()),
            confirmation,
        )
        .map_err(|message| CommandError::Rejected { message })
    })
    .await
    .map_err(|error| CommandError::OutcomeUnknown {
        message: format!("Could not confirm the timing edit: {error}"),
    })?
}

fn fit_in_context(
    documents: &Documents,
    media: &Media,
    scenes: &Scenes,
    session: u64,
    (generation, revision): (u64, u64),
    id: CueId,
    confirmation: Option<CueEndFitConfirmation>,
) -> Result<CueEndFitReply> {
    let attached = media.with_context(session, |path| Ok(path.is_some()))?;
    let media_end = if attached {
        // The worker answers outside all owner locks. The selection is checked
        // again when capturing the input and before publishing the result.
        let status = media.request(Action::Status, session)?;
        if !status.loaded || status.session != session {
            return Err("Wait for the media to finish opening".into());
        }
        let ms = status
            .duration_seconds
            .ok_or("Media duration is unavailable")?
            * 1000.;
        if !ms.is_finite() || ms <= 0. {
            return Err("Media duration is unavailable".into());
        }
        Some(Milliseconds::new(
            ms.min(Milliseconds::MAX as f64).floor() as u64
        )?)
    } else {
        None
    };
    let scene = media.with_context(session, |path| {
        scenes.capture_quality(session, path.is_some())
    })?;
    let (key, document, format, profile) = {
        let store = documents
            .0
            .lock()
            .map_err(|_| "Document state unavailable")?;
        let key = store.quality_key()?;
        if key.generation.get() != generation || key.revision.get() != revision {
            return Err("Subtitles changed before fitting the cue end".into());
        }
        let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
        (
            key,
            loaded.editor.document().clone(),
            loaded.source().format(),
            store.quality.context().profile,
        )
    };
    let (index, cue) = document
        .cues()
        .iter()
        .enumerate()
        .find(|(_, cue)| cue.id() == id)
        .ok_or("The cue is no longer present")?;
    let fit = timing_fix::fit_end(
        &document,
        Evaluation::from(&profile).with_format(format),
        &scene.data,
        id,
        media_end,
    )
    .map_err(|error| error.to_string())?;
    let expected = CueEndFitConfirmation {
        cue_id: id.0.try_into()?,
        profile_epoch: key.epoch,
        scene_snapshot: scene.snapshot,
        end_ms: fit.end_ms.get().try_into()?,
    };
    if confirmation
        .as_ref()
        .is_some_and(|given| given != &expected)
    {
        return Err("Timing or scene evidence changed. Fit the cue end again.".into());
    }
    let proposed = cue.end() != fit.end_ms;
    let needs_confirmation = proposed && fit.scene_coverage.provisional() && confirmation.is_none();
    let number = index + 1;
    let mut message = if proposed {
        let delta = fit.end_ms.get() as i64 - cue.end().get() as i64;
        let before = fit
            .before_rs
            .map_or_else(|| "unavailable".into(), |rs| format!("{rs:.1}"));
        let after = fit
            .after_rs
            .map_or_else(|| "unavailable".into(), |rs| format!("{rs:.1}"));
        format!("Cue {number} end {delta:+} ms · RS {before} → {after}")
    } else {
        format!("Cue {number} end held")
    };
    if let Some(limit) = fit.limit {
        message.push_str(" · ");
        message.push_str(&limit.label());
    } else if !proposed {
        message.push_str(" · Cue is at target reading speed");
    }
    media.with_context(session, |_| {
        scenes.with_quality_current(
            scene.key,
            "Scene evidence changed. Fit the cue end again.",
            || {
                let mut store = documents
                    .0
                    .lock()
                    .map_err(|_| "Document state unavailable")?;
                if store.quality_key()? != key {
                    return Err(
                        "Subtitles or their quality profile changed. Fit the cue end again.".into(),
                    );
                }
                let document = if proposed && !needs_confirmation {
                    store.loaded_mut()?.apply_edit(
                        revision,
                        Edit::Text {
                            id,
                            start: cue.start(),
                            end: fit.end_ms,
                            text: cue.text().to_owned(),
                        },
                    )?;
                    store.invalidate_checks();
                    Some(store.snapshot())
                } else {
                    None
                };
                Ok(CueEndFitReply {
                    document,
                    confirmation: needs_confirmation.then_some(expected),
                    message,
                })
            },
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::document::Action;

    #[test]
    fn fit_without_media_preserves_text_and_neighbor_and_undoes_once() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("fit.srt");
        std::fs::write(
            &file,
            "1\n00:00:01,000 --> 00:00:04,000\nOne issue\n\n2\n00:00:05,000 --> 00:00:08,000\nOther cue\n",
        )
        .unwrap();
        let docs = Documents::default();
        let media = Media::default();
        let scenes = Scenes::default();
        let before = docs
            .apply(
                Action::Open {
                    path: file.to_string_lossy().into_owned(),
                    discard: false,
                },
                0,
                0,
            )
            .unwrap();
        let fit = |revision| {
            fit_in_context(
                &docs,
                &media,
                &scenes,
                0,
                (before.generation, revision),
                CueId(before.cues[0].id),
                None,
            )
        };
        let result = fit(before.revision).unwrap();
        assert!(result.confirmation.is_none());
        let after = result.document.unwrap();
        assert_eq!(after.revision, before.revision + 1);
        assert_eq!(after.cues[0].text, before.cues[0].text);
        assert_eq!(after.cues[0].start_ms, before.cues[0].start_ms);
        assert!(after.cues[0].end_ms < before.cues[0].end_ms);
        assert_eq!(after.cues[1].start_ms, before.cues[1].start_ms);
        assert_eq!(after.cues[1].end_ms, before.cues[1].end_ms);
        assert!(fit(before.revision).is_err());
        assert!(fit(after.revision).unwrap().document.is_none());
        let undone = docs
            .apply(Action::Undo, after.generation, after.revision)
            .unwrap();
        assert_eq!(undone.cues[0].end_ms, before.cues[0].end_ms);
        assert!(!undone.can_undo);
    }
}
