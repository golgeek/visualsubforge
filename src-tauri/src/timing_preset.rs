//! Data-only timing policies. No plugin code is loaded or evaluated.
use serde::{Deserialize, Serialize};
use std::{io::Read, path::Path};
use vsf_application::regular_file::{OpenError, open_regular_file};
type Result<T> = std::result::Result<T, PresetFailure>;

#[derive(Debug, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum PresetFailure {
    Version,
    Name,
    TimingRange,
    IniEntry,
    Duplicate { field: String },
    Milliseconds { field: String },
    Boolean,
    NoTiming,
    NotRegular,
    TooLarge,
    Encoding,
    Json { detail: String },
    Extension,
    Quality { detail: String },
    Detail { detail: String },
}

impl From<String> for PresetFailure {
    fn from(detail: String) -> Self {
        Self::Detail { detail }
    }
}

const MAX_BYTES: u64 = 256 * 1024;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub enabled: bool,
    pub snap_cues: bool,
    pub snap_scenes: bool,
    pub cue_gap_ms: u32,
    pub scene_before_ms: u32,
    pub scene_after_ms: u32,
    pub snap_distance_px: u32,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            snap_cues: true,
            snap_scenes: true,
            cue_gap_ms: 80,
            scene_before_ms: 130,
            scene_after_ms: 130,
            snap_distance_px: 8,
        }
    }
}
impl Settings {
    pub fn validate(&self) -> std::result::Result<(), String> {
        if [self.cue_gap_ms, self.scene_before_ms, self.scene_after_ms]
            .iter()
            .any(|n| *n > 10_000)
            || !(1..=32).contains(&self.snap_distance_px)
        {
            return Err("Timing buffers must be 0–10000 ms and snap distance 1–32 pixels".into());
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preset {
    version: u32,
    name: String,
    timing: Settings,
}
impl Preset {
    fn validate(&self) -> Result<()> {
        if self.version != 1 {
            return Err(PresetFailure::Version);
        }
        if self.name.trim().is_empty()
            || self.name.chars().count() > 120
            || self.name.chars().any(char::is_control)
        {
            return Err(PresetFailure::Name);
        }
        self.timing
            .validate()
            .map_err(|_| PresetFailure::TimingRange)
    }
}
#[derive(Serialize, specta::Type)]
pub struct Imported {
    preset: Preset,
    legacy: Option<LegacyTiming>,
}
#[derive(Debug, PartialEq, Serialize, specta::Type)]
pub struct LegacyTiming {
    mapped: u32,
    ignored: u32,
}
fn legacy(text: &str, name: &str) -> Result<Imported> {
    let mut settings = Settings::default();
    let mut section = String::new();
    let mut mapped = 0;
    let mut ignored = 0;
    let mut seen = std::collections::HashSet::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with([';', '#']) {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].to_ascii_lowercase();
            continue;
        }
        let (key, value) = line.split_once('=').ok_or(PresetFailure::IniEntry)?;
        let field = key.trim();
        let key = field.to_ascii_lowercase();
        let value = value.trim();
        let pair = (section.as_str(), key.as_str());
        let target = match pair {
            ("misc", "spacekeyblankbetweensubtitles") => Some(&mut settings.cue_gap_ms),
            ("wavdisplay", "scenechangestartoffset") => Some(&mut settings.scene_before_ms),
            ("wavdisplay", "scenechangestopoffset") => Some(&mut settings.scene_after_ms),
            _ => None,
        };
        let supported = target.is_some() || pair == ("misc", "enablemousesnapping");
        if supported && !seen.insert((section.clone(), key.clone())) {
            return Err(PresetFailure::Duplicate {
                field: field.into(),
            });
        }
        if let Some(target) = target {
            *target = value.parse().map_err(|_| PresetFailure::Milliseconds {
                field: field.into(),
            })?;
            mapped += 1;
        } else if pair == ("misc", "enablemousesnapping") {
            settings.enabled = match value.to_ascii_lowercase().as_str() {
                "1" | "true" => true,
                "0" | "false" => false,
                _ => return Err(PresetFailure::Boolean),
            };
            mapped += 1;
        } else {
            ignored += 1;
        }
    }
    if mapped == 0 {
        return Err(PresetFailure::NoTiming);
    }
    let preset = Preset {
        version: 1,
        name: name.into(),
        timing: settings,
    };
    preset.validate()?;
    Ok(Imported {
        preset,
        legacy: Some(LegacyTiming { mapped, ignored }),
    })
}
fn read(path: &Path) -> Result<Imported> {
    let (file, _) = open_regular_file(path).map_err(|error| match error {
        OpenError::NotRegular => PresetFailure::NotRegular,
        OpenError::Open(error) | OpenError::Metadata(error) => error.to_string().into(),
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(PresetFailure::TooLarge);
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| PresetFailure::Encoding)?
        .trim_start_matches('\u{feff}');
    if path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("ini"))
    {
        return legacy(
            text,
            path.file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("Imported VSS timing"),
        );
    }
    let preset: Preset = serde_json::from_str(text).map_err(|e| PresetFailure::Json {
        detail: e.to_string(),
    })?;
    preset.validate()?;
    Ok(Imported {
        preset,
        legacy: None,
    })
}
fn write(path: &Path, preset: &Preset) -> Result<()> {
    preset.validate()?;
    if path.extension().is_none_or(|s| s != "vsfpreset") {
        return Err(PresetFailure::Extension);
    }
    let bytes = serde_json::to_vec_pretty(preset).map_err(|e| e.to_string())?;
    crate::atomic_file::write(path, &bytes).map_err(Into::into)
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_preset_open(path: String) -> Result<Imported> {
    tauri::async_runtime::spawn_blocking(move || read(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn timing_preset_save(path: String, preset: Preset) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || write(Path::new(&path), &preset))
        .await
        .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[cfg(unix)]
    #[test]
    fn timing_preset_refuses_fifo_without_a_writer() {
        let result = crate::fifo_test::read_without_writer(read);
        assert_eq!(result.err(), Some(PresetFailure::NotRegular));
    }

    #[test]
    fn portable_roundtrip_and_failed_save_preserve_previous_preset() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("norm.vsfpreset");
        let mut preset = Preset {
            version: 1,
            name: "Community timing".into(),
            timing: Settings {
                enabled: true,
                cue_gap_ms: 100,
                ..Settings::default()
            },
        };
        write(&path, &preset).unwrap();
        assert_eq!(read(&path).unwrap().preset.timing, preset.timing);
        let original = fs::read(&path).unwrap();
        preset.timing.cue_gap_ms = 10001;
        assert_eq!(write(&path, &preset), Err(PresetFailure::TimingRange));
        preset.timing.cue_gap_ms = 80;
        assert_eq!(
            write(&dir.path().join("bad.ini"), &preset),
            Err(PresetFailure::Extension)
        );
        assert_eq!(fs::read(&path).unwrap(), original);
    }
    #[test]
    fn vss_subset_maps_core_fields_and_reports_unsupported_plugin_entries() {
        let imported = legacy("[Misc]\nEnableMouseSnapping=1\nSpaceKeyBlankBetweenSubtitles=80\n[WAVDisplay]\nSceneChangeStartOffset=120\nSceneChangeStopOffset=160\nSceneChangeFilterOffset=250\n[Plugin]\nEnabled=1", "Example").unwrap();
        assert_eq!(
            imported.preset.timing,
            Settings {
                enabled: true,
                scene_before_ms: 120,
                scene_after_ms: 160,
                ..Settings::default()
            }
        );
        assert_eq!(
            imported.legacy,
            Some(LegacyTiming {
                mapped: 4,
                ignored: 2
            })
        );
        for (text, reason) in [
            (
                "[Misc]\nSpaceKeyBlankBetweenSubtitles=-1",
                PresetFailure::Milliseconds {
                    field: "SpaceKeyBlankBetweenSubtitles".into(),
                },
            ),
            (
                "[Misc]\nEnableMouseSnapping=1\nEnableMouseSnapping=0",
                PresetFailure::Duplicate {
                    field: "EnableMouseSnapping".into(),
                },
            ),
            ("[Misc]\nEnableMouseSnapping=maybe", PresetFailure::Boolean),
            ("[Plugin]\nEnabled=1", PresetFailure::NoTiming),
            ("[Misc]\nBroken", PresetFailure::IniEntry),
        ] {
            assert_eq!(legacy(text, "Bad").err(), Some(reason));
        }
    }
    #[test]
    fn legacy_reader_replaces_missing_fields_and_counts_only_assignments() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Épisode.INI");
        for (gap, margin) in [(120, 80), (30, 0), (120, 130)] {
            let input = format!(
                "\u{feff}; Original test\n[Misc]\nSpaceKeyBlankBetweenSubtitles={gap}\nTargetLanguage=xx\n[WAVDisplay]\nSceneChangeStartOffset={margin}\nSceneChangeStopOffset={margin}\nSceneChangeFilterOffset=17\n[Checker]\nEnabled=1\nParamMinBlank=75\nParamMinBlank=80\n"
            );
            fs::write(&path, &input).unwrap();
            let imported = read(&path).unwrap();
            assert_eq!(
                imported.preset.timing,
                Settings {
                    cue_gap_ms: gap,
                    scene_before_ms: margin,
                    scene_after_ms: margin,
                    ..Settings::default()
                }
            );
            assert_eq!(
                imported.legacy,
                Some(LegacyTiming {
                    mapped: 3,
                    ignored: 5
                })
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), input);
        }

        fs::write(&path, "[misc]\nEnableMouseSnapping=TRUE").unwrap();
        assert_eq!(
            read(&path).unwrap().preset.timing,
            Settings {
                enabled: true,
                ..Settings::default()
            }
        );
        for (bytes, expected) in [
            (
                b"[Misc]\nEnableMouseSnapping=1\n[MISC]\nenablemousesnapping=1".as_slice(),
                PresetFailure::Duplicate {
                    field: "enablemousesnapping".into(),
                },
            ),
            (
                b"[Misc]\nSpaceKeyBlankBetweenSubtitles=10001",
                PresetFailure::TimingRange,
            ),
            (
                b"[Misc]\nEnableMouseSnapping=0\n;\xe9",
                PresetFailure::Encoding,
            ),
            (b"\xff\xfe[\0M\0", PresetFailure::Encoding),
        ] {
            fs::write(&path, bytes).unwrap();
            assert_eq!(read(&path).err(), Some(expected));
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
    }

    #[test]
    fn unknown_version_fields_and_oversized_files_are_rejected() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.vsfpreset");
        let preset = Preset {
            version: 2,
            name: "Bad".into(),
            timing: Settings::default(),
        };
        fs::write(&path, serde_json::to_vec(&preset).unwrap()).unwrap();
        assert_eq!(read(&path).err(), Some(PresetFailure::Version));
        fs::write(&path, vec![b' '; MAX_BYTES as usize + 1]).unwrap();
        assert_eq!(read(&path).err(), Some(PresetFailure::TooLarge));
        let mut json = serde_json::to_value(&preset).unwrap();
        json["version"] = 1.into();
        json["execute"] = "script.js".into();
        fs::write(&path, serde_json::to_vec(&json).unwrap()).unwrap();
        assert!(matches!(read(&path), Err(PresetFailure::Json { .. })));
        fs::write(&path, [0xff]).unwrap();
        assert_eq!(read(&path).err(), Some(PresetFailure::Encoding));
    }
}
