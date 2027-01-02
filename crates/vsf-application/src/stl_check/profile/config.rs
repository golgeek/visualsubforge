//! Version 1 accepts only explicit, supported delivery rules.
use serde::{Deserialize, Deserializer};

pub const MAX_PROFILE_BYTES: usize = 64 * 1024;

// A supplied null must not silently disable a check.
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Rules {
    schema_version: u8,
    pub fps: u8,
    #[serde(default, deserialize_with = "present")]
    pub language: Option<String>,
    #[serde(default, deserialize_with = "present")]
    pub display_rows: Option<u8>,
    #[serde(default, deserialize_with = "present")]
    pub programme_start: Option<String>,
    #[serde(default)]
    pub require_programme_title: bool,
    #[serde(default)]
    pub require_episode_title: bool,
    #[serde(default)]
    pub require_revision_number: bool,
    #[serde(default)]
    pub require_country: bool,
    #[serde(default, deserialize_with = "present")]
    pub max_characters: Option<usize>,
    #[serde(default, deserialize_with = "present")]
    pub max_lines: Option<usize>,
    #[serde(default)]
    pub require_double_height: bool,
    #[serde(default, deserialize_with = "present")]
    pub allowed_colours: Option<Vec<String>>,
    #[serde(default, deserialize_with = "present")]
    pub allowed_accents: Option<String>,
    #[serde(default)]
    pub reject_markup: bool,
    #[serde(default)]
    pub warn_typographic_quotes: bool,
    #[serde(default, deserialize_with = "present")]
    pub warn_cps_above: Option<u8>,
    #[serde(default, deserialize_with = "present")]
    pub min_tail_frames: Option<i32>,
}

#[derive(Debug)]
pub struct Profile {
    pub(super) rules: Rules,
    pub(super) last_picture: Option<[u8; 4]>,
}

impl Profile {
    pub fn parse(json: &[u8]) -> Result<Self, String> {
        if json.len() > MAX_PROFILE_BYTES {
            return Err("Profile exceeds 64 KiB".into());
        }
        if json.iter().find(|c| !c.is_ascii_whitespace()) != Some(&b'{') {
            return Err("Expected a JSON object".into());
        }
        let rules: Rules = serde_json::from_slice(json).map_err(|e| e.to_string())?;
        if rules.schema_version != 1 || !matches!(rules.fps, 25 | 30) {
            return Err("Expected schema_version 1 and fps 25 or 30".into());
        }
        if let Some(lc) = &rules.language
            && (lc.len() != 2
                || !lc.bytes().all(|c| c.is_ascii_hexdigit())
                || !matches!(u8::from_str_radix(lc, 16), Ok(0..=0x2b | 0x45..=0x7f)))
        {
            return Err("Expected a supported two-digit hexadecimal language code".into());
        }
        if rules.display_rows.is_some_and(|n| !(1..=23).contains(&n)) {
            return Err("Expected display_rows between 1 and 23".into());
        }
        if let Some(tc) = &rules.programme_start {
            parse_time(tc, rules.fps)?;
        }
        if rules.max_characters.is_some_and(|n| !(1..=40).contains(&n))
            || rules.max_lines.is_some_and(|n| !(1..=23).contains(&n))
        {
            return Err("Expected max_characters in 1..40 and max_lines in 1..23".into());
        }
        if let Some(palette) = &rules.allowed_colours
            && (palette.is_empty()
                || palette.len() > 7
                || palette.iter().enumerate().any(|(i, name)| {
                    !super::COLOURS[1..].contains(&name.as_str()) || palette[..i].contains(name)
                }))
        {
            return Err("Expected unique teletext colour names in allowed_colours".into());
        }
        if let Some(allowed) = &rules.allowed_accents {
            super::lines::validate_accents(allowed)?;
        }
        if rules.warn_cps_above == Some(0) {
            return Err("Expected a positive warn_cps_above".into());
        }
        if rules
            .min_tail_frames
            .is_some_and(|n| !(0..86400 * i32::from(rules.fps)).contains(&n))
        {
            return Err("Expected min_tail_frames from zero to less than one day".into());
        }
        Ok(Self {
            rules,
            last_picture: None,
        })
    }

    /// The absolute timecode of the last useful picture; never a duration.
    pub fn with_last_picture(mut self, tc: &str) -> Result<Self, String> {
        if self.rules.min_tail_frames.is_none() {
            return Err("--last-picture requires min_tail_frames in the profile".into());
        }
        self.last_picture = Some(parse_time(tc, self.rules.fps)?);
        Ok(self)
    }
}

pub(super) fn parse_time(tc: &str, fps: u8) -> Result<[u8; 4], String> {
    let mut parts = [0; 4];
    let mut values = tc.split(':');
    for (out, limit) in parts.iter_mut().zip([24, 60, 60, fps]) {
        *out = values
            .next()
            .filter(|v| v.len() == 2 && v.bytes().all(|c| c.is_ascii_digit()))
            .and_then(|v| v.parse::<u8>().ok())
            .filter(|v| *v < limit)
            .ok_or_else(|| format!("Expected HH:MM:SS:FF within a day at {fps} fps"))?;
    }
    if values.next().is_some() {
        return Err("Expected four timecode components".into());
    }
    Ok(parts)
}
