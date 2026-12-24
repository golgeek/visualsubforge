//! Bounded deterministic checks over an immutable accepted document.
mod live;
use super::{Error, MAX_CUES, MAX_FINDINGS, Profile, Result, metrics};
use crate::language::LanguageCache;
pub use live::LiveReport;
use metrics::{Rate, Rating, TextMetrics};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use subtitle_core::Document;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Rule {
    Empty,
    DurationShort,
    DurationLong,
    CpsLow,
    CpsHigh,
    RsLow,
    RsHigh,
    SpeedUnavailable,
    LineCount,
    LineLength,
    Overlap,
    Gap,
    SceneStart,
    SceneEnd,
    Spelling,
    Typography,
    Capitalization,
    DialogueMarker,
    LanguageCoverage,
    TextCoverage,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Violation,
    Advisory,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    /// Live evidence for adapters. Keep the versioned report format unchanged.
    #[serde(skip)]
    pub expectation: Option<Expectation>,
    pub rule: Rule,
    /// Decimal identity strings avoid JSON/JavaScript integer precision loss.
    pub cue_id: String,
    pub cue_index: u32,
    pub related_cue_id: Option<String>,
    pub severity: Severity,
    pub measured: Option<f64>,
    pub expected: String,
    pub explanation: String,
    pub language: Option<crate::language::Detail>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct CueMetrics {
    pub cue_id: String,
    pub cue_index: u32,
    // Domain timestamps are bounded to < 2^53. f64 here is an exact JSON projection.
    pub start_ms: f64,
    pub end_ms: f64,
    pub duration_ms: f64,
    pub reading_start_ms: f64,
    pub effective_duration_ms: f64,
    pub characters: u32,
    pub line_characters: Vec<u32>,
    pub empty: bool,
    pub cps: Rate,
    pub rs: Rate,
    pub rating: Option<Rating>,
    pub next_cue_id: Option<String>,
    pub gap_ms: Option<f64>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub schema_version: u32,
    /// Format-specific interpretation overrides the profile's historical source
    /// stripping. Omitted in existing SRT/ASS/SSA reports for compatibility.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_interpretation: Option<String>,
    pub profile: Profile,
    pub profile_hash: String,
    pub complete: bool,
    pub scene_coverage: super::scene::SceneCoverage,
    pub language_coverage: crate::language::Coverage,
    pub affected_cues: u32,
    pub metrics: Vec<CueMetrics>,
    pub findings: Vec<Finding>,
}

/// Full evaluation is bounded by cue/text/finding limits. Caller-supplied
/// checkpoints permit cancellation/progress without importing a job framework.
/// Output remains in document order; time neighbors are found chronologically.
pub fn evaluate<'a>(
    document: &Document,
    profile: impl Into<super::Evaluation<'a>>,
    checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Report> {
    evaluate_with_scenes(
        document,
        profile,
        &super::scene::Scenes::NoMedia,
        checkpoint,
    )
}

pub fn evaluate_with_scenes<'a>(
    document: &Document,
    profile: impl Into<super::Evaluation<'a>>,
    scenes: &super::scene::Scenes,
    checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Report> {
    evaluate_report(document, profile.into(), scenes, None, None, checkpoint)
}

/// Only complete cue entries enter the worker-owned cache. A cancelled scan
/// leaves them reusable, and only a completed scan can evict unseen entries.
pub fn evaluate_cached(
    document: &Document,
    context: super::Evaluation<'_>,
    scenes: &super::scene::Scenes,
    cache: &mut LanguageCache,
    checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Report> {
    let report = evaluate_report(document, context, scenes, Some(cache), None, checkpoint)?;
    cache.finish_scan();
    Ok(report)
}

fn evaluate_report(
    document: &Document,
    context: super::Evaluation<'_>,
    scenes: &super::scene::Scenes,
    cache: Option<&mut LanguageCache>,
    mut steps: Option<&mut Vec<live::Step>>,
    mut checkpoint: impl FnMut(usize, usize) -> Result<()>,
) -> Result<Report> {
    let profile = context.profile;
    profile.validate()?;
    let windows =
        super::scene::Windows::for_format(profile, scenes, context.format, || checkpoint(0, 0))?;
    let cues = document.cues();
    let total = cues.len();
    if total > MAX_CUES {
        return Err(Error::Limit(
            "Quality checks support at most 100000 cues".into(),
        ));
    }
    let bytes: usize = cues.iter().map(|c| c.text().len()).sum();
    if bytes > super::MAX_TEXT_BYTES {
        return Err(Error::Limit("Quality text exceeds 16 MiB".into()));
    }
    checkpoint(0, total)?;
    let mut texts = Vec::with_capacity(total);
    for (index, cue) in cues.iter().enumerate() {
        texts.push(metrics::for_algorithm(
            cue.text(),
            context.format,
            profile.text_algorithm,
            || checkpoint(index, total),
        )?);
    }
    let order = super::timing_order(document);
    checkpoint(0, total)?;
    let mut starts = vec![0; total];
    let mut next = vec![None; total];
    // Furthest preceding endpoint supplies one representative nested-overlap
    // relationship per later cue. Enumerating all pairs could be quadratic.
    let mut overlaps = vec![None; total];
    let mut scanned = 0;
    for chronological in super::timing_groups(document, &order) {
        let mut frontier: Option<usize> = None;
        for (position, &i) in chronological.iter().enumerate() {
            checkpoint(scanned, total)?;
            scanned += 1;
            let cue = &cues[i];
            let start = cue.start().get();
            let prior = position.checked_sub(1).map(|p| {
                let j = chronological[p];
                metrics::ReadingPrior {
                    start: starts[j],
                    end: cues[j].end().get(),
                    count: texts[j].count,
                }
            });
            starts[i] =
                metrics::reading_floor(profile.speed_basis, start, prior).min(cue.end().get());
            next[i] = chronological.get(position + 1).copied();
            if let Some(prior) = frontier
                && cues[prior].end().get() > start
            {
                overlaps[i] = Some(prior);
            }
            if frontier.is_none_or(|prior| cue.end() > cues[prior].end()) {
                frontier = Some(i);
            }
        }
    }
    let mut report = Report {
        schema_version: 3,
        text_interpretation: (context.format == subtitle_formats::Format::WebVtt)
            .then(|| "webvtt_utf16_v1".into()),
        profile: profile.clone(),
        profile_hash: profile.fingerprint()?,
        complete: profile.limitations.is_empty() && windows.coverage().available(),
        scene_coverage: windows.coverage(),
        language_coverage: crate::language::Coverage::default(),
        affected_cues: 0,
        metrics: Vec::with_capacity(total),
        // Dense language checks need several findings per cue. Reserve bounded
        // headroom once: repeated vector growth otherwise retains large allocator
        // regions across proposals. The 10k language/duration gates measure RSS.
        findings: Vec::with_capacity(
            total
                .saturating_mul(if profile.language_tools.enabled() {
                    10
                } else {
                    1
                })
                .min(MAX_FINDINGS),
        ),
    };
    let empty_lexicon = crate::language::Lexicon::default();
    let lexicon = context.lexicon.unwrap_or(&empty_lexicon);
    let mut language = crate::language::Analysis::new(&profile.language_tools, lexicon);
    let mut cache = cache;
    if let Some(cache) = cache.as_deref_mut() {
        cache.prepare(&report.profile_hash, context.format, lexicon);
    }
    let mut cache = cache.filter(|_| profile.language_tools.enabled());
    for (i, cue) in cues.iter().enumerate() {
        checkpoint(i, total)?;
        let text = &texts[i];
        let duration = cue.end().get() - cue.start().get();
        let effective = cue.end().get() - starts[i];
        let (cps, rs, rating) = metrics::rates(text.count, effective, text.empty);
        let row = CueMetrics {
            cue_id: cue.id().0.to_string(),
            cue_index: i as u32,
            start_ms: cue.start().get() as f64,
            end_ms: cue.end().get() as f64,
            duration_ms: duration as f64,
            reading_start_ms: starts[i] as f64,
            effective_duration_ms: effective as f64,
            characters: text.count,
            line_characters: text.lines.clone(),
            empty: text.empty,
            cps,
            rs,
            rating,
            next_cue_id: next[i].map(|j| cues[j].id().0.to_string()),
            gap_ms: next[i].map(|j| (cues[j].start().get() as i64 - cue.end().get() as i64) as f64),
        };
        report.complete &= !text.uncertain;
        text_findings(&row, text, profile, &mut report.findings);
        windows.check(&row, &mut report.findings);
        let before = language.coverage.clone();
        let check = || checkpoint(i, total);
        if let Some(cache) = cache.as_deref_mut() {
            cache.check(
                &mut language,
                cue,
                i,
                context.format,
                &mut report.findings,
                check,
            )?;
        } else {
            language.check(cue, i, context.format, &mut report.findings, check)?;
        }
        if let Some(steps) = &mut steps {
            steps.push(live::Step::new(&before, &language));
        }
        if profile.rules.gaps {
            if let Some(prior) = overlaps[i] {
                report.findings.push(Finding {
                    rule: Rule::Overlap, cue_id: cues[prior].id().0.to_string(), cue_index: prior as u32,
                    related_cue_id: Some(row.cue_id.clone()), severity: Severity::Violation,
                    measured: Some((cue.start().get() as i64 - cues[prior].end().get() as i64) as f64),
                    expected: Expectation::Disjoint.description(),
                    expectation: Some(Expectation::Disjoint),
                    explanation: "A preceding cue remains visible when this cue starts; this representative pair also detects nested overlaps.".into(),
                    language: None,
                });
            }
            check_gap(&row, profile, &mut report.findings);
        }
        if report.findings.len() > MAX_FINDINGS {
            return Err(Error::Limit(
                "Quality findings exceed 100000; narrow the enabled rules".into(),
            ));
        }
        report.metrics.push(row);
    }
    report.language_coverage = language.coverage;
    report.complete &=
        report.language_coverage.skipped_cues == 0 && report.language_coverage.skipped_words == 0;
    report.findings.sort_by_key(|f| f.cue_index);
    report.affected_cues = affected_cues(&report);
    checkpoint(total, total)?;
    Ok(report)
}

/// Numeric limits are captured at evaluation time. The reported English text
/// and the machine-readable comparison come from the same value.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Expectation {
    Language(crate::language::LanguageAdvice),
    Scene(Box<super::scene::SceneWindow>),
    Nonempty,
    ReviewText,
    Disjoint,
    MinimumMs(u32),
    MaximumMs(u32),
    MinimumCps(u32),
    MaximumCps(u32),
    MinimumRs(u32),
    BelowRs(u32),
    FiniteCps,
    FiniteRs,
    MaximumLines(u32),
    MaximumCharacters(u32),
    PreferredCharacters(u32),
}
impl Expectation {
    pub(crate) fn description(&self) -> String {
        match self {
            Self::Language(_) => "Review the selected language policy".into(),
            Self::Scene(window) => format!(
                "Endpoint outside ({}, {}) ms; outer edges allowed",
                window.left_ms, window.right_ms
            ),
            Self::ReviewText => "Review visible text".into(),
            Self::Nonempty => "Nonempty text under the selected counting policy".into(),
            Self::Disjoint => "Non-overlapping half-open cue intervals".into(),
            Self::MinimumMs(n) => format!("At least {n} ms"),
            Self::MaximumMs(n) => format!("At most {n} ms"),
            Self::MinimumCps(n) => format!("At least {n} CPS"),
            Self::MaximumCps(n) => format!("At most {n} CPS"),
            Self::MinimumRs(n) => format!("At least {n} RS"),
            Self::BelowRs(n) => format!("Below {n} RS"),
            Self::FiniteCps => "Finite CPS".into(),
            Self::FiniteRs => "Finite RS".into(),
            Self::MaximumLines(n) => format!("At most {n} lines"),
            Self::MaximumCharacters(n) => format!("At most {n} UTF-16 units per line"),
            Self::PreferredCharacters(n) => format!("Prefer at most {n} UTF-16 units"),
        }
    }
}

fn finding(
    row: &CueMetrics,
    rule: Rule,
    measured: Option<f64>,
    expectation: Expectation,
    explanation: &str,
) -> Finding {
    Finding {
        rule,
        cue_id: row.cue_id.clone(),
        cue_index: row.cue_index,
        related_cue_id: None,
        severity: Severity::Violation,
        measured,
        expected: expectation.description(),
        expectation: Some(expectation),
        explanation: explanation.into(),
        language: None,
    }
}

fn affected_cues(report: &Report) -> u32 {
    let affected: HashSet<&str> = report
        .findings
        .iter()
        .flat_map(|f| std::iter::once(f.cue_id.as_str()).chain(f.related_cue_id.as_deref()))
        .collect();
    affected.len() as u32
}

fn text_findings(row: &CueMetrics, text: &TextMetrics, profile: &Profile, out: &mut Vec<Finding>) {
    if text.uncertain {
        let mut advisory = finding(
            row,
            Rule::TextCoverage,
            None,
            Expectation::ReviewText,
            "The visible count is uncertain. Check the markup and line lengths manually.",
        );
        advisory.severity = Severity::Advisory;
        out.push(advisory);
    }
    check_cue(row, text, profile, out);
}

fn check_gap(row: &CueMetrics, profile: &Profile, out: &mut Vec<Finding>) {
    if let Some(gap) = row.gap_ms
        && gap >= 0.0
        && gap < f64::from(profile.timing.cue_gap_ms)
    {
        let mut finding = finding(
            row,
            Rule::Gap,
            Some(gap),
            Expectation::MinimumMs(profile.timing.cue_gap_ms),
            "Gap to the next chronological cue is below the profile minimum.",
        );
        finding.related_cue_id.clone_from(&row.next_cue_id);
        out.push(finding);
    }
}

fn check_cue(row: &CueMetrics, text: &TextMetrics, profile: &Profile, out: &mut Vec<Finding>) {
    let rules = &profile.rules;
    if rules.empty && row.empty && !text.graphic_only && !text.uncertain {
        out.push(finding(
            row,
            Rule::Empty,
            Some(0.0),
            Expectation::Nonempty,
            "The counted text is empty or whitespace only.",
        ));
    }
    if rules.duration.enabled {
        if row.duration_ms < f64::from(rules.duration.minimum_ms) {
            out.push(finding(
                row,
                Rule::DurationShort,
                Some(row.duration_ms),
                Expectation::MinimumMs(rules.duration.minimum_ms),
                "Actual cue duration is below the inclusive minimum.",
            ));
        }
        if row.duration_ms > f64::from(rules.duration.maximum_ms) {
            out.push(finding(
                row,
                Rule::DurationLong,
                Some(row.duration_ms),
                Expectation::MaximumMs(rules.duration.maximum_ms),
                "Actual cue duration exceeds the inclusive maximum.",
            ));
        }
    }
    let s = &rules.speed;
    if s.enabled && !text.empty {
        let numerator = u64::from(text.count) * 1000;
        let duration = row.effective_duration_ms as u64;
        for (rate, denominator, min, max, low, high, is_rs) in [
            (
                &row.cps,
                duration,
                s.minimum_cps,
                s.maximum_cps,
                Rule::CpsLow,
                Rule::CpsHigh,
                false,
            ),
            (
                &row.rs,
                duration.saturating_sub(500),
                s.minimum_rs,
                s.maximum_rs_exclusive,
                Rule::RsLow,
                Rule::RsHigh,
                true,
            ),
        ] {
            if min.is_none() && max.is_none() {
                continue;
            }
            let Some(value) = rate.value() else {
                let required = if is_rs {
                    Expectation::FiniteRs
                } else {
                    Expectation::FiniteCps
                };
                out.push(finding(
                    row, Rule::SpeedUnavailable, None, required,
                    "Effective reading duration is too short for this metric; it is not a passing result.",
                ));
                continue;
            };
            let metric = if is_rs {
                "RS (reading speed after the 500 ms allowance)"
            } else {
                "CPS (characters per second)"
            };
            if let Some(min) = min
                && numerator < u64::from(min) * denominator
            {
                out.push(finding(
                    row,
                    low,
                    Some(value),
                    if is_rs {
                        Expectation::MinimumRs(min)
                    } else {
                        Expectation::MinimumCps(min)
                    },
                    &format!("Unrounded {metric} is below the inclusive minimum."),
                ));
            }
            if let Some(max) = max {
                let bound = u64::from(max) * denominator;
                if numerator > bound || (is_rs && numerator == bound) {
                    out.push(finding(
                        row,
                        high,
                        Some(value),
                        if is_rs {
                            Expectation::BelowRs(max)
                        } else {
                            Expectation::MaximumCps(max)
                        },
                        &format!("Unrounded {metric} exceeds the profile's permitted range."),
                    ));
                }
            }
        }
    }
    if rules.lines.enabled {
        let l = &rules.lines;
        if row.line_characters.len() > l.maximum_lines as usize {
            out.push(finding(
                row,
                Rule::LineCount,
                Some(row.line_characters.len() as f64),
                Expectation::MaximumLines(l.maximum_lines),
                "The cue contains more lines than permitted.",
            ));
        }
        let longest = row.line_characters.iter().copied().max().unwrap_or(0);
        if longest > l.maximum_characters {
            out.push(finding(
                row,
                Rule::LineLength,
                Some(f64::from(longest)),
                Expectation::MaximumCharacters(l.maximum_characters),
                "The longest stripped line exceeds the strict character limit.",
            ));
        } else if row.line_characters.len() == 1 && longest > l.single_line_preferred {
            let mut f = finding(
                row,
                Rule::LineLength,
                Some(f64::from(longest)),
                Expectation::PreferredCharacters(l.single_line_preferred),
                "The single line exceeds the preferred limit but remains within the strict limit.",
            );
            f.severity = Severity::Advisory;
            out.push(f);
        }
    }
}
