//! Additional delivery checks. Never change the structural verdict or its budget.
mod config;
mod lines;
use super::{GSI, Report, Status, TTI, Timecode};
use config::Rules;
pub use config::{MAX_PROFILE_BYTES, Profile};
use serde::Serialize;
use std::sync::atomic::AtomicBool;

pub const COLOURS: [&str; 8] = [
    "unused", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
];

impl Profile {
    pub fn check(&self, bytes: &[u8], cancelled: &AtomicBool) -> Option<ProfileReport> {
        let mut qc = Inspector {
            rules: &self.rules,
            delivery: Delivery::default(),
            cue: Cue::default(),
            row: Row::default(),
        };
        let structure = super::inspect(bytes, cancelled, Some(&mut qc))?;
        qc.check_tail(&structure, bytes.len(), self.last_picture);
        let delivery = qc.delivery;
        let status = match structure.status {
            Status::Passed if delivery.errors > 0 => Status::Failed,
            Status::Passed
                if matches!(delivery.tail, Tail::MissingLastPicture | Tail::Unavailable) =>
            {
                Status::Incomplete
            }
            other => other,
        };
        Some(ProfileReport {
            schema_version: 2,
            status,
            structure,
            delivery,
        })
    }
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Serialize)]
pub struct ProfileReport {
    pub schema_version: u32,
    pub status: Status,
    pub structure: Report,
    pub delivery: Delivery,
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Default, Serialize)]
pub struct Delivery {
    pub tail: Tail,
    pub tail_frames: Option<i32>,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub errors: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub warnings: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub omitted: usize,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub max_text_lines: usize,
    /// Visible lines by alpha colour index. A multicolour line may count in several bins.
    #[cfg_attr(feature = "specta", specta(type = [u32; 8]))]
    pub colour_lines: [usize; 8],
    pub diagnostics: Vec<Finding>,
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Tail {
    #[default]
    NotRequested,
    MissingLastPicture,
    Unavailable,
    Checked,
}

#[cfg_attr(feature = "specta", derive(specta::Type))]
#[derive(Clone, Debug, Serialize)]
pub struct Finding {
    pub code: &'static str,
    pub severity: &'static str,
    pub field: &'static str,
    #[cfg_attr(feature = "specta", specta(type = u32))]
    pub offset: usize,
    #[cfg_attr(feature = "specta", specta(type = Option<u32>))]
    pub block: Option<usize>,
    pub subtitle: Option<u16>,
    pub timecode: Option<String>,
    #[cfg_attr(feature = "specta", specta(type = Option<u32>))]
    pub line: Option<usize>,
    pub message: String,
}

#[derive(Default)]
struct Cue {
    number: u16,
    at: usize,
    times: Option<(Timecode, Option<Timecode>)>,
    characters: usize,
    lines: usize,
}

#[derive(Default)]
struct Row {
    colours: [bool; 8],
    height_error: bool,
    markup: bool,
    quote: bool,
}

pub(super) struct Inspector<'a> {
    rules: &'a Rules,
    delivery: Delivery,
    cue: Cue,
    row: Row,
}

