//! Only the on-disk reader is tolerant. Drafts, imports and IPC remain strict.
use super::*;
use serde_json::Value;
use serde_path_to_error::Segment;
use sha2::{Digest, Sha256};

const LIMIT: usize = 256 * 1024;
const IMPORTED: &str = "_vsfImportedBeta";

#[derive(Default)]
pub(super) struct Profile {
    pub value: Preferences,
    pub warnings: Vec<String>,
    pub imported: Option<String>,
    // Unknown JSON members are restored after serializing the typed data.
    extras: Vec<(String, String, Value)>,
    future_bindings: Vec<Value>,
    binding_extras: Vec<(String, String, Value)>,
}

pub(super) fn bytes(path: &Path) -> Result<Option<Vec<u8>>> {
    use vsf_application::regular_file::{OpenError, open_regular_file};
    let file = match open_regular_file(path) {
        Ok((file, _)) => file,
        Err(OpenError::Open(e)) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Cannot read settings".into()),
    };
    let mut bytes = vec![];
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Settings file exceeds limit".into());
    }
    Ok(Some(bytes))
}

pub(super) fn load(path: &Path) -> Result<Profile> {
    match bytes(path)? {
        Some(data) => decode(&data),
        None if is_beta_file(path) => load(&path.with_file_name(STABLE_SETTINGS)),
        None => Ok(Profile::default()),
    }
}

