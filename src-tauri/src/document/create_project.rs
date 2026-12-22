use super::*;
use crate::project::create::CreateFailure;
use vsf_application::create_project::{Outcome, Targets};

impl Documents {
    pub(crate) fn create_project<T>(
        &self,
        version: (u64, u64),
        original: Option<&Path>,
        targets: &Targets,
        publish: impl FnOnce(
            &crate::quality_profile::Context,
            Option<subtitle_formats::Format>,
            &translation::Context,
            &review::Context,
            Option<assignments::TimingGroups>,
        ) -> crate::project::SaveResult<T>,
    ) -> std::result::Result<Outcome<T, CreateFailure>, CreateFailure> {
        let mut store = self.0.lock().map_err(|_| CreateFailure::Document {
            reason: CommandError::unavailable(),
        })?;
        let (generation, revision) = version;
        store
            .check_version(generation, revision)
            .map_err(|_| CreateFailure::DocumentChanged)?;
        if store.loaded.as_ref().and_then(|d| d.path.as_deref()) != original {
            return Err(CreateFailure::DocumentChanged);
        }
        let result = targets.publish(
            &mut *store,
            |store| {
                let Some(loaded) = &mut store.loaded else {
                    return if targets.companion.is_none() {
                        Ok(None)
                    } else {
                        Err(CreateFailure::DocumentChanged)
                    };
                };
                let needs_companion = loaded.path.is_none() || loaded.recovered || loaded.resynced;
                if needs_companion != targets.companion.is_some() {
                    return Err(CreateFailure::DocumentChanged);
                }
                if needs_companion || loaded.subtitle_dirty() {
                    let warning = loaded
                        .save_subtitles(revision, targets.companion.as_deref(), needs_companion)
                        .map_err(|error| CreateFailure::Document {
                            reason: CommandError::save(error),
                        })?;
                    let path = loaded.path.clone();
                    store.save_warning = warning.map(|warning| (store.generation, warning));
                    return Ok(path);
                }
                Ok(None)
            },
            |store| {
                store
                    .with_project_subtitle(targets.companion.as_deref().or(original), publish)
                    .map_err(|reason| CreateFailure::Project { reason })
            },
        );
        Ok(result)
    }
}
