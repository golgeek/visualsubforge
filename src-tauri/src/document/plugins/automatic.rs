//! Runs only inside the Issues & Fixes worker. Each trusted rule sees the same
//! accepted snapshot, with no implicit selection, cursor, gesture or action.
//! A checker's complete edit set stays inseparable through shared planning.
use super::*;
use crate::plugin_choices::{AutomaticChoice, read_automatic};
use std::collections::{HashMap, HashSet};
use subtitle_core::{Cue, Document};
use vsf_application::plugin_files::FileIdentity;
use vsf_application::quality::{
    Profile, Severity,
    issue_plan::{PluginFinding, PluginGroup},
};

#[derive(Clone, Serialize, specta::Type)]
pub(crate) struct Failure {
    pub source: String,
    pub message: String,
}

pub(crate) struct Prepared {
    pub groups: Vec<PluginGroup>,
    pub failures: Vec<Failure>,
    path: PathBuf,
    choices: Vec<AutomaticChoice>,
    // Store lightweight references, never N copies of the subtitle document.
    checked: Vec<(usize, Vec<FileIdentity>)>,
}

impl Prepared {
    fn unavailable(message: String) -> Self {
        Self {
            groups: vec![],
            failures: vec![Failure {
                source: "Plugins".into(),
                message,
            }],
            path: PathBuf::new(),
            choices: vec![],
            checked: vec![],
        }
    }
    pub(crate) fn with_current<T>(&self, commit: impl FnOnce() -> Result<T>) -> Result<T> {
        if self.checked.is_empty() {
            return commit();
        }
        // Lock before the final file comparisons, in fixed order. Other VSF
        // windows cannot revoke an approval between verification and commit.
        let lease = |file: &Path| {
            vsf_application::save_lease::acquire(&vsf_application::document_save::resolve_path(
                file,
            )?)
        };
        let _automatic = lease(&self.path)?;
        let _imported = self
            .checked
            .iter()
            .any(|(i, _)| self.choices[*i].trust.is_some())
            .then(|| lease(&self.path.with_file_name("vss-plugins-v1.json")))
            .transpose()?;
        if read_automatic(&self.path)? != self.choices {
            return Err("Checker preferences changed. Check again.".into());
        }
        let cancel = AtomicBool::new(false);
        let budget = Budget::new(&cancel, OPERATION_TIMEOUT);
        for (i, files) in &self.checked {
            let choice = &self.choices[*i];
            choice.check(&self.path)?;
            if load(choice, &budget)?.files() != files.as_slice() {
                return Err("Checker files changed. Check again.".into());
            }
        }
        commit()
    }
}

fn load(choice: &AutomaticChoice, budget: &Budget<'_>) -> Result<LoadedPackage> {
    let package = match &choice.trust {
        Some(t) => LoadedPackage::read_vss(Path::new(&t.root), &t.entry, &t.fingerprint, budget),
        None => LoadedPackage::read(Path::new(&choice.path), budget),
    }
    .map_err(|e| e.to_string())?;
    if package.fingerprint() != choice.fingerprint
        || package
            .package()
            .manifest
            .requires
            .iter()
            .any(|s| s == "vss-general")
    {
        return Err("Checker changed or is a general plugin. Review the package again.".into());
    }
    Ok(package)
}

