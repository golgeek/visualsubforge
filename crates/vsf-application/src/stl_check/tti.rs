//! TTI header and ordering (Tech 3264-E §4.3). No subtitle text is retained.
use super::{GSI, Report, Timecode, gsi::Header};

#[derive(Default)]
pub(super) struct Sequence {
    previous_sn: Option<u16>,
    group: Option<u8>,
    extension: Option<u16>,
    previous_time: Option<(Timecode, Timecode)>,
}

impl Sequence {
    pub(super) fn check(
        &mut self,
        b: &[u8],
        at: usize,
        h: &Header,
        report: &mut Report,
        mut delivery: Option<&mut super::profile::Inspector<'_>>,
    ) {
        let sn = u16::from_le_bytes([b[1], b[2]]);
        let continuation = self.extension == Some(sn);
        if !continuation {
            if let Some(last) = self.previous_sn
                && last.checked_add(1) != Some(sn)
            {
                report.error(
                    at + 1,
                    "SN",
                    "subtitle_order",
                    format_args!("Subtitle {sn} does not follow {last}"),
                );
            }
            self.previous_sn = Some(sn);
        }
        if self.group.is_some_and(|group| group != b[0]) {
            report.unsupported(
                at,
                "SGN",
                "Multiple subtitle groups require separate timelines",
            );
            self.previous_time = None;
        }
        self.group = Some(b[0]);
        self.extension = (b[3] != 0xff).then_some(sn);
        match b[3] {
            0xf0..=0xfd => report.error(at + 3, "EBN", "reserved_ebn", "Reserved extension number"),
            0xff => (),
            _ => report.unsupported(
                at + 3,
                "EBN",
                "Only single-block subtitles (FF) are checked",
            ),
        }
        // In a set only the first header is authoritative; FE may be opaque user data.
        if continuation || b[3] != 0xff {
            self.previous_time = None;
            return;
        }
        match b[4] {
            0 => (),
            1..=3 => report.unsupported(at + 4, "CS", "Cumulative subtitles are not checked"),
            _ => report.error(
                at + 4,
                "CS",
                "invalid_cs",
                "Expected cumulative status 0 to 3",
            ),
        }
        match b[15] {
            0 => (),
            1 => report.unsupported(at + 15, "CF", "Comment blocks are not checked"),
            _ => report.error(at + 15, "CF", "invalid_cf", "Expected comment flag 0 or 1"),
        }
        if b[15] == 1 || b[4] != 0 {
            self.previous_time = None;
            return;
        }
        let times = if h.timed {
            self.timing(b, at, h, report)
        } else {
            None
        };
        if let Some(qc) = delivery.as_deref_mut() {
            qc.begin(sn, at, times);
        }
        if h.level_one && !(1..=23).contains(&b[13]) {
            report.error(
                at + 13,
                "VP",
                "invalid_vp",
                "Expected a teletext position from 1 to 23",
            );
        }
        if b[14] > 3 {
            report.error(
                at + 14,
                "JC",
                "invalid_jc",
                "Expected justification code 0 to 3",
            );
        }
        super::text::check(b, at, h, report, delivery.as_deref_mut());
        if let Some(qc) = delivery {
            qc.end_cue(report.fps);
        }
    }

    fn timing(
        &mut self,
        b: &[u8],
        at: usize,
        h: &Header,
        report: &mut Report,
    ) -> Option<(Timecode, Option<Timecode>)> {
        let start = Timecode::checked([b[5], b[6], b[7], b[8]], at + 5, 1, "TCI", report);
        let end = Timecode::checked([b[9], b[10], b[11], b[12]], at + 9, 1, "TCO", report);
        let start = start?;
        if at == GSI && h.first_in.is_some_and(|first| first != start) {
            report.error(
                264,
                "TCF",
                "first_in",
                "First in-cue must equal the first TTI start",
            );
        }
        if let Some((prev_start, prev_end)) = self.previous_time {
            if start < prev_start {
                report.error(
                    at + 5,
                    "TCI",
                    "time_order",
                    "Start precedes the previous start",
                );
            } else if start < prev_end {
                report.error(
                    at + 5,
                    "TCI",
                    "overlap",
                    "Non-cumulative subtitle overlaps the previous subtitle",
                );
            }
        }
        if let Some(end) = end {
            if start >= end {
                report.error(
                    at + 9,
                    "TCO",
                    "duration",
                    "End must be after start within the same day",
                );
            }
            self.previous_time = Some((start, end));
        }
        // Diagnostics need only a valid start; speed and tail checks need a usable end too.
        Some((start, end.filter(|end| start < *end)))
    }
}
