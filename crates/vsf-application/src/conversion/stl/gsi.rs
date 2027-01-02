//! Editorial fields in the General Subtitle Information block (Tech 3264-E, Table 1).
use super::{ConversionReport, GSI, Severity, StlSettings};
use time::{Date, Month};
use unicode_normalization::UnicodeNormalization;

// IBM PC multilingual page 850, in byte order from 80 to FF. Unlike the TTI
// alphabet this has no floating accents, and is not Windows-1252.
const HIGH: &str = concat!(
    "ÇüéâäàåçêëèïîìÄÅ",
    "ÉæÆôöòûùÿÖÜø£Ø×ƒ",
    "áíóúñÑªº¿®¬½¼¡«»",
    "░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐",
    "└┴┬├─┼ãÃ╚╔╩╦╠═╬¤",
    "ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀",
    "ÓßÔÒõÕµþÞÚÛÙýÝ¯´",
    "\u{ad}±‗¾¶§÷¸°¨·¹³²■\u{a0}",
);

fn editorial(value: &str, target: &mut [u8]) -> Result<(), String> {
    // Bound normalization even for pathological runs of combining marks.
    if value.len() > target.len() * 4 * 4 {
        return Err("Maximum 32 CP850 bytes.".into());
    }
    for (index, c) in value.nfc().enumerate() {
        let slot = target.get_mut(index).ok_or("Maximum 32 CP850 bytes.")?;
        *slot = if (' '..='~').contains(&c) {
            c as u8
        } else {
            HIGH.chars()
                .position(|ch| ch == c)
                .map(|n| 0x80 + n as u8)
                .ok_or_else(|| format!("U+{:04X} is not printable in CP850.", c as u32))?
        };
    }
    Ok(())
}

fn digits(s: &str, width: usize) -> bool {
    s.len() == width && s.bytes().all(|b| b.is_ascii_digit())
}

fn date(value: &str) -> Option<String> {
    if value.len() != 10 {
        return None;
    }
    let (year, rest) = value.split_once('-')?;
    let (month, day) = rest.split_once('-')?;
    if !digits(year, 4) || !digits(month, 2) || !digits(day, 2) {
        return None;
    }
    let month_number = Month::try_from(month.parse::<u8>().ok()?).ok()?;
    Date::from_calendar_date(year.parse().ok()?, month_number, day.parse().ok()?).ok()?;
    Some(format!("{}{month}{day}", &year[2..]))
}

fn programme_start(value: &str) -> Option<String> {
    if value.len() != 11 {
        return None;
    }
    let mut parts = value.split(':');
    for limit in [24, 60, 60, 25] {
        let part = parts.next()?;
        if !digits(part, 2) || part.parse::<u8>().ok()? >= limit {
            return None;
        }
    }
    Some(value.replace(':', ""))
}

pub(super) fn first_in(bytes: &mut [u8], [h, m, s, f]: [u8; 4], report: &mut ConversionReport) {
    bytes[264..272].copy_from_slice(format!("{h:02}{m:02}{s:02}{f:02}").as_bytes());
    if bytes[256..264] > bytes[264..272] {
        invalid(
            report,
            "TCP",
            "Programme start must not follow the first in-cue.",
        );
    }
}

fn invalid(report: &mut ConversionReport, field: &str, reason: &str) {
    report.issue(
        "stl_gsi",
        Severity::Blocked,
        "Correct the STL header fields before export.",
        1,
        None,
        &format!("{field}: {reason}"),
    );
}

