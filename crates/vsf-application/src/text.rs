//! Pure, bounded text proposals. Accepted source is never replaced with stripped
//! quality text. An immutable baseline plus source offsets protects tags/history.
mod formatting;
mod line_color;
pub mod reading;
mod reflow;
pub mod selection;
use crate::quality::{self, Error, Profile, Result};
use crate::subtitle_markup::Projection;
pub use formatting::{
    Format, Formatted, format_ass_draft, format_ass_selection, format_selection,
    format_webvtt_selection,
};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use subtitle_core::{Cue, CueText, Document, Edit};

pub const MAX_CUE_BYTES: usize = crate::subtitle_markup::MAX_CUE_BYTES;
pub const MAX_MATCHES: usize = 100_000;
pub const MAX_INPUT_BYTES: usize = 4096;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Operation {
    Find {
        query: String,
        case_sensitive: bool,
    },
    Replace {
        query: String,
        replacement: String,
        case_sensitive: bool,
    },
    JoinLines,
    Reflow,
    LanguageSuggestions {
        cue_index: u32,
        start: u32,
        end: u32,
        original: String,
    },
    LanguageCorrection {
        cue_index: u32,
        start: u32,
        end: u32,
        original: String,
        replacement: String,
    },
}
/// Why a proposed change must be left to the user. Both cue and match
/// projections carry the same reason without exposing display text as an API.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum SkipReason {
    Markup(crate::subtitle_markup::MarkupWarning),
    Payload(InvalidPayload),
    CueLimit,
    EventEffects,
    ProtectedRange,
    ReplacementLimit,
    MarkupChange,
    RulesDisabled,
    Positioned,
    AssEscapes,
    Dialogue,
    Spacing,
    EdgeSpace,
    WordBoundary,
    LineLimits,
    LineCount,
    FormattingBoundary,
    SourceLimit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum InvalidPayload {
    Srt,
    WebVtt,
}

impl InvalidPayload {
    fn error(self) -> Error {
        Error::Invalid(
            match self {
                Self::Srt => "Replacement would leave a blank line in an SRT cue.",
                Self::WebVtt => {
                    "Replacement would create an empty line or invalid WebVTT cue payload."
                }
            }
            .into(),
        )
    }
}

#[derive(Clone, Debug)]
pub struct Match {
    /// Source UTF-16 offsets for textarea selection, not bytes or visible offsets.
    pub start: u32,
    pub end: u32,
    pub skipped: Option<SkipReason>,
    source: std::ops::Range<usize>,
}
#[derive(Clone, Debug)]
pub struct Row {
    pub cue_index: usize,
    pub matches: Vec<Match>,
    pub after: Option<String>,
    pub skipped: Option<SkipReason>,
}
pub struct Proposal {
    format: subtitle_formats::Format,
    document: Document,
    rows: Vec<Row>,
    before_findings: usize,
    after_findings: usize,
    matches: usize,
    replacement: Option<String>,
    suggestions: Vec<String>,
}
impl Proposal {
    pub fn suggestions(&self) -> &[String] {
        &self.suggestions
    }
    pub fn document(&self) -> &Document {
        &self.document
    }
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }
    pub fn matches(&self) -> usize {
        self.matches
    }
    pub fn changed(&self) -> usize {
        self.rows.iter().filter(|r| r.after.is_some()).count()
    }
    pub fn before_findings(&self) -> usize {
        self.before_findings
    }
    pub fn after_findings(&self) -> usize {
        self.after_findings
    }
    pub fn edit(&self, current: &Document, only: Option<(usize, usize)>) -> Result<Edit> {
        if current != &self.document {
            return Err(Error::Invalid("Subtitles changed; preview again.".into()));
        }
        let mut texts: Vec<_> = current
            .cues()
            .iter()
            .map(|c| CueText {
                id: c.id(),
                text: c.text().into(),
            })
            .collect();
        let mut changed = false;
        if let Some((cue, index)) = only {
            let row = self
                .rows
                .iter()
                .find(|r| r.cue_index == cue)
                .ok_or_else(|| Error::Invalid("Match no longer exists.".into()))?;
            let found = row
                .matches
                .get(index)
                .filter(|m| m.skipped.is_none())
                .ok_or_else(|| Error::Invalid("This match cannot be replaced safely.".into()))?;
            let replacement = self
                .replacement
                .as_deref()
                .ok_or_else(|| Error::Invalid("Create a replacement preview first.".into()))?;
            let source = current.cues()[cue].text();
            let after = format!(
                "{}{}{}",
                &source[..found.source.start],
                replacement,
                &source[found.source.end..]
            );
            if after.len() > MAX_CUE_BYTES || !same_markup(source, &after, self.format) {
                return Err(Error::Invalid(
                    "This replacement would change markup or exceed the cue limit.".into(),
                ));
            }
            replacement_payload(self.format, &after).map_err(InvalidPayload::error)?;
            changed = after != source;
            texts[cue].text = after;
        } else {
            for row in &self.rows {
                if let Some(text) = &row.after {
                    texts[row.cue_index].text = text.clone();
                    changed = true;
                }
            }
        }
        if !changed {
            return Err(Error::Invalid(
                "There are no text changes to accept.".into(),
            ));
        }
        Ok(Edit::TextBatch { texts })
    }
}

