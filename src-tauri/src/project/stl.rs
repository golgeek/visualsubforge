use super::*;
use crate::document::{ImportedMaster, studio::digest};
use std::collections::BTreeSet;
use vsf_application::stl_check::profile::Profile;

impl StlProjectData {
    pub(crate) fn verify(
        &self,
        subtitle: &Path,
        bytes: &[u8],
        count: usize,
    ) -> Result<Option<ImportedMaster>> {
        if self.sha256 != digest(bytes) {
            return Err("The working subtitles changed. Restore the saved file or open the subtitles separately.".into());
        }
        Profile::parse(self.profile.as_bytes())?;
        if !self.last_picture.is_empty() {
            // A draft may retain a timecode when switching to a profile without a tail rule.
            Profile::parse(br#"{"schema_version":1,"fps":25,"min_tail_frames":1}"#)?
                .with_last_picture(&self.last_picture)?;
        }
        let mut used = BTreeSet::new();
        for p in &self.settings.placements {
            let id = p
                .cue_id
                .parse::<usize>()
                .map_err(|_| "Invalid STL cue ordinal")?;
            if id == 0
                || id > count
                || id.to_string() != p.cue_id
                || !used.insert(id)
                || p.align > 3
                || p.row.is_some_and(|r| !(1..=22).contains(&r))
                || p.offsets.len() > 2
                || p.offsets.iter().any(|&v| v >= 40)
                || (p.align != 0 && !p.offsets.is_empty())
            {
                return Err("Invalid or duplicate STL placement".into());
            }
        }
        self.master
            .as_ref()
            .map(|m| m.restore(subtitle, count))
            .transpose()
    }
}

impl StlMasterRef {
    fn restore(&self, subtitle: &Path, count: usize) -> Result<ImportedMaster> {
        let name = Path::new(&self.name);
        if self.records.len() != count
            || name.file_name() != Some(name.as_os_str())
            || self.name.contains(['/', '\\', ':'])
            || !name
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("stl"))
        {
            return Err("Expected a sibling STL master and one reference per cue".into());
        }
        let path = subtitle.with_file_name(name);
        if path == subtitle || !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return Err(
                "The original STL must be a regular file beside the working subtitles".into(),
            );
        }
        let bytes = crate::document::read_file(&path)?;
        if digest(&bytes) != self.sha256 {
            return Err("The original STL has changed".into());
        }
        let origin = vsf_application::conversion::import_stl(&bytes)
            .map_err(|e| e.to_string())?
            .origin
            .rebind(&self.records)
            .ok_or("Invalid STL source mapping")?;
        Ok(ImportedMaster::verified(path, self.sha256.clone(), origin))
    }
}
