//! Runs only inside the Issues & Fixes worker. Each trusted rule sees the same
//! accepted snapshot, with no implicit selection, cursor, gesture or action.
//! A checker's complete edit set stays inseparable through shared planning.
use super::*;
use crate::plugin_choices::{AutomaticChoice, read_automatic};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use subtitle_core::{Cue, Document};
use vsf_application::plugin_files::FileIdentity;
use vsf_application::quality::{
    Profile, Severity,
    issue_plan::{IssuePlan, PluginFinding, PluginGroup, SelectionResult},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Advice {
    Check,
    Cursor,
    ReadingSpeed,
    Scenes,
    Timeout,
    Preview,
    Limit,
}

struct Problem {
    advice: Advice,
    detail: String,
}
impl From<String> for Problem {
    fn from(detail: String) -> Self {
        Self {
            advice: Advice::Check,
            detail,
        }
    }
}
impl From<vsf_plugin_host::Failure> for Problem {
    fn from(error: vsf_plugin_host::Failure) -> Self {
        let advice = if matches!(error, vsf_plugin_host::Failure::Timeout) {
            Advice::Timeout
        } else {
            Advice::Check
        };
        Self {
            advice,
            detail: error.to_string(),
        }
    }
}
impl Problem {
    fn report(self, source: &str) -> Failure {
        Failure {
            source: source.to_owned(),
            message: self.detail,
            advice: self.advice,
        }
    }
}

#[derive(Clone, Serialize, specta::Type)]
pub(crate) struct Failure {
    pub advice: Advice,
    pub source: String,
    pub message: String,
}

struct Inputs {
    source: Source,
    profile: Profile,
    key: Key,
    scenes: Scenes,
    helper: fn(engine::Execution, &AtomicBool, Duration) -> ExecutionResult,
}

pub(crate) struct Prepared {
    inputs: Option<Inputs>,
    incomplete: HashSet<usize>,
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
            inputs: None,
            incomplete: HashSet::new(),
            groups: vec![],
            failures: vec![Failure {
                source: "Plugins".into(),
                advice: Advice::Check,
                message,
            }],
            path: PathBuf::new(),
            choices: vec![],
            checked: vec![],
        }
    }
    pub(crate) fn with_current<T>(&self, commit: impl FnOnce() -> Result<T>) -> Result<T> {
        if self.checked.is_empty() {
            // A second window may have opted into its first checker since
            // this native-only plan was prepared. A missing/unreadable
            // preferences location is already surfaced as an incomplete run.
            if !self.path.as_os_str().is_empty() && read_automatic(&self.path)? != self.choices {
                return Err("Checker preferences changed. Check again.".into());
            }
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
    ) -> std::result::Result<(engine::Proposal, Vec<FileIdentity>), Problem> {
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
        let guard = reserve_helper(self.cancel, budget.remaining().map_err(|e| e.to_string())?)?;
        choice.check(self.path)?;
        let limit = budget
            .remaining()
            .map_err(|e| e.to_string())?
            .min(Duration::from_secs(1));
        let value = (self.helper)(execution, self.cancel, limit)?;
        drop(guard);
        if let Some(missing) = capture.missing_input(&value) {
            let advice = match missing {
                engine::MissingInput::Cursor => Advice::Cursor,
                engine::MissingInput::RsTarget => Advice::ReadingSpeed,
                engine::MissingInput::Scenes => Advice::Scenes,
            };
            return Err(Problem {
                advice,
                detail: String::new(),
            });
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
    ) -> std::result::Result<(), Problem> {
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
            return Err(Problem {
                advice: Advice::Preview,
                detail: String::new(),
            });
        }
        let mut changes = Vec::new();
        for row in proposal.rows() {
            if let Some(warning) = row.warning {
                return Err(Problem {
                    advice: Advice::Preview,
                    detail: warning.diagnostic(),
                });
            }
            let old = &document.cues()[row.cue_index];
            let new = &row.after;
            let mut cue = Cue::new(new.id, new.start, new.end, new.text.clone())
                .map_err(|e| e.to_string())?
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
            inputs: None,
            incomplete: HashSet::new(),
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
            let limit = || Failure {
                source: source.clone(),
                message: String::new(),
                advice: Advice::Limit,
            };
            let (checked, files) = match self.invoke(document, choice, view::Mode::Check) {
                Ok(proposal) => proposal,
                Err(message) => {
                    prepared.failures.push(message.report(&source));
                    continue;
                }
            };
            let can_fix = checked.can_fix() && choice.suggest;
            let count = checked.findings().len();
            // The ordinal and display name can both change or be reused. Bind
            // filters to the approved bytes and installation without exposing
            // paths. This UI key never substitutes for validating the grant.
            let digest = Sha256::new()
                .chain_update(choice.fingerprint.as_bytes())
                .chain_update(choice.path.as_bytes())
                .finalize();
            let source_key = format!("{digest:x}");
            let size = checked
                .findings()
                .iter()
                .map(|f| f.message.len() + source.len() + source_key.len())
                .sum::<usize>();
            if count > remaining_rows || size > remaining_bytes {
                prepared.failures.push(limit());
                continue;
            }
            let findings = checked
                .findings()
                .iter()
                .map(|f| PluginFinding {
                    source_key: source_key.clone(),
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
                prepared.failures.push(message.report(&source));
            }
            let size = size + group.changes.iter().map(|c| c.text().len()).sum::<usize>();
            let count = group.findings.len().max(group.changes.len());
            if size > remaining_bytes || count > remaining_rows {
                prepared.failures.push(limit());
                continue;
            }
            remaining_rows -= count;
            remaining_bytes -= size;
            prepared.checked.push((i, files));
            prepared.groups.push(group);
        }
        if !prepared.checked.is_empty() {
            prepared.inputs = Some(Inputs {
                source: self.source.clone(),
                profile: self.profile.clone(),
                key: self.key,
                scenes: self.scenes.clone(),
                helper: self.helper,
            });
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Err("Cancelled".into());
        }
        Ok(prepared)
    }
}

// Running Check against the exact composed result also catches a rule
// opposed to a native edit, even when that rule had no original findings.
// Never run Fix on a candidate or silently take a second correction pass.
impl Prepared {
    fn verify_candidate(
        &self,
        result: &mut SelectionResult,
        cancel: &AtomicBool,
        mut failures: Option<&mut Vec<(usize, Failure)>>,
    ) -> Result<HashSet<String>> {
        let Some(input) = &self.inputs else {
            return Ok(HashSet::new());
        };
        let run = Run {
            path: &self.path,
            source: &input.source,
            profile: &input.profile,
            key: input.key,
            scenes: &input.scenes,
            cancel,
            budget: Budget::new(cancel, OPERATION_TIMEOUT),
            helper: input.helper,
        };
        let mut conflicts = HashSet::new();
        let mut after = result.native_after;
        for ((index, files), group) in self.checked.iter().zip(&self.groups) {
            let choice = &self.choices[*index];
            if self.incomplete.contains(index) {
                if result.claimed_sources.contains(&group.source) {
                    return Err("Incomplete checker result. Check again.".into());
                }
                after += group.findings.len() as u32;
                continue;
            }
            let (proposal, current) = match run.invoke(&result.candidate, choice, view::Mode::Check)
            {
                Ok(value) => value,
                Err(message) => {
                    if cancel.load(Ordering::Relaxed) {
                        return Err("Cancelled".into());
                    }
                    let Some(failures) = failures.as_deref_mut() else {
                        return Err(if message.detail.is_empty() {
                            "Checker inputs changed. Check again.".into()
                        } else {
                            message.detail
                        });
                    };
                    failures.push((*index, message.report(&group.source)));
                    continue;
                }
            };
            if current != *files {
                return Err("Checker files changed. Check again.".into());
            }
            after += proposal.findings().len() as u32;
            // Report-only rules may include dynamic measurements in the
            // message. They contribute exact counts, never competing edits.
            let claimed = result.claimed_sources.contains(&group.source);
            if !claimed && (!choice.suggest || !proposal.can_fix()) {
                continue;
            }
            let mut remaining = HashMap::new();
            for f in &group.findings {
                *remaining.entry((&f.cue_id, &f.message)).or_insert(0usize) += 1;
            }
            if claimed && !proposal.findings().is_empty() {
                conflicts.extend(group.changes.iter().map(|c| c.id().0.to_string()));
            }
            for f in proposal.findings() {
                let count = remaining.entry((&f.cue_id, &f.message)).or_default();
                if claimed || *count == 0 {
                    conflicts.insert(f.cue_id.clone());
                }
                *count = count.saturating_sub(1);
            }
        }
        result.after = after;
        Ok(conflicts)
    }

    pub(crate) fn validate_defaults(
        &mut self,
        plan: &mut IssuePlan,
        cancel: &AtomicBool,
    ) -> Result<()> {
        if self.checked.is_empty() {
            return Ok(());
        }
        let ids = plan.eligible();
        if ids.is_empty() {
            return Ok(());
        }
        let mut selection = plan
            .select(
                &ids,
                super::super::timing_repairs::planning_checkpoint(cancel),
            )
            .map_err(|e| e.to_string())?;
        let mut failed = Vec::new();
        let conflicts = self.verify_candidate(&mut selection, cancel, Some(&mut failed))?;
        if !failed.is_empty() {
            let sources = failed.iter().map(|(_, f)| f.source.clone()).collect();
            for (index, f) in failed {
                self.incomplete.insert(index);
                self.failures.push(f);
            }
            plan.withhold_checkers(
                &sources,
                super::super::timing_repairs::planning_checkpoint(cancel),
            )
            .map_err(|e| e.to_string())?;
        }
        if !conflicts.is_empty() {
            plan.withhold_conflicts(
                &conflicts,
                super::super::timing_repairs::planning_checkpoint(cancel),
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub(crate) fn validate_selection(
        &self,
        result: &mut SelectionResult,
        cancel: &AtomicBool,
    ) -> Result<()> {
        if !self.verify_candidate(result, cancel, None)?.is_empty() {
            return Err(
                "The selected changes conflict with a checker. Review the selection.".into(),
            );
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
