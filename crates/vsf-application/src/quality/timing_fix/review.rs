//! Rust-owned projection shared by the desktop and headless review.
use super::*;
mod selection_effects;

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Row {
    pub cue_id: String,
    pub cue_index: u32,
    pub cue_label: String,
    pub selected: bool,
    pub unit: Unit,
    pub delta: String,
    pub needs: Option<String>,
    pub replaces: Option<String>,
    pub off_reason: Option<String>,
    pub start_moved: bool,
    pub timecodes: Vec<String>,
    pub ghosts: Vec<Ghost>,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Ghost {
    pub cue_id: String,
    pub before: Endpoints,
    pub after: Endpoints,
}
#[derive(Clone, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ManualRow {
    pub cue_id: String,
    pub cue_number: u32,
    pub detail: Manual,
}
#[derive(Clone, Copy, Default, Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct Counts {
    pub gaps: u32,
    pub speed: u32,
    pub shots: u32,
    pub total: u32,
}
impl Counts {
    fn new(report: &Report, scope: &HashSet<CueId>) -> Self {
        let mut counts = Self::default();
        for f in &report.findings {
            let in_scope = |id: &str| id.parse().ok().is_some_and(|i| scope.contains(&CueId(i)));
            if !in_scope(&f.cue_id) && !f.related_cue_id.as_deref().is_some_and(in_scope) {
                continue;
            }
            match f.rule {
                Rule::Gap | Rule::Overlap => counts.gaps += 1,
                Rule::SceneStart | Rule::SceneEnd => counts.shots += 1,
                r if family(r, Families::default()) => counts.speed += 1,
                _ => continue,
            }
            counts.total += 1;
        }
        counts
    }
}
pub struct Review {
    pub withheld_all: bool,
    pub changes: Vec<Row>,
    pub manual: Vec<ManualRow>,
    pub before: Counts,
    pub after: Counts,
    pub selected: u32,
    pub trades: u32,
    pub without_trades_toggles: Vec<u32>,
    pub plan: timing_selection::Plan,
}
fn cue_list(indices: &[u32]) -> Option<String> {
    let noun = match indices.len() {
        0 => return None,
        1 => "cue",
        _ => "cues",
    };
    let numbers = indices
        .iter()
        .map(|id| (id + 1).to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!("{noun} {numbers}"))
}

