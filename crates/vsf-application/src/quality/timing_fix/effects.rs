use super::*;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct EffectSegment {
    pub text: String,
    pub warning: bool,
}

impl EffectSegment {
    pub(super) fn plain(text: String) -> Self {
        Self {
            text,
            warning: false,
        }
    }
}

pub(super) fn spacing(before: i64, after: i64) -> EffectSegment {
    let text = match (before < 0, after < 0) {
        (true, true) => format!("overlap {} → {} ms", -before, -after),
        (true, false) => format!("overlap {} ms → gap {after} ms", -before),
        _ => format!("gap {before} → {after} ms"),
    };
    EffectSegment::plain(text)
}

pub(super) fn speed(effect: &Effect, first: u32) -> Option<EffectSegment> {
    if effect.index != first
        && matches!((effect.before,effect.after),(Some(a),Some(b)) if (a-b).abs()<0.1)
    {
        return None;
    }
    let prefix = if effect.index == first {
        String::new()
    } else {
        format!("cue {} ", effect.index + 1)
    };
    let label = if effect.rule == Rule::CpsHigh {
        "CPS"
    } else {
        "RS"
    };
    let show = |value: Option<f64>| value.map_or_else(|| "—".into(), |value| format!("{value:.1}"));
    let violates = effect.after.is_some_and(|value| {
        value > f64::from(effect.limit)
            || effect.rule == Rule::RsHigh && value == f64::from(effect.limit)
    });
    let mut text = format!(
        "{prefix}{label} {} → {}",
        show(effect.before),
        show(effect.after)
    );
    if violates {
        text.push_str(&format!(" (limit {})", effect.limit));
    }
    Some(EffectSegment {
        text,
        warning: violates && effect.after > effect.before,
    })
}

/// Evidence comes from the same format-adjusted merged window as the search.
pub(super) fn shot(
    label: &str,
    before: u64,
    after: u64,
    windows: &Windows,
    timecodes: &mut Vec<String>,
) -> Option<EffectSegment> {
    let cuts = windows.cuts_in_window(before)?;
    let times = super::super::scene::cut_timecodes(cuts);
    for time in &times {
        if !timecodes.contains(time) {
            timecodes.push(time.clone());
        }
    }
    if cuts.len() > 1 {
        return Some(EffectSegment::plain(format!(
            "{label} at {} → {} (merged window of {} cuts, {} through {})",
            manual::timecode(before),
            manual::timecode(after),
            cuts.len(),
            times.first()?,
            times.last()?
        )));
    }
    let cut = cuts.first()?;
    let side = |value: u64| if value < cut.get() { "before" } else { "after" };
    let old = before.abs_diff(cut.get());
    let new = after.abs_diff(cut.get());
    let text = if side(before) == side(after) {
        format!("{label} {old} → {new} ms {} the cut", side(after))
    } else {
        format!(
            "{label} {old} ms {} → {new} ms {} the cut",
            side(before),
            side(after)
        )
    };
    Some(EffectSegment::plain(text))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_use_the_full_precision_rate() {
        let mut effect = Effect {
            index: 0,
            rule: Rule::CpsHigh,
            limit: 20,
            before: Some(19.),
            after: Some(20.),
        };
        assert_eq!(speed(&effect, 0).unwrap().text, "CPS 19.0 → 20.0");
        effect.rule = Rule::RsHigh;
        assert!(speed(&effect, 0).unwrap().warning);
        effect.after = None;
        assert_eq!(speed(&effect, 0).unwrap().text, "RS 19.0 → —");
        effect.after = Some(19.09);
        assert!(speed(&effect, 1).is_none());
    }
}
