//! Read-only rates for a moving cue. Preparation excludes that cue from the
//! chronological index so a start drag can cross its former neighbors.
use super::{
    Error, MAX_CUES, MAX_TEXT_BYTES, Result,
    metrics::{self, Rate, Rating, ReadingPrior},
    profile::{SpeedBasis, TextAlgorithm},
};
use subtitle_core::{CueId, Document, Milliseconds};
use subtitle_formats::Format;

pub struct Context {
    original_index: usize,
    format: Format,
    basis: SpeedBasis,
    count: u32,
    empty: bool,
    neighbors: Vec<Neighbor>,
}

struct Neighbor {
    index: usize,
    start: u64,
    end: u64,
    latest_end: u64,
    reading_prior: Option<ReadingPrior>,
}

pub struct Measurement {
    pub cps: Rate,
    pub rs: Rate,
    pub rating: Option<Rating>,
    pub previous_gap_ms: Option<i64>,
    pub next_gap_ms: Option<i64>,
}

impl Context {
    pub fn prepare(
        document: &Document,
        id: CueId,
        format: Format,
        basis: SpeedBasis,
    ) -> Result<Self> {
        Self::prepare_with_algorithm(document, id, format, basis, TextAlgorithm::VssUtf16V1)
    }

    pub fn prepare_with_algorithm(
        document: &Document,
        id: CueId,
        format: Format,
        basis: SpeedBasis,
        algorithm: TextAlgorithm,
    ) -> Result<Self> {
        let cues = document.cues();
        if cues.len() > MAX_CUES {
            return Err(Error::Limit(
                "Timing metrics support at most 100000 cues".into(),
            ));
        }
        let (original_index, original) = cues
            .iter()
            .enumerate()
            .find(|(_, cue)| cue.id() == id)
            .ok_or_else(|| Error::Invalid("Timing cue no longer exists".into()))?;
        let overlap_aware = basis == SpeedBasis::VssOverlapV1;
        let bytes = if overlap_aware {
            cues.iter().map(|cue| cue.text().len()).sum()
        } else {
            original.text().len()
        };
        if bytes > MAX_TEXT_BYTES {
            return Err(Error::Limit("Timing metric text exceeds 16 MiB".into()));
        }
        let counted = metrics::for_algorithm(original.text(), format, algorithm, || Ok(()))?;
        let mut neighbors: Vec<_> = cues
            .iter()
            .enumerate()
            .filter(|(index, cue)| {
                *index != original_index && cue.timing_group() == original.timing_group()
            })
            .map(|(index, cue)| Neighbor {
                index,
                start: cue.start().get(),
                end: cue.end().get(),
                latest_end: 0,
                reading_prior: None,
            })
            .collect();
        neighbors.sort_unstable_by_key(|cue| (cue.start, cue.index));
        let mut latest_end = 0;
        let mut prior = None;
        for neighbor in &mut neighbors {
            latest_end = latest_end.max(neighbor.end);
            neighbor.latest_end = latest_end;
            if overlap_aware {
                let reading_start =
                    metrics::reading_floor(basis, neighbor.start, prior).min(neighbor.end);
                let count =
                    metrics::for_algorithm(cues[neighbor.index].text(), format, algorithm, || {
                        Ok(())
                    })?
                    .count;
                prior = Some(ReadingPrior {
                    start: reading_start,
                    end: neighbor.end,
                    count,
                });
                neighbor.reading_prior = prior;
            }
        }
        Ok(Self {
            original_index,
            format,
            basis,
            count: counted.count,
            empty: counted.empty,
            neighbors,
        })
    }

