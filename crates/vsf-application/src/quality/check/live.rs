//! Reuse one completed scan across text corrections. No history of reports,
//! and no partially updated report escapes a failed or cancelled recheck.
use super::*;
use crate::language::{Analysis, Coverage, Lexicon};
use crate::quality::{
    Evaluation, MAX_TEXT_BYTES,
    scene::{Scenes, Windows},
};
use subtitle_formats::Format;

pub struct LiveReport {
    document: Document,
    format: Format,
    lexicon: Lexicon,
    scenes: Scenes,
    steps: Vec<Step>,
    report: Report,
}

// Language analysis carries sentence state across cues in file order.
pub(super) struct Step {
    sentence_start: bool,
    checked_words: u32,
    skipped_words: u32,
    skipped_cues: u32,
}
impl Step {
    pub(super) fn new(before: &Coverage, after: &Analysis<'_>) -> Self {
        Self {
            sentence_start: after.sentence_start,
            checked_words: after.coverage.checked_words - before.checked_words,
            skipped_words: after.coverage.skipped_words - before.skipped_words,
            skipped_cues: after.coverage.skipped_cues - before.skipped_cues,
        }
    }
}

impl LiveReport {
    pub fn report(&self) -> &Report {
        &self.report
    }

    /// The boolean indicates whether the existing file-order finding index
    /// (positions, rules, severity and both cue identities) is still exact.
    pub fn evaluate(
        previous: Option<Self>,
        document: Document,
        context: Evaluation<'_>,
        scenes: Scenes,
        cache: &mut LanguageCache,
        mut checkpoint: impl FnMut(usize, usize) -> Result<()>,
    ) -> Result<(Self, bool)> {
        let lexicon = context.lexicon.cloned().unwrap_or_default();
        if let Some(mut prior) = previous
            && prior.format == context.format
            && prior.report.profile == *context.profile
            && prior.lexicon == lexicon
            && prior.scenes == scenes
            && let Some(index) = prior.text_change(&document, &mut checkpoint)?
        {
            prior.document = document;
            let reusable = prior.update(index, &mut checkpoint)?;
            return Ok((prior, reusable));
        }
        let mut steps = Vec::with_capacity(document.cues().len().min(MAX_CUES));
        let report = evaluate_report(
            &document,
            context,
            &scenes,
            Some(cache),
            Some(&mut steps),
            checkpoint,
        )?;
        cache.finish_scan();
        Ok((
            Self {
                document,
                format: context.format,
                lexicon,
                scenes,
                steps,
                report,
            },
            false,
        ))
    }

    fn text_change(
        &self,
        document: &Document,
        checkpoint: &mut impl FnMut(usize, usize) -> Result<()>,
    ) -> Result<Option<usize>> {
        let total = document.cues().len();
        if total != self.steps.len() {
            return Ok(None);
        }
        let mut change = None;
        let mut bytes = 0;
        for (i, (a, b)) in self.document.cues().iter().zip(document.cues()).enumerate() {
            if i % 256 == 0 {
                checkpoint(i, total)?;
            }
            // An overlap can propagate reading floors and attach findings to
            // another row. Use the full chronological pass in that case.
            if a.id() != b.id()
                || a.start() != b.start()
                || a.end() != b.end()
                || a.timing_group() != b.timing_group()
                || self.report.metrics[i].gap_ms.is_some_and(|gap| gap < 0.)
            {
                return Ok(None);
            }
            bytes += b.text().len();
            if a.text() != b.text() && change.replace(i).is_some() {
                return Ok(None);
            }
        }
        if bytes > MAX_TEXT_BYTES {
            return Ok(None);
        }
        Ok(change)
    }

