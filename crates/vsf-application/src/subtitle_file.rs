//! Bounded subtitle IO shared by desktop and CLI. Format parsing has no IO.
use crate::{
    regular_file::{OpenError, open_regular_file},
    srt_limits,
};
use std::{
    io::{self, Read},
    path::Path,
};
use subtitle_formats::srt;

pub fn read(path: &Path) -> Result<Vec<u8>, String> {
    read_bounded(path).map_err(|e| e.to_string())
}

/// Preserve the IO/invalid-input distinction for callers with separate exit codes.
pub fn read_bounded(path: &Path) -> io::Result<Vec<u8>> {
    let read_error = |e: io::Error| io::Error::new(e.kind(), format!("Cannot read subtitles: {e}"));
    let (file, _) = open_regular_file(path).map_err(|error| match error {
        OpenError::NotRegular => io::Error::new(
            io::ErrorKind::InvalidData,
            "Subtitles must be a regular file",
        ),
        OpenError::Open(error) => read_error(error),
        OpenError::Metadata(error) => error,
    })?;
    let mut bytes = Vec::new();
    file.take(srt_limits::MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    srt_limits::validate_size(bytes.len())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    Ok(bytes)
}

pub fn parse(bytes: &[u8]) -> Result<srt::Parsed, String> {
    srt_limits::validate_size(bytes.len())?;
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "Subtitles must be UTF-8; convert this file's encoding before opening it")?;
    let parsed = srt::parse(text)?;
    srt_limits::validate_document(&parsed.document, &parsed.source)?;
    Ok(parsed)
}

/// Format-aware open for the editor and readers that support complete scripts.
/// Legacy SRT-only operations still use `parse` until their policy is extended.
pub fn parse_document(
    bytes: &[u8],
    extension: Option<&str>,
) -> Result<subtitle_formats::Parsed, String> {
    srt_limits::validate_size(bytes.len())?;
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "Subtitles must be UTF-8; convert this file's encoding before opening it")?;
    let parsed = subtitle_formats::parse(
        text,
        extension.and_then(subtitle_formats::Format::from_extension),
    )?;
    validate_document(&parsed.document, &parsed.source)?;
    Ok(parsed)
}

/// Explicit import boundary. Byte-oriented callers such as package validators
/// retain their strict UTF-8 contract through parse_document.
pub fn import_document(
    bytes: &[u8],
    extension: Option<&str>,
    codec: Option<crate::encoding::Codec>,
) -> Result<(subtitle_formats::Parsed, crate::encoding::Decoding), String> {
    import_detailed(bytes, extension, codec).map_err(|error| error.message())
}

#[derive(Debug)]
pub enum ImportError {
    Encoding(String),
    Format(subtitle_formats::Error),
    Limit(String),
}
impl ImportError {
    pub fn message(self) -> String {
        match self {
            Self::Encoding(detail) | Self::Limit(detail) => detail,
            Self::Format(detail) => detail.to_string(),
        }
    }
}

pub fn import_detailed(
    bytes: &[u8],
    extension: Option<&str>,
    codec: Option<crate::encoding::Codec>,
) -> Result<(subtitle_formats::Parsed, crate::encoding::Decoding), ImportError> {
    let expected = extension.and_then(subtitle_formats::Format::from_extension);
    let (choice, text) = crate::encoding::detect(
        bytes,
        codec,
        expected == Some(subtitle_formats::Format::WebVtt),
    )
    .map_err(ImportError::Encoding)?;
    let parsed = subtitle_formats::parse(&text, expected).map_err(ImportError::Format)?;
    if parsed.source.format() == subtitle_formats::Format::WebVtt
        && choice.codec != crate::encoding::Codec::Utf8
    {
        return Err(ImportError::Encoding("WebVTT requires UTF-8".into()));
    }
    validate_document(&parsed.document, &parsed.source).map_err(ImportError::Limit)?;
    Ok((parsed, choice))
}

pub fn validate_document(
    document: &subtitle_core::Document,
    source: &subtitle_formats::Source,
) -> Result<(), String> {
    srt_limits::validate_size(source.serialized_len(document)?)
}

/// Bounded, regular-file-only input for optional review timing context.
pub fn read_scene_changes(path: &Path) -> io::Result<crate::comparison::SceneCuts> {
    use crate::comparison::{MAX_SCENE_BYTES, SceneCuts};
    let (file, _) = open_regular_file(path).map_err(|error| match error {
        OpenError::NotRegular => io::Error::new(
            io::ErrorKind::InvalidData,
            "Scene changes must be a regular file",
        ),
        OpenError::Open(error) | OpenError::Metadata(error) => error,
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_SCENE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    SceneCuts::parse(&bytes).map_err(|detail| io::Error::new(io::ErrorKind::InvalidData, detail))
}
