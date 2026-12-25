//! Automatic only for a released stable build. A decision is bound to the
//! original bytes of all three inputs, never to an arbitrary frontend path.
use super::*;
use semver::Version;
use vsf_application::save_lease::acquire_with_wait;

pub(super) fn baseline(path: &Path) -> PathBuf {
    path.with_extension("base.json")
}

fn candidate(dir: &Path, identity: &str, imported: Option<&str>) -> Result<Option<Version>> {
    let Ok(current) = Version::parse(identity) else {
        return Ok(None);
    };
    if !current.pre.is_empty() {
        return Ok(None);
    }
    let previous = imported.and_then(|s| Version::parse(s).ok());
    let mut newest = None;
    if !dir.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name();
        let Some(version) = name
            .to_str()
            .and_then(|s| s.strip_prefix("settings-v1-"))
            .and_then(|s| s.strip_suffix("-beta.json"))
            .and_then(|s| Version::parse(s).ok())
        else {
            continue;
        };
        if version.pre.is_empty()
            && version.build.is_empty()
            && version <= current
            && previous.as_ref().is_none_or(|v| v < &version)
            && newest.as_ref().is_none_or(|v| v < &version)
        {
            newest = Some(version);
        }
    }
    Ok(newest)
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
    field!("shortcuts", shortcuts);
    field!("layout", layout);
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
    let next = if beta {
        None
    } else {
        candidate(dir, identity, stable.imported.as_deref())?
    };
    let Some(version) = next else {
        if decision.is_some() {
            return Err(CHANGED.into());
        }
        return Ok((stable.value, report));
    };
    report.source = version.to_string();
    let beta_path = dir.join(format!("settings-v1-{version}-beta.json"));
    let target = vsf_application::document_save::resolve_path(path)?;
    if target.file_name() != path.file_name()
        || beta_path.is_symlink()
        || baseline(&beta_path).is_symlink()
    {
        return Err(CHANGED.into());
    }
    // Locks are always taken stable then beta. Ordinary beta writers read
    // stable atomically, without trying to acquire a second lock.
    let _stable = acquire_with_wait(&target, SETTINGS_WAIT)?;
    let _beta = acquire_with_wait(&beta_path, SETTINGS_WAIT)?;
    let latest = disk::bytes(&target)?;
    if latest != raw {
        // A second launching window can finish the same migration while we
        // wait. Use its result, but never silently accept a stale user choice.
        if decision.is_none()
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
    if raw.is_some() {
        disk::backup(&target, bytes)?;
    }
    stable.imported = Some(version.to_string());
    disk::write_json(&target, &stable.json(&merged)?)?;
    Ok((merged, report))
}
