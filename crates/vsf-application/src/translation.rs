//! Immutable reference subtitles and time relationships for manual translation.
//! No paths, filesystem, UI, native media or accepted target/history owner here.
use crate::Result;
pub use crate::subtitle_markup::MarkupWarning;
use crate::subtitle_markup::Projection;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use subtitle_core::{Cue, Milliseconds};
use subtitle_formats::{Format, Parsed};

mod evidence;
pub(crate) use evidence::webvtt_speakers;
mod languages;
pub use evidence::{Speaker, SpeakerEvidence, SpeakerOrigin, speakers};
pub use languages::{LanguageTag, TranslationLanguages};

pub const MAX_READING_BYTES: usize = crate::subtitle_markup::MAX_CUE_BYTES;
pub const MAX_PAGE_ROWS: usize = 200;

/// A reference-only mapping: target time = original reference time + offset.
/// It never changes cue endpoints or the meaning of embedded timed markup.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Offset(i64);
impl Offset {
    pub fn new(milliseconds: i64) -> Result<Self> {
        if milliseconds.unsigned_abs() > Milliseconds::MAX {
            return Err("Reference offset exceeds the supported subtitle time range".into());
        }
        Ok(Self(milliseconds))
    }
    pub fn get(self) -> i64 {
        self.0
    }
    pub fn map(self, time: Milliseconds) -> i64 {
        // Both terms are bounded by Milliseconds::MAX, well inside signed i64.
        // Negative mapped times are intentional; clamping would invent overlaps.
        time.get() as i64 + self.0
    }
}

#[derive(Clone, Copy, Debug)]
pub struct PageRequest {
    pub offset: usize,
    pub limit: usize,
}
impl PageRequest {
    fn validate(self) -> Result<()> {
        if !(1..=MAX_PAGE_ROWS).contains(&self.limit) {
            return Err(format!("Reference pages require 1–{MAX_PAGE_ROWS} rows"));
        }
        Ok(())
    }
}

/// Indices are reference-file positions, never target cue identities.
#[derive(Debug)]
pub struct Row<'a> {
    pub source_index: usize,
    pub cue: &'a Cue,
    pub mapped_start_ms: i64,
    pub mapped_end_ms: i64,
    pub overlap_ms: Option<u64>,
}
#[derive(Debug)]
pub struct Page<'a> {
    pub total: usize,
    pub rows: Vec<Row<'a>>,
}
pub struct Reading {
    pub text: String,
    pub warning: Option<MarkupWarning>,
    pub timed: bool,
    pub layout: bool,
}

#[derive(Clone, Debug)]
pub struct Reference(Arc<Data>);
#[derive(Debug)]
struct Data {
    bytes: Vec<u8>,
    fingerprint: String,
    decoding: crate::encoding::Decoding,
    parsed: Parsed,
    timeline: Timeline,
}
#[derive(Debug)]
struct Timeline {
    // Chronological order with original order breaking ties. Prefix maxima allow
    // skipping early cues without dropping a long cue spanning later short ones.
    entries: Vec<IndexedCue>,
}
#[derive(Debug)]
struct IndexedCue {
    source_index: usize,
    prefix_end_ms: u64,
}
impl Timeline {
    fn new(cues: &[Cue], mut checkpoint: impl FnMut() -> Result<()>) -> Result<Self> {
        checkpoint()?;
        let mut entries = Vec::with_capacity(cues.len());
        for source_index in 0..cues.len() {
            if source_index % 128 == 0 {
                checkpoint()?;
            }
            entries.push(IndexedCue {
                source_index,
                prefix_end_ms: 0,
            });
        }
        entries
            .sort_unstable_by_key(|entry| (cues[entry.source_index].start(), entry.source_index));
        checkpoint()?;
        let mut end = 0;
        for (index, entry) in entries.iter_mut().enumerate() {
            if index % 128 == 0 {
                checkpoint()?;
            }
            end = end.max(cues[entry.source_index].end().get());
            entry.prefix_end_ms = end;
        }
        checkpoint()?;
        Ok(Self { entries })
    }

    fn candidates(&self, cues: &[Cue], lower: i64, upper: i64) -> &[IndexedCue] {
        let from = self
            .entries
            .partition_point(|entry| entry.prefix_end_ms as i64 <= lower);
        let to = self
            .entries
            .partition_point(|entry| (cues[entry.source_index].start().get() as i64) < upper);
        &self.entries[from.min(to)..to]
    }

