//! Review only. Call on a worker with accepted subtitle snapshots. No draft,
//! file paths, write authority or automatic choice of matching cues.
use super::{
    ApprovedCue, Direction, Group, Pair, Publication, Record, Snapshot, Speaker, encode,
    records::{MAX_GROUP_CUES, label},
};
use crate::{
    Result,
    translation::{
        self, MAX_READING_BYTES, Offset, Reference, SpeakerEvidence, TranslationLanguages,
    },
};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{Read, Seek},
};
use subtitle_core::Cue;
use subtitle_formats::{Format, Parsed};

/// One consistent capture. The owner must discard it on a document, revision,
/// reference, offset, language, selection or attachment change.
pub struct Review<'a> {
    pub reference: &'a Reference,
    pub target: &'a Parsed,
    pub target_revision: u64,
    pub offset: Offset,
    pub languages: &'a TranslationLanguages,
    pub episode: &'a str,
}

/// Unit in place of a record ID makes it impossible to put a proposal in a
/// snapshot. Keep the same cue and provenance fields as a saved pair.
pub struct Proposal(Pair<()>);

impl Review<'_> {
    /// Explicit zero-based positions in file order. Even a non-overlapping
    /// correction is valid. Never follow an overlap to add another cue.
    pub fn propose(
        &self,
        source: &[usize],
        target: &[usize],
        mut checkpoint: impl FnMut() -> Result<()>,
    ) -> Result<Proposal> {
        checkpoint()?;
        let (Some(from), Some(to)) = (&self.languages.source, &self.languages.target) else {
            return Err("Both subtitle languages are required for pair review".into());
        };
        if !label(self.episode, 1024) {
            return Err("Invalid translation episode or series label".into());
        }
        let source = group(
            self.reference.format(),
            self.reference.cues(),
            source,
            |i| self.reference.speakers(i),
            &mut checkpoint,
        )?;
        let target = group(
            self.target.source.format(),
            self.target.document.cues(),
            target,
            |i| translation::speakers(self.target, i),
            &mut checkpoint,
        )?;
        checkpoint()?;
        Ok(Proposal(Pair {
            id: (),
            direction: Direction {
                source: from.clone(),
                target: to.clone(),
            },
            episode: self.episode.to_owned(),
            reference_sha256: self.reference.fingerprint().to_owned(),
            reference_codec: self.reference.decoding().codec,
            offset_ms: self.offset.get(),
            target_revision: self.target_revision,
            source,
            target,
        }))
    }
}

fn group<'a>(
    format: Format,
    cues: &[Cue],
    positions: &[usize],
    speakers: impl Fn(usize) -> Result<SpeakerEvidence<'a>>,
    checkpoint: &mut impl FnMut() -> Result<()>,
) -> Result<Group> {
    if !(1..=MAX_GROUP_CUES).contains(&positions.len())
        || positions.windows(2).any(|p| p[0] >= p[1])
    {
        return Err("Select 1–64 different cues in file order".into());
    }
    let mut group = Group {
        format,
        cues: Vec::with_capacity(positions.len()),
    };
    let mut remaining = MAX_READING_BYTES;
    let mut copy = |text: &str| -> Result<String> {
        remaining = remaining
            .checked_sub(text.len())
            .ok_or("Translation group exceeds 64 KiB")?;
        Ok(text.to_owned())
    };
    for &i in positions {
        checkpoint()?;
        let cue = cues
            .get(i)
            .ok_or("Selected translation cue no longer exists")?;
        let text = copy(cue.text())?;
        let speakers = match speakers(i) {
            // An ambiguous voice makes just this cue's attribution unavailable.
            Err(_) if format == Format::WebVtt => None,
            Err(error) => return Err(error),
            Ok(SpeakerEvidence::Unavailable) => None,
            Ok(SpeakerEvidence::Absent) => Some(Vec::new()),
            Ok(SpeakerEvidence::Present(values)) => {
                if values.len() > 64 {
                    return Err("Too many speakers in selected cue".into());
                }
                let mut evidence = Vec::with_capacity(values.len());
                for s in values {
                    evidence.push(Speaker {
                        origin: s.origin,
                        value: copy(s.value)?,
                    });
                }
                Some(evidence)
            }
        };
        group.cues.push(ApprovedCue {
            index: u32::try_from(i).map_err(|_| "Invalid translation cue position")?,
            cue_id: cue.id().0,
            start_ms: cue.start().get(),
            end_ms: cue.end().get(),
            text,
            speakers,
        });
    }
    group.validate()?;
    Ok(group)
}

