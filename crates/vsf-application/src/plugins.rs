//! Pure plugin captures and proposal validation. No engine, IO, Tauri or media.
mod package;
mod split;
mod translation;
use crate::{
    subtitle_file,
    subtitle_markup::{
        MAX_CUE_BYTES, Projection, resync_retiming_is_ambiguous, retiming_is_ambiguous,
    },
};
pub use package::{
    Api, CAPABILITIES, LegacySource, MAX_FILES, MAX_PACKAGE_BYTES, Manifest, Package,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use subtitle_core::{Cue, CueId, CueUpdate, Document, Edit, Milliseconds};
use subtitle_formats::{Format, Source};
pub use translation::TranslationEvidence;

pub const MAX_CUES: usize = 100_000;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Key {
    pub generation: u64,
    pub revision: u64,
    pub context: u64,
}
impl Key {
    fn wire(self) -> Value {
        json!({"generation":self.generation.to_string(),"revision":self.revision.to_string(),"context":self.context.to_string()})
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Check,
    Fix,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    pub minimum_blank_ms: u64,
    pub minimum_duration_ms: u64,
    pub maximum_duration_ms: u64,
    pub cps_target: f64,
    pub rs_target_index: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Scenes {
    pub cuts_ms: Vec<u64>,
    pub start_offset_ms: u64,
    pub stop_offset_ms: u64,
    pub filter_offset_ms: u64,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Context {
    pub selection: Vec<CueId>,
    pub text_selection: Option<(u32, u32)>,
    pub cursor: Option<Milliseconds>,
    pub preferences: Preferences,
    /// Only completed, correctly mapped scene metadata may be supplied.
    pub scenes: Option<Scenes>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Request {
    pub key: Key,
    pub mode: Mode,
    pub scope: Vec<CueId>,
    pub context: Context,
    pub settings: BTreeMap<String, Value>,
}
pub struct Execution {
    pub script: String,
    pub input: Value,
}
impl Execution {
    /// Opt in to structured adapter failures. The CLI keeps the original
    /// thrown diagnostics and execution exit status.
    pub fn report_missing_inputs(mut self) -> Self {
        self.input["reportMissingInputs"] = Value::Bool(true);
        self
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MissingInput {
    Cursor,
    Scenes,
    RsTarget,
}
pub struct Capture {
    split: Option<split::Split>,
    target: subtitle_formats::Parsed,
    package: Package,
    fingerprint: String,
    request: Request,
}
#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Finding {
    pub cue_id: String,
    pub message: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct WireEdit {
    cue_id: String,
    start_ms: u64,
    end_ms: u64,
    text: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Reply {
    general: Option<General>,
    version: u32,
    key: Value,
    fingerprint: String,
    name: String,
    can_fix: bool,
    settings: BTreeMap<String, Value>,
    findings: Vec<Finding>,
    edits: Vec<WireEdit>,
    logs: Vec<String>,
}
pub type ColumnRow = (String, Vec<(String, Option<u32>)>);
/// Bounded, plain data from a VSS general invocation.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct General {
    pub actions: BTreeMap<String, String>,
    pub suggestions: BTreeMap<String, String>,
    pub status: String,
    pub columns: Vec<(String, String)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub widths: Vec<u16>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub grid: Vec<ColumnRow>,
    pub cue_index: Option<u32>,
}
impl General {
    fn validate(&self, capture: &Capture) -> Result<(), String> {
        let selected: HashSet<_> = capture.request.context.selection.iter().copied().collect();
        let first = capture
            .target
            .document
            .cues()
            .iter()
            .position(|cue| selected.contains(&cue.id()))
            .map(|i| i as u32 + 1);
        let scope = &capture.request.scope;
        if self.grid.len() > 64
            || (!self.grid.is_empty()
                && (self.grid.len() != scope.len() || capture.request.mode != Mode::Check))
            || self.grid.iter().zip(scope).any(|((id, cells), expected)| {
                *id != expected.0.to_string()
                    || cells.len() != self.columns.len()
                    || cells.iter().any(|(value, color)| {
                        value.len() > 1024 || color.is_some_and(|c| c > 0xffffff)
                    })
            })
            || self.widths.len() > self.columns.len()
            || self.widths.iter().any(|width| *width > 360)
        {
            return Err("Invalid VSS column projection".into());
        }
        if self.cue_index != first
            || self.status.len() > 4096
            || self.columns.len() > 32
            || self
                .columns
                .iter()
                .any(|(title, value)| title.len() > 512 || value.len() > 4096)
            || self.actions.len() > 64
            || self
                .suggestions
                .iter()
                .any(|(id, key)| !self.actions.contains_key(id) || key.len() > 256)
            || self.actions.iter().any(|(id, caption)| {
                id.is_empty()
                    || id.len() > 128
                    || !id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'$'))
                    || caption.trim().is_empty()
                    || caption.len() > 1024
            })
        {
            return Err("Invalid VSS general result".into());
        }
        let action = capture.request.settings.get("Action");
        match (capture.request.mode, action) {
            (Mode::Check, None) => Ok(()),
            (Mode::Fix, Some(Value::String(id))) if self.actions.contains_key(id) => Ok(()),
            _ => Err("Choose a registered VSS action for preview".into()),
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum MarkupWarning {
    TooLarge,
    Changed,
    Placement,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum SplitPart {
    First,
    Second,
}

/// The plugin supplies edits. VSF determines their split and formatting risks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct RowWarning {
    pub part: Option<SplitPart>,
    pub markup: Option<MarkupWarning>,
}
impl RowWarning {
    fn new(part: Option<SplitPart>, markup: Option<MarkupWarning>) -> Option<Self> {
        (part.is_some() || markup.is_some()).then_some(Self { part, markup })
    }
    /// Preserve the existing text and JSON report format outside the desktop.
    pub fn diagnostic(self) -> String {
        let part = self.part.map(|part| match part {
            SplitPart::First => "First part of split",
            SplitPart::Second => "New second part of split",
        });
        let markup = self.markup.map(|warning| match warning {
            MarkupWarning::TooLarge => "Markup comparison unavailable above 64 KiB; review the raw text carefully",
            MarkupWarning::Changed => "Plugin changes protected or ambiguous markup; review the raw text for formatting/effect loss",
            MarkupWarning::Placement => "Check tag placement and formatting in both parts of the split.",
        });
        [part, markup]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(". ")
    }
}
#[derive(Clone, Debug)]
pub struct Row {
    pub cue_index: usize,
    pub before: CueUpdate,
    pub after: CueUpdate,
    pub outside_scope: bool,
    pub warning: Option<RowWarning>,
}
/// Validated review. Callers can inspect rows but cannot replace validated edits.
pub struct Proposal {
    general: Option<General>,
    capture: Capture,
    name: String,
    can_fix: bool,
    settings: BTreeMap<String, Value>,
    findings: Vec<Finding>,
    rows: Vec<Row>,
    logs: Vec<String>,
}
fn update(cue: &Cue) -> CueUpdate {
    CueUpdate {
        id: cue.id(),
        start: cue.start(),
        end: cue.end(),
        text: cue.text().into(),
    }
}
fn validate_ids(ids: &[CueId], document: &Document) -> Result<(), String> {
    let requested: HashSet<_> = ids.iter().copied().collect();
    if requested.len() != ids.len()
        || ids.len() > document.cues().len()
        || document
            .cues()
            .iter()
            .filter(|c| requested.contains(&c.id()))
            .count()
            != ids.len()
    {
        return Err("Plugin scope/selection contains missing or duplicate cue identities".into());
    }
    Ok(())
}

// Editor and CLI offsets count UTF-16 units with LF newlines. Check both
// boundaries against accepted raw text before expanding LF to VSS CRLF.
fn vss_selection(document: &Document, ctx: &Context) -> Result<Option<(u32, u32)>, String> {
    let Some((a, b)) = ctx.text_selection else {
        return Ok(None);
    };
    let [id] = ctx.selection.as_slice() else {
        return Err("Select exactly one cue to use a text range".into());
    };
    let cue = document
        .cues()
        .iter()
        .find(|c| c.id() == *id)
        .ok_or("Selected cue is missing")?;
    let (start, end) = (a.min(b), a.max(b));
    let mut offset = 0;
    let mut lines = 0;
    let mut first = None;
    for ch in cue.text().chars().chain(std::iter::once('\0')) {
        if offset == start {
            first = Some(offset + lines);
        }
        if offset == end {
            if let Some(first) = first {
                return Ok(Some((first, offset + lines - first)));
            }
            break;
        }
        offset += ch.len_utf16() as u32;
        lines += u32::from(ch == '\n');
    }
    Err("Text range exceeds the selected cue or splits a UTF-16 surrogate pair".into())
}

impl Capture {
    pub fn new(
        mut document: Document,
        source: Source,
        package: Package,
        request: Request,
        mut checkpoint: impl FnMut() -> Result<(), String>,
    ) -> Result<Self, String> {
        checkpoint()?;
        let fingerprint = package.fingerprint()?;
        subtitle_file::validate_document(&document, &source)?;
        if document.cues().len() > MAX_CUES {
            return Err("Plugins support at most 100,000 captured cues".into());
        }
        validate_ids(&request.scope, &document)?;
        validate_ids(&request.context.selection, &document)?;
        package::validate_settings(&request.settings)?;
        let p = &request.context.preferences;
        if p.minimum_duration_ms == 0
            || p.maximum_duration_ms < p.minimum_duration_ms
            || p.maximum_duration_ms > Milliseconds::MAX
            || p.minimum_blank_ms > Milliseconds::MAX
            || !p.cps_target.is_finite()
            || p.cps_target <= 0.0
            || p.cps_target > 1000.0
        {
            return Err("Invalid effective plugin preferences".into());
        }
        if let Some(s) = &request.context.scenes {
            if s.cuts_ms.len() > MAX_CUES
                || s.cuts_ms.iter().any(|t| *t > Milliseconds::MAX)
                || s.cuts_ms.windows(2).any(|w| w[0] >= w[1])
                || [s.start_offset_ms, s.stop_offset_ms, s.filter_offset_ms]
                    .iter()
                    .any(|t| *t > Milliseconds::MAX)
            {
                return Err("Plugin scene metadata must be bounded, sorted and unique".into());
            }
        } else if package.manifest.requires.iter().any(|r| r == "scene-data") {
            return Err("This plugin requires completed scene metadata".into());
        }
        if package.manifest.api == Api::Vss1 {
            for cue in document.cues() {
                checkpoint()?;
                if cue.end().get() > i32::MAX as u64 {
                    return Err("VSS compatibility requires signed 32-bit millisecond times; use the modern API for this document".into());
                }
            }
            let limit = i32::MAX as u64;
            if [
                p.minimum_blank_ms,
                p.minimum_duration_ms,
                p.maximum_duration_ms,
            ]
            .iter()
            .any(|v| *v > limit)
                || p.rs_target_index.is_some_and(|v| v > i32::MAX as u32)
                || request.context.cursor.is_some_and(|t| t.get() > limit)
                || request.context.scenes.as_ref().is_some_and(|s| {
                    s.cuts_ms.last().is_some_and(|t| *t > limit)
                        || [s.start_offset_ms, s.stop_offset_ms, s.filter_offset_ms]
                            .iter()
                            .any(|t| *t > limit)
                })
            {
                return Err(
                    "VSS context requires signed 32-bit times and preference indices".into(),
                );
            }
        }
        checkpoint()?;
        let split = if request.mode == Mode::Fix
            && package.manifest.requires.iter().any(|r| r == "vss-general")
            && request.settings.get("Action").and_then(Value::as_str) == Some("OnSplitSubtitle")
        {
            Some(split::Split::stage(
                &mut document,
                source.format(),
                &request,
            )?)
        } else {
            None
        };
        Ok(Self {
            split,
            target: subtitle_formats::Parsed { document, source },
            package,
            fingerprint,
            request,
        })
    }
    /// A feedback subscription belongs to a reviewed package, including every
    /// captured dependency. Never start a changed script to identify it.
    pub fn feedback_execution(
        &self,
        approved: &str,
        modified: bool,
        columns: bool,
        checkpoint: impl FnMut() -> Result<(), String>,
    ) -> Result<Execution, String> {
        if self.fingerprint != approved {
            return Err("Plugin changed. Check and enable live feedback again.".into());
        }
        let grid_only = columns && !modified && self.request.context.selection.is_empty();
        if self.request.mode != Mode::Check
            || (!grid_only && self.request.context.selection.len() != 1)
            || !self
                .package
                .manifest
                .requires
                .iter()
                .any(|r| r == "vss-general")
            || self.request.settings.contains_key("Action")
        {
            return Err(
                "Live feedback requires a read-only general check. Select one cue for status."
                    .into(),
            );
        }
        if columns && !(1..=64).contains(&self.request.scope.len()) {
            return Err("Request between 1 and 64 visible cues at once.".into());
        }
        let mut execution = self.execution(checkpoint)?;
        execution.input["feedback"] = json!({"modified": modified, "columns": columns});
        Ok(execution)
    }

    pub fn execution(
        &self,
        mut checkpoint: impl FnMut() -> Result<(), String>,
    ) -> Result<Execution, String> {
        checkpoint()?;
        let mut cues = Vec::with_capacity(self.target.document.cues().len());
        for (index, cue) in self.target.document.cues().iter().enumerate() {
            checkpoint()?;
            cues.push(json!({"id":cue.id().0.to_string(),"index":index+1,"startMs":cue.start().get(),"endMs":cue.end().get(),"text":cue.text()}));
        }
        let ctx = &self.request.context;
        let text_selection = vss_selection(&self.target.document, ctx)?;
        let mut execution = Execution {
            script: format!(
                "{}\n{}\n{}\nreturn pluginAdapter(input);",
                if self
                    .package
                    .manifest
                    .requires
                    .iter()
                    .any(|r| r == "approximate-text-width")
                {
                    concat!(
                        "const vssAdvances = ",
                        include_str!("plugins/arial-18-bold.json"),
                        ";"
                    )
                } else {
                    ""
                },
                if self
                    .package
                    .manifest
                    .requires
                    .iter()
                    .any(|r| r == "vss-general")
                {
                    include_str!("plugins/general.js")
                } else {
                    ""
                },
                include_str!("plugins/adapter.js")
            ),
            input: json!({"package":self.package,"fingerprint":self.fingerprint,"key":self.request.key.wire(),"mode":self.request.mode,"format":self.target.source.format().extension(),"scope":self.request.scope.iter().map(|id|id.0.to_string()).collect::<Vec<_>>(),"settings":self.request.settings,
                "context":{"textSelection":text_selection,"selection":ctx.selection.iter().map(|id|id.0.to_string()).collect::<Vec<_>>(),"cursorMs":ctx.cursor.map(Milliseconds::get),"preferences":ctx.preferences,"scenes":ctx.scenes}}),
        };
        // Move the existing JSON array instead of serializing each cue again.
        execution.input["cues"] = Value::Array(cues);
        checkpoint()?;
        Ok(execution)
    }
    /// Recognize only failure-only replies consistent with this capture.
    /// Everything else still goes through full proposal validation.
    pub fn missing_input(&self, value: &Value) -> Option<MissingInput> {
        let reply = value.as_object()?;
        if reply.len() != 1 {
            return None;
        }
        let context = &self.request.context;
        match reply.get("missing")?.as_str()? {
            "cursor" if context.cursor.is_none() => Some(MissingInput::Cursor),
            "scenes" if context.scenes.is_none() => Some(MissingInput::Scenes),
            "rsTarget" if context.preferences.rs_target_index.is_none() => {
                Some(MissingInput::RsTarget)
            }
            _ => None,
        }
    }

    pub fn validate(
        self,
        value: Value,
        mut checkpoint: impl FnMut() -> Result<(), String>,
    ) -> Result<Proposal, String> {
        checkpoint()?;
        let reply: Reply =
            serde_json::from_value(value).map_err(|e| format!("Invalid plugin result: {e}"))?;
        if reply.version != 1
            || reply.key != self.request.key.wire()
            || reply.fingerprint != self.fingerprint
        {
            return Err("Plugin result does not match its captured document/package".into());
        }
        if reply.name.trim().is_empty()
            || reply.name.len() > 256
            || reply.logs.len() > 100
            || reply.logs.iter().any(|s| s.len() > 4096)
            || reply.logs.iter().map(String::len).sum::<usize>() > 16384
        {
            return Err("Plugin result exceeds name/log limits".into());
        }
        let general = self
            .package
            .manifest
            .requires
            .iter()
            .any(|r| r == "vss-general");
        if general != reply.general.is_some() {
            return Err("VSS general result does not match the manifest".into());
        }
        if let Some(summary) = &reply.general {
            summary.validate(&self)?;
        }
        package::validate_settings(&reply.settings)?;
        let scope: HashSet<_> = self
            .request
            .scope
            .iter()
            .map(|id| id.0.to_string())
            .collect();
        let mut found = HashSet::new();
        if reply.findings.len() > scope.len()
            || reply.edits.len() > self.target.document.cues().len()
            || (self.request.mode == Mode::Check && !reply.edits.is_empty())
        {
            return Err(
                "Plugin returned excess findings/edits or changed a read-only check".into(),
            );
        }
        for finding in &reply.findings {
            checkpoint()?;
            if !scope.contains(&finding.cue_id)
                || !found.insert(&finding.cue_id)
                || finding.message.trim().is_empty()
                || finding.message.len() > 4096
            {
                return Err("Plugin finding has an invalid cue identity or message".into());
            }
        }
        let mut edits = HashMap::new();
        for edit in reply.edits {
            checkpoint()?;
            if edits.insert(edit.cue_id.clone(), edit).is_some() {
                return Err("Plugin returned duplicate cue edits".into());
            }
        }
        // The action ID only selects a narrow grammar for known static metadata.
        // It is supplied by the script and grants no trust or exemption from validation.
        let resync = general
            && self.target.source.format() == Format::Srt
            && self.request.settings.get("Action").and_then(Value::as_str)
                == Some("JSAction_Resync2");
        let mut candidates = Vec::with_capacity(self.target.document.cues().len());
        let mut rows = Vec::new();
        for (index, before) in self.target.document.cues().iter().enumerate() {
            checkpoint()?;
            let id = before.id().0.to_string();
            let after = if let Some(edit) = edits.remove(&id) {
                let step = self.target.source.format().time_step_ms();
                if edit.start_ms % step != 0 || edit.end_ms % step != 0 {
                    return Err(format!(
                        "Cue {} plugin times must use {step}ms precision",
                        index + 1
                    ));
                }
                let text = self
                    .target
                    .source
                    .prepare_text(edit.text.replace("\r\n", "\n"))?;
                let mut cue = Cue::new(
                    before.id(),
                    Milliseconds::new(edit.start_ms)?,
                    Milliseconds::new(edit.end_ms)?,
                    text,
                )?;
                if let Some(metadata) = before.metadata() {
                    cue = cue.with_metadata(metadata.clone());
                }
                let timing_changed = before.start() != cue.start() || before.end() != cue.end();
                let duration_changed = before.end().get() - before.start().get()
                    != cue.end().get() - cue.start().get();
                let ambiguous = |cue: &Cue| {
                    if resync {
                        resync_retiming_is_ambiguous(cue, index)
                    } else {
                        retiming_is_ambiguous(cue, self.target.source.format())
                    }
                };
                let needs_check = duration_changed
                    || (self.target.source.format() == Format::WebVtt && timing_changed);
                if needs_check && (ambiguous(before) || ambiguous(&cue)) {
                    return Err(format!(
                        "Cue {} plugin timing cannot safely preserve timed effects or ambiguous markup",
                        index + 1
                    ));
                }
                cue
            } else {
                before.clone()
            };
            let split_part = self
                .split
                .as_ref()
                .filter(|s| index == s.index || index == s.index + 1);
            if self.split.is_some() && split_part.is_none() && before != &after {
                return Err("A split callback changed an unrelated cue.".into());
            }
            if before != &after || split_part.is_some() {
                let warning = markup_warning(
                    before.text(),
                    after.text(),
                    self.target.source.format(),
                    split_part.is_some(),
                );
                rows.push(Row {
                    cue_index: index,
                    before: update(split_part.map_or(before, |s| &s.original.cues()[s.index])),
                    after: update(&after),
                    outside_scope: split_part.is_none() && !scope.contains(&id),
                    warning: RowWarning::new(
                        split_part.map(|s| {
                            if index == s.index {
                                SplitPart::First
                            } else {
                                SplitPart::Second
                            }
                        }),
                        warning,
                    ),
                });
            }
            candidates.push(after);
        }
        if !edits.is_empty() {
            return Err("Plugin edited a missing or noncanonical cue identity".into());
        }
        let candidate = Document::new(candidates)?;
        if self
            .target
            .document
            .cues()
            .windows(2)
            .all(|w| w[0].start() <= w[1].start())
            && candidate
                .cues()
                .windows(2)
                .any(|w| w[0].start() > w[1].start())
        {
            return Err("Plugin timing would reverse chronological cue order".into());
        }
        if let Some(split) = &self.split {
            split.validate(&candidate)?;
        }
        subtitle_file::validate_document(&candidate, &self.target.source)?;
        checkpoint()?;
        Ok(Proposal {
            capture: self,
            name: reply.name,
            can_fix: reply.can_fix,
            settings: reply.settings,
            findings: reply.findings,
            rows,
            logs: reply.logs,
            general: reply.general,
        })
    }
}
fn markup_warning(before: &str, after: &str, format: Format, split: bool) -> Option<MarkupWarning> {
    if before == after {
        return None;
    }
    if before.len() > MAX_CUE_BYTES || after.len() > MAX_CUE_BYTES {
        return Some(MarkupWarning::TooLarge);
    }
    let a = Projection::for_format(before, format);
    let b = Projection::for_format(after, format);
    let old: Vec<_> = a.protected.iter().map(|r| &before[r.clone()]).collect();
    let new: Vec<_> = b.protected.iter().map(|r| &after[r.clone()]).collect();
    if old != new || a.ambiguous.is_some() || b.ambiguous.is_some() {
        Some(MarkupWarning::Changed)
    } else if split && !old.is_empty() {
        // Identical tags can surround different words in the two new cues.
        Some(MarkupWarning::Placement)
    } else {
        None
    }
}
impl Proposal {
    pub fn name(&self) -> &str {
        &self.name
    }
    pub fn can_fix(&self) -> bool {
        self.can_fix
    }
    pub fn settings(&self) -> &BTreeMap<String, Value> {
        &self.settings
    }
    pub fn findings(&self) -> &[Finding] {
        &self.findings
    }
    pub fn rows(&self) -> &[Row] {
        &self.rows
    }
    pub fn general(&self) -> Option<&General> {
        self.general.as_ref()
    }
    pub fn logs(&self) -> &[String] {
        &self.logs
    }
    /// The owner must supply its current capture key/context and also apply this
    /// edit with Editor's expected revision while holding its document lock.
    pub fn edit(
        &self,
        current: &Document,
        source: &Source,
        request: &Request,
    ) -> Result<Edit, String> {
        if current
            != self
                .capture
                .split
                .as_ref()
                .map_or(&self.capture.target.document, |s| &s.original)
            || source != &self.capture.target.source
            || request != &self.capture.request
        {
            return Err(
                "Document, plugin scope or context changed after review; run the plugin again"
                    .into(),
            );
        }
        let mut cues: Vec<_> = self
            .capture
            .target
            .document
            .cues()
            .iter()
            .map(update)
            .collect();
        for row in &self.rows {
            cues[row.cue_index] = row.after.clone();
        }
        if let Some(split) = &self.capture.split {
            return Ok(split.edit(&self.capture.target.document, cues));
        }
        Ok(Edit::UpdateBatch { cues })
    }
}

#[test]
fn review_warnings_keep_split_context_and_cli_wording() {
    use MarkupWarning::*;
    let changed = markup_warning("<i>A</i>", "A", Format::Srt, false);
    assert_eq!(changed, Some(Changed));
    let placement = markup_warning("<i>A</i>", "<i>B</i>", Format::Srt, true);
    assert_eq!(placement, Some(Placement));
    assert_eq!(markup_warning("A", "A", Format::Srt, false), None);
    assert_eq!(
        markup_warning("A", &"B".repeat(MAX_CUE_BYTES + 1), Format::Srt, false),
        Some(TooLarge)
    );
    assert!(RowWarning::new(None, None).is_none());
    assert_eq!(
        RowWarning::new(None, changed).unwrap().diagnostic(),
        "Plugin changes protected or ambiguous markup; review the raw text for formatting/effect loss"
    );
    assert_eq!(
        RowWarning::new(Some(SplitPart::First), None)
            .unwrap()
            .diagnostic(),
        "First part of split"
    );
    assert_eq!(
        RowWarning::new(Some(SplitPart::Second), placement)
            .unwrap()
            .diagnostic(),
        "New second part of split. Check tag placement and formatting in both parts of the split."
    );
}
