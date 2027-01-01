//! Portable project references. Full reference contents belong only to accepted
//! context and recovery; a project records the explicit expected byte identity.
use super::*;
use crate::project::{absolute, portable};

#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectContext {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    memory: Option<ProjectMemory>,
    #[serde(
        default,
        skip_serializing_if = "engine::TranslationLanguages::is_empty"
    )]
    languages: engine::TranslationLanguages,
    reference: Option<ProjectReference>,
    copied_from: Option<ProjectOrigin>,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectMemory {
    path: String,
    memory_id: String,
}
impl ProjectMemory {
    fn capture(link: &memory::Link, base: &Path) -> Self {
        let selected = &link.origin.selected;
        // The chooser may spell the project directory differently from
        // its canonical base (including Windows verbatim prefixes). Keep
        // the selected filename even if it is itself a symlink.
        let path = if !selected.starts_with(base)
            && let Some(parent) = selected.parent()
            && let Ok(folder) = parent.canonicalize()
            && folder.starts_with(base)
            && let Some(name) = selected.file_name()
        {
            portable(base, &folder.join(name))
        } else {
            portable(base, selected)
        };
        Self {
            path,
            memory_id: link.memory_id.clone(),
        }
    }

    // The project names a logical memory, never a particular publication.
    // Preserve an offline link without opening the snapshot or trusting its contents.
    fn restore(&self, base: &Path) -> Result<memory::Link> {
        let selected = absolute(base, &self.path);
        let link = memory::Link {
            origin: context::Origin {
                path: selected.canonicalize().unwrap_or_else(|_| selected.clone()),
                selected,
            },
            memory_id: self.memory_id.clone(),
        };
        link.validate()?;
        Ok(link)
    }
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectReference {
    path: String,
    format: String,
    sha256: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    codec: Option<vsf_application::encoding::Codec>,
    // Detect drift without promoting a detector guess to a user choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    guessed_codec: Option<Codec>,
    offset_ms: SafeI64,
}
#[derive(Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectOrigin {
    path: String,
    selected: String,
}

#[derive(Clone, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceOverride {
    path: Option<String>,
    #[serde(default)]
    reload: bool,
}
#[derive(Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceIssue {
    pub reason: crate::project::FileIssueReason,
    pub path: String,
    pub message: String,
    pub can_reload: bool,
}

