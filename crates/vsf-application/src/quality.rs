//! Shared quality operations. `metrics` and `check` are deterministic and do no IO.
//! Only this outer adapter reads/writes files; desktop callers use workers.
mod check;
pub mod cue_fixes;
pub use timing_fix::issue_plan;
pub mod metrics;
pub mod profile;
pub mod scene;
pub mod statistics;
pub mod timing_fix;
pub mod timing_metrics;
pub mod timing_selection;
mod timing_validation;
use crate::regular_file::{OpenError, open_regular_file};
pub use check::{
    CueMetrics, Expectation, Finding, LiveReport, Report, Rule, Severity, evaluate,
    evaluate_cached, evaluate_with_scenes,
};
pub use profile::Profile;
use std::{fmt, io::Read, path::Path};
use subtitle_core::Document;

/// Immutable inputs shared by Problems, statistics and before/after review counts.
/// A bare profile retains the historical SRT/no-personal-words API. Adapters that
/// own a source or user lexicon must capture them explicitly in this context.
#[derive(Clone, Copy)]
pub struct Evaluation<'a> {
    pub profile: &'a Profile,
    pub format: subtitle_formats::Format,
    pub lexicon: Option<&'a crate::language::Lexicon>,
}
impl<'a> From<&'a Profile> for Evaluation<'a> {
    fn from(profile: &'a Profile) -> Self {
        Self {
            profile,
            format: subtitle_formats::Format::Srt,
            lexicon: None,
        }
    }
}
impl Evaluation<'_> {
    pub fn with_format(self, format: subtitle_formats::Format) -> Self {
        Self { format, ..self }
    }
}

/// Always keep document indices. Each scan starts with a fresh overlap
/// frontier and reading floor for every independently timed group.
fn timing_order(document: &Document) -> Vec<usize> {
    let cues = document.cues();
    let mut order: Vec<_> = (0..cues.len()).collect();
    order.sort_by_key(|&i| (cues[i].timing_group(), cues[i].start(), i));
    order
}

fn timing_groups<'a>(
    document: &'a Document,
    order: &'a [usize],
) -> impl Iterator<Item = &'a [usize]> {
    let cues = document.cues();
    order.chunk_by(|&a, &b| cues[a].timing_group() == cues[b].timing_group())
}

pub const MAX_PROFILE_BYTES: usize = 256 * 1024;
pub const MAX_CUES: usize = 100_000;
pub const MAX_TEXT_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_FINDINGS: usize = 100_000;
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    UnknownTimingUnit,
    Invalid(String),
    Io(String),
    Limit(String),
    Cancelled,
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(s) | Self::Io(s) | Self::Limit(s) => f.write_str(s),
            Self::UnknownTimingUnit => f.write_str("Unknown timing unit"),
            Self::Cancelled => f.write_str("Quality check cancelled"),
        }
    }
}
impl std::error::Error for Error {}

pub fn parse_profile(bytes: &[u8]) -> Result<Profile> {
    if bytes.len() > MAX_PROFILE_BYTES {
        return Err(Error::Limit("Quality preset exceeds 256 KiB".into()));
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| Error::Invalid("Quality preset must be UTF-8".into()))?;
    let mut profile: Profile = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| Error::Invalid(format!("Invalid quality preset: {e}")))?;
    profile.upgrade_archived_sw3()?;
    profile.validate()?;
    Ok(profile)
}

pub fn read_profile(path: &Path) -> Result<Profile> {
    parse_profile(&read_bounded(path, MAX_PROFILE_BYTES, "Quality preset")?)
}

fn read_bounded(path: &Path, maximum: usize, label: &str) -> Result<Vec<u8>> {
    let (file, _) = open_regular_file(path).map_err(|error| match error {
        OpenError::NotRegular => Error::Invalid(format!("{label} must be a regular file")),
        OpenError::Open(error) => Error::Io(format!("Cannot open {label}: {error}")),
        OpenError::Metadata(error) => Error::Io(error.to_string()),
    })?;
    let mut bytes = Vec::new();
    file.take(maximum as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| Error::Io(e.to_string()))?;
    if bytes.len() > maximum {
        return Err(Error::Limit(format!("{label} exceeds {maximum} bytes")));
    }
    Ok(bytes)
}

/// Checks a bounded file snapshot without loading desktop settings or tools.
/// Blocking filesystem calls are not interruptible; check cancellation on either
/// side of IO and throughout the deterministic evaluation.
pub fn check_file(
    path: &Path,
    profile: &Profile,
    checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Report> {
    check_encoded(path, profile, None, checkpoint).map(|r| r.0)
}

pub fn check_encoded(
    path: &Path,
    profile: &Profile,
    codec: Option<crate::encoding::Codec>,
    mut checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<(Report, crate::encoding::Decoding)> {
    checkpoint(0, 0)?;
    let bytes = read_bounded(path, crate::srt_limits::MAX_BYTES, "Subtitles")?;
    checkpoint(0, 0)?;
    let (parsed, choice) = crate::subtitle_file::import_document(
        &bytes,
        path.extension().and_then(|e| e.to_str()),
        codec,
    )
    .map_err(Error::Invalid)?;
    let report = evaluate(
        &parsed.document,
        Evaluation::from(profile).with_format(parsed.source.format()),
        checkpoint,
    )?;
    Ok((report, choice))
}

pub fn write_profile(path: &Path, profile: &Profile) -> Result<()> {
    profile.validate()?;
    if path.extension().is_none_or(|s| s != "vsfpreset") {
        return Err(Error::Invalid(
            "Quality preset filename must end in .vsfpreset".into(),
        ));
    }
    let bytes = serde_json::to_vec_pretty(profile).map_err(|e| Error::Invalid(e.to_string()))?;
    if bytes.len() > MAX_PROFILE_BYTES {
        return Err(Error::Limit("Quality preset exceeds 256 KiB".into()));
    }
    crate::atomic_file::write(path, &bytes).map_err(Error::Io)
}
