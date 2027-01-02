//! Header offsets and decimal field widths follow Tech 3264-E, Table 1.
use super::{Report, Timecode};
use time::{Date, Month};

pub(super) struct Header {
    pub first_in: Option<Timecode>,
    pub timed: bool,
    pub level_one: bool,
    pub latin: bool,
    pub mnc: Option<usize>,
    pub mnr: Option<usize>,
}

pub(super) fn check(h: &[u8], report: &mut Report) -> Header {
    match &h[..3] {
        b"437" | b"850" | b"860" | b"863" | b"865" => (),
        page if page.iter().all(u8::is_ascii_digit) => report.unsupported(
            0,
            "CPN",
            "National code page outside the five exchange pages",
        ),
        _ => report.error(
            0,
            "CPN",
            "invalid_cpn",
            "Expected a three-digit DOS code page",
        ),
    }
    report.fps = match &h[3..11] {
        b"STL25.01" => Some(25),
        b"STL30.01" => Some(30),
        _ => {
            report.error(3, "DFC", "invalid_dfc", "Expected STL25.01 or STL30.01");
            None
        }
    };
    match h[11] {
        b'1' => (),
        b' ' | b'0' | b'2' => report.unsupported(11, "DSC", "Only Level-1 teletext (1) is checked"),
        _ => report.error(11, "DSC", "invalid_dsc", "Undefined display standard"),
    }
    match &h[12..14] {
        b"00" => (),
        b"01" | b"02" | b"03" | b"04" => {
            report.unsupported(12, "CCT", "Only the Latin table (00) is checked")
        }
        _ => report.error(12, "CCT", "invalid_cct", "Undefined character code table"),
    }
    match std::str::from_utf8(&h[14..16])
        .ok()
        .filter(|s| s.bytes().all(|c| c.is_ascii_hexdigit()))
        .and_then(|s| u8::from_str_radix(s, 16).ok())
    {
        Some(0..=0x2b | 0x45..=0x7f) => (),
        Some(0x2c..=0x3f) => report.unsupported(14, "LC", "National language code"),
        _ => report.error(
            14,
            "LC",
            "invalid_lc",
            "Expected a language code from Appendix 3",
        ),
    }
    for (name, start, end) in [
        ("OPT", 16, 48),
        ("OET", 48, 80),
        ("TPT", 80, 112),
        ("TET", 112, 144),
        ("TN", 144, 176),
        ("TCD", 176, 208),
        ("SLR", 208, 224),
        ("PUB", 277, 309),
        ("EN", 309, 341),
        ("ECD", 341, 373),
    ] {
        if let Some(pos) = h[start..end].iter().position(u8::is_ascii_control) {
            report.error(
                start + pos,
                name,
                "gsi_control",
                "Expected printable metadata or space padding",
            );
        }
    }
    for (name, start) in [("CD", 224), ("RD", 230)] {
        let date = &h[start..start + 6];
        if date != b"      " && !valid_date(date) {
            report.error(start, name, "invalid_date", "Expected YYMMDD or spaces");
        }
    }
    if &h[236..238] != b"  " {
        decimal(h, 236, 2, "RN", report);
    }
    for (name, start, width, actual) in [
        ("TNB", 238, 5, report.blocks),
        ("TNS", 243, 5, report.subtitles),
        ("TNG", 248, 3, report.groups),
    ] {
        if let Some(count) = decimal(h, start, width, name, report) {
            if name == "TNG" && count > 255 {
                report.error(start, name, "group_limit", "Expected at most 255 groups");
            } else if h[272] == b'1' && count != actual {
                report.error(
                    start,
                    name,
                    "count_mismatch",
                    format_args!("Declared {count}, found {actual}"),
                );
            }
        }
    }
    let mnc = decimal(h, 251, 2, "MNC", report);
    let mnr = decimal(h, 253, 2, "MNR", report);
    for (name, start, limit) in [("MNC", 251, mnc), ("MNR", 253, mnr)] {
        if limit == Some(0) {
            report.error(
                start,
                name,
                "zero_limit",
                "A display limit must be positive for visible subtitles",
            );
        }
    }
    match h[255] {
        b'1' => (),
        b'0' => report.unsupported(255, "TCS", "Timecodes not intended for use"),
        _ => report.error(255, "TCS", "invalid_tcs", "Expected timecode status 0 or 1"),
    }
    match h[272] {
        b'1' => (),
        b'2'..=b'9' => report.unsupported(
            272,
            "TND",
            "Multi-disk lists cannot be checked in isolation",
        ),
        _ => report.error(272, "TND", "invalid_tnd", "Expected a disk count of 1 to 9"),
    }
    if !matches!(h[273], b'1'..=b'9') || h[273] > h[272] {
        report.error(
            273,
            "DSN",
            "invalid_dsn",
            "Disk number must be between 1 and TND",
        );
    }
    if &h[274..277] != b"   " && !country_code(&h[274..277]) {
        report.error(
            274,
            "CO",
            "invalid_co",
            "Expected a country code (ISO 3166 alpha-3 or EBU Appendix 4) or spaces",
        );
    }
    if let Some(pos) = h[373..448].iter().position(|&b| b != b' ') {
        report.error(
            373 + pos,
            "spare",
            "gsi_padding",
            "Unused GSI bytes must be spaces",
        );
    }
    let timed = h[255] == b'1' && report.fps.is_some();
    let mut first_in = None;
    if timed {
        let start = timecode(h, 256, "TCP", report);
        first_in = timecode(h, 264, "TCF", report);
        if let (Some(tcp), Some(tcf)) = (start, first_in)
            && tcp > tcf
        {
            report.error(
                256,
                "TCP",
                "programme_start",
                "Programme starts after the first in-cue",
            );
        }
    }
    Header {
        // TCF describes the whole list, not the first subtitle on every disk (§4.2.2).
        first_in: first_in.filter(|_| h[273] == b'1'),
        timed,
        level_one: h[11] == b'1',
        latin: &h[12..14] == b"00",
        mnc,
        mnr,
    }
}

