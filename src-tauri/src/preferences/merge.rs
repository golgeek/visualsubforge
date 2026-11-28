//! Pure three-way merge of Settings-owned sections. Dedicated writers own the rest.
use super::{Preferences, Result};

pub(super) fn merge(
    latest: &Preferences,
    baseline: &Preferences,
    draft: &Preferences,
) -> Result<Preferences> {
    // Adding a field requires choosing a Settings section or a dedicated writer.
    // Update `sections` in src/lib/settings/settings-session.svelte.ts to match.
    let Preferences {
        version,
        // Settings sections, grouped as in the section! calls below.
        appearance: _,
        shortcuts: _,
        quality: _,
        timing: _,
        show_quality_metrics: _,
        zoom_waveform_to_cue: _,
        auto_scan_scenes: _,
        scene_detail: _,
        review_name: _,
        // Settings applies a delta to the latest personal word lists.
        personal_words: _,
        // Dedicated writers own these fields. Preserve their latest values.
        layout: _,
        timing_repair: _,
        automatic_updates: _,
    } = latest;
    if baseline.version != *version || draft.version != *version {
        return Err("Unsupported settings version".into());
    }
    let mut result = latest.clone();
    let mut conflicts = Vec::new();
    // Compare tuples so coupled fields are always accepted or rejected together.
    macro_rules! section {
        ($label:literal, $($field:ident),+) => {{
            let old = ($(&baseline.$field,)+);
            let new = ($(&draft.$field,)+);
            let disk = ($(&latest.$field,)+);
            if new != old && new != disk {
                if disk == old {
                    $(result.$field = draft.$field.clone();)+
                } else {
                    conflicts.push($label);
                }
            }
        }};
    }
    section!("appearance", appearance);
    section!("shortcuts", shortcuts);
    section!("quality and timing policy", quality, timing);
    section!("cue metrics", show_quality_metrics);
    section!("waveform zoom", zoom_waveform_to_cue);
    section!("scene scanning", auto_scan_scenes, scene_detail);
    section!("review name", review_name);
    if !conflicts.is_empty() {
        return Err(format!(
            "Settings conflict in {}. Check saved settings before retrying.",
            conflicts.join(", ")
        ));
    }
    result.personal_words = result
        .personal_words
        .with_delta(&baseline.personal_words, &draft.personal_words)
        .map_err(|e| e.to_string())?;
    result.validate()?;
    Ok(result)
}