impl Inspector<'_> {
    pub(super) fn begin(
        &mut self,
        number: u16,
        at: usize,
        times: Option<(Timecode, Option<Timecode>)>,
    ) {
        self.cue = Cue {
            number,
            at,
            times,
            ..Cue::default()
        };
        self.row = Row::default();
    }

    pub(super) fn end_cue(&mut self, fps: Option<u8>) {
        if let (Some(limit), Some((start, Some(end))), Some(fps)) =
            (self.rules.warn_cps_above, self.cue.times, fps)
        {
            let elapsed = frames(end, fps) - frames(start, fps);
            let count = self.cue.characters;
            if count * usize::from(fps) > elapsed as usize * usize::from(limit) {
                self.warning(
                    self.cue.at + 5,
                    "TCI",
                    "reading_speed",
                    format_args!(
                        "{count} characters in {elapsed} frames exceed {limit} characters/s"
                    ),
                );
            }
        }
    }

    fn check_tail(&mut self, structure: &Report, size: usize, last_picture: Option<[u8; 4]>) {
        let Some(min) = self.rules.min_tail_frames else {
            return;
        };
        self.delivery.tail = Tail::Unavailable;
        let Some((_, Some(end))) = self.cue.times else {
            return;
        };
        let fps = self.rules.fps;
        if self.cue.at + TTI != size
            || structure.fps != Some(fps)
            || structure.status != Status::Passed
        {
            return;
        }
        let Some(last) = last_picture else {
            self.delivery.tail = Tail::MissingLastPicture;
            return;
        };
        let margin = frames(Timecode(last), fps) - frames(end, fps);
        self.delivery.tail = Tail::Checked;
        self.delivery.tail_frames = Some(margin);
        if margin < min {
            self.error(
                self.cue.at + 9,
                "TCO",
                "tail_margin",
                format_args!("{margin} frames to last picture; need at least {min}"),
            );
        }
    }

    fn error(
        &mut self,
        offset: usize,
        field: &'static str,
        code: &'static str,
        message: impl std::fmt::Display,
    ) {
        self.delivery.errors += 1;
        self.record("error", offset, field, code, message);
    }

    fn warning(
        &mut self,
        offset: usize,
        field: &'static str,
        code: &'static str,
        message: impl std::fmt::Display,
    ) {
        self.delivery.warnings += 1;
        self.record("warning", offset, field, code, message);
    }

    fn record(
        &mut self,
        severity: &'static str,
        offset: usize,
        field: &'static str,
        code: &'static str,
        message: impl std::fmt::Display,
    ) {
        let delivery = &mut self.delivery;
        if delivery.diagnostics.len() == 100 {
            delivery.omitted += 1;
            return;
        }
        let block = offset.checked_sub(GSI).map(|pos| pos / TTI + 1);
        delivery.diagnostics.push(Finding {
            code,
            severity,
            field,
            offset,
            block,
            subtitle: block.map(|_| self.cue.number),
            timecode: self
                .cue
                .times
                .map(|(Timecode([h, m, s, f]), _)| format!("{h:02}:{m:02}:{s:02}:{f:02}")),
            line: (field == "TF").then_some(self.cue.lines + 1),
            message: message.to_string(),
        });
    }

    pub(super) fn header(&mut self, bytes: &[u8], report: &Report) {
        let rules = self.rules;
        if report.fps != Some(rules.fps) {
            self.error(
                3,
                "DFC",
                "cadence",
                format_args!("Expected {} fps", rules.fps),
            );
        }
        if let Some(lc) = &rules.language
            && !bytes[14..16].eq_ignore_ascii_case(lc.as_bytes())
        {
            self.error(14, "LC", "language", format_args!("Expected {lc}"));
        }
        if let Some(n) = rules.display_rows
            && std::str::from_utf8(&bytes[253..255])
                .ok()
                .and_then(|s| s.trim_matches(' ').parse::<u8>().ok())
                != Some(n)
        {
            self.error(
                253,
                "MNR",
                "display_rows",
                format_args!("Expected {n} display rows"),
            );
        }
        if let Some(tc) = &rules.programme_start
            && !bytes[256..264]
                .iter()
                .copied()
                .eq(tc.bytes().filter(|&b| b != b':'))
        {
            self.error(
                256,
                "TCP",
                "programme_start",
                format_args!("Expected programme start {tc}"),
            );
        }
        if rules.require_revision_number && &bytes[236..238] == b"  " {
            self.error(
                236,
                "RN",
                "missing_revision_number",
                "Expected a revision number",
            );
        }
        if rules.require_country && &bytes[274..277] == b"   " {
            self.error(274, "CO", "missing_country", "Expected a country code");
        }
        for (required, name, at) in [
            (rules.require_programme_title, "OPT", 16),
            (rules.require_episode_title, "OET", 48),
        ] {
            if required && bytes[at..at + 32].iter().all(|&b| b == b' ') {
                self.error(
                    at,
                    name,
                    "missing_title",
                    "Expected a non-empty original title",
                );
            }
        }
    }
}

fn frames(Timecode([h, m, s, f]): Timecode, fps: u8) -> i32 {
    ((i32::from(h) * 60 + i32::from(m)) * 60 + i32::from(s)) * i32::from(fps) + i32::from(f)
}