impl Proposal {
    pub fn review(
        &self,
        toggled: &[u32],
        omit_trades: bool,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Review> {
        let (state, plan) = self.review_selection(toggled, omit_trades, &mut checkpoint)?;
        self.project_review(state, plan, checkpoint)
    }

    /// Revalidate exactly the reviewed units. A promotion may change the defaults.
    pub fn same_selected_outcome(
        &self,
        reviewed: &Review,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<bool> {
        let selected = reviewed
            .changes
            .iter()
            .filter(|row| row.selected)
            .map(|row| row.cue_index)
            .collect::<Vec<_>>();
        let current_indices: HashSet<_> = self.units.iter().map(|unit| unit.index).collect();
        if selected.iter().any(|id| !current_indices.contains(id)) {
            return Ok(false);
        }
        let plan = self.select(&selected, &mut checkpoint)?;
        if plan.error.is_some() || plan.candidate != reviewed.plan.candidate {
            return Ok(false);
        }
        let current = self.project_review(
            dependencies::CheckboxState {
                selected,
                disabled_by: HashMap::new(),
            },
            plan,
            checkpoint,
        )?;
        Ok(current
            .changes
            .iter()
            .filter(|row| row.selected)
            .map(|row| &row.unit)
            .eq(reviewed
                .changes
                .iter()
                .filter(|row| row.selected)
                .map(|row| &row.unit)))
    }

    fn project_review(
        &self,
        state: dependencies::CheckboxState,
        plan: timing_selection::Plan,
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Review> {
        let chosen: HashSet<_> = state.selected.iter().copied().collect();
        let mut changes = Vec::new();
        let mut trades = 0;
        let report = plan.after(self.after());
        let edited = self
            .units
            .iter()
            .any(|unit| chosen.contains(&unit.index) == unit.partial);
        let projection = edited
            .then(|| selection_effects::SelectionEffects::new(self, &chosen, &plan.candidate));
        for source in &self.units {
            let projected = projection.as_ref().map(|p| p.project(source, report));
            let u = projected.as_ref().unwrap_or(source);
            checkpoint()?;
            let checked = chosen.contains(&u.index);
            trades += u32::from(checked && u.trade_off);
            let mut deltas = Vec::new();
            for c in &u.endpoints {
                for (label, old, new) in [
                    ("start", c.before.start_ms, c.after.start_ms),
                    ("end", c.before.end_ms, c.after.end_ms),
                ] {
                    if old != new {
                        let prefix = if c.index != u.index {
                            format!("cue {} ", c.index + 1)
                        } else {
                            String::new()
                        };
                        deltas.push(format!(
                            "{prefix}{label} {}{} ms",
                            if new < old { "−" } else { "+" },
                            new.abs_diff(old)
                        ));
                    }
                }
            }
            let i = u.index as usize;
            changes.push(Row {
                cue_id: self.before.metrics[i].cue_id.clone(),
                cue_index: u.index,
                cue_label: u.label(),
                selected: checked,
                unit: u.clone(),
                delta: deltas.join(", "),
                needs: cue_list(&u.depends_on).map(|label| format!("needs {label}")),
                replaces: cue_list(&u.conflicts_with)
                    .filter(|_| u.partial)
                    .map(|label| {
                        let noun = if u.conflicts_with.len() == 1 {
                            "change"
                        } else {
                            "changes"
                        };
                        format!("replaces the {noun} to {label}")
                    }),
                off_reason: state
                    .disabled_by
                    .get(&u.index)
                    .map(|id| format!("off: cue {} partial ticked", id + 1)),
                start_moved: u
                    .endpoints
                    .iter()
                    .any(|point| point.before.start_ms != point.after.start_ms),
                timecodes: u
                    .endpoints
                    .iter()
                    .map(|point| {
                        format!(
                            "Start {} → {} · End {} → {}",
                            manual::timecode(point.before.start_ms),
                            manual::timecode(point.after.start_ms),
                            manual::timecode(point.before.end_ms),
                            manual::timecode(point.after.end_ms)
                        )
                    })
                    .chain(u.cut_timecodes.iter().map(|time| format!("Cut {time}")))
                    .collect(),
                ghosts: Vec::new(),
            });
        }
        for row in &mut changes {
            if row.selected {
                row.ghosts = row
                    .unit
                    .endpoints
                    .iter()
                    .map(|e| {
                        let cue = &plan.candidate.cues()[e.index as usize];
                        let original = &self.document.cues()[e.index as usize];
                        Ghost {
                            cue_id: cue.id().0.to_string(),
                            before: Endpoints {
                                start_ms: original.start().get(),
                                end_ms: original.end().get(),
                            },
                            after: Endpoints {
                                start_ms: cue.start().get(),
                                end_ms: cue.end().get(),
                            },
                        }
                    })
                    .collect();
            }
        }
        let positions = self
            .document
            .cues()
            .iter()
            .enumerate()
            .map(|(i, c)| (c.id(), i))
            .collect();
        let pending = unresolved_by_cue(
            report,
            &self.document,
            &self.scope,
            &positions,
            self.request.families,
        );
        let originals: HashMap<_, _> = self.manual.iter().map(|m| (m.index as usize, m)).collect();
        let mut manual = Vec::new();
        for (i, rules) in pending
            .into_iter()
            .enumerate()
            .filter(|(_, r)| !r.is_empty())
        {
            checkpoint()?;
            let m = &report.metrics[i];
            let mut detail = originals
                .get(&i)
                .map(|r| (*r).clone())
                .unwrap_or_else(|| Manual::unticked(i));
            detail.rules = rules;
            if needs_text_budget(&detail.rules) {
                if !detail.budget.as_ref().is_some_and(|b| b.at_partial)
                    || chosen.contains(&(i as u32))
                {
                    detail.budget = Some(budget(
                        m,
                        Endpoints {
                            start_ms: m.start_ms as u64,
                            end_ms: m.end_ms as u64,
                        },
                        m.effective_duration_ms as u64,
                        false,
                        &self.before.profile,
                    ));
                }
            } else {
                detail.budget = None;
            }
            detail.budget_text = detail.budget.as_ref().map(Budget::description);
            manual.push(ManualRow {
                cue_id: m.cue_id.clone(),
                cue_number: i as u32 + 1,
                detail,
            });
        }
        let without_trades_toggles = if trades > 0 {
            self.trade_toggles(&chosen)
        } else {
            Vec::new()
        };
        Ok(Review {
            withheld_all: self.withheld_all,
            changes,
            manual,
            before: Counts::new(&self.before, &self.scope),
            after: Counts::new(report, &self.scope),
            selected: state.selected.len() as u32,
            trades,
            without_trades_toggles,
            plan,
        })
    }
}
