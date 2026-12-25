//! Stable upgrades and first launches of a new beta series bind decisions to the
//! original bytes of all three inputs, never to an arbitrary frontend path.
use super::*;
use semver::Version;
use vsf_application::save_lease::acquire_with_wait;

pub(super) fn baseline(path: &Path) -> PathBuf {
    path.with_extension("base.json")
}

fn series(name: &str) -> Option<Version> {
    let v = name
        .strip_prefix("settings-v1-")?
        .strip_suffix("-beta.json")?;
    Version::parse(v)
        .ok()
        .filter(|v| v.pre.is_empty() && v.build.is_empty())
}

// A stable release includes its own beta series. A new beta only considers
// earlier series. Existing beta profiles are never re-seeded.
pub(super) fn candidate(
    path: &Path,
    identity: Option<&str>,
    imported: Option<&str>,
) -> Result<Option<Version>> {
    let dir = path.parent().ok_or("Missing settings directory")?;
    let beta = is_beta_file(path);
    let current = if beta {
        path.file_name().and_then(|n| n.to_str()).and_then(series)
    } else {
        identity
            .and_then(|id| Version::parse(id).ok())
            .filter(|v| v.pre.is_empty())
    };
    let Some(current) = current else {
        return Ok(None);
    };
    let previous = imported.and_then(|s| Version::parse(s).ok());
    let mut newest = None;
    if !dir.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let Some(version) = name.to_str().and_then(series) else {
            continue;
        };
        if (version < current || (!beta && version == current))
            && previous.as_ref().is_none_or(|v| v < &version)
            && newest.as_ref().is_none_or(|v| v < &version)
        {
            newest = Some(version);
        }
    }
    Ok(newest)
}

// Missing and empty slots have the same behavior. Keep the preset, binding
// order and any key assigned on either platform significant.
fn assigned(shortcuts: &shortcuts::Shortcuts) -> shortcuts::Shortcuts {
    let mut keys = shortcuts.clone();
    keys.bindings
        .retain(|b| !b.key.is_empty() || !b.platform_key(true).is_empty());
    keys
}

// Show the two supported values without exposing unrelated or unknown fields.
fn preview(value: impl Serialize) -> Result<String> {
    let json = serde_json::to_value(value).map_err(|e| e.to_string())?;
    let item = match json.as_array().map(Vec::as_slice) {
        Some([single]) => single,
        _ => &json,
    };
    serde_json::to_string_pretty(item).map_err(|e| e.to_string())
}

fn reconcile(
    stable: &Preferences,
    base: &Preferences,
    beta: &Preferences,
    choices: &[String],
    report: &mut SettingsReport,
) -> Result<Preferences> {
    let mut merged = stable.clone();
    // Compare independent fields, keeping coupled quality and timing together.
    macro_rules! field {
        ($name:literal, $($first:ident $(.$sub:ident)?),+) => {{
            let old = ($(&base.$first$(.$sub)?,)+);
            let new = ($(&beta.$first$(.$sub)?,)+);
            let disk = ($(&stable.$first$(.$sub)?,)+);
            if new != old && new != disk {
                if disk != old {
                    report.conflicts.push(($name.into(), preview(disk)?, preview(new)?));
                }
                if disk == old || choices.iter().any(|key| key == $name) {
                    $(merged.$first$(.$sub)? = beta.$first$(.$sub)?.clone();)+
                }
            }
        }};
    }
    field!("theme", appearance.theme);
    field!("density", appearance.density);
    field!("customTitleBar", appearance.custom_title_bar);
    field!("uiLanguage", appearance.ui_language);
    let saved_keys = assigned(&stable.shortcuts);
    let original_keys = assigned(&base.shortcuts);
    let trial_keys = assigned(&beta.shortcuts);
    if trial_keys != original_keys && trial_keys != saved_keys {
        if saved_keys != original_keys {
            report.conflicts.push((
                "shortcuts".into(),
                preview(&saved_keys)?,
                preview(&trial_keys)?,
            ));
        }
        if saved_keys == original_keys || choices.iter().any(|key| key == "shortcuts") {
            merged.shortcuts = beta.shortcuts.clone();
        }
    }
    field!("layout", layout);
    report.imports_layout = merged.layout != stable.layout;
    field!("reviewName", review_name);
    field!("reviewDisplay", review_display);
    field!("qualityTiming", quality, timing);
    field!("cueMetrics", show_quality_metrics);
    field!("waveformZoom", zoom_waveform_to_cue);
    field!("sceneScan", auto_scan_scenes, scene_detail);
    field!("timingRepair", timing_repair);
    merged.personal_words = stable
        .personal_words
        .clone()
        .with_delta(&base.personal_words, &beta.personal_words)
        .map_err(|e| e.to_string())?;
    if stable.automatic_updates == Some(false) || beta.automatic_updates == Some(false) {
        merged.automatic_updates = Some(false);
    } else if stable.automatic_updates == base.automatic_updates {
        merged.automatic_updates = beta.automatic_updates;
    }
    merged.validate()?;
    Ok(merged)
}

fn fingerprint(inputs: &[&[u8]]) -> String {
    inputs
        .iter()
        .map(|bytes| disk::digest(bytes))
        .collect::<String>()
}

const CHANGED: &str = "Settings changed since review";

