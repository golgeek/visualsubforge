use super::*;
use crate::translation::{Offset, Reference};
use subtitle_core::Milliseconds;

#[derive(Debug, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct ReferenceLine {
    pub number: u32,
    pub text: String,
}

/// One page or export. Bound repeated matches even if many cues cover an
/// entire file. Never silently omit a reference or return partial results.
pub struct ReferenceContext<'a> {
    reference: &'a Reference,
    offset: Offset,
    remaining_bytes: usize,
    remaining_visits: usize,
}
impl<'a> ReferenceContext<'a> {
    pub fn new(reference: &'a Reference, offset: Offset) -> Self {
        Self {
            reference,
            offset,
            remaining_bytes: crate::srt_limits::MAX_BYTES,
            remaining_visits: 4_000_000,
        }
    }
    pub fn lines(&mut self, change: &Change) -> Result<Vec<ReferenceLine>> {
        self.lines_for(change.reference_intervals()?)
    }
    pub fn lines_for(
        &mut self,
        intervals: Vec<(Milliseconds, Milliseconds)>,
    ) -> Result<Vec<ReferenceLine>> {
        let mut lines = Vec::new();
        self.reference
            .visit_overlaps(intervals, self.offset, |index, cue| {
                self.remaining_visits = self
                    .remaining_visits
                    .checked_sub(1)
                    .ok_or("Too many overlapping reference intervals")?;
                if let Some(cue) = cue {
                    self.remaining_bytes = self
                        .remaining_bytes
                        .checked_sub(cue.text().len() + 64)
                        .ok_or("Aligned reference text exceeds the review limit")?;
                    lines.push(ReferenceLine {
                        number: index as u32 + 1,
                        text: cue.text().to_owned(),
                    });
                }
                Ok(())
            })?;
        Ok(lines)
    }
    pub fn include_in_report(
        &mut self,
        result: &Comparison,
        include_unchanged: bool,
        sections: &mut ExtraSections,
    ) -> Result<()> {
        for (change, id) in result.changes.iter().zip(change_ids(&result.changes)) {
            if include_unchanged || change.kind != Kind::Unchanged {
                sections.reference.insert(id, self.lines(change)?);
            }
        }
        Ok(())
    }
}

impl Change {
    pub fn reference_intervals(&self) -> Result<Vec<(Milliseconds, Milliseconds)>> {
        let cues = if self.revised.is_empty() {
            &self.original
        } else {
            &self.revised
        };
        cues.iter()
            .map(|cue| {
                Ok((
                    Milliseconds::new(cue.start_ms)?,
                    Milliseconds::new(cue.end_ms)?,
                ))
            })
            .collect()
    }
}
