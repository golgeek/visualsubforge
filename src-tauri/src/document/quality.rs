//! Accepted policy shares the document mutex so capture and later acceptance can
//! guard one document/profile revision atomically. It is not subtitle undo state.
use super::*;
use crate::language_tools::WordFailure;
use crate::quality_profile::{Context, Policy};
use vsf_application::language::{Lexicon, WordLists};

pub(super) struct Capture {
    profile: vsf_application::quality::Profile,
    format: subtitle_formats::Format,
    lexicon: Arc<Lexicon>,
}
impl Capture {
    pub(super) fn evaluation(&self) -> vsf_application::quality::Evaluation<'_> {
        vsf_application::quality::Evaluation {
            profile: &self.profile,
            format: self.format,
            lexicon: Some(&self.lexicon),
        }
    }
}

#[derive(Default)]
pub(super) struct State {
    initialized: bool,
    epoch: u64,
    effective_epoch: u64,
    // Preimage of the latest local save, for recovery of a lost acknowledgement.
    last_save: Option<(String, crate::preferences::SavedPreferences)>,
    // Some even when the attached project exactly matches the defaults.
    project_baseline: Option<Policy>,
    defaults: Policy,
    current: Policy,
    personal: WordLists,
    ignored: WordLists,
    lexicon: Arc<Lexicon>,
}
impl State {
    pub(super) fn capture(&self, format: subtitle_formats::Format) -> Capture {
        Capture {
            profile: self.current.profile.clone(),
            format,
            lexicon: self.lexicon(),
        }
    }
    pub(super) fn lexicon(&self) -> Arc<Lexicon> {
        self.lexicon.clone()
    }
    pub(super) fn effective_epoch(&self) -> u64 {
        self.effective_epoch
    }
    pub(super) fn unsaved_project_baseline(&self) -> Option<&Policy> {
        self.project_baseline
            .as_ref()
            .filter(|saved| *saved != &self.current)
    }
    pub(super) fn project_published(&mut self, epoch: u64) {
        self.epoch = epoch;
        self.project_baseline = Some(self.current.clone());
    }
    pub(super) fn next_epoch(&self) -> Result<u64> {
        self.epoch
            .checked_add(1)
            .filter(|&n| n <= crate::ipc_number::MAX_SAFE_INTEGER)
            .ok_or_else(|| "Quality policy identities exhausted".into())
    }
    pub(super) fn context(&self) -> Context {
        Context {
            epoch: self.epoch,
            profile: self.current.profile.clone(),
            timing: self.current.timing.clone(),
        }
    }
}

