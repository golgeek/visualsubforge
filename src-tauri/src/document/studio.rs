use super::{ImportedMaster, Store};
use crate::project::{StlMasterRef, StlProjectData, StlWorkspaceInput};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::PathBuf};
use vsf_application::conversion::{StlOrigin, StlPlacement};

pub(crate) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
impl ImportedMaster {
    pub(crate) fn verified(path: PathBuf, digest: String, origin: StlOrigin) -> Self {
        Self {
            path,
            digest,
            origin: origin.into(),
        }
    }
}

/// Borrowed only for the duration of a publication under the document lock.
pub(crate) struct Studio<'a>(pub(super) &'a Store);
impl Studio<'_> {
    pub(crate) fn capture(
        self,
        input: Option<StlWorkspaceInput>,
    ) -> Result<Option<StlProjectData>, String> {
        let store = self.0;
        let master = store.loaded.as_ref().and_then(|d| d.stl.as_ref());
        if input.is_none() && master.is_none() {
            return Ok(None);
        }
        let doc = store.loaded.as_ref().ok_or("Missing STL document")?;
        let path = doc.path.as_deref().ok_or("Save working subtitles first")?;
        if doc.subtitle_dirty() || super::read_file(path)? != doc.saved_bytes {
            return Err("Save the current subtitle file before saving its STL settings".into());
        }
        let cues = doc.editor.document().cues();
        let mut data = StlProjectData {
            sha256: digest(&doc.saved_bytes),
            profile: r#"{"schema_version":1,"fps":25}"#.into(),
            ..Default::default()
        };
        let mut original = BTreeMap::new();
        if let Some(m) = master {
            if m.path.parent() != path.parent() {
                return Err(
                    "Save the working subtitles beside the original STL to retain the master link"
                        .into(),
                );
            }
            data.master = Some(StlMasterRef {
                name: m
                    .path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("Invalid master filename")?
                    .into(),
                sha256: m.digest.clone(),
                records: cues.iter().map(|c| m.origin.record_for(c.id().0)).collect(),
            });
            data.settings = m.origin.settings.clone();
            data.settings.placements.clear();
            for p in &m.origin.settings.placements {
                original.insert(p.cue_id.as_str(), p);
            }
        }
        if let Some(input) = input {
            if (input.generation, input.revision) != (store.generation, store.revision()) {
                return Err("Document changed before STL publication".into());
            }
            data.settings = input.settings;
            data.profile = input.profile;
            data.last_picture = input.last_picture;
            let mut current = BTreeMap::new();
            for p in std::mem::take(&mut data.settings.placements) {
                if current.insert(p.cue_id.clone(), p).is_some() {
                    return Err("Duplicate STL cue placement".into());
                }
            }
            for (index, cue) in cues.iter().enumerate() {
                let key = cue.id().0.to_string();
                let value = current.remove(&key);
                if value.as_ref() == original.get(key.as_str()).copied() {
                    continue;
                }
                let mut p = value.unwrap_or_else(|| StlPlacement {
                    align: 2,
                    ..Default::default()
                });
                p.cue_id = (index + 1).to_string();
                data.settings.placements.push(p);
            }
            if !current.is_empty() {
                return Err("Unknown STL cue".into());
            }
        }
        data.verify(path, &doc.saved_bytes, cues.len())?;
        Ok(Some(data))
    }
}
