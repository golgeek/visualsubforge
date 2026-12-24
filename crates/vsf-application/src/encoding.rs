//! Strict subtitle codecs. Bytes are authoritative until the editor changes
//! the document. Detection is a suggestion, independent of OS or UI language.
use crate::{Result, srt_limits};
use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::{
    Encoding, ISO_8859_15, SHIFT_JIS, UTF_8, UTF_16BE, UTF_16LE, WINDOWS_1250, WINDOWS_1251,
    WINDOWS_1252,
};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub enum Codec {
    #[default]
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
    #[serde(rename = "windows-1250")]
    Central,
    #[serde(rename = "windows-1251")]
    Cyrillic,
    #[serde(rename = "windows-1252")]
    Western,
    #[serde(rename = "iso-8859-15")]
    Latin9,
    #[serde(rename = "cp932")]
    Japanese,
}
pub const LEGACY: [Codec; 5] = [
    Codec::Western,
    Codec::Central,
    Codec::Cyrillic,
    Codec::Japanese,
    Codec::Latin9,
];
#[derive(Debug)]
pub(crate) enum EncodeError {
    TooLarge(String),
    Unrepresentable,
}

impl Codec {
    fn encoding(self) -> &'static Encoding {
        match self {
            Self::Utf8 => UTF_8,
            Self::Utf16Le => UTF_16LE,
            Self::Utf16Be => UTF_16BE,
            Self::Central => WINDOWS_1250,
            Self::Cyrillic => WINDOWS_1251,
            Self::Western => WINDOWS_1252,
            Self::Latin9 => ISO_8859_15,
            Self::Japanese => SHIFT_JIS,
        }
    }
    pub fn label(self) -> &'static str {
        if self == Self::Japanese {
            "CP932"
        } else {
            self.encoding().name()
        }
    }
    pub fn decode(self, bytes: &[u8]) -> Result<Cow<'_, str>> {
        srt_limits::validate_size(bytes.len())?;
        let text = self
            .encoding()
            .decode_without_bom_handling_and_without_replacement(bytes)
            .ok_or_else(|| format!("Invalid {} byte sequence", self.label()))?;
        srt_limits::validate_size(text.len())?;
        Ok(text)
    }
    fn exact(self, text: &str) -> Option<Vec<u8>> {
        match self {
            Self::Utf8 => Some(text.as_bytes().to_vec()),
            Self::Utf16Le => Some(text.encode_utf16().flat_map(u16::to_le_bytes).collect()),
            Self::Utf16Be => Some(text.encode_utf16().flat_map(u16::to_be_bytes).collect()),
            _ => {
                let (bytes, _, loss) = self.encoding().encode(text);
                if loss
                    || self
                        .encoding()
                        .decode_without_bom_handling_and_without_replacement(&bytes)?
                        .as_ref()
                        != text
                {
                    return None;
                }
                Some(bytes.into_owned())
            }
        }
    }
    pub(crate) fn encode_checked(self, text: &str) -> std::result::Result<Vec<u8>, EncodeError> {
        srt_limits::validate_size(text.len()).map_err(EncodeError::TooLarge)?;
        let bytes = self.exact(text).ok_or(EncodeError::Unrepresentable)?;
        srt_limits::validate_size(bytes.len()).map_err(EncodeError::TooLarge)?;
        Ok(bytes)
    }
    pub fn encode(self, text: &str) -> Result<Vec<u8>> {
        self.encode_checked(text).map_err(|error| match error {
            EncodeError::TooLarge(reason) => reason,
            EncodeError::Unrepresentable => {
                let detail = self
                    .unsupported(text)
                    .map(|c| format!("U+{:04X} {c}", c as u32))
                    .unwrap_or_default();
                format!(
                    "Cannot preserve {detail} in {}. Save as UTF-8.",
                    self.label()
                )
            }
        })
    }
    pub fn unsupported(self, text: &str) -> Option<char> {
        text.chars()
            .find(|c| !c.is_ascii() && self.exact(c.encode_utf8(&mut [0; 4])).is_none())
    }
}
impl std::str::FromStr for Codec {
    type Err = String;
    fn from_str(name: &str) -> Result<Self> {
        match name.to_ascii_lowercase().as_str(){
            "utf-8"|"utf8"=>Ok(Self::Utf8),"utf-16le"=>Ok(Self::Utf16Le),"utf-16be"=>Ok(Self::Utf16Be),
            "windows-1250"|"cp1250"=>Ok(Self::Central),"windows-1251"|"cp1251"=>Ok(Self::Cyrillic),"windows-1252"|"cp1252"=>Ok(Self::Western),
            "iso-8859-15"|"latin9"=>Ok(Self::Latin9),
            "cp932"|"windows-31j"|"shift_jis"=>Ok(Self::Japanese),
            _=>Err("Choose utf-8, utf-16le, utf-16be, windows-1250, windows-1251, windows-1252, iso-8859-15 or cp932".into())
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Evidence {
    #[default]
    Utf8,
    Ascii,
    Bom,
    Likely,
    Ambiguous,
    Confirmed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Decoding {
    pub codec: Codec,
    pub evidence: Evidence,
}
impl Decoding {
    pub fn guessed(self) -> bool {
        matches!(self.evidence, Evidence::Likely | Evidence::Ambiguous)
    }
    pub fn confirmed(codec: Codec) -> Self {
        Self {
            codec,
            evidence: Evidence::Confirmed,
        }
    }
}
fn bom(bytes: &[u8]) -> Option<Codec> {
    if bytes.starts_with(b"\xef\xbb\xbf") {
        Some(Codec::Utf8)
    } else if bytes.starts_with(b"\xff\xfe") {
        Some(Codec::Utf16Le)
    } else if bytes.starts_with(b"\xfe\xff") {
        Some(Codec::Utf16Be)
    } else {
        None
    }
}

fn guess(bytes: &[u8]) -> Option<Codec> {
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    let preferred = detector.guess(None, Utf8Detection::Deny);
    LEGACY
        .into_iter()
        .find(|codec| codec.encoding() == preferred)
}
// Each window starts at a line boundary. Never guess a double-byte encoding
// from half a character at a sample boundary. Cap work independently of IO.
fn rank(bytes: &[u8]) -> ([Codec; LEGACY.len()], bool) {
    let mut ranked = LEGACY;
    const WINDOW: usize = 64 * 1024;
    let mut votes = [0u32; LEGACY.len()];
    let mut windows = 0;
    for offset in [
        0,
        bytes.len().saturating_sub(WINDOW) / 2,
        bytes.len().saturating_sub(WINDOW),
    ] {
        if offset == 0 && windows > 0 {
            continue;
        }
        let mut sample = &bytes[offset..(offset + WINDOW).min(bytes.len())];
        if offset != 0 {
            sample = sample.splitn(2, |&b| b == b'\n').nth(1).unwrap_or_default()
        }
        if offset + WINDOW < bytes.len() {
            sample = sample
                .rsplitn(2, |&b| b == b'\n')
                .nth(1)
                .unwrap_or_default()
        }
        windows += 1;
        if sample.is_ascii() {
            continue;
        }
        if let Some(codec) = guess(sample) {
            let i = LEGACY
                .iter()
                .position(|c| *c == codec)
                .expect("known codec");
            votes[i] += 1;
        }
    }
    ranked.sort_by_key(|c| {
        std::cmp::Reverse(votes[LEGACY.iter().position(|n| n == c).expect("known codec")])
    });
    let best = *votes.iter().max().unwrap_or(&0);
    let likely = best > 0
        && votes.iter().sum::<u32>() == best
        && bytes.iter().filter(|b| !b.is_ascii()).take(32).count() == 32;
    (ranked, likely)
}

pub fn detect(
    bytes: &[u8],
    explicit: Option<Codec>,
    vtt: bool,
) -> Result<(Decoding, Cow<'_, str>)> {
    srt_limits::validate_size(bytes.len())?;
    if vtt && explicit.is_some_and(|c| c != Codec::Utf8) {
        return Err("WebVTT requires UTF-8".into());
    }
    if let Some(mark) = bom(bytes) {
        if vtt && mark != Codec::Utf8 || explicit.is_some_and(|c| c != mark) {
            return Err("The requested encoding conflicts with the byte order mark".into());
        }
        return Ok((
            Decoding {
                codec: mark,
                evidence: Evidence::Bom,
            },
            mark.decode(bytes)?,
        ));
    }
    if let Some(codec) = explicit {
        return Ok((Decoding::confirmed(codec), codec.decode(bytes)?));
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok((
            Decoding {
                codec: Codec::Utf8,
                evidence: if text.is_ascii() {
                    Evidence::Ascii
                } else {
                    Evidence::Utf8
                },
            },
            Cow::Borrowed(text),
        ));
    }
    if vtt || bytes.starts_with(b"WEBVTT") {
        return Err("WebVTT requires UTF-8".into());
    }
    let (ranked, likely) = rank(bytes);
    for codec in ranked {
        if let Ok(text) = codec.decode(bytes) {
            return Ok((
                Decoding {
                    codec,
                    evidence: if likely && codec == ranked[0] {
                        Evidence::Likely
                    } else {
                        Evidence::Ambiguous
                    },
                },
                text,
            ));
        }
    }
    Err("No supported subtitle encoding can decode the complete file.".into())
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct EncodingSample {
    pub codec: Codec,
    pub lines: Vec<String>,
}
pub fn samples(bytes: &[u8]) -> Vec<EncodingSample> {
    if bytes.len() > srt_limits::MAX_BYTES {
        return Vec::new();
    }
    let mut choices = vec![Codec::Utf8];
    choices.extend(LEGACY);
    if let Some(mark) = bom(bytes) {
        choices = vec![mark]
    } else if !bytes.is_ascii() {
        choices[1..].copy_from_slice(&rank(bytes).0)
    }
    choices
        .into_iter()
        .filter_map(|codec| {
            let text = codec.decode(bytes).ok()?;
            let mut lines = Vec::new();
            for line in text.lines().filter(|s| !s.is_ascii()).take(6) {
                let at = line
                    .char_indices()
                    .find(|(_, c)| !c.is_ascii())
                    .map_or(0, |(i, _)| i);
                let start = line[..at]
                    .char_indices()
                    .rev()
                    .nth(32)
                    .map_or(0, |(i, _)| i);
                lines.push(line[start..].chars().take(128).collect());
            }
            if lines.is_empty() {
                lines.extend(text.lines().take(3).map(|s| s.chars().take(128).collect()))
            }
            Some(EncodingSample { codec, lines })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn size_and_character_loss_have_distinct_refusals() {
        let expanded = "a".repeat(srt_limits::MAX_BYTES / 2 + 1);
        assert!(matches!(
            Codec::Utf16Le.encode_checked(&expanded),
            Err(EncodeError::TooLarge(_))
        ));
        assert!(matches!(
            Codec::Western.encode_checked("東京"),
            Err(EncodeError::Unrepresentable)
        ));
        assert!(matches!(
            Codec::Utf8.encode_checked(&"x".repeat(srt_limits::MAX_BYTES + 1)),
            Err(EncodeError::TooLarge(_))
        ));
    }
    #[test]
    fn exact_legacy_round_trips_and_non_round_trippable_code_points() {
        for (codec, text) in [
            (Codec::Central, "Příští vlak"),
            (Codec::Cyrillic, "Станция"),
            (Codec::Western, "Café — 5 €"),
            (Codec::Latin9, "Café 5 € Œ"),
            (Codec::Japanese, "東京"),
        ] {
            let bytes = codec.encode(text).unwrap();
            assert_eq!(detect(&bytes, Some(codec), false).unwrap().1, text);
            assert!(detect(&bytes, None, true).is_err());
            assert!(detect(&bytes, None, false).unwrap().0.guessed());
            assert!(!bytes.starts_with(b"\xef\xbb\xbf"));
        }
        for codec in [Codec::Western, Codec::Japanese] {
            assert!(codec.encode("Tōkyō").unwrap_err().contains("U+014D"));
        }
        assert!(Codec::Japanese.encode("¥").is_err());
        assert!(Codec::Japanese.decode(&[0x82]).is_err());
    }
    #[test]
    fn alternate_readings_are_only_suggestions() {
        let bytes = Codec::Central.encode("Příští vlak").unwrap();
        let previews = samples(&bytes);
        assert!(
            previews
                .iter()
                .any(|s| s.codec == Codec::Western && s.lines == ["Pøíští vlak"])
        );
        assert!(
            previews
                .iter()
                .any(|s| s.codec == Codec::Central && s.lines == ["Příští vlak"])
        );
        assert_eq!(
            detect(&bytes, None, false).unwrap().0.evidence,
            Evidence::Ambiguous
        );
        assert_eq!(
            detect(b"West Gate", None, false).unwrap().0.evidence,
            Evidence::Ascii
        );
        assert_eq!(
            detect("Café".as_bytes(), None, false).unwrap().0.evidence,
            Evidence::Utf8
        );
        assert_eq!(
            detect("Café".as_bytes(), Some(Codec::Western), false)
                .unwrap()
                .1,
            "CafÃ©"
        );
    }
    #[test]
    fn byte_order_marks_and_limits_precede_guessing() {
        for codec in [Codec::Utf8, Codec::Utf16Le, Codec::Utf16Be] {
            let bytes = codec.encode("\u{feff}Café").unwrap();
            let (choice, text) = detect(&bytes, None, false).unwrap();
            assert_eq!(choice.codec, codec);
            assert_eq!(text, "\u{feff}Café");
            assert!(detect(&bytes, Some(Codec::Western), false).is_err());
        }
        assert!(detect(b"\xff\xfeX", None, false).is_err());
        assert!(detect(&vec![0; srt_limits::MAX_BYTES + 1], None, false).is_err());
        assert!(
            Codec::Western
                .decode(&vec![0x80; srt_limits::MAX_BYTES / 3 + 1])
                .is_err()
        );
    }
}
