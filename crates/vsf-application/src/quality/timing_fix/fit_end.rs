//! Single-cue end fitting. The same plan can be used for preview and acceptance.
use super::search::Bounds;
use super::{Error, Evaluation, Result, Scenes, SpeedBasis, Windows, metrics, overlap_groups};
use crate::quality::{MAX_CUES, MAX_TEXT_BYTES, scene::SceneCoverage};
use metrics::ReadingPrior;
use subtitle_core::{Cue, CueId, Document, Milliseconds};

const TARGET_RS: u64 = 20;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FitEndLimit {
    NextCue { number: usize, gap_ms: u32 },
    ShotChange(Milliseconds),
    MediaEnd,
    FormatPrecision,
    Profile,
    EmptyText,
    AmbiguousMarkup,
    Locked,
    OverlappingCues,
    NeighbourSpeed { number: usize },
}

impl FitEndLimit {
    pub fn label(self) -> String {
        match self {
            Self::NextCue { number, gap_ms } => format!("Cue {number} needs a {gap_ms} ms gap"),
            Self::ShotChange(time) => {
                format!(
                    "Shot change at {}",
                    subtitle_formats::srt::format_time(time)
                )
            }
            Self::MediaEnd => "End of media".into(),
            Self::FormatPrecision => "Subtitle format precision or time limit".into(),
            Self::Profile => "Quality profile timing limits".into(),
            Self::EmptyText => "Cue has no readable text".into(),
            Self::Locked => "Timing is locked for this cue".into(),
            Self::AmbiguousMarkup => "Cue markup or effects need manual timing".into(),
            Self::OverlappingCues => "Overlapping cues need manual timing here".into(),
            Self::NeighbourSpeed { number } => {
                format!("Cue {number} would read outside its speed limits")
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct FitEnd {
    pub end_ms: Milliseconds,
    pub before_rs: Option<f64>,
    pub after_rs: Option<f64>,
    pub limit: Option<FitEndLimit>,
    pub scene_coverage: SceneCoverage,
}

/// Move only the selected end toward RS 20. Existing timing violations may
/// remain when a safe partial fit improves the cue. The caller owns version
/// checks, provisional-scene confirmation and the accepted history transaction.
pub fn fit_end(
    document: &Document,
    context: Evaluation<'_>,
    scenes: &Scenes,
    cue_id: CueId,
    media_end: Option<Milliseconds>,
) -> Result<FitEnd> {
    context.profile.validate()?;
    let cues = document.cues();
    if cues.len() > MAX_CUES
        || cues.iter().map(|cue| cue.text().len()).sum::<usize>() > MAX_TEXT_BYTES
    {
        return Err(Error::Limit(
            "Cue end fitting exceeds quality input limits".into(),
        ));
    }
    let index = cues
        .iter()
        .position(|cue| cue.id() == cue_id)
        .ok_or_else(|| Error::Invalid("The cue to fit no longer exists".into()))?;
    let cue = &cues[index];
    let windows = Windows::for_format(context.profile, scenes, context.format, || Ok(()))?;
    let mut result = FitEnd {
        end_ms: cue.end(),
        before_rs: None,
        after_rs: None,
        limit: None,
        scene_coverage: windows.coverage(),
    };
    if cue.timing_locked() {
        result.limit = Some(FitEndLimit::Locked);
        return Ok(result);
    }
    if crate::subtitle_markup::retiming_is_ambiguous(cue, context.format) {
        result.limit = Some(FitEndLimit::AmbiguousMarkup);
        return Ok(result);
    }
    let text = metrics::for_algorithm(
        cue.text(),
        context.format,
        context.profile.text_algorithm,
        || Ok(()),
    )?;
    if text.empty {
        result.limit = Some(FitEndLimit::EmptyText);
        return Ok(result);
    }

    let mut order: Vec<_> = (0..cues.len())
        .filter(|&i| cues[i].timing_group() == cue.timing_group())
        .collect();
    order.sort_by_key(|&index| (cues[index].start(), index));
    let position =
        order.partition_point(|&other| (cues[other].start(), other) < (cue.start(), index));
    let (groups, ambiguous) = overlap_groups(document, &order, &mut || Ok(()))?;
    if ambiguous[groups[index]] {
        result.limit = Some(FitEndLimit::OverlappingCues);
        return Ok(result);
    }
    let profile = context.profile;
    let prior = reading_prior(cues, &order[..position], cue.start(), context)?;
    let start = cue.start().get();
    let original = cue.end().get();
    let reading_start = metrics::reading_floor(profile.speed_basis, start, prior);
    let reading_speed = |end: u64| {
        metrics::rates(text.count, end.saturating_sub(reading_start), false)
            .1
            .value()
    };
    result.before_rs = reading_speed(original);
    result.after_rs = result.before_rs;
    let target = reading_start + 500 + u64::from(text.count) * 1000 / TARGET_RS;
    if target == original {
        return Ok(result);
    }

    let step = context.format.time_step_ms();
    let extension = target > original;
    let direction = if extension {
        [original + step, Milliseconds::MAX]
    } else {
        [0, original.saturating_sub(step)]
    };
    // A shortening must leave the end past any overlapping predecessor's end
    // to avoid turning an ordinary overlap into a nested one.
    let previous_end = position
        .checked_sub(1)
        .map(|at| cues[order[at]].end().get());
    let non_nested = previous_end
        .filter(|&end| end > start)
        .map_or(0, |end| end + 1);
    let earliest = direction[0].max(reading_start + 501).max(non_nested);

    let mut latest = media_end.map_or((Milliseconds::MAX, FitEndLimit::FormatPrecision), |end| {
        (end.get(), FitEndLimit::MediaEnd)
    });
    let gap_ms = profile.timing.cue_gap_ms;
    let mut partial_gap_end = None;
    if let Some(&next) = order.get(position + 1) {
        let next_start = cues[next].start().get();
        let end = next_start.saturating_sub(gap_ms.into());
        if end <= latest.0 {
            // A shortening may improve a small gap without fully repairing it.
            // Its endpoint still cannot overlap the next cue or exceed the media.
            let partial_end = next_start.min(latest.0);
            if !extension && original > end && partial_end > end {
                partial_gap_end = Some(partial_end);
            }
            latest = (
                end,
                FitEndLimit::NextCue {
                    number: next + 1,
                    gap_ms,
                },
            );
        }
    }
    if extension && let Some(cut) = next_cut(scenes, cue.end()) {
        let end = cut
            .get()
            .saturating_sub(profile.timing.scene_before_ms.into());
        if end < latest.0 {
            latest = (end, FitEndLimit::ShotChange(cut));
        }
    }
    let (latest_end, latest_limit) = latest;

    let (profile_min, profile_max) =
        Bounds::from_count(text.count, false, profile).end_interval(start, reading_start);

    let choose = |minimum, maximum, end_limit: u64| {
        let lower = earliest.max(minimum).div_ceil(step) * step;
        let upper = end_limit.min(direction[1]).min(maximum) / step * step;
        nearest_end(
            [lower, upper],
            &windows,
            step,
            original,
            target,
            reading_start + 500,
        )
    };
    // A partial fit cannot make a pre-existing duration/speed violation worse.
    let choose_partial = |end_limit| {
        choose(
            profile_min.min(original),
            profile_max.max(original),
            end_limit,
        )
    };
    let candidate = choose(profile_min, profile_max, latest_end)
        .or_else(|| choose_partial(latest_end))
        .or_else(|| partial_gap_end.and_then(choose_partial));

    let limit = if target > latest_end && latest_end <= profile_max {
        latest_limit
    } else if target < non_nested && non_nested >= profile_min {
        FitEndLimit::OverlappingCues
    } else if target < profile_min || target > profile_max {
        FitEndLimit::Profile
    } else {
        cut_in_window(&windows, target)
            .map_or(FitEndLimit::FormatPrecision, FitEndLimit::ShotChange)
    };
    let Some((end, shot)) = candidate else {
        result.limit = Some(limit);
        return Ok(result);
    };
    if let Some(number) = worsened_reader(
        cues,
        &order[position + 1..],
        ReadingPrior {
            start: reading_start.min(original),
            end: original,
            count: text.count,
        },
        ReadingPrior {
            start: reading_start,
            end,
            count: text.count,
        },
        context,
    )? {
        result.limit = Some(FitEndLimit::NeighbourSpeed { number });
        return Ok(result);
    }
    result.end_ms = Milliseconds::new(end).map_err(|error| Error::Invalid(error.into()))?;
    result.after_rs = reading_speed(end);
    result.limit = if end > latest_end {
        Some(latest_limit)
    } else {
        (end != target).then_some(shot.map_or(limit, FitEndLimit::ShotChange))
    };
    Ok(result)
}

fn next_cut(scenes: &Scenes, from: Milliseconds) -> Option<Milliseconds> {
    match scenes {
        Scenes::Complete(cuts) | Scenes::Reduced(cuts) | Scenes::Provisional(cuts) => {
            cuts.get(cuts.partition_point(|&cut| cut < from)).copied()
        }
        Scenes::NoMedia | Scenes::Unavailable | Scenes::Partial => None,
    }
}

fn cut_in_window(windows: &Windows, end: u64) -> Option<Milliseconds> {
    let cuts = windows.cuts_in_window(end)?;
    let at = cuts.partition_point(|cut| cut.get() < end);
    [
        cuts.get(at),
        at.checked_sub(1).and_then(|prior| cuts.get(prior)),
    ]
    .into_iter()
    .flatten()
    .min_by_key(|cut| (cut.get().abs_diff(end), **cut))
    .copied()
}

fn nearest_end(
    [lower, upper]: [u64; 2],
    windows: &Windows,
    step: u64,
    original: u64,
    target: u64,
    allowance_end: u64,
) -> Option<(u64, Option<Milliseconds>)> {
    if lower > upper {
        return None;
    }
    let aim = target.clamp(lower, upper);
    // Distance from RS 20 is proportional to |end - target| / (end - allowance).
    // Compare cross-products exactly, including an unavailable original rate.
    let compare = |a: u64, b: u64| {
        let product = |end: u64, other: u64| {
            u128::from(end.abs_diff(target)) * u128::from(other.saturating_sub(allowance_end))
        };
        product(a, b).cmp(&product(b, a))
    };
    [aim / step * step, aim.div_ceil(step) * step]
        .into_iter()
        .flat_map(|end| {
            if let Some((left, right)) = windows.containing(end) {
                let nearest = cut_in_window(windows, end);
                [(left, nearest), (right, nearest)]
            } else {
                [(end as i64, None); 2]
            }
        })
        .filter_map(|(end, cut)| Some((u64::try_from(end).ok()?, cut)))
        .filter(|(end, _)| (lower..=upper).contains(end) && compare(*end, original).is_lt())
        .min_by(|&(a, _), &(b, _)| {
            compare(a, b).then_with(|| (a.abs_diff(original), a).cmp(&(b.abs_diff(original), b)))
        })
}

fn reading_prior(
    cues: &[Cue],
    earlier: &[usize],
    mut next_start: Milliseconds,
    context: Evaluation<'_>,
) -> Result<Option<ReadingPrior>> {
    if context.profile.speed_basis != SpeedBasis::VssOverlapV1 {
        return Ok(None);
    }
    // Work backwards to the nearest break in the chain of adjacent overlaps.
    let mut first = earlier.len();
    for &index in earlier.iter().rev() {
        let cue = &cues[index];
        if cue.end() <= next_start {
            break;
        }
        first -= 1;
        next_start = cue.start();
    }
    let mut prior = None;
    for &index in &earlier[first..] {
        let cue = &cues[index];
        let text = metrics::for_algorithm(
            cue.text(),
            context.format,
            context.profile.text_algorithm,
            || Ok(()),
        )?;
        let end = cue.end().get();
        let start = metrics::reading_floor(context.profile.speed_basis, cue.start().get(), prior);
        prior = Some(ReadingPrior {
            start: start.min(end),
            end,
            count: text.count,
        });
    }
    Ok(prior)
}

fn worsened_reader(
    cues: &[Cue],
    following: &[usize],
    mut before: ReadingPrior,
    mut after: ReadingPrior,
    context: Evaluation<'_>,
) -> Result<Option<usize>> {
    let profile = context.profile;
    if profile.speed_basis != SpeedBasis::VssOverlapV1 || !profile.rules.speed.enabled {
        return Ok(None);
    }
    for &index in following {
        let cue = &cues[index];
        let (start, end) = (cue.start().get(), cue.end().get());
        let old = metrics::reading_floor(profile.speed_basis, start, Some(before)).min(end);
        let new = metrics::reading_floor(profile.speed_basis, start, Some(after)).min(end);
        if old == new {
            break;
        }
        let text = metrics::for_algorithm(
            cue.text(),
            context.format,
            context.profile.text_algorithm,
            || Ok(()),
        )?;
        if Bounds::from_count(text.count, text.empty, profile).worsens_speed(end - old, end - new) {
            return Ok(Some(index + 1));
        }
        before = ReadingPrior {
            start: old,
            end,
            count: text.count,
        };
        after = ReadingPrior {
            start: new,
            end,
            count: text.count,
        };
    }
    Ok(None)
}

#[cfg(test)]
mod tests;