fn country_code(value: &[u8]) -> bool {
    // UN M49, ISO-alpha3 column, plus the non-bracketed country codes in
    // Tech 3264-E Appendix 4 not in M49. Exclude private and escape codes.
    const M49: &str = "
        ABW AFG AGO AIA ALA ALB AND ARE ARG ARM ASM ATA ATF ATG AUS AUT AZE BDI BEL BEN
        BES BFA BGD BGR BHR BHS BIH BLM BLR BLZ BMU BOL BRA BRB BRN BTN BVT BWA CAF CAN
        CCK CHE CHL CHN CIV CMR COD COG COK COL COM CPV CRI CUB CUW CXR CYM CYP CZE DEU
        DJI DMA DNK DOM DZA ECU EGY ERI ESH ESP EST ETH FIN FJI FLK FRA FRO FSM GAB GBR
        GEO GGY GHA GIB GIN GLP GMB GNB GNQ GRC GRD GRL GTM GUF GUM GUY HKG HMD HND HRV
        HTI HUN IDN IMN IND IOT IRL IRN IRQ ISL ISR ITA JAM JEY JOR JPN KAZ KEN KGZ KHM
        KIR KNA KOR KWT LAO LBN LBR LBY LCA LIE LKA LSO LTU LUX LVA MAC MAF MAR MCO MDA
        MDG MDV MEX MHL MKD MLI MLT MMR MNE MNG MNP MOZ MRT MSR MTQ MUS MWI MYS MYT NAM
        NCL NER NFK NGA NIC NIU NLD NOR NPL NRU NZL OMN PAK PAN PCN PER PHL PLW PNG POL
        PRI PRK PRT PRY PSE PYF QAT REU ROU RUS RWA SAU SDN SEN SGP SGS SHN SJM SLB SLE
        SLV SMR SOM SPM SRB SSD STP SUR SVK SVN SWE SWZ SXM SYC SYR TCA TCD TGO THA TJK
        TKL TKM TLS TON TTO TUN TUR TUV TZA UGA UKR UMI URY USA UZB VAT VCT VEN VGB VIR
        VNM VUT WLF WSM YEM ZAF ZMB ZWE";
    const APPENDIX_4: &str = "ANT ATN BUR BYS CSK DDR DHM NTZ ROM SUN TMP TWN YMD YUG ZAR";
    M49.split_ascii_whitespace()
        .chain(APPENDIX_4.split_ascii_whitespace())
        .any(|code| value.eq_ignore_ascii_case(code.as_bytes()))
}

fn timecode(h: &[u8], start: usize, field: &'static str, report: &mut Report) -> Option<Timecode> {
    let raw = &h[start..start + 8];
    if let Some(pos) = raw.iter().position(|b| !b.is_ascii_digit()) {
        report.error(
            start + pos,
            field,
            "invalid_timecode",
            "Expected ASCII HHMMSSFF",
        );
        return None;
    }
    let parts = std::array::from_fn(|i| (raw[i * 2] - b'0') * 10 + (raw[i * 2 + 1] - b'0'));
    Timecode::checked(parts, start, 2, field, report)
}

fn decimal(
    h: &[u8],
    start: usize,
    width: usize,
    field: &'static str,
    report: &mut Report,
) -> Option<usize> {
    // Unused GSI bytes are spaces (§4.2.5), not arbitrary ASCII whitespace.
    if let Ok(raw) = std::str::from_utf8(&h[start..start + width]) {
        let digits = raw.trim_matches(' ');
        if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
            return digits.parse().ok();
        }
    }
    report.error(
        start,
        field,
        "invalid_decimal",
        "Expected ASCII digits, optionally padded with spaces",
    );
    None
}

fn valid_date(raw: &[u8]) -> bool {
    if !raw.iter().all(u8::is_ascii_digit) {
        return false;
    }
    let pair = |i: usize| (raw[i] - b'0') * 10 + raw[i + 1] - b'0';
    let Ok(month) = Month::try_from(pair(2)) else {
        return false;
    };
    Date::from_calendar_date(2000 + i32::from(pair(0)), month, pair(4)).is_ok()
}