    pub fn measure(&self, start: Milliseconds, end: Milliseconds) -> Result<Measurement> {
        let start = start.get();
        let end = end.get();
        let step = self.format.time_step_ms();
        if start >= end || !start.is_multiple_of(step) || !end.is_multiple_of(step) {
            return Err(Error::Invalid(
                "Timing preview requires a positive, format-aligned interval".into(),
            ));
        }
        let position = self
            .neighbors
            .partition_point(|cue| (cue.start, cue.index) < (start, self.original_index));
        let previous = position.checked_sub(1).map(|i| &self.neighbors[i]);
        let next = self.neighbors.get(position);
        let reading_start = metrics::reading_floor(
            self.basis,
            start,
            previous.and_then(|cue| cue.reading_prior),
        )
        .min(end);
        let (cps, rs, rating) = metrics::rates(self.count, end - reading_start, self.empty);
        let previous_gap_ms = previous.map(|cue| {
            // The checker uses the latest preceding end for an overlap and
            // the immediate chronological neighbor for a nonnegative gap.
            let preceding_end = if cue.latest_end > start {
                cue.latest_end
            } else {
                cue.end
            };
            start as i64 - preceding_end as i64
        });
        Ok(Measurement {
            cps,
            rs,
            rating,
            previous_gap_ms,
            next_gap_ms: next.map(|cue| cue.start as i64 - end as i64),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quality::{Evaluation, Profile, Rule, evaluate};
    use subtitle_core::{Cue, Editor};

    fn time(ms: u64) -> Milliseconds {
        Milliseconds::new(ms).unwrap()
    }

    #[test]
    fn moving_cue_matches_checker_across_overlaps_order_changes_and_format_counts() {
        let id = CueId(2);
        let original = Document::new(
            [
                (2200, 3700, "An earlier row sharing the candidate start"),
                (900, 2100, "<v Speaker>Tagged &amp; 😀\ncaption</v>"),
                (400, 2600, "First chronologically"),
                (600, 2800, "Overlaps the first cue"),
                (2200, 4100, "A later row sharing the candidate start"),
            ]
            .into_iter()
            .enumerate()
            .map(|(i, (start, end, text))| {
                Cue::new(CueId(i as u64 + 1), time(start), time(end), text.into()).unwrap()
            })
            .collect(),
        )
        .unwrap();
        for format in [Format::Srt, Format::Ass, Format::Ssa, Format::WebVtt] {
            for basis in [SpeedBasis::OrdinaryV1, SpeedBasis::VssOverlapV1] {
                let profile = Profile {
                    speed_basis: basis,
                    ..Profile::default()
                        .custom("timing-metrics-test".into(), "Timing metric parity".into())
                };
                let preview = Context::prepare(&original, id, format, basis).unwrap();
                for (start, end) in [
                    (900, 2100),
                    (0, 2100),
                    (550, 2100),
                    (2200, 2450),
                    (2200, 4000),
                    (4300, 5000),
                ] {
                    let live = preview.measure(time(start), time(end)).unwrap();
                    let mut moved = Editor::new(original.clone());
                    moved
                        .edit(
                            0,
                            id,
                            time(start),
                            time(end),
                            original.cues()[1].text().into(),
                        )
                        .unwrap();
                    let report = evaluate(
                        moved.document(),
                        Evaluation::from(&profile).with_format(format),
                        |_, _| Ok(()),
                    )
                    .unwrap();
                    let accepted = &report.metrics[1];
                    assert_eq!(live.cps, accepted.cps);
                    assert_eq!(live.rs, accepted.rs);
                    assert_eq!(live.rating, accepted.rating);
                    assert_eq!(live.next_gap_ms, accepted.gap_ms.map(|ms| ms as i64));
                }
                let tied_start = preview.measure(time(2200), time(2450)).unwrap();
                assert_eq!(tied_start.previous_gap_ms, Some(-1500));
                assert_eq!(tied_start.next_gap_ms, Some(-250));
            }
        }
    }

    #[test]
    fn ass_requires_a_whole_tick_and_empty_text_has_unavailable_rates() {
        let id = CueId(1);
        let document =
            Document::new(vec![Cue::new(id, time(0), time(800), " ".into()).unwrap()]).unwrap();
        let preview = Context::prepare(&document, id, Format::Ass, SpeedBasis::OrdinaryV1).unwrap();
        assert!(preview.measure(time(0), time(0)).is_err());
        assert!(preview.measure(time(0), time(11)).is_err());
        let live = preview.measure(time(0), time(10)).unwrap();
        assert_eq!(
            live.rs,
            Rate::Unavailable {
                reason: metrics::Unavailable::EmptyText
            }
        );
        assert_eq!(live.cps, live.rs);
        assert_eq!(live.rating, None);
        assert_eq!(live.previous_gap_ms, None);
        assert_eq!(live.next_gap_ms, None);
    }

    #[test]
    fn spacing_matches_nested_overlap_and_crossed_neighbor_findings() {
        let id = CueId(3);
        for (intervals, start, end, previous, next, overlap) in [
            (
                [(0, 5000), (1000, 2000), (5500, 6000)],
                2500,
                3000,
                -2500,
                None,
                Some(("1", "3", -2500.0)),
            ),
            (
                [(0, 1000), (2000, 3000), (3200, 4000)],
                1500,
                4000,
                500,
                Some(-2000),
                Some(("3", "2", -2000.0)),
            ),
            (
                [(0, 5000), (1000, 2000), (5600, 6100)],
                5500,
                6000,
                3500,
                None,
                None,
            ),
        ] {
            let document = Document::new(
                intervals
                    .into_iter()
                    .enumerate()
                    .map(|(index, (start, end))| {
                        Cue::new(
                            CueId(index as u64 + 1),
                            time(start),
                            time(end),
                            "Hello".into(),
                        )
                        .unwrap()
                    })
                    .collect(),
            )
            .unwrap();
            let preview =
                Context::prepare(&document, id, Format::Srt, SpeedBasis::OrdinaryV1).unwrap();
            let live = preview.measure(time(start), time(end)).unwrap();
            let mut moved = Editor::new(document);
            moved
                .edit(0, id, time(start), time(end), "Hello".into())
                .unwrap();
            let report = evaluate(moved.document(), &Profile::default(), |_, _| Ok(())).unwrap();
            assert_eq!(live.previous_gap_ms, Some(previous));
            assert_eq!(live.next_gap_ms, next);
            let involving_moving_cue = report.findings.iter().find(|f| {
                f.rule == Rule::Overlap
                    && (f.cue_id == "3" || f.related_cue_id.as_deref() == Some("3"))
            });
            assert_eq!(
                involving_moving_cue.map(|f| (
                    f.cue_id.as_str(),
                    f.related_cue_id.as_deref().unwrap(),
                    f.measured.unwrap(),
                )),
                overlap
            );
        }
    }
}