/// May also run after the user opens the recovery page. Only initial startup
/// may apply an unambiguous migration without a decision.
pub(super) fn prepare(
    path: &Path,
    identity: &str,
    decision: Option<(&str, &[String])>,
) -> Result<(Preferences, SettingsReport)> {
    let dir = path.parent().ok_or("Missing settings directory")?;
    let beta = is_beta_file(path);
    let inherited = beta && !path.try_exists().map_err(|e| e.to_string())?;
    let input = if inherited {
        dir.join(STABLE_SETTINGS)
    } else {
        path.to_owned()
    };
    let raw = disk::bytes(&input)?;
    let bytes = raw.as_deref().unwrap_or_default();
    let mut report = SettingsReport::default();
    let mut stable = match raw.as_deref().map(disk::decode).transpose() {
        Ok(profile) => profile.unwrap_or_default(),
        Err(reason) => {
            report.problem = if reason == "Unsupported settings version" {
                "unsupported"
            } else {
                "damaged"
            }
            .into();
            report.token = fingerprint(&[bytes]);
            if let Some((token, _)) = decision {
                if token != report.token {
                    return Err(CHANGED.into());
                }
                fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                let target = vsf_application::document_save::resolve_path(path)?;
                let _lock = acquire_with_wait(&target, SETTINGS_WAIT)?;
                if target.file_name() != path.file_name()
                    || disk::bytes(&input)? != raw
                    || (inherited && target.exists())
                {
                    return Err(CHANGED.into());
                }
                if !inherited {
                    disk::backup(&target, bytes)?;
                }
                let defaults =
                    serde_json::to_value(Preferences::default()).map_err(|e| e.to_string())?;
                if beta {
                    disk::write_json(&baseline(&target), &defaults)?;
                }
                disk::write_json(&target, &defaults)?;
            }
            return Ok((Preferences::default(), report));
        }
    };
    report.warnings = std::mem::take(&mut stable.warnings);
    let next = if beta && !inherited {
        None
    } else {
        candidate(path, Some(identity), stable.imported.as_deref())?
    };
    let Some(version) = next else {
        if decision.is_some() {
            return Err(CHANGED.into());
        }
        return Ok((stable.value, report));
    };
    report.new_beta = inherited;
    report.source = version.to_string();
    let beta_path = dir.join(format!("settings-v1-{version}-beta.json"));
    let target = vsf_application::document_save::resolve_path(path)?;
    if target.file_name() != path.file_name()
        || beta_path.is_symlink()
        || baseline(&beta_path).is_symlink()
    {
        return Err(CHANGED.into());
    }
    // Acquire stable, source beta, then (if needed) the newer destination.
    // First saves call prepare before taking their ordinary writer lease.
    let stable_path = if inherited {
        vsf_application::document_save::resolve_path(&input)?
    } else {
        target.clone()
    };
    if stable_path.file_name() != input.file_name() {
        return Err(CHANGED.into());
    }
    let _stable = acquire_with_wait(&stable_path, SETTINGS_WAIT)?;
    let _beta = acquire_with_wait(&beta_path, SETTINGS_WAIT)?;
    let _destination = inherited
        .then(|| acquire_with_wait(&target, SETTINGS_WAIT))
        .transpose()?;
    if inherited && let Some(data) = disk::bytes(&target)? {
        if decision.is_some() {
            return Err(CHANGED.into());
        }
        let current = disk::decode(&data)?;
        return Ok((
            current.value,
            SettingsReport {
                warnings: current.warnings,
                ..SettingsReport::default()
            },
        ));
    }
    let latest = disk::bytes(&stable_path)?;
    if latest != raw {
        // A second launching window can finish the same migration while we
        // wait. Use its result, but never silently accept a stale user choice.
        if !inherited
            && decision.is_none()
            && let Some(data) = latest
            && let Ok(current) = disk::decode(&data)
            && current.imported.as_deref() == Some(report.source.as_str())
        {
            return Ok((
                current.value,
                SettingsReport {
                    warnings: current.warnings,
                    ..SettingsReport::default()
                },
            ));
        }
        return Err(CHANGED.into());
    }
    let saved = disk::bytes(&beta_path)?.ok_or(CHANGED)?;
    let original = disk::bytes(&baseline(&beta_path))?.ok_or(CHANGED)?;
    let trial = disk::decode(&saved)?;
    let base = disk::decode(&original)?;
    if !trial.warnings.is_empty() || !base.warnings.is_empty() {
        return Err("Invalid beta settings".into());
    }
    report.token = fingerprint(&[bytes, &original, &saved, report.source.as_bytes()]);
    if let Some((token, _)) = decision
        && token != report.token
    {
        return Err(CHANGED.into());
    }
    let choices = decision.map(|(_, choices)| choices).unwrap_or_default();
    let merged = reconcile(
        &stable.value,
        &base.value,
        &trial.value,
        choices,
        &mut report,
    )?;
    if !report.conflicts.is_empty() && decision.is_none() {
        // Respect either opt-out even before the user chooses the other fields.
        if merged.automatic_updates == Some(false) {
            stable.value.automatic_updates = Some(false);
        }
        return Ok((stable.value, report));
    }
    if inherited {
        // The carried edits must remain a delta from today's stable file
        // when this new series is eventually promoted. Neither input changes.
        disk::write_json(&baseline(&target), &stable.json(&stable.value)?)?;
    } else {
        if raw.is_some() {
            disk::backup(&target, bytes)?;
        }
        stable.imported = Some(version.to_string());
    }
    disk::write_json(&target, &stable.json(&merged)?)?;
    Ok((merged, report))
}