fn validate_path(path: &str) -> Result<()> {
    if path.is_empty()
        || path.len() > 32_768
        || path.contains('\0')
        || Path::new(path).file_name().is_none()
    {
        return Err("Project reference requires a filename of at most 32 KiB".into());
    }
    Ok(())
}
impl ProjectOrigin {
    fn capture(origin: &context::Origin, base: &Path) -> Self {
        Self {
            path: portable(base, &origin.path),
            selected: portable(base, &origin.selected),
        }
    }
    fn restore(&self, base: &Path) -> Result<context::Origin> {
        validate_path(&self.path)?;
        validate_path(&self.selected)?;
        let origin = context::Origin {
            path: absolute(base, &self.path),
            selected: absolute(base, &self.selected),
        };
        origin.validate()?;
        Ok(origin)
    }
}
impl Context {
    pub(crate) fn project_description(&self, base: &Path) -> Result<Option<ProjectContext>> {
        if self.memory.is_none()
            && self.reference.is_none()
            && self.copied_from.is_none()
            && self.languages.is_empty()
        {
            return Ok(None);
        }
        Ok(Some(ProjectContext {
            memory: self
                .memory
                .as_ref()
                .map(|link| ProjectMemory::capture(link, base)),
            languages: self.languages.clone(),
            reference: self
                .reference
                .as_ref()
                .map(|file| -> Result<_> {
                    Ok(ProjectReference {
                        path: portable(base, &file.origin.path),
                        format: file.reference.format().extension().into(),
                        sha256: file.reference.fingerprint().into(),
                        codec: file
                            .reference
                            .legacy_codec()
                            .filter(|_| !file.reference.decoding().guessed()),
                        guessed_codec: file.reference.legacy_codec().filter(|_| {
                            self.languages.source.is_some() && file.reference.decoding().guessed()
                        }),
                        offset_ms: file.offset.get().try_into()?,
                    })
                })
                .transpose()?,
            copied_from: self
                .copied_from
                .as_ref()
                .map(|origin| ProjectOrigin::capture(origin, base)),
        }))
    }
    pub(crate) fn verify_project_reference(&self) -> Result<()> {
        if let Some(reference) = &self.reference {
            reference.verify(|| Ok(()))?;
        }
        Ok(())
    }
}
impl ProjectContext {
    pub(crate) fn has_memory(&self) -> bool {
        self.memory.is_some()
    }
    pub(crate) fn has_languages(&self) -> bool {
        !self.languages.is_empty()
    }
    pub(crate) fn identifies(&self, path: &str, sha256: &str) -> bool {
        self.reference
            .as_ref()
            .is_some_and(|r| r.path == path && r.sha256 == sha256)
    }
    pub(crate) fn validate(&self) -> Result<()> {
        if let Some(link) = &self.memory {
            validate_path(&link.path)?;
            memory::validate_id(&link.memory_id)?;
        }
        if let Some(reference) = &self.reference {
            if let Some(codec) = reference.guessed_codec
                && (reference.codec.is_some()
                    || self.languages.source.is_none()
                    || !encoding::LEGACY.contains(&codec))
            {
                return Err("Invalid translation language encoding evidence".into());
            }
            validate_path(&reference.path)?;
            subtitle_formats::Format::from_extension(&reference.format)
                .ok_or("Unknown project reference format")?;
            if reference.sha256.len() != 64
                || !reference
                    .sha256
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            {
                return Err(
                    "Project reference SHA-256 must contain 64 lowercase hexadecimal digits".into(),
                );
            }
            engine::Offset::new(reference.offset_ms.get())?;
        } else if self.languages.source.is_some() {
            return Err("Project source language requires a reference".into());
        }
        if let Some(origin) = &self.copied_from {
            validate_path(&origin.path)?;
            validate_path(&origin.selected)?;
        }
        Ok(())
    }
    pub(crate) fn protect(&self, base: &Path, output: &Path) -> Result<()> {
        if let Some(link) = &self.memory {
            link.restore(base)?.origin.protect(output)?;
        }
        if let Some(reference) = &self.reference {
            let source = absolute(base, &reference.path);
            vsf_application::new_output::protect_source(output, &source)
                .map_err(|e| e.to_string())?;
            if let Ok(source) = source.canonicalize() {
                vsf_application::new_output::protect_source(output, &source)
                    .map_err(|e| e.to_string())?;
            }
        }
        if let Some(origin) = &self.copied_from {
            origin.restore(base)?.protect(output)?;
        }
        Ok(())
    }
    pub(crate) fn load(
        &self,
        base: &Path,
        overrides: &ReferenceOverride,
    ) -> std::result::Result<Context, ReferenceIssue> {
        self.load_with(base, overrides, |path| ReferenceFile::load(path, || Ok(())))
    }
    pub(crate) fn load_with(
        &self,
        base: &Path,
        overrides: &ReferenceOverride,
        loader: impl FnOnce(&Path) -> Result<ReferenceFile>,
    ) -> std::result::Result<Context, ReferenceIssue> {
        let path = self
            .reference
            .as_ref()
            .map(|r| absolute(base, overrides.path.as_deref().unwrap_or(&r.path)));
        use crate::project::FileIssueReason;
        let issue = |message: String, reason| ReferenceIssue {
            reason,
            path: path
                .as_ref()
                .map_or_else(String::new, |path| path.to_string_lossy().into_owned()),
            message,
            can_reload: reason == FileIssueReason::ReferenceChanged,
        };
        self.validate()
            .map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
        let memory = self
            .memory
            .as_ref()
            .map(|m| m.restore(base))
            .transpose()
            .map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
        let copied_from = self
            .copied_from
            .as_ref()
            .map(|o| o.restore(base))
            .transpose()
            .map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
        let mut languages = self.languages.clone();
        let mut dirty = false;
        let reference = match (&self.reference, path.as_ref()) {
            (Some(expected), Some(path)) => {
                let mut file =
                    loader(path).map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
                let same_file = file.reference.fingerprint() == expected.sha256
                    && file.reference.format().extension() == expected.format;
                if same_file
                    && expected.codec.is_some()
                    && (expected.codec != file.reference.legacy_codec()
                        || file.reference.decoding().guessed())
                {
                    file.reference = engine::Reference::parse_with(
                        file.reference.original_bytes().to_vec(),
                        Some(&expected.format),
                        expected.codec,
                        || Ok(()),
                    )
                    .map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
                }
                file.offset = engine::Offset::new(expected.offset_ms.get())
                    .map_err(|e| issue(e, FileIssueReason::ReferenceUnavailable))?;
                // A different reading can change the original dialogue even
                // with identical bytes. Ask before dropping its language.
                let reading_changed = languages.source.is_some()
                    && file.reference.legacy_codec() != expected.codec.or(expected.guessed_codec);
                if !same_file || reading_changed {
                    if !overrides.reload {
                        return Err(issue(
                            "Reference contents or decoding changed. Reload explicitly or choose the expected reference.".into(),
                            FileIssueReason::ReferenceChanged,
                        ));
                    }
                    languages.source = None;
                    dirty = true;
                } else {
                    dirty = overrides.path.is_some();
                }
                Some(file)
            }
            _ => None,
        };
        Ok(Context {
            memory,
            languages,
            reference,
            copied_from,
            dirty,
        })
    }
}