impl Proposal {
    pub fn evidence(&self) -> &Pair<()> {
        &self.0
    }

    /// Only after explicit human approval and rechecking the captured state.
    /// The snapshot writer still enforces ID uniqueness and encoded size.
    pub fn approve(self, id: String) -> Result<Record> {
        if !super::valid_id(&id) {
            return Err("Invalid translation memory record ID".into());
        }
        let p = self.0;
        let record = Record::Pair(Pair {
            id,
            direction: p.direction,
            episode: p.episode,
            reference_sha256: p.reference_sha256,
            reference_codec: p.reference_codec,
            offset_ms: p.offset_ms,
            target_revision: p.target_revision,
            source: p.source,
            target: p.target,
        });
        if encode(&record)?.len() > super::MAX_LINE {
            return Err("Translation memory line exceeds 256 KiB".into());
        }
        Ok(record)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Comparison {
    New,
    Alternative,
    SameWording,
    Duplicate,
}

type Key = [u8; 32];

/// Exact raw wording, including cue boundaries. No normalization, case folding,
/// fuzzy matching or speaker inference. These are transient review hints.
struct Keys {
    source: Key,
    wording: Key,
    occurrence: Key,
}

fn key(value: &impl serde::Serialize) -> Result<Key> {
    Ok(Sha256::digest(encode(value)?).into())
}

impl Keys {
    fn new<Id>(pair: &Pair<Id>) -> Result<Self> {
        fn wording(group: &Group) -> Vec<&str> {
            group.cues.iter().map(|cue| cue.text.as_str()).collect()
        }
        fn location(group: &Group) -> impl serde::Serialize + '_ {
            let cues = group
                .cues
                .iter()
                .map(|c| (c.start_ms, c.end_ms, &c.speakers))
                .collect::<Vec<_>>();
            (group.format.extension(), cues)
        }
        let source = key(&(&pair.direction, wording(&pair.source)))?;
        let wording = key(&(source, wording(&pair.target)))?;
        // Source positions distinguish identical cues in the fingerprinted
        // reference. An earlier target split can shift every later position.
        // Store those positions, IDs and revision, but ignore them here.
        let occurrence = key(&(
            wording,
            &pair.episode,
            &pair.reference_sha256,
            pair.reference_codec,
            pair.offset_ms,
            pair.source.cues.iter().map(|c| c.index).collect::<Vec<_>>(),
            location(&pair.source),
            location(&pair.target),
        ))?;
        Ok(Self {
            source,
            wording,
            occurrence,
        })
    }
}

/// Disposable comparison index for one validated memory. Build once per
/// review, independent of the number of proposed groups.
pub struct Index {
    publication: Publication,
    digest: Key,
    sources: HashSet<Key>,
    wording: HashSet<Key>,
    occurrences: HashSet<Key>,
}

impl<R: Read + Seek> Snapshot<R> {
    pub fn review_index(&mut self, mut checkpoint: impl FnMut() -> Result<()>) -> Result<Index> {
        let mut index = Index {
            publication: self.publication().clone(),
            digest: self.digest(),
            sources: HashSet::new(),
            wording: HashSet::new(),
            occurrences: HashSet::new(),
        };
        for i in 0..self.record_count() {
            checkpoint()?;
            if let Record::Pair(pair) = self.get(i)? {
                let keys = Keys::new(&pair)?;
                index.sources.insert(keys.source);
                index.wording.insert(keys.wording);
                index.occurrences.insert(keys.occurrence);
            }
        }
        checkpoint()?;
        Ok(index)
    }
}

impl Index {
    pub fn publication(&self) -> &Publication {
        &self.publication
    }

    pub fn digest(&self) -> Key {
        self.digest
    }

    pub fn compare(&self, proposal: &Proposal) -> Result<Comparison> {
        let keys = Keys::new(proposal.evidence())?;
        Ok(if self.occurrences.contains(&keys.occurrence) {
            Comparison::Duplicate
        } else if self.wording.contains(&keys.wording) {
            Comparison::SameWording
        } else if self.sources.contains(&keys.source) {
            Comparison::Alternative
        } else {
            Comparison::New
        })
    }
}
