//! Prepare only the translation evidence a checker needs. No worker dispatch,
//! grants, project paths, original bytes, memory or inferred language defaults.
use super::{Api, Capture, MAX_CUES};
use crate::{
    Result,
    translation::{
        self, MAX_PAGE_ROWS, MarkupWarning, Offset, PageRequest, Reference, SpeakerEvidence,
        SpeakerOrigin, TranslationLanguages,
    },
};
use serde::Serialize;

// A dense pair of tracks can have many more links than cues. Bound work
// independently of output, including candidates discarded by the interval index.
const MAX_CANDIDATES: usize = 64_000_000;
const MAX_LINKS: usize = 100_000;
const MAX_EVIDENCE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationEvidence<'a> {
    languages: &'a TranslationLanguages,
    reference: Option<Original<'a>>,
    targets: Vec<Target<'a>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Original<'a> {
    format: &'static str,
    offset_ms: i64,
    cues: Vec<OriginalCue<'a>>,
    chronological: Vec<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OriginalCue<'a> {
    start_ms: u64,
    end_ms: u64,
    mapped_start_ms: i64,
    mapped_end_ms: i64,
    text: &'a str,
    reading: String,
    warning: Option<MarkupWarning>,
    timed: bool,
    layout: bool,
    speakers: Speakers<'a>,
}

