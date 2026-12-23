use crate::Cue;

/// Project-only steps participate in the same Undo order without marking
/// the subtitle file dirty or rebuilding the video subtitle track.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct State {
    pub position: u64,
    pub subtitle: u64,
}

impl State {
    pub fn edited(position: u64) -> Self {
        Self {
            position,
            subtitle: position,
        }
    }
}

/// Absolute index in the document before the edit. Multiple spans are disjoint,
/// ascending and length-preserving, so their indices also apply after the edit.
pub(super) struct Span {
    pub index: usize,
    pub before: Box<[Cue]>,
    pub after: Box<[Cue]>,
}

impl Span {
    fn install(cues: &mut Vec<Cue>, index: usize, count: usize, after: Box<[Cue]>) -> Self {
        let before = cues
            .splice(index..index + count, after.iter().cloned())
            .collect();
        Self {
            index,
            before,
            after,
        }
    }

    pub fn undo(&self, cues: &mut Vec<Cue>) {
        cues.splice(
            self.index..self.index + self.after.len(),
            self.before.iter().cloned(),
        );
    }

    pub fn redo(&self, cues: &mut Vec<Cue>) {
        cues.splice(
            self.index..self.index + self.before.len(),
            self.after.iter().cloned(),
        );
    }

    pub fn rollback(self, cues: &mut Vec<Cue>) {
        cues.splice(self.index..self.index + self.after.len(), self.before);
    }
}

/// Install only changed runs. Structural edits keep one prefix/suffix-trimmed
/// replacement, which may change length. No other span then needs rebasing.
pub(super) fn install_spans(
    cues: &mut Vec<Cue>,
    index: usize,
    count: usize,
    after: Vec<Cue>,
    batch: bool,
) -> Box<[Span]> {
    let before = &cues[index..index + count];
    let prefix = before
        .iter()
        .zip(&after)
        .take_while(|(a, b)| a == b)
        .count();
    let suffix = before[prefix..]
        .iter()
        .rev()
        .zip(after[prefix..].iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let mut remaining = after.len() - prefix - suffix;
    let removed = count - prefix - suffix;
    if remaining == 0 && removed == 0 {
        return Box::default();
    }
    let mut index = index + prefix;
    let mut proposal = after.into_iter();
    if prefix > 0 {
        proposal.nth(prefix - 1);
    }
    // Equal edges already have matching IDs. Only the trimmed middle can
    // distinguish a positional batch from a same-length structural replacement.
    let single_span = !batch
        || remaining <= 1
        || removed != remaining
        || !before[prefix..prefix + removed]
            .iter()
            .map(Cue::id)
            .eq(proposal.as_slice()[..remaining].iter().map(Cue::id));
    if single_span {
        let after = proposal.take(remaining).collect();
        return Box::new([Span::install(cues, index, removed, after)]);
    }

    let mut spans = Vec::new();
    while remaining > 0 {
        let run = cues[index..index + remaining]
            .iter()
            .zip(proposal.as_slice())
            .position(|(a, b)| a == b)
            .unwrap_or(remaining);
        let after = proposal.by_ref().take(run).collect();
        spans.push(Span::install(cues, index, run, after));
        index += run;
        remaining -= run;
        let gap = cues[index..index + remaining]
            .iter()
            .zip(proposal.as_slice())
            .take_while(|(a, b)| a == b)
            .count();
        if gap > 0 {
            proposal.nth(gap - 1);
            index += gap;
            remaining -= gap;
        }
    }
    spans.into_boxed_slice()
}

pub(super) struct Change<P> {
    pub spans: Box<[Span]>,
    pub before_state: State,
    pub after_state: State,
    pub properties: Option<Box<(P, P)>>,
    pub bytes: usize,
}

impl<P> Change<P> {
    pub fn new(
        spans: Box<[Span]>,
        before_state: State,
        after_state: State,
        properties: Option<Box<(P, P)>>,
    ) -> Self {
        let mut change = Self {
            spans,
            before_state,
            after_state,
            properties,
            bytes: 0,
        };
        change.bytes = change.estimated_bytes();
        change
    }

    pub fn estimated_bytes(&self) -> usize {
        let cues = self
            .spans
            .iter()
            .flat_map(|span| span.before.iter().chain(&span.after));
        size_of::<Self>()
            + size_of_val(&*self.spans)
            + cues
                .map(|cue| size_of::<Cue>() + cue.text.capacity())
                .sum::<usize>()
            + self.properties.as_deref().map_or(0, size_of_val)
    }
}
