//! Desktop paths/provenance and recovery representation. The reference engine
//! remains filesystem-free; restoration deliberately never rereads source files.
use super::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Origin {
    pub(crate) path: PathBuf,
    pub(crate) selected: PathBuf,
}
impl Origin {
    pub(crate) fn validate(&self) -> Result<()> {
        for path in [&self.path, &self.selected] {
            if !path.is_absolute() || path.as_os_str().len() > 32_768 {
                return Err("Reference paths must be absolute and at most 32 KiB".into());
            }
        }
        Ok(())
    }
    pub(crate) fn protect(&self, output: &Path) -> Result<()> {
        for source in [&self.path, &self.selected] {
            vsf_application::new_output::protect_source(output, source)
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub(crate) struct ReferenceFile {
    pub(crate) origin: Origin,
    pub(crate) reference: engine::Reference,
    pub(crate) offset: engine::Offset,
}
impl ReferenceFile {
    pub(crate) fn load(path: &Path, checkpoint: impl FnMut() -> Result<()>) -> Result<Self> {
        Self::load_with(path, None, checkpoint)
    }
    pub(crate) fn load_with(
        path: &Path,
        choice: Option<&super::super::codecs::SourceEncoding>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        if path.as_os_str().is_empty() || path.as_os_str().len() > 32_768 {
            return Err("Choose a reference filename with a supported path length".into());
        }
        checkpoint()?;
        let selected = std::path::absolute(path).map_err(|e| e.to_string())?;
        let path = selected
            .canonicalize()
            .map_err(|e| format!("Cannot open reference: {e}"))?;
        let origin = Origin { path, selected };
        origin.validate()?;
        let bytes = read_file(&origin.path)?;
        let codec = choice.filter(|c| c.matches(&bytes)).map(|c| c.codec());
        let reference = engine::Reference::parse_with(
            bytes,
            origin.path.extension().and_then(|s| s.to_str()),
            codec,
            &mut checkpoint,
        )?;
        Ok(Self {
            origin,
            reference,
            offset: engine::Offset::default(),
        })
    }
    pub(crate) fn verify(&self, mut checkpoint: impl FnMut() -> Result<()>) -> Result<()> {
        checkpoint()?;
        if self
            .origin
            .selected
            .canonicalize()
            .map_err(|e| format!("Reference is unavailable: {e}"))?
            != self.origin.path
            || read_file(&self.origin.path)? != self.reference.original_bytes()
        {
            return Err("Reference changed while loading; select it again".into());
        }
        checkpoint()
    }
    pub(crate) fn metadata(&self) -> Result<ReferenceInfo> {
        Ok(ReferenceInfo {
            decoding: self.reference.decoding(),
            path: self.origin.path.to_string_lossy().into_owned(),
            format: self.reference.format().extension().into(),
            sha256: self.reference.fingerprint().into(),
            cues: self
                .reference
                .cues()
                .len()
                .try_into()
                .map_err(|_| "Too many reference cues")?,
            offset_ms: self.offset.get().try_into()?,
        })
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Context {
    pub(crate) memory: Option<memory::Link>,
    pub(crate) languages: engine::TranslationLanguages,
    pub(crate) reference: Option<ReferenceFile>,
    // Sticky for this target's lifetime, including after detaching a reference.
    pub(crate) copied_from: Option<Origin>,
    pub(crate) dirty: bool,
}
impl Context {
    pub(crate) fn is_empty(&self) -> bool {
        self.memory.is_none()
            && self.reference.is_none()
            && self.copied_from.is_none()
            && self.languages.is_empty()
            && !self.dirty
    }
    pub(crate) fn protect(&self, output: &Path) -> Result<()> {
        for source in self.protected_paths() {
            vsf_application::new_output::protect_source(output, source)
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    pub(crate) fn protected_paths(&self) -> impl Iterator<Item = &Path> {
        self.reference
            .as_ref()
            .map(|reference| &reference.origin)
            .into_iter()
            .chain(self.copied_from.as_ref())
            .chain(self.memory.as_ref().map(|link| &link.origin))
            .flat_map(|origin| [origin.path.as_path(), origin.selected.as_path()])
    }
    pub(crate) fn stored(&self) -> Result<Option<Stored>> {
        if self.is_empty() {
            return Ok(None);
        }
        Ok(Some(Stored {
            memory: self.memory.clone(),
            languages: self.languages.clone(),
            copied_from: self.copied_from.clone(),
            dirty: self.dirty,
            reference: self
                .reference
                .as_ref()
                .map(|file| -> Result<StoredReference> {
                    Ok(StoredReference {
                        origin: file.origin.clone(),
                        format: file.reference.format().extension().into(),
                        sha256: file.reference.fingerprint().into(),
                        text: if file.reference.legacy_codec().is_some() {
                            String::new()
                        } else {
                            std::str::from_utf8(file.reference.original_bytes())
                                .unwrap_or_default()
                                .into()
                        },
                        encoded: (file.reference.legacy_codec().is_some()
                            || std::str::from_utf8(file.reference.original_bytes()).is_err())
                        .then(|| file.reference.embedded("Original")),
                        legacy_evidence: file
                            .reference
                            .legacy_codec()
                            .filter(|_| {
                                !self.languages.is_empty() || file.reference.decoding().guessed()
                            })
                            .map(|_| file.reference.decoding().evidence),
                        offset_ms: file.offset.get(),
                    })
                })
                .transpose()?,
        }))
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Stored {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    memory: Option<memory::Link>,
    #[serde(
        default,
        skip_serializing_if = "engine::TranslationLanguages::is_empty"
    )]
    languages: engine::TranslationLanguages,
    copied_from: Option<Origin>,
    dirty: bool,
    reference: Option<StoredReference>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StoredReference {
    origin: Origin,
    format: String,
    sha256: String,
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    encoded: Option<vsf_application::review_package::Subtitle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    legacy_evidence: Option<encoding::Evidence>,
    offset_ms: i64,
}
impl Stored {
    pub(crate) fn has_memory(&self) -> bool {
        self.memory.is_some()
    }
    pub(crate) fn needs_v11(&self) -> bool {
        !self.languages.is_empty()
            || self
                .reference
                .as_ref()
                .is_some_and(|r| r.legacy_evidence.is_some())
    }
    pub(crate) fn restore(&self) -> Result<Context> {
        if let Some(origin) = &self.copied_from {
            origin.validate()?;
        }
        let reference = self
            .reference
            .as_ref()
            .map(|stored| -> Result<_> {
                stored.origin.validate()?;
                let format = subtitle_formats::Format::from_extension(&stored.format)
                    .ok_or("Unknown recovery reference format")?;
                let needs_evidence =
                    self.needs_v11() && stored.encoded.as_ref().is_some_and(|e| e.codec.is_some());
                if needs_evidence != stored.legacy_evidence.is_some() {
                    return Err("Inconsistent recovery reference encoding evidence".into());
                }
                let reference = if let Some(encoded) = &stored.encoded {
                    if !stored.text.is_empty() {
                        return Err("Ambiguous recovery subtitle encoding".into());
                    }
                    engine::Reference::recover_embedded(encoded, stored.legacy_evidence)?
                } else {
                    engine::Reference::parse(
                        stored.text.as_bytes().to_vec(),
                        Some(&stored.format),
                        || Ok(()),
                    )?
                };
                if reference.format() != format || reference.fingerprint() != stored.sha256 {
                    return Err(
                        "Recovery reference format or content identity does not match".into(),
                    );
                }
                Ok(ReferenceFile {
                    origin: stored.origin.clone(),
                    reference,
                    offset: engine::Offset::new(stored.offset_ms)?,
                })
            })
            .transpose()?;
        if self.languages.source.is_some() && reference.is_none() {
            return Err("Recovery source language requires a reference".into());
        }
        if let Some(link) = &self.memory {
            link.validate()?;
        }
        Ok(Context {
            memory: self.memory.clone(),
            languages: self.languages.clone(),
            reference,
            copied_from: self.copied_from.clone(),
            dirty: self.dirty,
        })
    }
}