    // Shift the query into the indexed document's clock. Signed endpoints
    // preserve intervals before zero and beyond the last representable cue.
    fn overlaps<T>(
        &self,
        cues: &[Cue],
        query: std::ops::Range<i64>,
        page: PageRequest,
        mut checkpoint: impl FnMut() -> Result<()>,
        mut row: impl FnMut(usize, u64) -> T,
    ) -> Result<(usize, Vec<T>)> {
        page.validate()?;
        if query.end <= query.start {
            return Err("Target interval must have a positive duration".into());
        }
        checkpoint()?;
        let mut total = 0;
        let candidates = self.candidates(cues, query.start, query.end);
        let mut rows = Vec::with_capacity(page.limit.min(candidates.len()));
        for (index, entry) in candidates.iter().enumerate() {
            if index % 128 == 0 {
                checkpoint()?;
            }
            let cue = &cues[entry.source_index];
            let overlap = (cue.end().get() as i64).min(query.end)
                - (cue.start().get() as i64).max(query.start);
            if overlap > 0 {
                if total >= page.offset && rows.len() < page.limit {
                    rows.push(row(entry.source_index, overlap as u64));
                }
                total += 1;
            }
        }
        checkpoint()?;
        Ok((total, rows))
    }
}

/// Reverse lookup over one accepted target snapshot. Borrowing its cues keeps
/// the index tied to that revision without cloning document text or history.
pub struct TargetIndex<'a> {
    cues: &'a [Cue],
    timeline: Timeline,
}

#[derive(Debug)]
pub struct TargetRow<'a> {
    pub target_index: usize,
    pub cue: &'a Cue,
    pub overlap_ms: u64,
}

#[derive(Debug)]
pub struct TargetPage<'a> {
    pub total: usize,
    pub rows: Vec<TargetRow<'a>>,
}

impl<'a> TargetIndex<'a> {
    pub fn new(
        document: &'a subtitle_core::Document,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let cues = document.cues();
        Ok(Self {
            cues,
            timeline: Timeline::new(cues, checkpoint)?,
        })
    }

    /// Use the already-mapped interval from browse or matches exactly once.
    pub fn matches(
        &self,
        source: &Row<'_>,
        page: PageRequest,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<TargetPage<'a>> {
        let (total, rows) = self.timeline.overlaps(
            self.cues,
            source.mapped_start_ms..source.mapped_end_ms,
            page,
            checkpoint,
            |target_index, overlap_ms| TargetRow {
                target_index,
                cue: &self.cues[target_index],
                overlap_ms,
            },
        )?;
        Ok(TargetPage { total, rows })
    }
}

