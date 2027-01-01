//! Explicit subtitle language identity, independent of UI and editorial settings.
use icu_locale_core::LanguageIdentifier;
use serde::{Deserialize, Deserializer, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct LanguageTag(String);

impl LanguageTag {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::str::FromStr for LanguageTag {
    type Err = &'static str;

    fn from_str(tag: &str) -> Result<Self, Self::Err> {
        const INVALID: &str = "Expected a hyphenated language identifier such as fr-CA or zh-Hant";
        if tag.len() > 63 || tag.contains('_') {
            return Err(INVALID);
        }
        let mut parsed = LanguageIdentifier::try_from_utf8(tag.as_bytes()).map_err(|_| INVALID)?;
        // ICU sorts variants for locale matching. Keep the author's variant order
        // for subtitle identity and normalize only the case of each subtag.
        let base_len =
            1 + usize::from(parsed.script.is_some()) + usize::from(parsed.region.is_some());
        parsed.variants = Default::default();
        let mut canonical = parsed.to_string();
        for variant in tag.split('-').skip(base_len) {
            canonical.push('-');
            canonical.push_str(&variant.to_ascii_lowercase());
        }
        Ok(Self(canonical))
    }
}

impl<'de> Deserialize<'de> for LanguageTag {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        String::deserialize(deserializer)?
            .parse()
            .map_err(serde::de::Error::custom)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(deny_unknown_fields)]
pub struct TranslationLanguages {
    pub source: Option<LanguageTag>,
    pub target: Option<LanguageTag>,
}

impl TranslationLanguages {
    pub fn is_empty(&self) -> bool {
        self.source.is_none() && self.target.is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn language_identity_keeps_region_script_and_variant_order() {
        for (tag, expected) in [
            ("EN", "en"),
            ("Fr-ca", "fr-CA"),
            ("es-419", "es-419"),
            ("zH-hAnT-tw", "zh-Hant-TW"),
            ("sl-ROZAJ-biske", "sl-rozaj-biske"),
            ("de-CH-1901", "de-CH-1901"),
            ("und", "und"),
        ] {
            let parsed = tag.parse::<LanguageTag>().unwrap();
            assert_eq!(parsed.as_str(), expected);
            assert_eq!(serde_json::to_value(parsed).unwrap(), expected);
        }
        for tag in [
            "",
            " en",
            "en ",
            "a",
            "123",
            "en_US",
            "fr--CA",
            "zh-Hant-",
            "fr-CA-CA",
            "fr-Câ",
            "en-u-ca-gregory",
            "sl-rozaj-ROZAJ",
            "en-aaaaaaaa-bbbbbbbb-cccccccc-dddddddd-eeeeeeee-ffffffff-gggggggg",
        ] {
            assert!(
                serde_json::from_value::<TranslationLanguages>(
                    serde_json::json!({"source":tag, "target":null})
                )
                .is_err(),
                "{tag}"
            );
        }
    }
}
