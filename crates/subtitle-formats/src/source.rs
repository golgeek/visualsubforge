//! Source-format dispatch. The accepted document is never silently converted.
use crate::{Error, Result, ass, srt, webvtt};
use subtitle_core::{CueId, CueMetadata, Document};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Srt,
    Ass,
    Ssa,
    WebVtt,
}
impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Srt => "srt",
            Self::Ass => "ass",
            Self::Ssa => "ssa",
            Self::WebVtt => "vtt",
        }
    }
    pub fn from_extension(extension: &str) -> Option<Self> {
        match extension.to_ascii_lowercase().as_str() {
            "srt" => Some(Self::Srt),
            "ass" => Some(Self::Ass),
            "ssa" => Some(Self::Ssa),
            "vtt" => Some(Self::WebVtt),
            _ => None,
        }
    }
    pub fn time_step_ms(self) -> u64 {
        match self {
            Self::Srt | Self::WebVtt => 1,
            Self::Ass | Self::Ssa => 10,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Source {
    Srt(srt::Source),
    Ass(ass::Source),
    WebVtt(webvtt::Source),
}
impl From<srt::Source> for Source {
    fn from(source: srt::Source) -> Self {
        Self::Srt(source)
    }
}
#[derive(Debug, PartialEq, Eq)]
pub struct Parsed {
    pub document: Document,
    pub source: Source,
}

/// A known extension constrains interpretation. Content sniffing is only for
/// callers without format identity; inline ASS tags never change an SRT format.
pub fn parse(input: &str, expected: Option<Format>) -> Result<Parsed> {
    parse_with_ids(input, expected, |i| CueId(i as u64 + 1))
}
fn parse_with_ids(
    input: &str,
    expected: Option<Format>,
    id_at: impl Fn(usize) -> CueId,
) -> Result<Parsed> {
    if expected == Some(Format::WebVtt)
        || (expected.is_none() && input.trim_start_matches('\u{feff}').starts_with("WEBVTT"))
    {
        let parsed = webvtt::parse_with_ids(input, &id_at).map_err(|message| Error::Parse {
            format: Format::WebVtt,
            message,
        })?;
        return Ok(Parsed {
            document: parsed.document,
            source: Source::WebVtt(parsed.source),
        });
    }
    let first = input
        .trim_start_matches('\u{feff}')
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with(';'))
        .unwrap_or_default();
    let styled = matches!(expected, Some(Format::Ass | Format::Ssa))
        || (expected.is_none() && first.starts_with('['));
    if styled {
        let parsed = ass::parse_with_ids(input, &id_at).map_err(|message| Error::Parse {
            format: expected.unwrap_or(Format::Ass),
            message,
        })?;
        let source = Source::Ass(parsed.source);
        if let Some(expected) = expected.filter(|format| *format != source.format()) {
            return Err(Error::FormatMismatch {
                expected,
                actual: source.format(),
            });
        }
        Ok(Parsed {
            document: parsed.document,
            source,
        })
    } else {
        let parsed = srt::parse_with_ids(input, &id_at)?;
        Ok(Parsed {
            document: parsed.document,
            source: Source::Srt(parsed.source),
        })
    }
}
impl Source {
    /// Bind parsed source records to identities allocated by the destination editor.
    pub fn bind_to_document(input: &str, format: Format, document: &Document) -> Result<Source> {
        let parsed = parse_with_ids(input, Some(format), |i| {
            document.cues().get(i).map_or(CueId(0), |c| c.id())
        })?;
        // Project-only timing assignments never appear in a subtitle file.
        // Match every serializable field and the destination identities.
        let fields = |cue: &subtitle_core::Cue| (cue.id(), cue.start(), cue.end());
        if parsed.document.cues().len() != document.cues().len()
            || parsed
                .document
                .cues()
                .iter()
                .zip(document.cues())
                .any(|(a, b)| {
                    fields(a) != fields(b) || a.text() != b.text() || a.metadata() != b.metadata()
                })
        {
            return Err(Error::Validation {
                format,
                message: "Replacement cues do not match incoming source records".into(),
            });
        }
        Ok(parsed.source)
    }
    pub fn format(&self) -> Format {
        match self {
            Self::Srt(_) => Format::Srt,
            Self::WebVtt(_) => Format::WebVtt,
            Self::Ass(source) => match source.variant() {
                ass::Variant::Ass => Format::Ass,
                ass::Variant::Ssa => Format::Ssa,
            },
        }
    }
    pub fn serialize(&self, document: &Document) -> Result<String> {
        match self {
            Self::Srt(source) => srt::serialize(document, source),
            Self::Ass(source) => {
                ass::serialize(document, source).map_err(|message| Error::Validation {
                    format: self.format(),
                    message,
                })
            }
            Self::WebVtt(source) => {
                webvtt::serialize(document, source).map_err(|message| Error::Validation {
                    format: self.format(),
                    message,
                })
            }
        }
    }
    pub fn serialized_len(&self, document: &Document) -> Result<usize> {
        match self {
            Self::Srt(source) => srt::serialized_len(document, source),
            Self::Ass(source) => {
                ass::serialized_len(document, source).map_err(|message| Error::Validation {
                    format: self.format(),
                    message,
                })
            }
            Self::WebVtt(source) => {
                webvtt::serialized_len(document, source).map_err(|message| Error::Validation {
                    format: self.format(),
                    message,
                })
            }
        }
    }
    pub fn ass(&self) -> Option<&ass::Source> {
        match self {
            Self::Ass(source) => Some(source),
            _ => None,
        }
    }
    pub fn default_metadata(&self) -> Result<Option<CueMetadata>> {
        match self {
            Self::Srt(_) => Ok(None),
            Self::Ass(source) => {
                source
                    .default_metadata()
                    .map(Some)
                    .map_err(|message| Error::Validation {
                        format: self.format(),
                        message,
                    })
            }
            Self::WebVtt(_) => {
                webvtt::default_metadata()
                    .map(Some)
                    .map_err(|message| Error::Validation {
                        format: self.format(),
                        message,
                    })
            }
        }
    }
    /// Textarea line breaks have a lossless explicit ASS representation. Existing
    /// escape sequences and tags are left untouched, including in SRT.
    pub fn prepare_text(&self, text: String) -> Result<String> {
        match self {
            Self::Srt(_) => {
                srt::validate_text(&text)?;
                Ok(text)
            }
            Self::Ass(_) => Ok(text.replace('\n', "\\N")),
            Self::WebVtt(_) => {
                webvtt::validate_payload(&text).map_err(|message| Error::Validation {
                    format: self.format(),
                    message,
                })?;
                Ok(text)
            }
        }
    }
    pub fn validate_save_extension(&self, extension: Option<&str>) -> Result<()> {
        let selected = extension.and_then(Format::from_extension);
        if selected == Some(self.format()) || (self.format() == Format::Srt && selected.is_none()) {
            return Ok(());
        }
        Err(Error::SaveExtension {
            format: self.format(),
            extension: extension.map(str::to_owned),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ASS: &str = "[Script Info]\nScriptType: v4.00+\n[V4+ Styles]\nFormat: Name, Fontname\nStyle: Default,Arial\n[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:01.00,0:00:02.00,Default,{\\r}Hi\\Nthere";
    #[test]
    fn dispatch_retains_format_and_rejects_implicit_conversion() {
        let ass = parse(ASS, Some(Format::Ass)).unwrap();
        assert_eq!(ass.source.format(), Format::Ass);
        assert_eq!(ass.source.serialize(&ass.document).unwrap(), ASS);
        assert!(parse(ASS, Some(Format::Ssa)).is_err());
        assert!(parse(ASS, Some(Format::Srt)).is_err());
        assert_eq!(parse(ASS, None).unwrap(), ass);
        assert!(ass.source.validate_save_extension(Some("srt")).is_err());
        assert!(ass.source.validate_save_extension(Some("ASS")).is_ok());
        assert_eq!(
            ass.source.prepare_text("{\\r}a\nb\\Nstay".into()).unwrap(),
            "{\\r}a\\Nb\\Nstay"
        );
        let srt = parse(
            "1\n00:00:01,001 --> 00:00:02,999\n{\\an8}<i>hi</i>\\Nthere\n\n",
            None,
        )
        .unwrap();
        assert_eq!(srt.source.format(), Format::Srt);
        assert_eq!(srt.source.format().time_step_ms(), 1);
        assert!(srt.source.serialize(&ass.document).is_err());
        assert!(srt.source.validate_save_extension(Some("ass")).is_err());
        assert_eq!(
            srt.source.prepare_text("{\\r}a\nb".into()).unwrap(),
            "{\\r}a\nb"
        );
    }
}