pub fn propose(
    document: Document,
    profile: &Profile,
    operation: &Operation,
    checkpoint: impl FnMut() -> Result<()>,
) -> Result<Proposal> {
    propose_for_format(
        document,
        subtitle_formats::Format::Srt,
        profile,
        operation,
        checkpoint,
    )
}
pub fn propose_for_format<'a>(
    document: Document,
    format: subtitle_formats::Format,
    profile: impl Into<crate::quality::Evaluation<'a>>,
    operation: &Operation,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<Proposal> {
    let context = profile.into().with_format(format);
    let profile = context.profile;
    checkpoint()?;
    let (search, replacement) = search(operation)?;
    if matches!(
        format,
        subtitle_formats::Format::Ass | subtitle_formats::Format::Ssa
    ) && replacement.is_some_and(|text| text.contains('\n'))
    {
        return Err(Error::Invalid("ASS/SSA replacement accepts plain text without line breaks; use Join/Reflow or the cue editor to change breaks explicitly.".into()));
    }
    let before = quality::evaluate(&document, context, |_, _| checkpoint())?;
    let before_findings = before.findings.len();
    if let Operation::LanguageSuggestions {
        cue_index,
        start,
        end,
        original,
    } = operation
    {
        let valid = before.findings.iter().any(|f| {
            f.rule == quality::Rule::Spelling
                && f.cue_index == *cue_index
                && f.language.as_ref().is_some_and(|d| {
                    d.start == *start
                        && d.end == *end
                        && d.word == *original
                        && d.manual_reason.is_none()
                })
        });
        if !valid {
            return Err(Error::Invalid(
                "Spelling finding changed or requires manual editing; run checks again.".into(),
            ));
        }
        let suggestions = crate::language::suggestions(
            profile.language_tools.dictionary,
            original,
            &mut checkpoint,
        )?;
        return Ok(Proposal {
            format,
            document,
            rows: vec![],
            before_findings,
            after_findings: before_findings,
            matches: 0,
            replacement: None,
            suggestions,
        });
    }
    if let Operation::LanguageCorrection {
        cue_index,
        start,
        end,
        original,
        replacement,
    } = operation
    {
        let valid = before.findings.iter().any(|f| {
            f.cue_index == *cue_index
                && f.language.as_ref().is_some_and(|d| {
                    d.start == *start
                        && d.end == *end
                        && d.word == *original
                        && d.manual_reason.is_none()
                        && (f.rule == quality::Rule::Spelling
                            || d.replacement.as_deref() == Some(replacement.as_str()))
                })
        });
        if !valid {
            return Err(Error::Invalid(
                "Language finding changed or requires manual editing; run checks again.".into(),
            ));
        }
    }
    // Only the count and selected-finding validation remain necessary. Release
    // the full first report before allocating candidate/after reports.
    drop(before);
    let mut rows = vec![];
    let mut matches = 0;
    let mut output_bytes = 0;
    for (cue_index, cue) in document.cues().iter().enumerate() {
        checkpoint()?;
        let source = cue.text();
        if let Operation::LanguageCorrection {
            cue_index: target, ..
        } = operation
            && cue_index != *target as usize
        {
            output_bytes += source.len();
            continue;
        }
        if source.len() > MAX_CUE_BYTES {
            rows.push(Row {
                cue_index,
                matches: vec![],
                after: None,
                skipped: Some(SkipReason::CueLimit),
            });
            output_bytes += source.len();
            continue;
        }
        let mut projection = Projection::for_format(source, format);
        if format == subtitle_formats::Format::WebVtt {
            projection.layout |= cue
                .metadata()
                .and_then(|m| m.get("Settings"))
                .is_some_and(|s| !s.is_empty());
        }
        let mut row = if let Operation::LanguageCorrection {
            start,
            end,
            original,
            replacement,
            ..
        } = operation
        {
            matches += 1;
            correction_row(
                cue_index,
                source,
                &projection,
                *start,
                *end,
                original,
                replacement,
            )?
        } else if let Some(regex) = &search {
            replace_row(
                cue_index,
                source,
                &projection,
                regex,
                replacement,
                &mut matches,
                &mut checkpoint,
            )?
        } else {
            reflow::row(
                cue_index,
                source,
                &projection,
                profile,
                matches!(operation, Operation::JoinLines),
            )
        };
        if matches!(operation, Operation::JoinLines | Operation::Reflow)
            && cue
                .metadata()
                .and_then(|m| m.get("Effect"))
                .is_some_and(|effect| !effect.trim().is_empty())
        {
            row.after = None;
            row.skipped = Some(SkipReason::EventEffects);
        }
        output_bytes += row.after.as_ref().map_or(source.len(), String::len);
        if output_bytes > quality::MAX_TEXT_BYTES {
            return Err(Error::Limit(
                "Proposed text exceeds 16 MiB; narrow the operation.".into(),
            ));
        }
        if row.after.is_some() || row.skipped.is_some() || !row.matches.is_empty() {
            rows.push(row);
        }
    }
    checkpoint()?;
    let changed = rows.iter().any(|r| r.after.is_some());
    let after_findings = if changed {
        let mut cursor = rows.iter().peekable();
        let mut cues = Vec::with_capacity(document.cues().len());
        for (i, cue) in document.cues().iter().enumerate() {
            checkpoint()?;
            let row = if cursor.peek().is_some_and(|r| r.cue_index == i) {
                cursor.next()
            } else {
                None
            };
            let text = row.and_then(|r| r.after.as_deref()).unwrap_or(cue.text());
            let mut candidate = Cue::new(cue.id(), cue.start(), cue.end(), text.into())
                .map_err(|error| Error::Invalid(error.into()))?;
            if let Some(metadata) = cue.metadata() {
                candidate = candidate.with_metadata(metadata.clone());
            }
            cues.push(candidate);
        }
        let candidate = Document::new(cues).map_err(|error| Error::Invalid(error.into()))?;
        quality::evaluate(&candidate, context, |_, _| checkpoint())?
            .findings
            .len()
    } else {
        before_findings
    };
    checkpoint()?;
    Ok(Proposal {
        format,
        document,
        rows,
        before_findings,
        after_findings,
        matches,
        replacement: replacement.map(str::to_owned),
        suggestions: vec![],
    })
}
fn search(operation: &Operation) -> Result<(Option<Regex>, Option<&str>)> {
    let (query, sensitive, replacement) = match operation {
        Operation::LanguageCorrection { replacement, .. } => return Ok((None, Some(replacement))),
        Operation::Find {
            query,
            case_sensitive,
        } => (query, case_sensitive, None),
        Operation::Replace {
            query,
            replacement,
            case_sensitive,
        } => {
            if replacement.len() > MAX_INPUT_BYTES
                || replacement.contains(['\r', '\0', '<', '>', '{', '}', '\\'])
            {
                return Err(Error::Invalid("Replacement must be at most 4096 UTF-8 bytes of plain text, without markup delimiters, backslashes, CR or NUL.".into()));
            }
            (query, case_sensitive, Some(replacement.as_str()))
        }
        _ => return Ok((None, None)),
    };
    if query.is_empty() || query.len() > MAX_INPUT_BYTES || query.contains(['\r', '\0']) {
        return Err(Error::Invalid(
            "Find text must contain 1–4096 UTF-8 bytes without CR or NUL.".into(),
        ));
    }
    let regex = RegexBuilder::new(&regex::escape(query))
        .case_insensitive(!sensitive)
        .size_limit(4 * 1024 * 1024)
        .build()
        .map_err(|e| Error::Invalid(format!("Cannot search: {e}")))?;
    Ok((Some(regex), replacement))
}