struct Run<'a> {
    path: &'a Path,
    source: &'a Source,
    profile: &'a Profile,
    key: Key,
    scenes: &'a Scenes,
    cancel: &'a AtomicBool,
    budget: Budget<'a>,
    helper: fn(engine::Execution, &AtomicBool, Duration) -> ExecutionResult,
}
impl Run<'_> {
    fn invoke(
        &self,
        document: &Document,
        choice: &AutomaticChoice,
        mode: view::Mode,
    ) -> Result<(engine::Proposal, Vec<FileIdentity>)> {
        let budget = &self.budget;
        let check = || budget.check().map_err(|e| e.to_string());
        let package = load(choice, budget)?;
        let mut input = choice.input()?;
        input.mode = mode;
        let request = request_for(document, self.profile, self.key, &input, self.scenes)?;
        let capture = engine::Capture::new(
            document.clone(),
            self.source.clone(),
            package.package().clone(),
            request,
            check,
        )?;
        let execution = capture.execution(check)?.report_missing_inputs();
        let guard = reserve_helper(self.cancel, budget.remaining().map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        choice.check(self.path)?;
        let limit = budget
            .remaining()
            .map_err(|e| e.to_string())?
            .min(Duration::from_secs(1));
        let value = (self.helper)(execution, self.cancel, limit).map_err(|e| e.to_string())?;
        drop(guard);
        if let Some(missing) = capture.missing_input(&value) {
            return Err(match missing {
                engine::MissingInput::Cursor => "This checker needs the playhead. Use Run checker.",
                engine::MissingInput::RsTarget => {
                    "Set the reading speed target in Subtitle Plugins."
                }
                engine::MissingInput::Scenes => "Scan the video for scene changes.",
            }
            .into());
        }
        let proposal = capture.validate(value, check)?;
        package.verify(budget).map_err(|e| e.to_string())?;
        choice.check(self.path)?;
        Ok((proposal, package.files().to_vec()))
    }

    fn preview(
        &self,
        document: &Document,
        choice: &AutomaticChoice,
        group: &mut PluginGroup,
    ) -> Result<()> {
        let (proposal, _) = self.invoke(document, choice, view::Mode::Fix)?;
        if proposal.rows().is_empty() {
            return Ok(());
        }
        // The separate Fix invocation can have stateful behavior. Never
        // silently credit a different finding set to a reviewed proposal.
        if !proposal
            .findings()
            .iter()
            .map(|f| (&f.cue_id, &f.message))
            .eq(group.findings.iter().map(|f| (&f.cue_id, &f.message)))
        {
            return Err("Checker and fix results differ. Use Preview plugin fixes.".into());
        }
        let mut changes = Vec::new();
        for row in proposal.rows() {
            if let Some(warning) = row.warning {
                return Err(warning.diagnostic());
            }
            let old = &document.cues()[row.cue_index];
            let new = &row.after;
            let mut cue = Cue::new(new.id, new.start, new.end, new.text.clone())?
                .with_assignment(old.assignment());
            if let Some(metadata) = old.metadata() {
                cue = cue.with_metadata(metadata.clone());
            }
            changes.push(cue);
        }
        group.changes = changes;
        Ok(())
    }

    fn prepare(&self, document: &Document) -> Result<Prepared> {
        let mut prepared = Prepared {
            path: self.path.to_owned(),
            choices: vec![],
            groups: vec![],
            failures: vec![],
            checked: vec![],
        };
        prepared.choices = match read_automatic(self.path) {
            Ok(list) => list,
            Err(message) => return Ok(Prepared::unavailable(message)),
        };
        // Bound aggregate retained text and rows, in addition to each helper's
        // own transport limits. Never truncate a group or accept part of one.
        let mut remaining_bytes: usize = 16 * 1024 * 1024;
        let mut remaining_rows: usize = 50000;
        for (i, choice) in prepared.choices.iter().enumerate() {
            if self.cancel.load(Ordering::Relaxed) {
                return Err("Cancelled".into());
            }
            let source = format!("{}. {}", i + 1, choice.name);
            let failure = |message| Failure {
                source: source.clone(),
                message,
            };
            let (checked, files) = match self.invoke(document, choice, view::Mode::Check) {
                Ok(proposal) => proposal,
                Err(message) => {
                    prepared.failures.push(failure(message));
                    continue;
                }
            };
            let can_fix = checked.can_fix() && choice.suggest;
            let count = checked.findings().len();
            let size = checked
                .findings()
                .iter()
                .map(|f| f.message.len() + source.len())
                .sum::<usize>();
            if count > remaining_rows || size > remaining_bytes {
                prepared.failures.push(failure(
                    "Combined checker results are too large. Enable fewer checkers.".into(),
                ));
                continue;
            }
            let findings = checked
                .findings()
                .iter()
                .map(|f| PluginFinding {
                    cue_id: f.cue_id.clone(),
                    message: f.message.clone(),
                    source: source.clone(),
                    severity: Severity::Advisory,
                })
                .collect::<Vec<_>>();
            drop(checked);
            let mut group = PluginGroup {
                source: source.clone(),
                findings,
                changes: vec![],
                include: choice.include,
                conflict: false,
            };
            if can_fix
                && !group.findings.is_empty()
                && let Err(message) = self.preview(document, choice, &mut group)
            {
                prepared.failures.push(failure(message));
            }
            let size = size + group.changes.iter().map(|c| c.text().len()).sum::<usize>();
            let count = group.findings.len().max(group.changes.len());
            if size > remaining_bytes || count > remaining_rows {
                prepared.failures.push(failure(
                    "Combined checker results are too large. Enable fewer checkers.".into(),
                ));
                continue;
            }
            remaining_rows -= count;
            remaining_bytes -= size;
            prepared.checked.push((i, files));
            prepared.groups.push(group);
        }
        self.verify_candidate(document, &mut prepared)?;
        if self.cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }
        Ok(prepared)
    }

    // Detect oscillation even if the opposite rule had *no* findings in
    // the original document. Run one read-only pass per participating rule
    // against a virtual result, never a second correction pass.
    fn verify_candidate(&self, document: &Document, prepared: &mut Prepared) -> Result<()> {
        let mut replacements = HashMap::new();
        for group in &prepared.groups {
            for cue in &group.changes {
                replacements
                    .entry(cue.id())
                    .and_modify(|item: &mut Option<Cue>| {
                        if item.as_ref() != Some(cue) {
                            *item = None;
                        }
                    })
                    .or_insert_with(|| Some(cue.clone()));
            }
        }
        if replacements.is_empty() {
            return Ok(());
        }
        let candidate = Document::new(
            document
                .cues()
                .iter()
                .map(|cue| {
                    replacements
                        .get(&cue.id())
                        .and_then(Option::as_ref)
                        .unwrap_or(cue)
                        .clone()
                })
                .collect(),
        )?;
        let mut conflicts = HashSet::new();
        for ((index, _), group) in prepared.checked.iter().zip(&mut prepared.groups) {
            if self.cancel.load(Ordering::Relaxed) {
                return Err("Cancelled".into());
            }
            let choice = &prepared.choices[*index];
            if !choice.suggest {
                continue;
            }
            let result = match self.invoke(&candidate, choice, view::Mode::Check) {
                Ok((p, _)) => p,
                Err(message) => {
                    prepared.failures.push(Failure {
                        source: group.source.clone(),
                        message,
                    });
                    group.conflict = true;
                    continue;
                }
            };
            let before: HashSet<_> = group.findings.iter().map(|f| &f.cue_id).collect();
            for finding in result.findings() {
                if !before.contains(&finding.cue_id) {
                    conflicts.insert(finding.cue_id.clone());
                } else if !group.changes.is_empty() {
                    group.conflict = true;
                }
            }
        }
        for group in &mut prepared.groups {
            group.conflict |= group
                .changes
                .iter()
                .any(|cue| conflicts.contains(&cue.id().0.to_string()));
        }
        Ok(())
    }
}

pub(crate) fn run(
    path: Result<PathBuf>,
    document: &Document,
    source: &Source,
    profile: &Profile,
    key: Key,
    scenes: &Scenes,
    cancel: &AtomicBool,
) -> Result<Prepared> {
    let path = match path {
        Ok(path) => path,
        Err(message) => return Ok(Prepared::unavailable(message)),
    };
    Run {
        path: &path,
        source,
        profile,
        key,
        scenes,
        cancel,
        budget: Budget::new(cancel, OPERATION_TIMEOUT),
        helper: execute_admitted,
    }
    .prepare(document)
}

#[cfg(test)]
mod tests;
