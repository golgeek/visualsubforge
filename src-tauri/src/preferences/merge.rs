//! Pure three-way merge of Settings-owned sections. Dedicated writers own the rest.
use super::{Preferences, SettingsFailure, SettingsResult, SettingsSection};

pub(super) fn merge(
    latest: &Preferences,
    baseline: &Preferences,
    draft: &Preferences,
) -> SettingsResult<Preferences> {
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
        review_display: _,
        // Settings applies a delta to the latest personal word lists.
        personal_words: _,
        // Dedicated writers own these fields. Preserve their latest values.
        layout: _,
        timing_repair: _,
        automatic_updates: _,
    } = latest;
    if baseline.version != *version || draft.version != *version {
        return Err(SettingsFailure::UnsupportedVersion);
    }
    let mut result = latest.clone();
    let mut conflicts = Vec::new();
    // Compare tuples so coupled fields are always accepted or rejected together.
    macro_rules! section {
        ($label:ident, $($field:ident),+) => {{
            let old = ($(&baseline.$field,)+);
            let new = ($(&draft.$field,)+);
            let disk = ($(&latest.$field,)+);
            if new != old && new != disk {
                if disk == old {
                    $(result.$field = draft.$field.clone();)+
                } else {
                    conflicts.push(SettingsSection::$label);
                }
            }
        }};
    }
    section!(Appearance, appearance);
    section!(Shortcuts, shortcuts);
    section!(QualityTiming, quality, timing);
    section!(CueMetrics, show_quality_metrics);
    section!(WaveformZoom, zoom_waveform_to_cue);
    section!(SceneScan, auto_scan_scenes, scene_detail);
    section!(ReviewName, review_name);
    section!(ReviewDisplay, review_display);
    if !conflicts.is_empty() {
        return Err(SettingsFailure::Conflict {
            sections: conflicts,
        });
    }
    result.personal_words = result
        .personal_words
        .with_delta(&baseline.personal_words, &draft.personal_words)
        .map_err(|e| SettingsFailure::Invalid {
            detail: e.to_string(),
        })?;
    result
        .validate()
        .map_err(|detail| SettingsFailure::Invalid { detail })?;
    Ok(result)
}
