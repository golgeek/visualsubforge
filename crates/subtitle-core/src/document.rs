use crate::Error;
use crate::Result;
use std::sync::Arc;

/// Millisecond precision matches the first supported format, SRT. UI/media
/// floating-point seconds must be rounded explicitly before entering the domain.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Milliseconds(u64);
impl Milliseconds {
    // Four-digit hours keep serialization, UI arithmetic and JS numbers exact.
    pub const MAX: u64 = 9_999 * 3_600_000 + 3_599_999;
    pub fn new(value: u64) -> Result<Self> {
        if value > Self::MAX {
            return Err(Error::TimeOutOfRange { value });
        }
        Ok(Self(value))
    }
    pub fn get(self) -> u64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct CueId(pub u64);

/// ASS/SSA skips spaces and tabs before a comma-delimited style name.
/// Trailing whitespace belongs to the name and can select a distinct definition.
pub fn ass_style_name(field: &str) -> &str {
    field.trim_start_matches([' ', '\t'])
}

/// Keep the delimiter spacing of the source field when assigning a different name.
pub fn replace_ass_style_name(field: &mut String, name: &str) {
    field.truncate(field.len() - ass_style_name(field).len());
    field.push_str(ass_style_name(name));
}

/// Accepted event properties travel with a cue through history. Field parsing
/// and format-specific meaning belong to the format/application boundaries.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CueMetadata {
    // Cue clones in captures/history share immutable event fields. A style
    // replacement copies only that cue's fields; accepted snapshots cannot see
    // the new values until their own transaction is committed.
    fields: Arc<[(String, String)]>,
}
impl CueMetadata {
    pub fn new(fields: Vec<(String, String)>) -> Result<Self> {
        let mut names = std::collections::HashSet::new();
        for (name, value) in &fields {
            if name.is_empty()
                || name.trim() != name
                || name.contains('\r')
                || name.contains('\n')
                || name.contains('\0')
                || name.contains(',')
                || !names.insert(name.to_ascii_lowercase())
                || value.contains('\r')
                || value.contains('\n')
                || value.contains('\0')
            {
                return Err(Error::InvalidMetadata {
                    field: name.clone(),
                });
            }
        }
        Ok(Self {
            fields: fields.into(),
        })
    }
    pub fn fields(&self) -> &[(String, String)] {
        &self.fields
    }
    pub fn get(&self, name: &str) -> Option<&str> {
        self.fields
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
    pub fn style_name(&self) -> Option<&str> {
        self.get("Style").map(ass_style_name)
    }
    /// ASS/SSA accepts either event column spelling. A declared Name column
    /// takes precedence, including an explicitly empty name.
    pub fn actor(&self) -> Option<&str> {
        self.get("Name")
            .or_else(|| self.get("Actor"))
            .map(|value| value.trim_start_matches([' ', '\t']))
    }
    pub fn with_style(&self, style: String) -> Result<Self> {
        if style.trim().is_empty() || style.contains(['\r', '\n', '\0', ',']) {
            return Err(Error::InvalidStyleName);
        }
        let mut metadata = self.clone();
        let (_, value) = Arc::make_mut(&mut metadata.fields)
            .iter_mut()
            .find(|(key, _)| key.eq_ignore_ascii_case("Style"))
            .ok_or(Error::MissingStyle)?;
        replace_ass_style_name(value, &style);
        Ok(metadata)
    }
}

/// Project annotations never occupy a subtitle event field. Unassigned
/// cues share the historical timeline. Group numbers are local to a project.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Speech,
    Sign,
    Lyric,
    Mask,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Assignment {
    pub role: Role,
    pub group: std::num::NonZeroU16,
    pub locked: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cue {
    pub(crate) assignment: Option<Assignment>,
    pub(crate) id: CueId,
    pub(crate) start: Milliseconds,
    pub(crate) end: Milliseconds,
    pub(crate) text: String,
    pub(crate) metadata: Option<CueMetadata>,
}
impl Cue {
    pub fn assignment(&self) -> Option<Assignment> {
        self.assignment
    }
    pub fn timing_group(&self) -> Option<std::num::NonZeroU16> {
        self.assignment.map(|a| a.group)
    }
    pub fn timing_locked(&self) -> bool {
        self.assignment.is_some_and(|a| a.locked)
    }
    pub fn with_assignment(mut self, assignment: Option<Assignment>) -> Self {
        self.assignment = assignment;
        self
    }
    pub fn id(&self) -> CueId {
        self.id
    }
    pub fn start(&self) -> Milliseconds {
        self.start
    }
    pub fn end(&self) -> Milliseconds {
        self.end
    }
    pub fn text(&self) -> &str {
        &self.text
    }
    pub fn metadata(&self) -> Option<&CueMetadata> {
        self.metadata.as_ref()
    }
    pub fn with_metadata(mut self, metadata: CueMetadata) -> Self {
        self.metadata = Some(metadata);
        self
    }
    pub fn new(id: CueId, start: Milliseconds, end: Milliseconds, text: String) -> Result<Self> {
        Self::validate(start, end, &text)?;
        Ok(Self {
            id,
            start,
            end,
            text,
            metadata: None,
            assignment: None,
        })
    }
    /// Validate imported cue content against the same invariants as the editor.
    pub fn validate(start: Milliseconds, end: Milliseconds, text: &str) -> Result<()> {
        if end <= start {
            return Err(Error::InvalidTimeRange { start, end });
        }
        if text.contains('\r') || text.contains('\0') {
            return Err(Error::InvalidText);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Document {
    pub(crate) cues: Vec<Cue>,
}
impl Document {
    pub fn new(cues: Vec<Cue>) -> Result<Self> {
        let mut ids = std::collections::HashSet::new();
        if let Some(cue) = cues.iter().find(|cue| !ids.insert(cue.id)) {
            return Err(Error::DuplicateCue { id: cue.id });
        }
        Ok(Self { cues })
    }
    /// The selection is expressed in document order, independently of filtering or timing.
    pub fn merge_range(&self, ids: &[CueId]) -> Result<std::ops::Range<usize>> {
        let [first, _, ..] = ids else {
            return Err(Error::TooFewCuesToMerge);
        };
        let start = self
            .cues
            .iter()
            .position(|c| c.id == *first)
            .ok_or(Error::MissingCue { id: *first })?;
        for (offset, pair) in ids.windows(2).enumerate() {
            let next = self
                .cues
                .get(start + offset + 1)
                .filter(|c| c.id == pair[1])
                .ok_or(Error::NonAdjacentMerge {
                    first: pair[0],
                    second: pair[1],
                })?;
            if next.metadata != self.cues[start].metadata
                || next.assignment != self.cues[start].assignment
            {
                return Err(Error::MergeMetadataMismatch);
            }
        }
        Ok(start..start + ids.len())
    }
    pub fn cues(&self) -> &[Cue] {
        &self.cues
    }
}