#[derive(Serialize)]
struct Target<'a> {
    speakers: Speakers<'a>,
    matches: Option<Vec<Link>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Link {
    source_index: usize,
    overlap_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Speakers<'a> {
    Unavailable,
    Unreliable,
    Known(Vec<Speaker<'a>>),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Speaker<'a> {
    Name(&'a str),
    Actor(&'a str),
    Voice(&'a str),
}

fn evidence(result: Result<SpeakerEvidence<'_>>) -> Speakers<'_> {
    match result {
        Err(_) => Speakers::Unreliable,
        Ok(SpeakerEvidence::Unavailable) => Speakers::Unavailable,
        Ok(SpeakerEvidence::Absent) => Speakers::Known(vec![]),
        Ok(SpeakerEvidence::Present(entries)) => Speakers::Known(
            entries
                .into_iter()
                .map(|s| match s.origin {
                    SpeakerOrigin::Name => Speaker::Name(s.value),
                    SpeakerOrigin::Actor => Speaker::Actor(s.value),
                    SpeakerOrigin::Voice => Speaker::Voice(s.value),
                })
                .collect(),
        ),
    }
}

impl Capture {
    /// Prepare evidence from this exact target capture. The job owner must
    /// supply the reference, offset and tags from the same translation epoch.
    /// This alone neither authorizes access nor changes the execution input.
    pub fn translation_evidence<'a>(
        &'a self,
        languages: &'a TranslationLanguages,
        original: Option<(&'a Reference, Offset)>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<TranslationEvidence<'a>> {
        checkpoint()?;
        if self.split.is_some() {
            return Err("Cannot capture reference evidence for a staged split".into());
        }
        if original.is_none() && languages.source.is_some() {
            return Err("Source language requires a translation reference".into());
        }
        let cues = self.target.document.cues();
        if let Some((reference, offset)) = original {
            if reference.cues().len() > MAX_CUES - cues.len() {
                return Err("Plugins support at most 100,000 combined subtitle cues".into());
            }
            if self.package.manifest.api == Api::Vss1 && i32::try_from(offset.get()).is_err() {
                return Err("VSS reference offset must fit signed 32-bit milliseconds".into());
            }
        }

        let mut candidates = MAX_CANDIDATES;
        let mut links = MAX_LINKS;
        let mut targets = Vec::with_capacity(cues.len());
        for (index, cue) in cues.iter().enumerate() {
            checkpoint()?;
            if self.target.source.format() == subtitle_formats::Format::WebVtt
                && cue.text().len() > translation::MAX_READING_BYTES
            {
                return Err(format!(
                    "Target cue {} exceeds the 64 KiB WebVTT speaker inspection limit",
                    index + 1
                ));
            }
            let matches = if let Some((reference, offset)) = original {
                candidates = candidates
                    .checked_sub(reference.candidate_count(cue.start(), cue.end(), offset))
                    .ok_or("Reference matching exceeds the candidate inspection limit")?;
                let page = reference.matches(
                    cue.start(),
                    cue.end(),
                    offset,
                    PageRequest {
                        offset: 0,
                        limit: MAX_PAGE_ROWS,
                    },
                    &mut checkpoint,
                )?;
                if page.total != page.rows.len() {
                    return Err(format!(
                        "More than {MAX_PAGE_ROWS} reference matches for target cue {}",
                        index + 1
                    ));
                }
                links = links
                    .checked_sub(page.total)
                    .ok_or("More than 100,000 reference matches")?;
                let mut matches = Vec::with_capacity(page.total);
                for row in page.rows {
                    matches.push(Link {
                        source_index: row.source_index,
                        overlap_ms: row.overlap_ms.ok_or("Missing reference overlap")?,
                    });
                }
                Some(matches)
            } else {
                None
            };
            targets.push(Target {
                speakers: evidence(translation::speakers(&self.target, index)),
                matches,
            });
        }

        let reference = original
            .map(|(source, offset)| {
                Original::capture(source, offset, self.package.manifest.api, &mut checkpoint)
            })
            .transpose()?;
        let result = TranslationEvidence {
            languages,
            reference,
            targets,
        };
        result.check_size(&mut checkpoint)?;
        checkpoint()?;
        Ok(result)
    }
}

impl<'a> Original<'a> {
    fn capture(
        source: &'a Reference,
        offset: Offset,
        api: Api,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let mut cues = Vec::with_capacity(source.cues().len());
        for (index, cue) in source.cues().iter().enumerate() {
            checkpoint()?;
            let mapped_start_ms = offset.map(cue.start());
            let mapped_end_ms = offset.map(cue.end());
            if api == Api::Vss1
                && (cue.end().get() > i32::MAX as u64
                    || i32::try_from(mapped_start_ms).is_err()
                    || i32::try_from(mapped_end_ms).is_err())
            {
                return Err("VSS reference times must fit signed 32-bit milliseconds".into());
            }
            let reading = source.reading(index)?;
            cues.push(OriginalCue {
                start_ms: cue.start().get(),
                end_ms: cue.end().get(),
                mapped_start_ms,
                mapped_end_ms,
                text: cue.text(),
                reading: reading.text,
                warning: reading.warning,
                timed: reading.timed,
                layout: reading.layout,
                speakers: evidence(source.speakers(index)),
            });
        }
        let mut chronological: Vec<_> = (0..cues.len()).collect();
        chronological.sort_unstable_by_key(|&i| (cues[i].start_ms, i));
        checkpoint()?;
        Ok(Self {
            format: source.format().extension(),
            offset_ms: offset.get(),
            cues,
            chronological,
        })
    }
}

impl TranslationEvidence<'_> {
    /// Count the escaped wire representation without allocating a second
    /// copy. The plugin host still enforces its separate whole-request cap.
    fn check_size(&self, mut checkpoint: impl FnMut() -> Result<()>) -> Result<()> {
        struct Budget<F> {
            remaining: usize,
            since_check: usize,
            checkpoint: F,
        }
        impl<F: FnMut() -> Result<()>> std::io::Write for Budget<F> {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.remaining = self.remaining.checked_sub(bytes.len()).ok_or_else(|| {
                    std::io::Error::other("Plugin translation evidence exceeds 16 MiB")
                })?;
                self.since_check += bytes.len();
                if self.since_check >= 64 * 1024 {
                    (self.checkpoint)().map_err(std::io::Error::other)?;
                    self.since_check = 0;
                }
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        checkpoint()?;
        serde_json::to_writer(
            Budget {
                remaining: MAX_EVIDENCE_BYTES,
                since_check: 0,
                checkpoint,
            },
            self,
        )
        .map_err(|e| e.to_string())
    }
}