fn migrate(json: &mut Value) -> Result<()> {
    let object = json.as_object_mut().ok_or("Settings must be an object")?;
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(1) {
        object.insert("version".into(), 2.into());
        object.insert(
            "layout".into(),
            serde_json::to_value(LayoutPreferences::default()).map_err(|e| e.to_string())?,
        );
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(2) {
        let layout = object
            .get_mut("layout")
            .and_then(serde_json::Value::as_object_mut)
            .ok_or("Settings lack layout values")?;
        for preset in [
            "timing",
            "editorAbove",
            "review",
            "translation",
            "bigPicture",
        ] {
            let sizes = layout
                .get_mut(preset)
                .and_then(serde_json::Value::as_object_mut)
                .ok_or("Settings lack a layout preset")?;
            sizes.insert(
                "columns".into(),
                serde_json::to_value(if preset == "translation" {
                    layout::columns::Columns {
                        density: layout::columns::Density::Comfortable,
                        ..Default::default()
                    }
                } else {
                    layout::columns::Columns::default()
                })
                .map_err(|e| e.to_string())?,
            );
        }
        object.insert("version".into(), 3.into());
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(3) {
        object.insert(
            "shortcuts".into(),
            serde_json::to_value(shortcuts::Shortcuts::default()).map_err(|e| e.to_string())?,
        );
        object.insert("version".into(), 4.into());
    }
    // v4 has only preset layouts. Reading migrates in memory; no file rewrite.
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(4) {
        object.insert("version".into(), 5.into());
    }
    if object.get("version").and_then(serde_json::Value::as_u64) == Some(5) {
        object.insert("version".into(), 6.into());
        object.insert(
            "appearance".into(),
            serde_json::to_value(appearance::Appearance::default()).map_err(|e| e.to_string())?,
        );
    }
    Ok(())
}

// Add missing fields without inventing entries in arrays or overwriting explicit nulls.
fn fill(json: &mut Value, defaults: &Value) {
    if let (Some(map), Some(template)) = (json.as_object_mut(), defaults.as_object()) {
        for (key, value) in template {
            if let Some(child) = map.get_mut(key) {
                fill(child, value)
            } else {
                map.insert(key.clone(), value.clone());
            }
        }
    }
}

fn escape(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

pub(super) fn decode(data: &[u8]) -> Result<Profile> {
    let mut json: Value =
        serde_json::from_slice(data).map_err(|e| format!("Invalid settings: {e}"))?;
    migrate(&mut json)?;
    if json["version"] != 6 {
        return Err("Unsupported settings version".into());
    }
    let imported = json
        .as_object_mut()
        .unwrap()
        .remove(IMPORTED)
        .and_then(|v| v.as_str().map(str::to_owned));
    // Normal saves contain the complete schema and need no repair pass.
    if let Ok(value) = Preferences::deserialize(&json)
        && value
            .shortcuts
            .bindings
            .iter()
            .all(|b| shortcuts::known_action(&b.action))
    {
        let mut profile = Profile {
            value,
            imported,
            warnings: vec![],
            extras: vec![],
            future_bindings: vec![],
            binding_extras: vec![],
        };
        profile.validate(false)?;
        return Ok(profile);
    }
    let mut profile = Profile {
        imported,
        ..Default::default()
    };
    let defaults = serde_json::to_value(&profile.value).map_err(|e| e.to_string())?;
    let legacy = json.get("quality").is_none() && json.get("timing").is_some();
    fill(&mut json, &defaults);
    if let Some(rows) = json
        .pointer_mut("/shortcuts/bindings")
        .and_then(Value::as_array_mut)
    {
        profile.read_bindings(rows);
    }

    // Serde identifies the offending member even in nested layouts and rules.
    // Bound attempts so a pathological document cannot monopolize startup.
    for _ in 0..128 {
        let error = match serde_path_to_error::deserialize::<_, Preferences>(&json) {
            Ok(value) => {
                profile.value = value;
                profile.validate(legacy)?;
                return Ok(profile);
            }
            Err(error) => error,
        };
        let mut path = String::new();
        let mut parent = String::new();
        let mut field = None;
        for segment in error.path() {
            parent.clone_from(&path);
            match segment {
                Segment::Map { key } => {
                    path.push('/');
                    path.push_str(&escape(key));
                    field = Some(key.as_str());
                }
                Segment::Seq { index } => {
                    path.push_str(&format!("/{index}"));
                    field = None;
                }
                _ => break,
            }
        }
        if error.inner().to_string().starts_with("unknown field ")
            && let Some(key) = field
            && let Some(value) = json
                .pointer_mut(&parent)
                .and_then(Value::as_object_mut)
                .and_then(|m| m.remove(key))
        {
            profile.extras.push((parent, key.into(), value));
            continue;
        }
        // Optional fields such as the language override have no serialized default.
        if path == "/appearance/uiLanguage" || path == "/layout/custom" {
            json.pointer_mut(&parent)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove(field.unwrap());
        } else {
            while defaults.pointer(&path).is_none() {
                let Some((prefix, _)) = path.rsplit_once('/') else {
                    return Err("Invalid settings".into());
                };
                path.truncate(prefix.len());
            }
            if path.is_empty() {
                return Err("Invalid settings".into());
            }
            let replacement = defaults.pointer(&path).unwrap();
            let entry = json.pointer_mut(&path).ok_or("Invalid settings")?;
            if entry == replacement {
                return Err("Invalid settings".into());
            }
            *entry = replacement.clone();
        }
        profile.warnings.push(path);
    }
    Err("Too many invalid settings".into())
}

impl Profile {
    fn read_bindings(&mut self, rows: &mut Vec<Value>) {
        rows.retain_mut(|row| {
            let (Some(action), Some(mode)) = (row["action"].as_str(), row["mode"].as_str()) else {
                self.warnings.push("/shortcuts".into());
                return false;
            };
            if !shortcuts::known_action(action)
                || serde_json::from_value::<shortcuts::Mode>(row["mode"].clone()).is_err()
            {
                self.future_bindings.push(row.clone());
                return false;
            }
            let mut extras = row.clone();
            extras
                .as_object_mut()
                .unwrap()
                .retain(|k, _| !matches!(k.as_str(), "action" | "mode" | "key" | "macKey"));
            if !extras.as_object().unwrap().is_empty() {
                self.binding_extras
                    .push((action.into(), mode.into(), extras));
                row.as_object_mut()
                    .unwrap()
                    .retain(|k, _| matches!(k.as_str(), "action" | "mode" | "key" | "macKey"));
            }
            if serde_json::from_value::<shortcuts::Binding>(row.clone()).is_err() {
                self.warnings
                    .push(format!("/shortcuts/{}", row["action"].as_str().unwrap()));
                return false;
            }
            true
        });
    }

    fn validate(&mut self, legacy: bool) -> Result<()> {
        let p = &mut self.value;
        p.shortcuts.normalize_saved_punctuation();
        p.shortcuts.recover(&mut self.warnings);
        p.shortcuts.upgrade_zoom_defaults();
        p.shortcuts.upgrade_scoped_defaults();
        p.shortcuts.upgrade_shift_cues_default();
        p.layout.upgrade_preview_defaults();
        if legacy
            && let Ok(policy) =
                crate::quality_profile::Policy::legacy(p.timing.clone(), "workspace")
        {
            p.quality = policy.profile;
        }
        if p.quality.upgrade_archived_sw3().is_err() || p.policy().is_err() {
            self.warnings.push("/quality".into());
            p.quality = Default::default();
            p.timing = Timing::default();
        }
        if p.layout.validate().is_err() {
            self.warnings.push("/layout".into());
            p.layout = Default::default();
        }
        if p.timing_repair.validate().is_err() {
            self.warnings.push("/timingRepair".into());
            p.timing_repair = Default::default();
        }
        if p.personal_words.validate().is_err() {
            self.warnings.push("/personalWords".into());
            p.personal_words = Default::default();
        }
        if !p.review_name.is_empty()
            && vsf_application::review_package::validate_name(&p.review_name).is_err()
        {
            self.warnings.push("/reviewName".into());
            p.review_name.clear();
        }
        if p.appearance.ui_language.is_some() && p.validate().is_err() {
            self.warnings.push("/appearance/uiLanguage".into());
            p.appearance.ui_language = None;
        }
        self.warnings.sort();
        self.warnings.dedup();
        p.validate()
    }

    pub fn json(&self, value: &Preferences) -> Result<Value> {
        value.validate()?;
        let mut json = serde_json::to_value(value).map_err(|e| e.to_string())?;
        if let Some(version) = &self.imported {
            json[IMPORTED] = version.clone().into();
        }
        for (parent, key, extra) in &self.extras {
            if let Some(map) = json.pointer_mut(parent).and_then(Value::as_object_mut) {
                map.entry(key).or_insert_with(|| extra.clone());
            }
        }
        let rows = json["shortcuts"]["bindings"].as_array_mut().unwrap();
        for (action, mode, extra) in &self.binding_extras {
            if let Some(row) = rows
                .iter_mut()
                .find(|row| row["action"] == *action && row["mode"] == *mode)
            {
                row.as_object_mut()
                    .unwrap()
                    .extend(extra.as_object().unwrap().clone());
            }
        }
        rows.extend(self.future_bindings.iter().cloned());
        Ok(json)
    }
}

pub(super) fn digest(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}

pub(super) fn backup(path: &Path, data: &[u8]) -> Result<()> {
    let copy = path.with_extension(format!("{}.bak", &digest(data)[..16]));
    if let Some(existing) = bytes(&copy)? {
        return if existing == data {
            Ok(())
        } else {
            Err("Settings backup already exists".into())
        };
    }
    crate::atomic_file::prepare_private(&copy, data)?.commit_new()
}

pub(super) fn write_json(path: &Path, json: &Value) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(json).map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Settings file exceeds limit".into());
    }
    fs::create_dir_all(path.parent().ok_or("Settings path has no parent")?)
        .map_err(|e| e.to_string())?;
    crate::atomic_file::write_private(path, &bytes)
}
