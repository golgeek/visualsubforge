//! Review-only cut timestamps, independent of media or accepted project cuts.
use super::{Change, CueSnapshot, Result};
use crate::encoding::Codec;
use serde::Serialize;
use std::sync::Arc;

pub const MAX_SCENE_BYTES: usize = 4 * 1024 * 1024;
const MAX_CUTS: usize = 100_000;
const DISPLAY_LIMIT: usize = 32;

#[derive(Clone, Debug, Default)]
pub struct SceneCuts(Arc<[u64]>);

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SceneMarker {
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub ms: u64,
    pub original: bool,
    pub revised: bool,
}

#[derive(Serialize, Debug)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct SceneWindow {
    pub markers: Vec<SceneMarker>,
    pub total: u32,
}

impl SceneCuts {
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > MAX_SCENE_BYTES {
            return Err("Scene changes exceed 4 MiB".into());
        }
        let codec = if bytes.starts_with(&[0xff, 0xfe]) {
            Codec::Utf16Le
        } else if bytes.starts_with(&[0xfe, 0xff]) {
            Codec::Utf16Be
        } else {
            Codec::Utf8
        };
        let text = codec.decode(bytes)?;
        let mut cuts = Vec::new();
        for (index, line) in text.trim_start_matches('\u{feff}').lines().enumerate() {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            if cuts.len() >= MAX_CUTS {
                return Err("Too many scene changes (maximum 100000)".into());
            }
            let invalid = || {
                format!(
                    "Invalid scene change at line {}. Expected HH:MM:SS.mmm",
                    index + 1
                )
            };
            if !(12..=14).contains(&line.len()) || line.matches(':').count() != 2 {
                return Err(invalid());
            }
            cuts.push(
                subtitle_formats::webvtt::parse_time(line)
                    .map_err(|_| invalid())?
                    .get(),
            );
        }
        if cuts.is_empty() {
            return Err("No scene changes in file".into());
        }
        cuts.sort_unstable();
        cuts.dedup();
        Ok(Self(cuts.into()))
    }

    pub fn times(&self) -> &[u64] {
        &self.0
    }

    pub fn window(&self, change: &Change) -> SceneWindow {
        let cues = change.original.iter().chain(&change.revised);
        let start = cues.clone().map(|q| q.start_ms).min().unwrap_or_default();
        let end = cues.map(|q| q.end_ms).max().unwrap_or(start);
        let from = self.0.partition_point(|&ms| ms < start);
        let to = self.0.partition_point(|&ms| ms <= end);
        let cuts = &self.0[from..to.max(from)];
        let markers = cuts
            .iter()
            .take(DISPLAY_LIMIT)
            .map(|&ms| {
                let inside =
                    |side: &[CueSnapshot]| side.iter().any(|q| q.start_ms <= ms && ms < q.end_ms);
                SceneMarker {
                    ms,
                    original: inside(&change.original),
                    revised: inside(&change.revised),
                }
            })
            .collect();
        SceneWindow {
            markers,
            total: cuts.len() as u32,
        }
    }
}