fn correction_row(
    cue_index: usize,
    source: &str,
    projection: &Projection,
    start: u32,
    end: u32,
    original: &str,
    replacement: &str,
) -> Result<Row> {
    if replacement.is_empty()
        || replacement.len() > 128
        || replacement.chars().any(char::is_control)
        || replacement.contains(['<', '>', '{', '}', '\\'])
    {
        return Err(Error::Invalid("Language corrections require 1–128 UTF-8 bytes of plain text without controls or markup delimiters.".into()));
    }
    let mut units = 0;
    let mut first = None;
    let mut last = None;
    for (at, c) in source
        .char_indices()
        .chain(std::iter::once((source.len(), '\0')))
    {
        if units == start {
            first = Some(at);
        }
        if units == end {
            last = Some(at);
            break;
        }
        units += c.len_utf16() as u32;
    }
    let range = first
        .zip(last)
        .filter(|(a, b)| a < b)
        .map(|(a, b)| a..b)
        .ok_or_else(|| {
            Error::Invalid("Correction range is not on Unicode character boundaries.".into())
        })?;
    if &source[range.clone()] != original
        || !projection.safe_range(source, range.clone())
        || projection.ambiguous.is_some()
    {
        return Err(Error::Invalid(
            "Correction source changed or crosses protected markup.".into(),
        ));
    }
    let after = format!(
        "{}{}{}",
        &source[..range.start],
        replacement,
        &source[range.end..]
    );
    if after.len() > MAX_CUE_BYTES || !same_markup(source, &after, projection.format) {
        return Err(Error::Invalid(
            "Correction would alter markup or exceed the cue limit.".into(),
        ));
    }
    replacement_payload(projection.format, &after).map_err(InvalidPayload::error)?;
    Ok(Row {
        cue_index,
        matches: vec![Match {
            start,
            end,
            skipped: None,
            source: range,
        }],
        after: (after != source).then_some(after),
        skipped: None,
    })
}
fn replace_row(
    cue_index: usize,
    source: &str,
    projection: &Projection,
    regex: &Regex,
    replacement: Option<&str>,
    total: &mut usize,
    checkpoint: &mut impl FnMut() -> Result<()>,
) -> Result<Row> {
    let mut row = Row {
        cue_index,
        matches: vec![],
        after: None,
        skipped: None,
    };
    let mut patches = vec![];
    // Build source UTF-16 offsets once; repeated matches must not rescan prefixes.
    let mut utf16 = vec![0u32; source.len() + 1];
    let mut units = 0;
    for (at, c) in source.char_indices() {
        utf16[at] = units;
        units += c.len_utf16() as u32;
    }
    utf16[source.len()] = units;
    for found in regex.find_iter(&projection.visible) {
        checkpoint()?;
        *total += 1;
        if *total > MAX_MATCHES {
            return Err(Error::Limit(
                "More than 100,000 matches; narrow the search.".into(),
            ));
        }
        let range = projection.source_range(found.range());
        let skipped = projection.ambiguous.map(SkipReason::Markup).or_else(|| {
            (!projection.safe_range(source, range.clone())).then_some(SkipReason::ProtectedRange)
        });
        row.matches.push(Match {
            start: utf16[range.start],
            end: utf16[range.end],
            skipped,
            source: range.clone(),
        });
        if skipped.is_none()
            && let Some(replacement) = replacement
        {
            patches.push((range, replacement));
        }
    }
    if !patches.is_empty() {
        // Apply in a single forward pass. Never quadratic insertions into a large cue.
        let extra = patches.iter().map(|(_, s)| s.len()).sum::<usize>();
        if extra > quality::MAX_TEXT_BYTES {
            return Err(Error::Limit("Replacement expansion exceeds 16 MiB.".into()));
        }
        let removed = patches.iter().map(|(r, _)| r.len()).sum::<usize>();
        if source.len() - removed + extra > MAX_CUE_BYTES {
            row.skipped = Some(SkipReason::ReplacementLimit);
            for found in &mut row.matches {
                found.skipped = row.skipped;
            }
            return Ok(row);
        }
        let mut after = String::with_capacity(source.len() + extra);
        let mut at = 0;
        for (range, text) in patches {
            after.push_str(&source[at..range.start]);
            after.push_str(text);
            at = range.end;
        }
        after.push_str(&source[at..]);
        if after != source {
            if let Err(reason) = replacement_payload(projection.format, &after) {
                row.skipped = Some(SkipReason::Payload(reason));
                // Only the complete replacement has been validated. Another occurrence
                // in the same cue can still be safe when replaced on its own.
                if let [found] = row.matches.as_mut_slice() {
                    found.skipped = row.skipped;
                }
            } else if !same_markup(source, &after, projection.format) {
                for found in &mut row.matches {
                    found.skipped = Some(SkipReason::MarkupChange);
                }
            } else {
                row.after = Some(after);
            }
        }
    }
    Ok(row)
}

