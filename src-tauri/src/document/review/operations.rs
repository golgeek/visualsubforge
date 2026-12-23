use super::*;
use std::collections::HashSet;
/// A single quick filter keeps the original IPC representation. Combined
/// filters display individual members, never an out-of-scope shift block.
#[derive(Deserialize, specta::Type)]
#[serde(untagged)]
pub enum ReviewFilter {
    Kind(engine::Kind),
    Selection(Selection),
}

#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    pub kinds: Vec<engine::Kind>,
    pub start_ms: Option<SafeU64>,
    pub end_ms: Option<SafeU64>,
    pub keep_discussed: bool,
    pub keep_local: bool,
}
impl Selection {
    fn in_range(&self, change: &engine::Change) -> bool {
        let cues = if change.revised.is_empty() {
            &change.original
        } else {
            &change.revised
        };
        cues.iter().any(|cue| {
            self.start_ms.is_none_or(|a| cue.end_ms > a.get())
                && self.end_ms.is_none_or(|b| cue.start_ms < b.get())
        })
    }
}

pub(super) fn validate(filter: Option<&ReviewFilter>) -> Result<()> {
    if let Some(ReviewFilter::Selection(s)) = filter {
        if s.kinds.len() > 8
            || s.kinds.contains(&engine::Kind::Unchanged)
            || s.start_ms
                .zip(s.end_ms)
                .is_some_and(|(a, b)| a.get() >= b.get())
            || [s.start_ms, s.end_ms]
                .into_iter()
                .flatten()
                .any(|v| v.get() > subtitle_core::Milliseconds::MAX)
        {
            return Err("Invalid comparison filter".into());
        }
    }
    Ok(())
}

fn kind_matches(change: &engine::Change, kind: engine::Kind) -> bool {
    use engine::Kind::*;
    match kind {
        Text => matches!(change.kind, Text | TextAndTiming),
        Timing => matches!(change.kind, Timing | TextAndTiming),
        Split | Merged => matches!(change.kind, Split | Merged),
        _ => change.kind == kind,
    }
}

/// The only predicate used by bulk revert. Pinned rows never extend it.
pub(super) fn matches(change: &engine::Change, filter: Option<&ReviewFilter>) -> bool {
    change.kind != engine::Kind::Unchanged
        && match filter {
            None => true,
            Some(ReviewFilter::Kind(k)) => kind_matches(change, *k),
            Some(ReviewFilter::Selection(s)) => {
                s.in_range(change)
                    && (s.kinds.is_empty() || s.kinds.iter().any(|k| kind_matches(change, *k)))
            }
        }
}
pub(super) struct Stop<'a> {
    pub first: usize,
    end: usize,
    pub block: Option<&'a engine::ShiftBlock>,
}
// One sequence drives paging and navigation. Only its first visible row owns the block control.
pub(super) fn stops<'a>(
    comparison: &'a engine::Comparison,
    filter: Option<&ReviewFilter>,
    expanded: &[u32],
    index: &ThreadIndex,
) -> Vec<Stop<'a>> {
    if let Some(ReviewFilter::Selection(s)) = filter {
        return comparison
            .changes
            .iter()
            .enumerate()
            .filter(|(i, c)| {
                matches(c, filter)
                    || (s.in_range(c)
                        && ((s.keep_discussed && !index.row(*i).is_empty())
                            || (s.keep_local && index.local.contains(i))))
            })
            .map(|(i, _)| Stop {
                first: i,
                end: i + 1,
                block: None,
            })
            .collect();
    }
    let expanded: HashSet<_> = expanded.iter().copied().collect();
    let mut blocks = comparison.blocks.iter().peekable();
    let mut result = Vec::new();
    let mut index = 0;
    while index < comparison.changes.len() {
        let block = blocks.next_if(|b| b.first as usize == index);
        let end = block
            .filter(|b| !expanded.contains(&b.first))
            .map_or(index + 1, |b| b.end as usize);
        if matches(&comparison.changes[index], filter) {
            result.push(Stop {
                first: index,
                end,
                block,
            });
        }
        index = end;
    }
    result
}
// Revert follows file order, while the comparison can sort both inputs by time.
// Keep unchanged groups as anchors even when a filter selects only removals.
fn original_insertion_positions(result: &engine::Comparison, revised_len: usize) -> Vec<usize> {
    let mut aligned = vec![None; result.statistics.original_cues as usize];
    for change in &result.changes {
        let indices = change.revised.iter().map(|cue| cue.source_index as usize);
        if let (Some(first), Some(last)) = (indices.clone().min(), indices.max()) {
            for cue in &change.original {
                aligned[cue.source_index as usize] = Some((first, last + 1));
            }
        }
    }
    // A run of removals precedes its next aligned neighbor. At EOF, place it
    // just after the previous group, or at the end if no group survived.
    let mut next = aligned
        .iter()
        .rev()
        .flatten()
        .next()
        .map_or(revised_len, |&(_, end)| end);
    let mut positions = vec![0; aligned.len()];
    for (i, span) in aligned.into_iter().enumerate().rev() {
        if let Some((first, _)) = span {
            next = first;
        }
        positions[i] = next;
    }
    positions
}

