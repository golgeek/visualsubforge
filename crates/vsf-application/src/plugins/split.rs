use super::{MAX_CUES, Request};
use crate::subtitle_markup::retiming_is_ambiguous;
use subtitle_core::{Cue, CueId, CueReplacement, CueUpdate, Document, Edit, Milliseconds};
use subtitle_formats::Format;

/// A provisional pair exists only inside the capture. The editor assigns the
/// actual new cue identity at commit, accounting for discarded redo history.
pub(super) struct Split {
    pub original: Document,
    pub index: usize,
}

impl Split {
    pub fn stage(
        document: &mut Document,
        format: Format,
        request: &Request,
    ) -> Result<Self, String> {
        let [id] = request.context.selection.as_slice() else {
            return Err("Select exactly one cue for a VSS split.".into());
        };
        let index = document
            .cues()
            .iter()
            .position(|c| c.id() == *id)
            .ok_or("The selected cue is no longer available.")?;
        let original = &document.cues()[index];
        if document.cues().len() >= MAX_CUES || retiming_is_ambiguous(original, format) {
            return Err("Cannot safely split this cue within plugin limits.".into());
        }
        let step = format.time_step_ms();
        let at = request
            .context
            .cursor
            .ok_or("Pause inside the selected cue to split it.")?
            .get();
        let at = at - at % step;
        if at <= original.start().get() + step || at >= original.end().get() {
            return Err("Move the paused cursor further inside the selected cue.".into());
        }
        // VSS clones the original and ends its left half before the cursor.
        // Fall back to one representable tick when the preferred gap won't fit.
        let gap = request
            .context
            .preferences
            .minimum_blank_ms
            .div_ceil(step)
            .max(1)
            * step;
        let gap = if at - original.start().get() > gap {
            gap
        } else {
            step
        };
        let new_id = document
            .cues()
            .iter()
            .map(|c| c.id().0)
            .max()
            .unwrap_or_default()
            .checked_add(1)
            .ok_or("No provisional cue identity available.")?;
        let part = |id, start, end| -> Result<Cue, String> {
            let cue = Cue::new(id, start, end, original.text().to_owned())?;
            Ok(match original.metadata() {
                Some(meta) => cue.with_metadata(meta.clone()),
                None => cue,
            })
        };
        let mut cues = document.cues().to_vec();
        cues[index] = part(*id, original.start(), Milliseconds::new(at - gap)?)?;
        cues.insert(
            index + 1,
            part(CueId(new_id), Milliseconds::new(at)?, original.end())?,
        );
        Ok(Self {
            original: std::mem::replace(document, Document::new(cues)?),
            index,
        })
    }

    pub fn validate(&self, candidate: &Document) -> Result<(), String> {
        let i = self.index;
        let cues = candidate.cues();
        if cues[i].end() > cues[i + 1].start() {
            return Err(
                "The two parts of the split overlap. Adjust the timing or use the native split."
                    .into(),
            );
        }
        if i > 0 && cues[i - 1].end() > cues[i].start() {
            return Err("The first part overlaps the previous cue. Check the original start time and the previous cue’s end.".into());
        }
        if cues
            .get(i + 2)
            .is_some_and(|next| cues[i + 1].end() > next.start())
        {
            return Err("The second part overlaps the next cue. Check the original end time and the next cue’s start.".into());
        }
        Ok(())
    }

    pub fn edit(&self, document: &Document, updates: Vec<CueUpdate>) -> Edit {
        let cues = updates
            .into_iter()
            .enumerate()
            .map(|(i, c)| CueReplacement {
                id: (i != self.index + 1).then_some(c.id),
                start: c.start,
                end: c.end,
                text: c.text,
                metadata: document.cues()[i].metadata().cloned(),
            })
            .collect();
        Edit::ReplaceCues { cues }
    }
}