impl Documents {
    pub(crate) fn language_words(&self) -> Result<crate::language_tools::Words> {
        let store = self.0.lock().map_err(|_| "Document state unavailable")?;
        Ok(crate::language_tools::Words {
            epoch: store.quality.epoch.try_into()?,
            personal: store.quality.personal.clone(),
            ignored: store.quality.ignored.clone(),
        })
    }
    pub(crate) fn language_words_change(
        &self,
        epoch: u64,
        change: crate::language_tools::Change,
        persist: impl FnOnce(
            crate::language_tools::PersonalEdit,
        ) -> std::result::Result<WordLists, WordFailure>,
    ) -> std::result::Result<(), WordFailure> {
        use crate::language_tools::Change;
        let mut store = self.0.lock().map_err(|_| WordFailure::Unavailable {
            detail: "Document state unavailable".into(),
        })?;
        // The Problems panel submits the report identity; Settings reads the writer identity.
        if epoch != store.quality.effective_epoch && epoch != store.quality.epoch {
            return Err(WordFailure::Stale);
        }
        if !store.quality.initialized {
            return Err(WordFailure::NotReady);
        }
        let next = store
            .quality
            .next_epoch()
            .map_err(|detail| WordFailure::Unavailable { detail })?;
        let mut ignored = store.quality.ignored.clone();
        let personal = match change {
            Change::Ignore { language, word } => {
                ignored
                    .insert(language, &word)
                    .map_err(WordFailure::invalid)?;
                store.quality.personal.clone()
            }
            Change::Remember { language, word } => persist(
                crate::language_tools::PersonalEdit::Remember(language, word),
            )?,
            Change::Forget { language, word } => {
                persist(crate::language_tools::PersonalEdit::Forget(language, word))?
            }
            Change::ClearIgnored => {
                ignored = WordLists::default();
                store.quality.personal.clone()
            }
        };
        if personal == store.quality.personal && ignored == store.quality.ignored {
            return Ok(());
        }
        let lexicon = Lexicon::new(&personal, &ignored).map_err(WordFailure::invalid)?;
        store.quality.personal = personal;
        store.quality.ignored = ignored;
        store.quality.lexicon = Arc::new(lexicon);
        store.quality.epoch = next;
        store.quality.effective_epoch = next;
        store.invalidate_checks();
        Ok(())
    }
    #[cfg(test)]
    pub(crate) fn quality_settings(&self) -> Result<crate::quality_profile::SettingsData> {
        self.quality_settings_for(None)
    }
    pub(crate) fn quality_settings_for(
        &self,
        recover_save: Option<&str>,
    ) -> Result<crate::quality_profile::SettingsData> {
        let store = self.0.lock().map_err(|_| "Document state unavailable")?;
        Ok(crate::quality_profile::SettingsData {
            current: store.quality.context(),
            defaults: store.quality.defaults.clone(),
            project_owned: store.quality.project_baseline.is_some(),
            saved_project_rules: store.quality.unsaved_project_baseline().cloned(),
            recovered_save: store
                .quality
                .last_save
                .as_ref()
                .filter(|(id, _)| Some(id.as_str()) == recover_save)
                .map(|(_, p)| p.clone()),
            builtins: crate::quality_profile::Profile::builtins(),
        })
    }
    pub(crate) fn apply_project_policy(&self, epoch: u64, policy: Policy) -> Result<Snapshot> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if store.quality.epoch != epoch || store.quality.project_baseline.is_none() {
            return Err("Project rules changed; reopen the rule editor".into());
        }
        if store.quality.current != policy {
            let next = store.quality.next_epoch()?;
            store.quality.current = policy;
            store.quality.epoch = next;
            store.quality.effective_epoch = next;
            store.invalidate_checks();
        }
        Ok(store.snapshot())
    }
    #[cfg(test)]
    pub(crate) fn quality_context(&self) -> Result<Context> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "Document state unavailable")?
            .quality
            .context())
    }
    pub(crate) fn default_quality_policy(&self) -> Result<Policy> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "Document state unavailable")?
            .quality
            .defaults
            .clone())
    }
    /// The blocking operation reads or merges under the document mutex. Writers
    /// acquire the settings lease next, and publish merged accelerators last.
    pub(crate) fn sync_preferences(
        &self,
        expected: Option<(u64, Option<String>)>,
        load: impl FnOnce() -> crate::preferences::SettingsResult<(
            crate::preferences::Preferences,
            Option<crate::preferences::Preferences>,
        )>,
    ) -> crate::preferences::SettingsResult<crate::preferences::SavedPreferences> {
        let mut store = self
            .0
            .lock()
            .map_err(|_| "Document state unavailable".to_owned())?;
        if expected
            .as_ref()
            .is_some_and(|(epoch, _)| *epoch != store.quality.epoch)
        {
            return Err(crate::preferences::SettingsFailure::WorkspaceChanged);
        }
        let next = store.quality.next_epoch()?;
        // The reader and writer both validate policy and personal words before
        // publication. Session ignores were independently validated on insertion.
        let (preferences, previous) = load()?;
        let policy = preferences.policy()?;
        let personal = preferences.personal_words.clone();
        if expected.is_some()
            || !store.quality.initialized
            || store.quality.defaults != policy
            || store.quality.personal != personal
        {
            Self::adopt_preferences(&mut store, next, policy, personal)?;
        }
        let saved = crate::preferences::SavedPreferences {
            epoch: store.quality.epoch.try_into().map_err(str::to_owned)?,
            preferences,
            previous,
        };
        if let Some((_, id)) = expected {
            store.quality.last_save = id.map(|id| (id, saved.clone()));
        }
        Ok(saved)
    }

    fn adopt_preferences(
        store: &mut Store,
        next: u64,
        policy: Policy,
        personal: WordLists,
    ) -> Result<()> {
        let words_changed = store.quality.personal != personal;
        let lexicon = if words_changed {
            Arc::new(Lexicon::new(&personal, &store.quality.ignored).map_err(|e| e.to_string())?)
        } else {
            store.quality.lexicon()
        };
        let follows_defaults = store.quality.project_baseline.is_none();
        let effective_changed = !store.quality.initialized
            || (follows_defaults && store.quality.current != policy)
            || words_changed;
        if follows_defaults {
            store.quality.current = policy.clone();
        }
        store.quality.defaults = policy;
        store.quality.epoch = next;
        store.quality.initialized = true;
        store.quality.personal = personal;
        store.quality.lexicon = lexicon;
        if effective_changed {
            store.quality.effective_epoch = next;
            store.invalidate_checks();
        }
        Ok(())
    }
    #[cfg(test)]
    pub(crate) fn initialize_preferences(&self, policy: Policy, personal: WordLists) -> Result<()> {
        self.sync_preferences(None, || {
            Ok((
                crate::preferences::Preferences::from_policy(policy, personal),
                None,
            ))
        })
        .map(|_| ())
        .map_err(|error| format!("{error:?}"))
    }
    #[cfg(test)]
    pub(crate) fn initialize_quality(&self, policy: Policy) -> Result<()> {
        self.initialize_preferences(policy, WordLists::default())
    }
    #[cfg(test)]
    pub(crate) fn apply_quality_defaults(
        &self,
        epoch: u64,
        policy: Policy,
        persist: impl FnOnce() -> Result<()>,
    ) -> Result<()> {
        self.sync_preferences(Some((epoch, None)), || {
            persist()?;
            Ok((
                crate::preferences::Preferences::from_policy(policy, WordLists::default()),
                None,
            ))
        })
        .map(|_| ())
        .map_err(|error| format!("{error:?}"))
    }
    pub(crate) fn reset_quality(&self) -> Result<()> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let next = store.quality.next_epoch()?;
        store.quality.project_baseline = None;
        store.quality.current = store.quality.defaults.clone();
        store.quality.epoch = next;
        store.quality.effective_epoch = next;
        store.invalidate_checks();
        Ok(())
    }
    #[cfg(test)]
    pub(crate) fn attach_quality_project(
        &self,
        projects: &crate::project::Projects,
        token: u64,
        generation: u64,
        revision: u64,
        media_path: Option<&Path>,
        reference_epoch: u64,
    ) -> Result<crate::project::Attachment> {
        let review_epoch = self
            .0
            .lock()
            .map_err(|_| "Document unavailable")?
            .review
            .epoch;
        self.attach_quality_project_context(
            projects,
            token,
            generation,
            revision,
            media_path,
            (reference_epoch, review_epoch),
        )
    }
    pub(crate) fn attach_quality_project_context(
        &self,
        projects: &crate::project::Projects,
        token: u64,
        generation: u64,
        revision: u64,
        media_path: Option<&Path>,
        epochs: (u64, u64),
    ) -> Result<crate::project::Attachment> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if store.generation != generation
            || store.revision() != revision
            || store.loaded.as_ref().map_or(0, |_| store.translation.epoch) != epochs.0
            || store.loaded.as_ref().map_or(0, |_| store.review.epoch) != epochs.1
        {
            return Err("Document changed during project restoration".into());
        }
        let next = store.quality.next_epoch()?;
        let translation_epoch = store.translation.next_epoch()?;
        let subtitle_path = store.loaded.as_ref().and_then(|loaded| loaded.path.clone());
        // Existing publication order is document -> project. The callback only
        // assigns validated staged data and cannot fail after attachment changes.
        let loaded = store.loaded.as_ref();
        let saved_bytes = loaded
            .filter(|d| !d.subtitle_dirty())
            .map(|d| d.saved_bytes.clone());
        let attached = projects.attach_with(
            token,
            media_path,
            subtitle_path.as_deref(),
            |expected| saved_bytes.is_some_and(|bytes| super::studio::digest(&bytes) == expected),
            |policy, translation, review, groups, master| {
                store.quality.project_baseline = Some(policy.clone());
                store.quality.effective_epoch = next;
                store.quality.current = policy.clone();
                store.quality.epoch = next;
                if let Some(loaded) = &mut store.loaded {
                    loaded.translation = translation;
                    loaded.stl = master;
                    loaded.review = review;
                    if let Some(groups) = groups {
                        loaded.restore_groups(groups);
                    }
                }
                store.translation.epoch = translation_epoch;
                store.review.epoch += 1;
            },
        )?;
        store.invalidate_checks();
        Ok(attached)
    }
    pub(crate) fn abort_project_restore(
        &self,
        projects: &crate::project::Projects,
        token: u64,
        original_generation: Option<u64>,
        media_changed: bool,
    ) -> Result<Option<crate::project::Attachment>> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let next = store.quality.next_epoch()?;
        projects.abort_restore(
            token,
            original_generation.is_some_and(|g| media_changed || store.generation != g),
            || {
                store.quality.project_baseline = None;
                store.quality.current = store.quality.defaults.clone();
                store.quality.epoch = next;
                store.quality.effective_epoch = next;
                store.invalidate_checks();
            },
        )
    }
    pub(crate) fn detach_quality_project(
        &self,
        projects: &crate::project::Projects,
    ) -> Result<bool> {
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        let next = store.quality.next_epoch()?;
        if !projects.detach()? && store.quality.project_baseline.is_none() {
            return Ok(false);
        }
        store.quality.project_baseline = None;
        store.quality.current = store.quality.defaults.clone();
        store.quality.epoch = next;
        store.quality.effective_epoch = next;
        store.invalidate_checks();
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::quality_profile::Profile;

    fn custom() -> Policy {
        let mut profile = Profile::default().custom("mine".into(), "Mine".into());
        profile.rules.lines.maximum_characters = 48;
        Policy::new(profile, Default::default()).unwrap()
    }

    #[test]
    fn detaching_an_unattached_workspace_preserves_its_policy_epoch() {
        let docs = super::Documents::default();
        let projects = crate::project::Projects::default();
        let epoch = docs.0.lock().unwrap().quality.epoch;
        assert!(!docs.detach_quality_project(&projects).unwrap());
        assert_eq!(docs.0.lock().unwrap().quality.epoch, epoch);
    }
    #[test]
    fn failed_apply_preserves_policy_epoch_defaults_and_document_history() {
        let docs = Documents::default();
        docs.initialize_quality(Policy::default()).unwrap();
        let before = docs.quality_context().unwrap();
        assert!(
            docs.apply_quality_defaults(before.epoch, custom(), || Err(
                "injected write failure".into()
            ))
            .is_err()
        );
        let failed = docs.quality_context().unwrap();
        assert_eq!(failed.epoch, before.epoch);
        assert_eq!(failed.profile, before.profile);
        docs.reset_quality().unwrap();
        assert_eq!(docs.quality_context().unwrap().profile, before.profile);
        let epoch = docs.quality_context().unwrap().epoch;
        docs.apply_quality_defaults(epoch, custom(), || Ok(()))
            .unwrap();
        // A read of the acknowledged defaults preserves the writer epoch.
        let accepted_epoch = docs.quality_context().unwrap().epoch;
        docs.initialize_quality(custom()).unwrap();
        assert_eq!(docs.quality_context().unwrap().epoch, accepted_epoch);
        assert_eq!(docs.quality_context().unwrap().profile.name, "Mine");
        let snapshot = docs.0.lock().unwrap().snapshot();
        assert_eq!(
            (
                snapshot.generation,
                snapshot.revision,
                snapshot.dirty,
                snapshot.can_undo
            ),
            (0, 0, false, false)
        );
    }

    #[test]
    fn word_failure_preserves_the_list_and_epoch() {
        use crate::language_tools::Change;
        let docs = Documents::default();
        let change = || Change::Ignore {
            language: vsf_application::language::Language::French,
            word: "two words".into(),
        };
        let apply = |epoch| docs.language_words_change(epoch, change(), |_| panic!("session only"));
        assert_eq!(apply(0), Err(WordFailure::NotReady));
        docs.initialize_quality(custom()).unwrap();
        let before = docs.language_words().unwrap();
        let err = apply(before.epoch.get()).unwrap_err();
        assert_eq!(serde_json::to_value(err).unwrap()["kind"], "invalidList");
        let after = docs.language_words().unwrap();
        assert_eq!(before.epoch.get(), after.epoch.get());
        assert_eq!(before.ignored, after.ignored);
        assert_eq!(before.personal, after.personal);
    }

    #[test]
    fn unchanged_effective_rules_keep_report_and_language_action_identity() {
        let docs = Documents::default();
        docs.initialize_quality(custom()).unwrap();
        let key = docs.0.lock().unwrap().quality_key().unwrap();
        docs.apply_quality_defaults(key.epoch.get(), custom(), || Ok(()))
            .unwrap();
        assert!(docs.quality_context().unwrap().epoch > key.epoch.get());
        assert_eq!(docs.0.lock().unwrap().quality_key().unwrap(), key);
        docs.language_words_change(
            key.epoch.get(),
            crate::language_tools::Change::Ignore {
                language: vsf_application::language::Language::EnglishUs,
                word: "localword".into(),
            },
            |_| panic!("ignore is session-only"),
        )
        .unwrap();
        assert_ne!(docs.0.lock().unwrap().quality_key().unwrap(), key);
    }

    #[test]
    fn concurrent_apply_rejects_stale_drafts_before_persistence_without_touching_history() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("cue.srt");
        std::fs::write(&file, "1\n00:00:01,000 --> 00:00:03,000\nBefore\n\n").unwrap();
        let docs = Documents::default();
        docs.apply(
            Action::Open {
                path: file.to_string_lossy().into_owned(),
                discard: false,
            },
            0,
            0,
        )
        .unwrap();
        docs.apply(
            Action::Edit {
                cue_id: 1,
                start_ms: 1000,
                end_ms: 3000,
                text: "After".into(),
            },
            1,
            0,
        )
        .unwrap();
        docs.apply(Action::Undo, 1, 1).unwrap();
        let before = serde_json::to_value(docs.apply(Action::Status, 1, 2).unwrap()).unwrap();
        let epoch = docs.quality_context().unwrap().epoch;
        let barrier = std::sync::Barrier::new(2);
        let writes = std::sync::atomic::AtomicUsize::new(0);
        let results = std::thread::scope(|scope| {
            let apply = || {
                barrier.wait();
                docs.apply_quality_defaults(epoch, custom(), || {
                    writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    Ok(())
                })
            };
            let first = scope.spawn(apply);
            let second = scope.spawn(apply);
            [first.join().unwrap(), second.join().unwrap()]
        });
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(writes.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(
            serde_json::to_value(docs.apply(Action::Status, 1, 2).unwrap()).unwrap(),
            before
        );
        let redo = docs.apply(Action::Redo, 1, 2).unwrap();
        assert_eq!(redo.cues[0].text, "After");
        assert!(redo.dirty);
    }

    #[test]
    fn project_policy_is_staged_validated_and_does_not_replace_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let media = dir.path().join("clip.mkv");
        std::fs::write(&media, b"fixture").unwrap();
        let media = media.canonicalize().unwrap();
        let identity = crate::project::identify(&media).unwrap();
        let profile = Profile::builtin("sw3-uk-en-subset").unwrap();
        let timing = crate::timing_preset::Settings {
            cue_gap_ms: 160,
            scene_before_ms: 120,
            scene_after_ms: 120,
            ..Default::default()
        };
        let path = dir.path().join("policy.vsfproject");
        let value = serde_json::json!({
            "version":1, "mediaPath":"clip.mkv", "subtitlePath":null, "mediaIdentity":identity,
            "positionSeconds":0, "scenes":null, "options": {
                "waveformStart":0, "waveformSpan":20, "followPlayback":false,
                "followSubtitle":false,"showScenes":true,"timing":timing,"quality":profile
            }
        });
        std::fs::write(&path, serde_json::to_vec(&value).unwrap()).unwrap();
        let docs = Documents::default();
        docs.apply_quality_defaults(0, custom(), || Ok(())).unwrap();
        let projects = crate::project::Projects::default();
        let opened = projects.open(&path).unwrap();
        let epoch = docs.quality_context().unwrap().epoch;
        assert!(
            docs.attach_quality_project(&projects, opened.token, 99, 0, Some(&media), 0)
                .is_err()
        );
        assert!(
            docs.attach_quality_project(
                &projects,
                opened.token,
                0,
                0,
                Some(&dir.path().join("other.mkv")),
                0,
            )
            .is_err()
        );
        assert_eq!(docs.quality_context().unwrap().epoch, epoch);
        // External changes after staging cannot silently replace the staged policy.
        std::fs::write(&path, b"changed after read").unwrap();
        docs.attach_quality_project(&projects, opened.token, 0, 0, Some(&media), 0)
            .unwrap();
        let context = docs.quality_context().unwrap();
        assert_eq!(context.profile, profile);
        assert_eq!(context.timing, timing);
        assert!(!context.profile.limitations.is_empty());
        assert!(
            docs.apply_quality_defaults(epoch, custom(), || panic!("stale Apply must not write"))
                .is_err()
        );
        docs.detach_quality_project(&projects).unwrap();
        assert_eq!(docs.quality_context().unwrap().profile.name, "Mine");
        assert!(
            docs.attach_quality_project(&projects, opened.token, 0, 0, Some(&media), 0)
                .is_err()
        );
    }
}
