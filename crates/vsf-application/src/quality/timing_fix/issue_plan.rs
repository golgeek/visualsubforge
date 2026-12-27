//! Mixed proposals share the timing planner's immutable evidence. Selection
//! carries identities only. Neither times nor replacement text cross back in.
use super::*;
use crate::quality::{Finding, Severity};
use subtitle_core::{Cue, CueUpdate};

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct PluginFinding {
    /// Stable across checker reordering. Display labels can be reused.
    pub source_key: String,
    pub source: String,
    pub message: String,
    pub cue_id: String,
    pub severity: Severity,
}
pub struct PluginGroup {
    pub source: String,
    pub findings: Vec<PluginFinding>,
    pub changes: Vec<Cue>,
    pub include: bool,
    pub conflict: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Eligible,
    Conflict,
    OutsideScope,
    Decision,
    Unsafe,
    Provisional,
}
impl Reason {
    fn selectable(self) -> bool {
        matches!(self, Self::Eligible | Self::Decision | Self::Provisional)
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Timing,
    Text,
    Plugin,
}
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Value {
    pub text: String,
    #[cfg_attr(feature="specta",specta(type=f64))]
    pub start_ms: u64,
    #[cfg_attr(feature="specta",specta(type=f64))]
    pub end_ms: u64,
}
impl From<&Cue> for Value {
    fn from(c: &Cue) -> Self {
        Self {
            text: c.text().into(),
            start_ms: c.start().get(),
            end_ms: c.end().get(),
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct IssueChange {
    pub cue_id: String,
    pub before: Value,
    pub after: Value,
    #[serde(skip)]
    index: usize,
}
impl IssueChange {
    fn new(index: usize, cue: &Cue, after: Value) -> Self {
        Self {
            index,
            cue_id: cue.id().0.to_string(),
            before: cue.into(),
            after,
        }
    }
    fn fields(&self) -> [bool; 3] {
        [
            self.before.text != self.after.text,
            self.before.start_ms != self.after.start_ms,
            self.before.end_ms != self.after.end_ms,
        ]
    }
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct IssueProposal {
    pub id: String,
    pub kind: Kind,
    pub finding_ids: Vec<String>,
    pub depends_on: Vec<String>,
    pub conflicts_with: Vec<String>,
    pub reason: Reason,
    pub changes: Vec<IssueChange>,
    pub unit: Option<Unit>,
}
pub struct IssuePlan {
    timing: Proposal,
    pub proposals: Vec<IssueProposal>,
    pub plugins: Vec<PluginFinding>,
}
fn native(i: usize) -> String {
    format!("n{i}")
}
fn timing(i: &u32) -> String {
    format!("t{i}")
}
fn invalid(message: &str) -> Error {
    Error::Invalid(message.into())
}

pub fn prepare(
    document: Document,
    context: Evaluation<'_>,
    scenes: &Scenes,
    request: Request,
    groups: &[PluginGroup],
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<IssuePlan> {
    let plan = propose(document, context, scenes, request, &mut checkpoint)?;
    let cues = plan.document.cues();
    let positions: HashMap<_, _> = cues.iter().enumerate().map(|(i, c)| (c.id(), i)).collect();
    let mut by_cue = vec![vec![]; cues.len()];
    let mut claims = HashMap::new();
    for (i, f) in plan.before.findings.iter().enumerate() {
        by_cue[f.cue_index as usize].push((i, f));
        claims.insert(
            (f.cue_index as usize, f.rule, f.related_cue_id.as_deref()),
            i,
        );
    }
    let mut proposals = Vec::new();
    for u in &plan.units {
        checkpoint()?;
        let changes = u
            .endpoints
            .iter()
            .map(|e| {
                let index = e.index as usize;
                let c = &cues[index];
                let mut after = Value::from(c);
                if e.before.start_ms != e.after.start_ms {
                    after.start_ms = e.after.start_ms;
                }
                if e.before.end_ms != e.after.end_ms {
                    after.end_ms = e.after.end_ms;
                }
                IssueChange::new(index, c, after)
            })
            .collect();
        let mut finding_ids: Vec<_> = u
            .claims
            .iter()
            .filter_map(|c| {
                claims
                    .get(&(
                        c.index,
                        c.rule,
                        c.related.map(|j| plan.before.metrics[j].cue_id.as_str()),
                    ))
                    .copied()
                    .map(native)
            })
            .collect();
        if finding_ids.is_empty() {
            finding_ids.extend(
                by_cue[u.index as usize]
                    .iter()
                    .filter(|(_, f)| family(f.rule, plan.request.families))
                    .map(|(i, _)| native(*i)),
            );
        }
        proposals.push(IssueProposal {
            id: timing(&u.index),
            kind: Kind::Timing,
            finding_ids,
            depends_on: u.depends_on.iter().map(timing).collect(),
            conflicts_with: u.conflicts_with.iter().map(timing).collect(),
            reason: if plan.before.scene_coverage.provisional() {
                Reason::Provisional
            } else if u.partial || u.trade_off {
                Reason::Decision
            } else {
                Reason::Eligible
            },
            changes,
            unit: Some(u.clone()),
        });
    }
    for (i, fs) in by_cue.iter().enumerate() {
        let cue = &cues[i];
        if fs.is_empty() || !plan.in_scope(cue.id()) {
            continue;
        }
        checkpoint()?;
        if let Some((text, ids)) = crate::text::issue_text(cue, context, fs, &mut checkpoint)? {
            proposals.push(IssueProposal {
                id: format!("x{}", cue.id().0),
                kind: Kind::Text,
                finding_ids: ids.into_iter().map(native).collect(),
                depends_on: vec![],
                conflicts_with: vec![],
                reason: Reason::Eligible,
                changes: vec![IssueChange::new(i, cue, Value { text, ..cue.into() })],
                unit: None,
            });
        }
    }
    let mut plugins = Vec::new();
    let geometry = if groups.iter().any(|g| !g.changes.is_empty()) {
        Some(overlap_groups(
            &plan.document,
            &super::super::timing_order(&plan.document),
            &mut checkpoint,
        )?)
    } else {
        None
    };
    for (g, group) in groups.iter().enumerate() {
        checkpoint()?;
        let mut finding_ids = Vec::new();
        let mut outside = false;
        for f in &group.findings {
            let cue = f
                .cue_id
                .parse()
                .map(CueId)
                .map_err(|_| invalid("Invalid checker cue"))?;
            if !positions.contains_key(&cue) {
                return Err(invalid("Unknown checker cue"));
            }
            outside |= !plan.in_scope(cue);
            finding_ids.push(format!("p{}", plugins.len()));
            plugins.push(f.clone());
        }
        if group.changes.is_empty() || finding_ids.is_empty() {
            continue;
        }
        let mut changes = vec![];
        let mut reason = if group.conflict {
            Reason::Conflict
        } else if group.include {
            Reason::Eligible
        } else {
            Reason::Decision
        };
        for c in &group.changes {
            let &i = positions
                .get(&c.id())
                .ok_or_else(|| invalid("Unknown plugin cue"))?;
            let old = &cues[i];
            let timed = c.start() != old.start() || c.end() != old.end();
            if outside || !plan.in_scope(c.id()) {
                reason = Reason::OutsideScope;
            } else if timed
                && (old.timing_locked()
                    || geometry
                        .as_ref()
                        .is_some_and(|(groups, ambiguous)| ambiguous[groups[i]])
                    || crate::subtitle_markup::retiming_is_ambiguous(old, context.format)
                    || crate::subtitle_markup::retiming_is_ambiguous(c, context.format)
                    || (matches!(
                        context.format,
                        subtitle_formats::Format::Ass | subtitle_formats::Format::Ssa
                    ) && (!c.start().get().is_multiple_of(10)
                        || !c.end().get().is_multiple_of(10))))
            {
                reason = Reason::Unsafe;
            } else if timed
                && plan.before.scene_coverage.provisional()
                && reason == Reason::Eligible
            {
                reason = Reason::Provisional;
            }
            if Value::from(old) != Value::from(c) {
                changes.push(IssueChange::new(i, old, c.into()));
            }
        }
        changes.sort_by_key(|c| c.index);
        if changes.windows(2).any(|w| w[0].index == w[1].index) {
            return Err(invalid("Duplicate plugin cue"));
        }
        if !changes.is_empty() {
            proposals.push(IssueProposal {
                id: format!("g{g}"),
                kind: Kind::Plugin,
                finding_ids,
                depends_on: vec![],
                conflicts_with: vec![],
                reason,
                changes,
                unit: None,
            });
        }
    }
    let mut result = IssuePlan {
        timing: plan,
        proposals,
        plugins,
    };
    result.resolve();
    result.validate_defaults(&mut checkpoint)?;
    Ok(result)
}

impl IssuePlan {
    pub fn findings(&self) -> &[Finding] {
        &self.timing.before.findings
    }
    pub fn manual(&self) -> &[Manual] {
        &self.timing.manual
    }
    pub fn original(&self) -> &Document {
        &self.timing.document
    }

    // Index writes by cue and field. Two independent endpoint writers can
    // coexist, but overlapping groups cannot be split or ordered implicitly.
    fn resolve(&mut self) {
        let mut seen = HashMap::<Vec<IssueChange>, usize>::new();
        let mut writes = HashMap::<(usize, usize), Vec<usize>>::new();
        let mut rows: Vec<IssueProposal> = vec![];
        for mut row in self.proposals.drain(..) {
            if row.finding_ids.is_empty() {
                row.reason = Reason::Unsafe;
            }
            if let Some(&i) = seen.get(&row.changes) {
                let first = &mut rows[i];
                first.finding_ids.extend(row.finding_ids);
                if matches!(
                    row.reason,
                    Reason::Conflict | Reason::Unsafe | Reason::OutsideScope
                ) || (row.reason != Reason::Eligible && first.reason == Reason::Eligible)
                {
                    first.reason = row.reason;
                }
                continue;
            }
            let i = rows.len();
            seen.insert(row.changes.clone(), i);
            for change in &row.changes {
                for (field, changed) in change.fields().into_iter().enumerate() {
                    if changed {
                        writes.entry((change.index, field)).or_default().push(i);
                    }
                }
            }
            rows.push(row);
        }
        // A checker can overlap many native edits, or the same one on
        // several fields. Preserve every edge, including timing alternatives
        // supplied by the timing planner. Skip unavailable alternatives.
        let mut pairs = std::collections::BTreeSet::new();
        for indices in writes.values().filter(|v| v.len() > 1) {
            for &i in indices {
                if rows[i].kind != Kind::Plugin || !rows[i].reason.selectable() {
                    continue;
                }
                for &j in indices {
                    if i != j && rows[j].reason.selectable() {
                        pairs.insert((i.min(j), i.max(j)));
                    }
                }
            }
        }
        // An identical native edit may already own a checker's findings.
        // Two opposing checkers must still be withheld in either order.
        let checker: Vec<_> = rows
            .iter()
            .map(|p| p.finding_ids.iter().any(|id| id.starts_with('p')))
            .collect();
        let mut reasons: Vec<_> = rows.iter().map(|p| p.reason).collect();
        for (i, j) in pairs {
            for (writer, other) in [(i, j), (j, i)] {
                let id = rows[other].id.clone();
                rows[writer].conflicts_with.push(id);
                // Consult each checker's original eligibility for every
                // edge. An opted-out checker leaves native defaults intact.
                if checker[writer] && checker[other] {
                    reasons[writer] = Reason::Conflict;
                } else if reasons[writer] == Reason::Eligible
                    && !(rows[other].kind == Kind::Plugin && rows[other].reason == Reason::Decision)
                {
                    reasons[writer] = Reason::Decision;
                }
            }
        }
        for (p, reason) in rows.iter_mut().zip(reasons) {
            p.reason = reason;
        }
        self.proposals = rows;
        self.dependencies();
    }
    fn dependencies(&mut self) {
        let mut dependents: HashMap<String, Vec<usize>> = HashMap::new();
        let mut pending = Vec::new();
        for (i, p) in self.proposals.iter().enumerate() {
            if p.reason != Reason::Eligible {
                pending.push(i);
            }
            for d in &p.depends_on {
                dependents.entry(d.clone()).or_default().push(i);
            }
        }
        while let Some(i) = pending.pop() {
            if let Some(children) = dependents.remove(&self.proposals[i].id) {
                for j in children {
                    if self.proposals[j].reason == Reason::Eligible {
                        self.proposals[j].reason = Reason::Decision;
                        pending.push(j);
                    }
                }
            }
        }
    }
    pub fn eligible(&self) -> Vec<String> {
        self.proposals
            .iter()
            .filter(|p| p.reason == Reason::Eligible)
            .map(|p| p.id.clone())
            .collect()
    }

    pub fn withhold_checkers(
        &mut self,
        sources: &HashSet<String>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<()> {
        let failed: HashSet<_> = self
            .plugins
            .iter()
            .enumerate()
            .filter(|(_, f)| sources.contains(&f.source))
            .map(|(i, _)| format!("p{i}"))
            .collect();
        for p in &mut self.proposals {
            if p.finding_ids.iter().any(|id| failed.contains(id)) {
                p.reason = Reason::Unsafe;
            }
        }
        self.dependencies();
        self.validate_defaults(&mut checkpoint)
    }

    pub fn withhold_conflicts(
        &mut self,
        affected: &HashSet<String>,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<()> {
        let mut found = false;
        for p in &mut self.proposals {
            if p.reason == Reason::Eligible
                && p.changes.iter().any(|c| affected.contains(&c.cue_id))
            {
                p.reason = Reason::Conflict;
                found = true;
            }
        }
        // A checker can report an untouched neighbour without identifying
        // which writer triggered it. Never guess at a safe subset.
        if !found {
            for p in &mut self.proposals {
                if p.reason == Reason::Eligible {
                    p.reason = Reason::Decision;
                }
            }
        }
        self.dependencies();
        self.validate_defaults(&mut checkpoint)
    }

    fn validate_defaults(&mut self, checkpoint: &mut impl FnMut() -> Result<()>) -> Result<()> {
        // Removing a writer can expose a second dependency. Bound the number
        // of full passes even if a file contains a long chain of dependencies.
        for pass in 0..3 {
            let ids = self.eligible();
            if ids.is_empty() {
                return Ok(());
            }
            let (_, mut bad) = self.evaluate(&ids, checkpoint)?;
            if bad.is_empty() {
                return Ok(());
            }
            let written: HashSet<_> = self
                .proposals
                .iter()
                .filter(|p| p.reason == Reason::Eligible)
                .flat_map(|p| p.changes.iter().map(|c| c.index))
                .collect();
            let order = super::super::timing_order(self.original());
            for group in super::super::timing_groups(self.original(), &order) {
                for pair in group.windows(2) {
                    if bad.contains(&pair[1]) && !written.contains(&pair[1]) {
                        bad.insert(pair[0]);
                    }
                }
            }
            for p in &mut self.proposals {
                if p.reason == Reason::Eligible && p.changes.iter().any(|c| bad.contains(&c.index))
                {
                    p.reason = Reason::Unsafe;
                } else if pass == 2 && p.reason == Reason::Eligible {
                    p.reason = Reason::Decision;
                }
            }
            self.dependencies();
        }
        Ok(())
    }
    /// Rebuild exactly the selected fields on the original immutable cues.
    /// Validate timing claims *after* composing text, including untouched
    /// readers whose reading start depends on an earlier endpoint.
    fn evaluate(
        &self,
        ids: &[String],
        checkpoint: &mut impl FnMut() -> Result<()>,
    ) -> Result<(SelectionResult, HashSet<usize>)> {
        let wanted: HashSet<_> = ids.iter().collect();
        let selected: Vec<_> = self
            .proposals
            .iter()
            .filter(|p| wanted.contains(&p.id))
            .collect();
        if selected.len() != ids.len() || wanted.len() != ids.len() {
            return Err(invalid("Unknown or repeated proposal"));
        }
        let plan = &self.timing;
        let mut values: Vec<_> = plan.document.cues().iter().map(Value::from).collect();
        let mut units = HashSet::new();
        let mut resolved_plugins = HashSet::new();
        for p in selected {
            checkpoint()?;
            if !p.reason.selectable()
                || p.depends_on.iter().any(|d| !wanted.contains(d))
                || p.conflicts_with.iter().any(|d| wanted.contains(d))
            {
                return Err(invalid("Selection has conflicts or missing prerequisites"));
            }
            if let Some(unit) = &p.unit {
                units.insert(unit.index);
            }
            resolved_plugins.extend(p.finding_ids.iter().filter(|s| s.starts_with('p')));
            for c in &p.changes {
                if !plan.in_scope(plan.document.cues()[c.index].id()) {
                    return Err(invalid("Proposal writes outside the selected cues"));
                }
                let dest = &mut values[c.index];
                let [text, start, end] = c.fields();
                if text {
                    dest.text.clone_from(&c.after.text);
                }
                if start {
                    dest.start_ms = c.after.start_ms;
                }
                if end {
                    dest.end_ms = c.after.end_ms;
                }
            }
        }
        let mut cues = Vec::with_capacity(values.len());
        let mut updates = Vec::with_capacity(values.len());
        let mut crossed = HashSet::new();
        for (index, (old, mut v)) in plan.document.cues().iter().zip(values).enumerate() {
            if v.start_ms >= v.end_ms
                && (v.start_ms != old.start().get() || v.end_ms != old.end().get())
            {
                crossed.insert(index);
                v = Value::from(old);
            }
            checkpoint()?;
            let start = Milliseconds::new(v.start_ms).map_err(|e| Error::Invalid(e.to_string()))?;
            let end = Milliseconds::new(v.end_ms).map_err(|e| Error::Invalid(e.to_string()))?;
            let mut cue = Cue::new(old.id(), start, end, v.text.clone())
                .map_err(|e| Error::Invalid(e.to_string()))?
                .with_assignment(old.assignment());
            if let Some(m) = old.metadata() {
                cue = cue.with_metadata(m.clone());
            }
            cues.push(cue);
            updates.push(CueUpdate {
                id: old.id(),
                start,
                end,
                text: v.text,
            });
        }
        let candidate = Document::new(cues).map_err(|e| Error::Invalid(e.to_string()))?;
        let context = Evaluation {
            profile: &plan.before.profile,
            format: plan.format,
            lexicon: plan.lexicon.as_ref(),
        };
        let after = evaluate_with_scenes(&candidate, context, &plan.scenes, |_, _| checkpoint())?;
        let mut bad = unsafe_indices(&plan.before, &after, &plan.units, &units);
        bad.extend(crossed);
        bad.extend(selection_geometry(
            &plan.document,
            &candidate,
            context,
            plan.request.options,
            &plan.windows,
            checkpoint,
        )?);
        bad.extend(unkept_claims(&after, &plan.units, &units));
        let mut old = HashMap::new();
        for f in &plan.before.findings {
            let entry = old
                .entry((f.cue_index, f.rule))
                .or_insert((0usize, f.measured));
            entry.0 += 1;
        }
        for f in &after.findings {
            if is_timing_finding(f.rule) {
                continue;
            }
            let (count, limit) = old.entry((f.cue_index, f.rule)).or_default();
            if *count == 0
                || (matches!(f.rule, Rule::LineLength | Rule::LineCount) && f.measured > *limit)
            {
                bad.insert(f.cue_index as usize);
            }
            *count = count.saturating_sub(1);
        }
        let before_count = self.findings().len() + self.plugins.len();
        let after_count = after.findings.len() + self.plugins.len() - resolved_plugins.len();
        Ok((
            SelectionResult {
                candidate,
                native_after: after.findings.len() as u32,
                claimed_sources: self
                    .plugins
                    .iter()
                    .enumerate()
                    .filter(|(i, _)| resolved_plugins.contains(&format!("p{i}")))
                    .map(|(_, f)| f.source.clone())
                    .collect(),
                edit: Edit::UpdateBatch { cues: updates },
                before: before_count as u32,
                after: after_count as u32,
            },
            bad,
        ))
    }
    pub fn select(
        &self,
        ids: &[String],
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<SelectionResult> {
        let (result, bad) = self.evaluate(ids, &mut checkpoint)?;
        if !bad.is_empty() {
            return Err(invalid(
                "These changes would introduce or worsen a finding. Review the selection.",
            ));
        }
        Ok(result)
    }
}
pub struct SelectionResult {
    pub candidate: Document,
    pub native_after: u32,
    pub claimed_sources: HashSet<String>,
    pub edit: Edit,
    pub before: u32,
    pub after: u32,
}

#[cfg(test)]
mod tests;
