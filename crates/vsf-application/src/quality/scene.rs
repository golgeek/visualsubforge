//! Scene inputs and endpoint policy, independent of media, filesystem and UI.
//! A completed visual analysis is heuristic, including a completed empty result.
use super::{CueMetrics, Error, Expectation, Finding, Profile, Result, Rule, Severity};
use serde::{Deserialize, Serialize};
use subtitle_core::Milliseconds;

/// Adapters round actual timestamps to nearest ms (ties upward), then deduplicate.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Scenes {
    NoMedia,
    Unavailable,
    Partial,
    /// Stable, identified desktop evidence. Absence of a cut is inconclusive.
    Provisional(Vec<Milliseconds>),
    Complete(Vec<Milliseconds>),
    Reduced(Vec<Milliseconds>),
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SceneCoverage {
    NotRequired,
    Checked,
    Reduced,
    NoMedia,
    Unavailable,
    Partial,
}
impl SceneCoverage {
    /// Attached media with active scene buffers and incomplete evidence.
    pub fn provisional(self) -> bool {
        matches!(self, Self::Partial | Self::Unavailable)
    }

    /// Complete relative to the supplied input, not proof that every cut exists.
    pub fn available(self) -> bool {
        matches!(self, Self::NotRequired | Self::Checked | Self::Reduced)
    }
}

/// The interval includes format rounding, while the timecodes identify
/// actual cuts. Preserve signed decimal bounds and the full cut count even
/// when only the first and last timecodes are shown for a dense chain.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct SceneWindow {
    pub left_ms: String,
    pub right_ms: String,
    pub cut_count: u32,
    pub timecodes: Vec<String>,
    pub provisional: bool,
}

/// Open intervals use signed bounds so a cut near zero still excludes time zero.
/// Strictly overlapping windows merge; touching windows retain their safe point.
pub(super) struct Windows {
    coverage: SceneCoverage,
    intervals: Vec<Window>,
    cuts: Vec<Milliseconds>,
}

struct Window {
    left: i64,
    right: i64,
    cuts: std::ops::Range<usize>,
}

/// A dense chain can contain the entire scan. Bound each finding/row's display
/// cost and identify such a chain by its exact inclusive first/last cuts and count.
pub(super) fn cut_timecodes(cuts: &[Milliseconds]) -> Vec<String> {
    let display = if cuts.len() > 16 {
        &[cuts[0], cuts[cuts.len() - 1]]
    } else {
        cuts
    };
    display
        .iter()
        .copied()
        .map(subtitle_formats::srt::format_time)
        .collect()
}
impl Windows {
    /// Expanding open bounds to grid edges preserves exactly the permitted grid
    /// points. Merge expansions once so each later endpoint lookup stays O(log n).
    pub(super) fn for_format(
        profile: &Profile,
        scenes: &Scenes,
        format: subtitle_formats::Format,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        checkpoint()?;
        let before = i64::from(profile.timing.scene_before_ms);
        let after = i64::from(profile.timing.scene_after_ms);
        let coverage = if before == 0 && after == 0 {
            SceneCoverage::NotRequired
        } else {
            match scenes {
                Scenes::NoMedia => SceneCoverage::NoMedia,
                Scenes::Unavailable => SceneCoverage::Unavailable,
                Scenes::Partial | Scenes::Provisional(_) => SceneCoverage::Partial,
                Scenes::Complete(_) => SceneCoverage::Checked,
                Scenes::Reduced(_) => SceneCoverage::Reduced,
            }
        };
        let mut result = Self {
            coverage,
            intervals: Vec::new(),
            cuts: Vec::new(),
        };
        if let Scenes::Complete(cuts) | Scenes::Reduced(cuts) | Scenes::Provisional(cuts) = scenes {
            if cuts.len() > 100_000 {
                return Err(Error::Limit(
                    "Scene checks support at most 100000 cuts".into(),
                ));
            }
            let mut previous = None;
            for cut in cuts {
                checkpoint()?;
                if previous.is_some_and(|p| p >= *cut) {
                    return Err(Error::Invalid(
                        "Scene times must be strictly ordered and unique".into(),
                    ));
                }
                previous = Some(*cut);
                if coverage == SceneCoverage::NotRequired {
                    continue;
                }
                let index = result.cuts.len();
                result.cuts.push(*cut);
                let step = format.time_step_ms() as i64;
                let left = (cut.get() as i64 - before).div_euclid(step) * step;
                let right = -(-(cut.get() as i64 + after)).div_euclid(step) * step;
                if let Some(last) = result.intervals.last_mut()
                    && left < last.right
                {
                    last.right = right;
                    last.cuts.end = index + 1;
                } else {
                    result.intervals.push(Window {
                        left,
                        right,
                        cuts: index..index + 1,
                    });
                }
            }
        }
        Ok(result)
    }
    pub(super) fn coverage(&self) -> SceneCoverage {
        self.coverage
    }
    fn window(&self, time: u64) -> Option<&Window> {
        let time = time as i64;
        let at = self
            .intervals
            .partition_point(|window| window.right <= time);
        self.intervals.get(at).filter(|window| window.left < time)
    }
    pub(super) fn containing(&self, time: u64) -> Option<(i64, i64)> {
        self.window(time).map(|w| (w.left, w.right))
    }
    pub(super) fn cuts_in_window(&self, time: u64) -> Option<&[Milliseconds]> {
        self.window(time).map(|w| &self.cuts[w.cuts.clone()])
    }
    pub(super) fn check(&self, row: &CueMetrics, out: &mut Vec<Finding>) {
        let coverage_note = if self.coverage == SceneCoverage::Partial {
            "Only known provisional cuts have been checked. Crossing a cut alone is allowed."
        } else {
            "Completed visual detection is heuristic; crossing a cut alone is allowed."
        };
        for (time, rule, endpoint) in [
            (row.start_ms, Rule::SceneStart, "Start"),
            (row.end_ms, Rule::SceneEnd, "End"),
        ] {
            if let Some(window) = self.window(time as u64) {
                let (left, right) = (window.left, window.right);
                let cuts = &self.cuts[window.cuts.clone()];
                let times = cut_timecodes(cuts);
                let evidence = if cuts.len() == 1 {
                    format!("the buffer around cut {}", times[0])
                } else if times.len() == cuts.len() {
                    format!("the merged buffer for cuts {}", times.join(", "))
                } else {
                    format!(
                        "the merged buffer for {} consecutive cuts from {} through {}",
                        cuts.len(),
                        times[0],
                        times[1]
                    )
                };
                let expectation = Expectation::Scene(Box::new(SceneWindow {
                    left_ms: left.to_string(),
                    right_ms: right.to_string(),
                    cut_count: cuts.len() as u32,
                    timecodes: times,
                    provisional: self.coverage == SceneCoverage::Partial,
                }));
                out.push(Finding {
                    rule,
                    cue_id: row.cue_id.clone(),
                    cue_index: row.cue_index,
                    related_cue_id: None,
                    severity: Severity::Violation,
                    language: None,
                    measured: Some(time),
                    expected: expectation.description(),
                    expectation: Some(expectation),
                    explanation: format!(
                        "{endpoint} is strictly inside {evidence}. {coverage_note}"
                    ),
                });
            }
        }
    }
}

#[cfg(test)]
mod tests;