    fn update(
        &mut self,
        first: usize,
        checkpoint: &mut impl FnMut(usize, usize) -> Result<()>,
    ) -> Result<bool> {
        let report = &mut self.report;
        let profile = &report.profile;
        let cues = self.document.cues();
        let total = cues.len();
        let windows =
            Windows::for_format(profile, &self.scenes, self.format, || checkpoint(0, total))?;
        let mut language = Analysis::new(&profile.language_tools, &self.lexicon);
        language.sentence_start = first == 0 || self.steps[first - 1].sentence_start;
        let mut replacements = Vec::new();
        let mut end = first;
        for (i, cue) in cues.iter().enumerate().skip(first) {
            checkpoint(i, total)?;
            let text =
                metrics::for_algorithm(cue.text(), self.format, profile.text_algorithm, || {
                    checkpoint(i, total)
                })?;
            let row = &mut report.metrics[i];
            row.characters = text.count;
            row.line_characters.clone_from(&text.lines);
            row.empty = text.empty;
            (row.cps, row.rs, row.rating) =
                metrics::rates(text.count, cue.end().get() - cue.start().get(), text.empty);
            text_findings(row, &text, profile, &mut replacements);
            windows.check(row, &mut replacements);
            let before = language.coverage.clone();
            language.check(cue, i, self.format, &mut replacements, || {
                checkpoint(i, total)
            })?;
            if profile.rules.gaps {
                check_gap(row, profile, &mut replacements);
            }
            let step = Step::new(&before, &language);
            let old = std::mem::replace(&mut self.steps[i], step);
            let coverage = &mut report.language_coverage;
            coverage.checked_words -= old.checked_words;
            coverage.skipped_words -= old.skipped_words;
            coverage.skipped_cues -= old.skipped_cues;
            end = i + 1;
            if replacements.len() > MAX_FINDINGS {
                return Err(Error::Limit(
                    "Quality findings exceed 100000; narrow the enabled rules".into(),
                ));
            }
            if old.sentence_start == language.sentence_start {
                break;
            }
        }
        let coverage = &mut report.language_coverage;
        coverage.checked_words += language.coverage.checked_words;
        coverage.skipped_words += language.coverage.skipped_words;
        coverage.skipped_cues += language.coverage.skipped_cues;
        let start = report
            .findings
            .partition_point(|f| f.cue_index < first as u32);
        let stop = report
            .findings
            .partition_point(|f| f.cue_index < end as u32);
        if report.findings.len() - (stop - start) + replacements.len() > MAX_FINDINGS {
            return Err(Error::Limit(
                "Quality findings exceed 100000; narrow the enabled rules".into(),
            ));
        }
        let old = &report.findings[start..stop];
        let reusable = old.len() == replacements.len()
            && old.iter().zip(&replacements).all(|(a, b)| {
                a.rule == b.rule
                    && a.severity == b.severity
                    && a.cue_id == b.cue_id
                    && a.related_cue_id == b.related_cue_id
            });
        report.findings.splice(start..stop, replacements);
        report.complete = profile.limitations.is_empty()
            && report.scene_coverage.available()
            && coverage.skipped_cues == 0
            && coverage.skipped_words == 0
            && !report.findings.iter().any(|f| f.rule == Rule::TextCoverage);
        if !reusable {
            report.affected_cues = affected_cues(report);
        }
        checkpoint(total, total)?;
        Ok(reusable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use subtitle_core::{Cue, CueId, Milliseconds};

    fn document(text: &str, second: u64) -> Document {
        let cues = [
            (100, text),
            (second, "lower case"),
            (2200, "Third"),
            (3200, "end"),
        ]
        .into_iter()
        .enumerate()
        .map(|(i, (at, text))| {
            Cue::new(
                CueId(20 - i as u64),
                Milliseconds::new(at).unwrap(),
                Milliseconds::new(at + 950).unwrap(),
                text.to_owned(),
            )
            .unwrap()
        })
        .collect();
        Document::new(cues).unwrap()
    }

    #[test]
    fn text_changes_and_undo_match_full_evidence_and_file_order() {
        let mut cache = LanguageCache::default();
        let mut prior = None;
        let mut profile = Profile::default().custom("live".into(), "Live check".into());
        profile.language_tools.capitalization = true;
        profile.language_tools.typography = true;
        let scenes = Scenes::Complete(vec![Milliseconds::new(110).unwrap()]);
        for (text, second, expected) in [
            ("Hello", 1100, false),
            ("World", 1100, true),
            ("World!", 1100, false),
            ("World", 1100, false),
            ("Hello", 1100, true),
            ("<i>Different</i>", 1100, true),
            ("Broken <i>", 1100, false),
            ("Hi", 900, false),
            ("New!", 900, false),
        ] {
            let doc = document(text, second);
            let full = evaluate_with_scenes(&doc, &profile, &scenes, |_, _| Ok(())).unwrap();
            let (live, reused) = LiveReport::evaluate(
                prior,
                doc,
                (&profile).into(),
                scenes.clone(),
                &mut cache,
                |_, _| Ok(()),
            )
            .unwrap();
            assert_eq!(live.report(), &full, "{text}");
            assert_eq!(reused, expected, "{text}");
            prior = Some(live);
        }
    }

    #[test]
    fn policy_scene_and_cancelled_rechecks_cannot_reuse_stale_findings() {
        let mut cache = LanguageCache::default();
        let mut prior = None;
        let mut profile = Profile::default().custom("live".into(), "Live check".into());
        for (text, scenes) in [
            ("First", Scenes::NoMedia),
            (
                "Other",
                Scenes::Complete(vec![Milliseconds::new(110).unwrap()]),
            ),
            (
                "Third",
                Scenes::Complete(vec![Milliseconds::new(110).unwrap()]),
            ),
        ] {
            if text == "Third" {
                profile.language_tools.capitalization = true;
            }
            let doc = document(text, 1100);
            let full = evaluate_with_scenes(&doc, &profile, &scenes, |_, _| Ok(())).unwrap();
            let (live, reused) =
                LiveReport::evaluate(prior, doc, (&profile).into(), scenes, &mut cache, |_, _| {
                    Ok(())
                })
                .unwrap();
            assert!(!reused);
            assert_eq!(live.report(), &full);
            prior = Some(live);
        }
        let result = LiveReport::evaluate(
            prior,
            document("Last!", 1100),
            (&profile).into(),
            Scenes::Complete(vec![Milliseconds::new(110).unwrap()]),
            &mut cache,
            |i, total| {
                if i == total && total > 0 {
                    Err(Error::Cancelled)
                } else {
                    Ok(())
                }
            },
        );
        assert!(matches!(result, Err(Error::Cancelled)));
    }
}