pub(super) fn header(count: usize, s: &StlSettings, report: &mut ConversionReport) -> Vec<u8> {
    let mut bytes = vec![b' '; GSI];
    bytes[..16].copy_from_slice(b"850STL25.0110000");
    bytes[238..264].copy_from_slice(format!("{count:05}{count:05}0014023100000000").as_bytes());
    bytes[272..274].copy_from_slice(b"11");
    let mut configured = false;
    for (field, start, value) in [
        ("OPT", 16, &s.original_title),
        ("OET", 48, &s.episode_title),
        ("TPT", 80, &s.translated_title),
        ("TN", 144, &s.translator),
        ("PUB", 277, &s.publisher),
    ] {
        configured |= !value.is_empty();
        if let Err(reason) = editorial(value, &mut bytes[start..start + 32]) {
            invalid(report, field, &reason);
        }
    }
    for (field, range, value, encoded, expected) in [
        (
            "LC",
            14..16,
            &s.language,
            (s.language.len() == 2 && s.language.bytes().all(|b| b.is_ascii_hexdigit()))
                .then(|| s.language.to_ascii_uppercase()),
            "Expected two hexadecimal digits.",
        ),
        (
            "CO",
            274..277,
            &s.country,
            (s.country.len() == 3 && s.country.bytes().all(|b| b.is_ascii_alphabetic()))
                .then(|| s.country.to_ascii_uppercase()),
            "Expected three ASCII letters.",
        ),
        (
            "CD",
            224..230,
            &s.creation_date,
            date(&s.creation_date),
            "Expected YYYY-MM-DD.",
        ),
        (
            "RD",
            230..236,
            &s.revision_date,
            date(&s.revision_date),
            "Expected YYYY-MM-DD.",
        ),
        (
            "RN",
            236..238,
            &s.revision_number,
            digits(&s.revision_number, 2).then(|| s.revision_number.clone()),
            "Expected two decimal digits.",
        ),
        (
            "TCP",
            256..264,
            &s.programme_start,
            programme_start(&s.programme_start),
            "Expected HH:MM:SS:FF at 25 fps.",
        ),
    ] {
        if value.is_empty() {
            continue;
        }
        configured = true;
        if let Some(encoded) = encoded {
            bytes[range].copy_from_slice(encoded.as_bytes());
        } else {
            invalid(report, field, expected);
        }
    }
    if configured {
        report.issue(
            "stl_header",
            Severity::Notice,
            "STL25.01, teletext level 1, CCT 00. Review the supplied header with the recipient.",
            1,
            None,
            "",
        );
    } else {
        report.issue("stl_profile",Severity::Notice,"STL25.01, teletext level 1, CCT 00. Language unspecified, program timecode zero, no editorial metadata. Review with the recipient.",1,None,"");
    }
    bytes
}

// The structural reader already checked numeric fields, dates, and ASCII times.
// Match its YY interpretation and normalize space-padded RN for the editor.
pub(super) fn settings(header: &[u8]) -> StlSettings {
    let decode = |bytes: &[u8]| {
        bytes
            .iter()
            .map(|&b| match b {
                0..=127 => char::from(b),
                _ => HIGH
                    .chars()
                    .nth(usize::from(b - 128))
                    .expect("complete CP850 table"),
            })
            .collect::<String>()
            .trim_end_matches(' ')
            .to_owned()
    };
    let date = |start| {
        let ymd = decode(&header[start..start + 6]);
        if ymd.is_empty() {
            ymd
        } else {
            format!("20{}-{}-{}", &ymd[..2], &ymd[2..4], &ymd[4..])
        }
    };
    let revision = decode(&header[236..238]);
    StlSettings {
        language: decode(&header[14..16]).to_ascii_uppercase(),
        original_title: decode(&header[16..48]),
        episode_title: decode(&header[48..80]),
        translated_title: decode(&header[80..112]),
        translator: decode(&header[144..176]),
        creation_date: date(224),
        revision_date: date(230),
        revision_number: if revision.is_empty() {
            revision
        } else {
            format!("{:0>2}", revision.trim())
        },
        programme_start: header[256..264]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| decode(pair))
            .collect::<Vec<_>>()
            .join(":"),
        country: decode(&header[274..277]).to_ascii_uppercase(),
        publisher: decode(&header[277..309]),
        placements: Vec::new(),
    }
}

/// Start from the validated original, replacing only changed fields. This also
/// keeps unknown editorial metadata, user bytes and noncanonical padding intact.
pub(super) fn merge(
    encoded: &mut Vec<u8>,
    original: &[u8],
    current: &StlSettings,
    count_changed: bool,
) {
    let old = settings(original);
    let mut merged = original.to_vec();
    for (range, changed) in [
        (14..16, old.language != current.language),
        (16..48, old.original_title != current.original_title),
        (48..80, old.episode_title != current.episode_title),
        (80..112, old.translated_title != current.translated_title),
        (144..176, old.translator != current.translator),
        (224..230, old.creation_date != current.creation_date),
        (230..236, old.revision_date != current.revision_date),
        (236..238, old.revision_number != current.revision_number),
        (238..248, count_changed),
        (256..264, old.programme_start != current.programme_start),
        (274..277, old.country != current.country),
        (277..309, old.publisher != current.publisher),
    ] {
        if changed {
            merged[range.clone()].copy_from_slice(&encoded[range]);
        }
    }
    *encoded = merged;
}
