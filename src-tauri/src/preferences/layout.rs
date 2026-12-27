//! User workspace placement only; never part of subtitle state or history.
use serde::{Deserialize, Serialize};
pub mod arrangement;
pub mod columns;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    Timing,
    EditorAbove,
    Review,
    Translation,
    BigPicture,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PaneSizes {
    #[serde(default, skip_serializing_if = "is_false")]
    pub top_resized: bool,
    pub columns: columns::Columns,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub top_pct: f64,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub editor_pct: f64,
    #[serde(with = "crate::ipc_number::finite")]
    #[specta(type = crate::ipc_number::finite::FiniteF64)]
    pub wave_pct: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cues_pct: Option<u8>,
}
fn is_false(value: &bool) -> bool {
    !value
}
impl PaneSizes {
    fn validate(&self) -> Result<(), String> {
        self.columns.validate()?;
        if self.cues_pct.is_some_and(|pct| !(20..=80).contains(&pct)) {
            return Err("Cue column size is outside its supported range".into());
        }
        for (value, minimum, maximum) in [
            (self.top_pct, 10.0, 65.0),
            (self.editor_pct, 10.0, 45.0),
            (self.wave_pct, 20.0, 80.0),
        ] {
            if !value.is_finite() || !(minimum..=maximum).contains(&value) {
                return Err("Layout pane size is outside its supported range".into());
            }
        }
        Ok(())
    }
}
impl Default for PaneSizes {
    fn default() -> Self {
        Self {
            top_resized: false,
            columns: Default::default(),
            top_pct: 35.0,
            editor_pct: 16.0,
            wave_pct: 65.0,
            cues_pct: None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LayoutPreferences {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom: Option<arrangement::Arrangement>,
    pub active: Preset,
    pub timing: PaneSizes,
    pub editor_above: PaneSizes,
    pub review: PaneSizes,
    pub translation: PaneSizes,
    pub big_picture: PaneSizes,
}
impl Default for LayoutPreferences {
    fn default() -> Self {
        Self {
            custom: None,
            active: Preset::Timing,
            timing: Default::default(),
            editor_above: Default::default(),
            review: Default::default(),
            translation: PaneSizes {
                columns: columns::Columns {
                    density: columns::Density::Comfortable,
                    ..Default::default()
                },
                ..Default::default()
            },
            big_picture: PaneSizes {
                top_pct: 50.0,
                wave_pct: 35.0,
                ..Default::default()
            },
        }
    }
}
impl LayoutPreferences {
    // Reading upgrades only the exact old, untouched default. Inherited nondefault and
    // deliberately resized heights retain their existing presentation.
    pub fn upgrade_preview_defaults(&mut self) {
        for sizes in [
            &mut self.timing,
            &mut self.editor_above,
            &mut self.review,
            &mut self.translation,
            &mut self.big_picture,
        ] {
            if !sizes.top_resized && sizes.top_pct == 13.0 {
                sizes.top_pct = 35.0;
            }
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if let Some(custom) = &self.custom {
            custom.validate()?;
        }
        for sizes in [
            &self.timing,
            &self.editor_above,
            &self.review,
            &self.translation,
            &self.big_picture,
        ] {
            sizes.validate()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cue_split_defaults_to_legacy_layout_and_validates_saved_values() {
        let mut value = serde_json::to_value(PaneSizes::default()).unwrap();
        assert!(value.get("cuesPct").is_none());
        let legacy: PaneSizes = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(legacy.cues_pct, None);
        for width in [19, 20, 58, 80, 81] {
            value["cuesPct"] = width.into();
            let sizes: PaneSizes = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(sizes.validate().is_ok(), (20..=80).contains(&width));
            assert_eq!(serde_json::to_value(sizes).unwrap(), value);
        }
    }
}