fn replacement_payload(
    format: subtitle_formats::Format,
    text: &str,
) -> std::result::Result<(), InvalidPayload> {
    use subtitle_formats::{Format, srt, webvtt};
    match format {
        Format::Srt => srt::validate_text(text).map_err(|_| InvalidPayload::Srt),
        Format::WebVtt => webvtt::validate_payload(text).map_err(|_| InvalidPayload::WebVtt),
        // ASS/SSA replacement input already excludes line breaks and control characters.
        Format::Ass | Format::Ssa => Ok(()),
    }
}

fn same_markup(before: &str, after: &str, format: subtitle_formats::Format) -> bool {
    let old = Projection::for_format(before, format);
    let new = Projection::for_format(after, format);
    old.ambiguous == new.ambiguous
        && old
            .protected
            .iter()
            .map(|r| &before[r.clone()])
            .eq(new.protected.iter().map(|r| &after[r.clone()]))
}

/// Apply only checker-supplied, unambiguous source ranges, right to left so
/// offsets remain those of the accepted cue. Reuse the manual preview guards.
pub(crate) fn issue_text(
    cue: &Cue,
    context: quality::Evaluation<'_>,
    findings: &[(usize, &quality::Finding)],
    checkpoint: &mut impl FnMut() -> Result<()>,
) -> Result<Option<(String, Vec<usize>)>> {
    use quality::Rule;
    if cue.text().len() > MAX_CUE_BYTES
        || cue
            .metadata()
            .and_then(|m| m.get("Effect"))
            .is_some_and(|e| !e.trim().is_empty())
    {
        return Ok(None);
    }
    let mut text = cue.text().to_owned();
    let mut ids = Vec::new();
    let mut ranges: Vec<_> = findings
        .iter()
        .filter_map(|(id, f)| {
            let detail = f.language.as_ref()?;
            if detail.manual_reason.is_some() || f.rule == Rule::Spelling {
                return None;
            }
            Some((*id, detail, detail.replacement.as_deref()?))
        })
        .collect();
    ranges.sort_by_key(|(_, d, _)| std::cmp::Reverse(d.start));
    let mut edge = u32::MAX;
    for (id, d, replacement) in ranges.into_iter().take(200) {
        checkpoint()?;
        if d.end > edge {
            continue;
        }
        let p = Projection::for_format(&text, context.format);
        if let Ok(Row {
            after: Some(next), ..
        }) = correction_row(0, &text, &p, d.start, d.end, &d.word, replacement)
        {
            edge = d.start;
            text = next;
            ids.push(id);
        }
    }
    let lines = findings
        .iter()
        .filter(|(_, f)| matches!(f.rule, Rule::LineLength | Rule::LineCount))
        .map(|(id, _)| *id)
        .collect::<Vec<_>>();
    if !lines.is_empty() {
        let mut p = Projection::for_format(&text, context.format);
        if context.format == subtitle_formats::Format::WebVtt {
            p.layout |= cue
                .metadata()
                .and_then(|m| m.get("Settings"))
                .is_some_and(|s| !s.is_empty());
        }
        // Reflow balances the visible words. The selected measurement
        // algorithm can count different text, notably literal ASS escapes.
        // Do not move an intentional break unless the reported issue clears.
        let mut fits = |source: &str| -> Result<bool> {
            let metrics = quality::metrics::for_algorithm(
                source,
                context.format,
                context.profile.text_algorithm,
                &mut *checkpoint,
            )?;
            let limits = &context.profile.rules.lines;
            Ok(metrics.lines.len() <= limits.maximum_lines as usize
                && metrics
                    .lines
                    .iter()
                    .all(|&n| n <= limits.maximum_characters)
                && (metrics.lines.len() != 1 || metrics.lines[0] <= limits.single_line_preferred))
        };
        if !fits(&text)?
            && let Some(next) = reflow::row(0, &text, &p, context.profile, false).after
            && fits(&next)?
        {
            text = next;
            ids.extend(lines);
        }
    }
    Ok((text != cue.text() && !ids.is_empty()).then_some((text, ids)))
}

#[cfg(test)]
mod tests;
