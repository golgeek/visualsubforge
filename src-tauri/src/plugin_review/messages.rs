//! Optional display metadata is untrusted. Keep it separate from the
//! application proposal and bind it to the validated results of one worker.
use super::FiniteF64;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use vsf_application::{plugin_files::Catalogs, plugins::Proposal};

#[derive(Clone, Deserialize, Serialize, specta::Type)]
#[serde(untagged)]
enum Argument {
    Number(FiniteF64),
    Text(String),
}

#[derive(Clone, Deserialize, Serialize, specta::Type)]
#[serde(deny_unknown_fields)]
struct Message {
    key: String,
    args: BTreeMap<String, Argument>,
}

fn valid_key(key: &str) -> bool {
    (1..=128).contains(&key.len())
        && !key.as_bytes()[0].is_ascii_digit()
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'$'))
}

impl Message {
    fn valid(&self) -> bool {
        valid_key(&self.key)
            && self.args.len() <= 16
            && self.args.iter().all(|(name, arg)| {
                name.len() <= 64
                    && valid_key(name)
                    && match arg {
                        Argument::Text(s) => s.len() <= 1024 && name != "count",
                        Argument::Number(n) => {
                            n.get().abs() <= 9_007_199_254_740_991.0
                                && (name != "count" || (n.get() >= 0.0 && n.get().fract() == 0.0))
                        }
                    }
            })
    }
}

#[derive(Clone, Default, Deserialize, Serialize, specta::Type)]
#[serde(deny_unknown_fields)]
struct Messages {
    status: Option<Message>,
    columns: Vec<Option<String>>,
    findings: BTreeMap<String, Message>,
}

#[derive(Clone, Serialize, specta::Type)]
pub(crate) struct Localization {
    catalogs: Catalogs,
    messages: Messages,
}

impl Localization {
    pub(crate) fn new(
        catalogs: Catalogs,
        hints: Option<serde_json::Value>,
        proposal: &Proposal,
    ) -> Option<Self> {
        if catalogs.is_empty() {
            return None;
        }
        let mut messages: Messages = hints
            .filter(|value| serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= 65536))
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default();
        let general = proposal.general();
        messages.status = messages
            .status
            .filter(|s| s.valid() && general.is_some_and(|g| !g.status.is_empty()));
        let mut ids = BTreeSet::new();
        if messages.columns.len() != general.map_or(0, |g| g.columns.len())
            || messages
                .columns
                .iter()
                .flatten()
                .any(|id| !valid_key(id) || !ids.insert(id))
        {
            messages.columns.clear();
        }
        messages.findings.retain(|_, message| message.valid());
        Some(Self { catalogs, messages })
    }

    pub(crate) fn page(&self, proposal: &Proposal, offset: u32, limit: u32) -> Self {
        let findings = proposal
            .findings()
            .iter()
            .skip(offset as usize)
            .take(limit as usize)
            .filter_map(|row| {
                self.messages
                    .findings
                    .get(&row.cue_id)
                    .map(|message| (row.cue_id.clone(), message.clone()))
            })
            .collect();
        Self {
            catalogs: self.catalogs.clone(),
            messages: Messages {
                status: self.messages.status.clone(),
                columns: self.messages.columns.clone(),
                findings,
            },
        }
    }
}