impl Reference {
    pub fn parse(
        bytes: Vec<u8>,
        extension: Option<&str>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        Self::parse_with(bytes, extension, None, &mut checkpoint)
    }
    pub fn parse_with(
        bytes: Vec<u8>,
        extension: Option<&str>,
        codec: Option<crate::encoding::Codec>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        checkpoint()?;
        let (parsed, choice) = crate::subtitle_file::import_document(&bytes, extension, codec)?;
        Self::indexed(bytes, parsed, choice, checkpoint)
    }
    pub fn decoding(&self) -> crate::encoding::Decoding {
        self.0.decoding
    }
    pub fn legacy_codec(&self) -> Option<crate::encoding::Codec> {
        let codec = self.decoding().codec;
        crate::encoding::LEGACY.contains(&codec).then_some(codec)
    }
    pub fn embedded(&self, name: &str) -> crate::review_package::Subtitle {
        crate::review_package::Subtitle::capture(name, self.format(), self.original_bytes())
            .with_codec(self.legacy_codec())
    }
    pub fn from_embedded(subtitle: &crate::review_package::Subtitle) -> Result<Self> {
        Self::recover_embedded(subtitle, None)
    }
    /// Recovery can retain the original detection evidence alongside a captured
    /// legacy codec. Never rerun detection on that reading or infer confirmation.
    pub fn recover_embedded(
        subtitle: &crate::review_package::Subtitle,
        legacy_evidence: Option<crate::encoding::Evidence>,
    ) -> Result<Self> {
        use crate::encoding::{Decoding, Evidence};
        let bytes = subtitle.decode()?;
        let format = Format::from_extension(&subtitle.format).ok_or("Unsupported review format")?;
        let text = subtitle.text(&bytes)?;
        let parsed = crate::subtitle_file::parse_document(&text, Some(format.extension()))?;
        let decoding = match (subtitle.codec, legacy_evidence) {
            (
                Some(codec),
                Some(evidence @ (Evidence::Likely | Evidence::Ambiguous | Evidence::Confirmed)),
            ) => Decoding { codec, evidence },
            (Some(codec), None) => Decoding::confirmed(codec),
            (None, None) => crate::encoding::detect(&bytes, None, format == Format::WebVtt)?.0,
            _ => return Err("Invalid reference encoding evidence".into()),
        };
        Self::indexed(bytes, parsed, decoding, || Ok(()))
    }
    fn indexed(
        bytes: Vec<u8>,
        parsed: Parsed,
        decoding: crate::encoding::Decoding,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let cues = parsed.document.cues();
        let timeline = Timeline::new(cues, &mut checkpoint)?;
        let fingerprint = format!("{:x}", Sha256::digest(&bytes));
        checkpoint()?;
        Ok(Self(Arc::new(Data {
            bytes,
            fingerprint,
            decoding,
            parsed,
            timeline,
        })))
    }
    pub fn format(&self) -> Format {
        self.0.parsed.source.format()
    }
    pub fn source(&self) -> &subtitle_formats::Source {
        &self.0.parsed.source
    }
    pub fn original_bytes(&self) -> &[u8] {
        &self.0.bytes
    }
    pub fn fingerprint(&self) -> &str {
        &self.0.fingerprint
    }
    pub fn cues(&self) -> &[Cue] {
        self.0.parsed.document.cues()
    }
    /// Independent mutable target data; source records remain safely shared and
    /// immutable. The desktop must protect the original when publishing/adopting.
    pub fn copy_target(&self) -> Parsed {
        Parsed {
            document: self.0.parsed.document.clone(),
            source: self.0.parsed.source.clone(),
        }
    }
    fn row(&self, source_index: usize, offset: Offset, overlap_ms: Option<u64>) -> Row<'_> {
        let cue = &self.cues()[source_index];
        Row {
            source_index,
            cue,
            mapped_start_ms: offset.map(cue.start()),
            mapped_end_ms: offset.map(cue.end()),
            overlap_ms,
        }
    }
    /// Browse original file order, including references with unsorted timing.
    pub fn browse(
        &self,
        offset: Offset,
        page: PageRequest,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Page<'_>> {
        page.validate()?;
        checkpoint()?;
        let start = page.offset.min(self.cues().len());
        let stop = start + page.limit.min(self.cues().len() - start);
        let mut rows = Vec::with_capacity(stop - start);
        for index in start..stop {
            checkpoint()?;
            rows.push(self.row(index, offset, None));
        }
        checkpoint()?;
        Ok(Page {
            total: self.cues().len(),
            rows,
        })
    }
    fn candidates(&self, start: Milliseconds, end: Milliseconds, offset: Offset) -> &[IndexedCue] {
        self.0.timeline.candidates(
            self.cues(),
            start.get() as i64 - offset.get(),
            end.get() as i64 - offset.get(),
        )
    }

    /// Charge batch callers for intervals inspected, including false positives
    /// from a long cue spanning many later short ones.
    pub(crate) fn candidate_count(
        &self,
        start: Milliseconds,
        end: Milliseconds,
        offset: Offset,
    ) -> usize {
        self.candidates(start, end, offset).len()
    }

    /// The union of the actual target intervals, without filling gaps between
    /// parts of a split. Walk source rows only once, including long crossings.
    pub(crate) fn visit_overlaps(
        &self,
        mut intervals: Vec<(Milliseconds, Milliseconds)>,
        offset: Offset,
        mut visit: impl FnMut(usize, Option<&Cue>) -> Result<()>,
    ) -> Result<()> {
        intervals.sort_unstable();
        let Some(&(start, _)) = intervals.first() else {
            return Ok(());
        };
        let end = intervals.iter().map(|pair| pair.1).max().unwrap_or(start);
        let mut targets = intervals.into_iter().peekable();
        for entry in self.candidates(start, end, offset) {
            let cue = &self.cues()[entry.source_index];
            let mapped_start = offset.map(cue.start());
            while targets
                .peek()
                .is_some_and(|(_, finish)| finish.get() as i64 <= mapped_start)
            {
                targets.next();
            }
            let Some(&(next, _)) = targets.peek() else {
                break;
            };
            visit(
                entry.source_index,
                (offset.map(cue.end()) > next.get() as i64).then_some(cue),
            )?;
        }
        Ok(())
    }

    /// Positive half-open overlap only. Results follow start time then source
    /// order; no heuristic nearest-row fallback changes the relationship.
    pub fn matches(
        &self,
        start: Milliseconds,
        end: Milliseconds,
        offset: Offset,
        page: PageRequest,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Page<'_>> {
        let (total, rows) = self.0.timeline.overlaps(
            self.cues(),
            start.get() as i64 - offset.get()..end.get() as i64 - offset.get(),
            page,
            checkpoint,
            |index, overlap| self.row(index, offset, Some(overlap)),
        )?;
        Ok(Page { total, rows })
    }
    /// A reading aid, not subtitle rendering or an HTML fragment. The caller must
    /// display it as text and retain access to the original cue and diagnostics.
    pub fn reading(&self, source_index: usize) -> Result<Reading> {
        let cue = self
            .cues()
            .get(source_index)
            .ok_or("Reference cue no longer exists")?;
        if cue.text().len() > MAX_READING_BYTES {
            return Err(
                "Reference cue exceeds the 64 KiB reading-preview limit; original text is retained"
                    .into(),
            );
        }
        let projection = Projection::for_format(cue.text(), self.format());
        Ok(Reading {
            text: projection.visible,
            warning: projection.ambiguous,
            timed: projection.timed
                || cue
                    .metadata()
                    .and_then(|m| m.get("Effect"))
                    .is_some_and(|v| !v.trim().is_empty()),
            layout: projection.layout,
        })
    }
}

#[cfg(test)]
mod tests;