impl Store {
    pub(super) fn comparison(&mut self, key: ReviewKey) -> Result<&engine::Comparison> {
        self.check_review_key(key)?;
        let job = self
            .review
            .job
            .as_mut()
            .filter(|j| j.key == key)
            .ok_or("Wait for the current comparison")?;
        job.refresh();
        job.result
            .as_ref()
            .ok_or("Wait for the current comparison".into())
    }
    pub(super) fn revert_review(
        &mut self,
        key: ReviewKey,
        selected: Option<&str>,
        source_index: Option<u32>,
        filter: Option<&ReviewFilter>,
        block: Option<u32>,
    ) -> Result<()> {
        self.check_review_key(key)?;
        validate(filter)?;
        if let Some(mismatch) = self.loaded_mut()?.revert_mismatch() {
            return Err(ReviewSource::Original.reason(&mismatch));
        }
        let current_len = self.loaded_mut()?.editor.document().cues().len();
        let result = self.comparison(key)?;
        let scope = match block {
            Some(first) => {
                let b = result
                    .blocks
                    .iter()
                    .find(|b| b.first == first)
                    .ok_or("That shift block no longer exists")?;
                &result.changes[first as usize..b.end as usize]
            }
            None => result.changes.as_slice(),
        };
        let changes: Vec<_> = scope
            .iter()
            .filter(|c| {
                matches(c, filter)
                    && selected.is_none_or(|s| s == c.key)
                    && source_index.is_none_or(|index| {
                        c.original
                            .first()
                            .or(c.revised.first())
                            .is_some_and(|cue| cue.source_index == index)
                    })
            })
            .collect();
        if changes.is_empty() {
            return Err("That change no longer exists".into());
        }
        if selected.is_some() && changes.len() > 1 {
            return Err(
                "Identical duplicate changes share this key; use Revert All in Filter".into(),
            );
        }
        let positions = original_insertion_positions(result, current_len);
        let mut restored = vec![None; positions.len()];
        let mut removed = HashSet::new();
        for change in changes {
            removed.extend(change.revised.iter().map(|cue| cue.cue_id));
            for (i, cue) in change.original.iter().enumerate() {
                restored[cue.source_index as usize] =
                    Some(change.revised.get(i).map(|c| CueId(c.cue_id)));
            }
        }
        let loaded = self.loaded_mut()?;
        let original = &loaded
            .review
            .reference
            .reference
            .as_ref()
            .ok_or("Review has ended")?
            .reference;
        let current = loaded.editor.document().cues();
        let mut inserts: Vec<Vec<_>> = (0..=current.len()).map(|_| Vec::new()).collect();
        for (i, id) in restored.into_iter().enumerate() {
            if let Some(id) = id {
                let source = &original.cues()[i];
                inserts[positions[i]].push(subtitle_core::CueReplacement {
                    id,
                    start: source.start(),
                    end: source.end(),
                    text: source.text().into(),
                    metadata: source.metadata().cloned(),
                });
            }
        }
        let mut cues = Vec::new();
        let mut inserts = inserts.into_iter();
        for (cue, before) in current.iter().zip(&mut inserts) {
            cues.extend(before);
            if !removed.contains(&cue.id().0) {
                cues.push(subtitle_core::CueReplacement {
                    id: Some(cue.id()),
                    start: cue.start(),
                    end: cue.end(),
                    text: cue.text().into(),
                    metadata: cue.metadata().cloned(),
                });
            }
        }
        cues.extend(inserts.flatten());
        loaded.apply_edit(key.revision.get(), Edit::ReplaceCues { cues })?;
        Ok(())
    }
    pub(super) fn review_projection(
        &mut self,
        key: ReviewKey,
        ids: &[SafeU64],
        start: u64,
        end: u64,
    ) -> Result<ReviewReply> {
        if ids.len() > 200 || start > end {
            return Err("Invalid comparison projection window".into());
        }
        let ids: HashSet<_> = ids.iter().map(|id| id.get()).collect();
        self.comparison(key)?;
        let mut reply = self.review_reply(None, 0, 0, None)?;
        let job = self.review.job.as_ref().ok_or("Wait for comparison")?;
        let index = job.threads.as_ref().ok_or("Wait for thread index")?;
        let d = &self
            .loaded
            .as_ref()
            .ok_or("Open subtitles")?
            .review
            .discussion;
        let mut markers = 0;
        let rows = job
            .result
            .as_ref()
            .ok_or("Wait for comparison")?
            .changes
            .iter()
            .enumerate()
            .filter(|(_, c)| {
                if c.kind != engine::Kind::Removed {
                    return c.revised.iter().any(|cue| ids.contains(&cue.cue_id));
                }
                if markers < 200
                    && c.original
                        .iter()
                        .any(|cue| cue.start_ms <= end && cue.end_ms >= start)
                {
                    markers += 1;
                    return true;
                }
                false
            })
            .map(|(i, c)| {
                if let Some(page) = &mut reply.discussion {
                    index.project(i, c, d, page)
                }
                c.clone()
            })
            .collect();
        reply.rows = rows;
        Ok(reply)
    }
    pub(super) fn navigate_review(
        &mut self,
        key: ReviewKey,
        from: Option<&NavigationStop>,
        cue_id: Option<u64>,
        forward: bool,
        filter: Option<&ReviewFilter>,
        expanded: &[u32],
    ) -> Result<ReviewReply> {
        let cue_time = self
            .loaded
            .as_ref()
            .and_then(|l| {
                l.editor
                    .document()
                    .cues()
                    .iter()
                    .find(|c| Some(c.id().0) == cue_id)
            })
            .map(|c| c.start().get());
        validate(filter)?;
        self.comparison(key)?;
        let job = self.review.job.as_ref().ok_or("Wait for comparison")?;
        let result = job.result.as_ref().ok_or("Wait for comparison")?;
        let index = job.threads.as_ref().ok_or("Wait for thread index")?;
        let stops = stops(result, filter, expanded, index);
        let rows: Vec<_> = stops.iter().map(|s| &result.changes[s.first]).collect();
        let removal = from.filter(|stop| stop.capture == key).and_then(|stop| {
            rows.iter().position(|c| {
                c.revised.is_empty()
                    && c.key == stop.change_key
                    && c.original
                        .first()
                        .is_some_and(|cue| cue.source_index == stop.source_index)
            })
        });
        let current = removal.or_else(|| {
            cue_id.and_then(|id| {
                stops.iter().position(|s| {
                    result.changes[s.first..s.end]
                        .iter()
                        .any(|c| c.revised.iter().any(|cue| cue.cue_id == id))
                })
            })
        });
        let next = match current {
            Some(i) => {
                if forward {
                    i.checked_add(1).filter(|i| *i < rows.len())
                } else {
                    i.checked_sub(1)
                }
            }
            None => {
                let time = |c: &&engine::Change| {
                    c.revised
                        .first()
                        .or(c.original.first())
                        .map_or(0, |c| c.start_ms)
                };
                if forward {
                    rows.iter()
                        .position(|c| cue_time.is_none_or(|t| time(c) >= t))
                } else {
                    rows.iter()
                        .rposition(|c| cue_time.is_none_or(|t| time(c) <= t))
                }
            }
        };
        let mut reply = self.review_page(
            None,
            next.unwrap_or(0) as u32,
            if next.is_some() { 1 } else { 0 },
            filter,
            expanded,
        )?;
        reply.position = next.map(|i| i as u32 + 1);
        Ok(reply)
    }
}
