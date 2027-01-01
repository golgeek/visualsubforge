//! A link identifies a logical memory across saves. It grants no read or
//! write authority and does not retain a publication, rows or an open handle.
use super::*;
use vsf_application::{translation_memory, translation_memory_file::Memory};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Link {
    pub(super) origin: context::Origin,
    pub(super) memory_id: String,
}

pub(super) fn validate_id(id: &str) -> Result<()> {
    if !translation_memory::valid_id(id) {
        return Err("Invalid translation memory ID".into());
    }
    Ok(())
}

impl Link {
    pub(super) fn validate(&self) -> Result<()> {
        validate_id(&self.memory_id)?;
        self.origin.validate()?;
        for path in [&self.origin.selected, &self.origin.path] {
            if path.file_name().is_none() || path.to_str().is_none_or(|p| p.contains('\0')) {
                return Err("Choose a translation memory filename".into());
            }
        }
        Ok(())
    }

    pub(super) fn path(&self) -> String {
        self.origin.selected.to_string_lossy().into_owned()
    }

    pub(super) fn load(
        path: &Path,
        expected: Option<&str>,
        checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Self> {
        let memory = Memory::open(path, checkpoint)?;
        let id = &memory.publication().memory_id;
        if expected.is_some_and(|expected| expected != id) {
            return Err(
                "Different translation memory. Locate the original or attach a new memory.".into(),
            );
        }
        let (selected, resolved) = memory.paths();
        let link = Self {
            origin: context::Origin {
                path: resolved.into(),
                selected: selected.into(),
            },
            memory_id: id.clone(),
        };
        link.validate()?;
        Ok(link)
    }

    pub(super) fn verify(&self, checkpoint: impl FnMut() -> Result<()>) -> Result<()> {
        let current = Self::load(&self.origin.selected, Some(&self.memory_id), checkpoint)?;
        if current.origin.path != self.origin.path {
            return Err("Translation memory moved. Choose the file again.".into());
        }
        Ok(())
    }
}
