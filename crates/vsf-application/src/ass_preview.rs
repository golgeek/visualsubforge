//! Pure, bounded Matroska packet preparation for styled previews. The font
//! proposal, coverage audit and player must agree on the exact same bytes.
use subtitle_core::Document;
use subtitle_formats::ass::{Source, Variant};

pub const MAX_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum PacketError {
    Limit,
    MissingMetadata,
}

impl std::fmt::Display for PacketError {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str(match self {
            Self::Limit => "Document exceeds the 4 MiB native preview transport limit; editing and saving remain available",
            Self::MissingMetadata => "ASS/SSA preview requires event metadata",
        })
    }
}

#[derive(Debug)]
pub struct Track {
    pub bytes: Vec<u8>,
    pub fonts_omitted: bool,
}

/// Retry only an oversized track and only if omitting fonts saves bytes.
/// Source properties, packet timestamps and the transport budget stay unchanged.
pub fn document(document: &Document, source: &Source) -> Result<Option<Track>, PacketError> {
    let header = source.preview_header();
    let ssa = source.variant() == Variant::Ssa;
    let render = |header: &str| {
        packets(
            document,
            header,
            if ssa { "S_TEXT/SSA" } else { "S_TEXT/ASS" },
            |index, cue| {
                let metadata = cue.metadata().ok_or(PacketError::MissingMetadata)?;
                let get = |name, fallback| metadata.get(name).map(str::trim).unwrap_or(fallback);
                Ok(format!(
                    "{index},{},{},{},{},{},{},{},{}",
                    if ssa { "" } else { get("Layer", "0") },
                    metadata
                        .get("Style")
                        .map(subtitle_core::ass_style_name)
                        .unwrap_or("Default"),
                    get("Name", ""),
                    get("MarginL", "0"),
                    get("MarginR", "0"),
                    get("MarginV", "0"),
                    get("Effect", ""),
                    cue.text()
                ))
            },
        )
    };
    let (bytes, fonts_omitted) = match render(&header) {
        Err(PacketError::Limit) => {
            let smaller = source.preview_header_without_fonts();
            if smaller.len() >= header.len() {
                return Err(PacketError::Limit);
            }
            (render(&smaller)?, true)
        }
        result => (result?, false),
    };
    Ok(bytes.map(|bytes| Track {
        bytes,
        fonts_omitted,
    }))
}

pub fn styled_srt(document: &Document, header: &str) -> Result<Option<Vec<u8>>, PacketError> {
    packets(document, header, "S_TEXT/ASS", |index, cue| {
        Ok(format!(
            "{index},0,Default,,0,0,0,,{}",
            crate::subtitle_text::srt_to_ass(cue.text())
        ))
    })
}

fn packets(
    document: &Document,
    header: &str,
    codec: &str,
    packet: impl Fn(usize, &subtitle_core::Cue) -> Result<String, PacketError>,
) -> Result<Option<Vec<u8>>, PacketError> {
    if header.len() > MAX_BYTES / 2 {
        return Err(PacketError::Limit);
    }
    let mut cues: Vec<_> = document
        .cues()
        .iter()
        .enumerate()
        .filter(|(_, cue)| !cue.text().trim().is_empty())
        .collect();
    if cues.is_empty() {
        return Ok(None);
    }
    if cues.iter().map(|(_, cue)| cue.text().len()).sum::<usize>() > MAX_BYTES / 2 {
        return Err(PacketError::Limit);
    }
    cues.sort_by_key(|(index, cue)| (cue.start().get(), *index));
    let duration_ms = cues.iter().map(|(_, c)| c.end().get()).max().unwrap_or(0);
    timed_packets(
        header,
        codec,
        duration_ms,
        cues.into_iter()
            .map(|(index, cue)| Ok((cue.start().get(), cue.end().get(), packet(index, cue)?))),
    )
}

/// The same bounded Matroska writer for presentations with multiple layers
/// per cue. Packets are ordered by start time; both endpoints are milliseconds.
pub fn timed_packets(
    header: &str,
    codec: &str,
    duration_ms: u64,
    packets: impl Iterator<Item = Result<(u64, u64, String), PacketError>>,
) -> Result<Option<Vec<u8>>, PacketError> {
    if header.len() > MAX_BYTES / 2 {
        return Err(PacketError::Limit);
    }
    let mut packets = packets.peekable();
    if packets.peek().is_none() {
        return Ok(None);
    }
    let mut ebml = Vec::new();
    for (id, value) in [(0x4286, 1), (0x42f7, 1), (0x42f2, 4), (0x42f3, 8)] {
        uint(id, value, &mut ebml);
    }
    element(0x4282, b"matroska", &mut ebml);
    uint(0x4287, 4, &mut ebml);
    uint(0x4285, 2, &mut ebml);
    let mut output = Vec::new();
    element(0x1a45dfa3, &ebml, &mut output);

    let mut segment = Vec::new();
    let mut info = Vec::new();
    uint(0x2ad7b1, 1_000_000, &mut info); // one timestamp tick = one millisecond
    element(0x4d80, b"VisualSubForge", &mut info);
    element(0x5741, b"VisualSubForge", &mut info);
    let duration = duration_ms as f64;
    element(0x4489, &duration.to_be_bytes(), &mut info);
    element(0x1549a966, &info, &mut segment);

    let mut track = Vec::new();
    for (id, value) in [(0xd7, 1), (0x73c5, 1), (0x83, 17), (0x9c, 0)] {
        uint(id, value, &mut track);
    }
    element(0x86, codec.as_bytes(), &mut track);
    element(0x63a2, header.as_bytes(), &mut track);
    let mut tracks = Vec::new();
    element(0xae, &track, &mut tracks);
    element(0x1654ae6b, &tracks, &mut segment);

    for packet in packets {
        let (start, end, text) = packet?;
        let mut block = vec![0x81, 0, 0, 0]; // track 1, relative timestamp 0, no lacing
        block.extend_from_slice(text.as_bytes());
        let mut group = Vec::new();
        element(0xa1, &block, &mut group);
        uint(0x9b, end.saturating_sub(start), &mut group);
        let mut cluster = Vec::new();
        uint(0xe7, start, &mut cluster);
        element(0xa0, &group, &mut cluster);
        element(0x1f43b675, &cluster, &mut segment);
        // Account for the hex expansion and small EBML/segment wrappers before
        // constructing the URL. Input and intermediate allocations are bounded.
        if segment.len() * 2 + 256 > MAX_BYTES {
            return Err(PacketError::Limit);
        }
    }
    element(0x18538067, &segment, &mut output);
    Ok(Some(output))
}

// This is a writer for one fixed internal Matroska shape, not a general muxer.
// IDs are the official Matroska element IDs; sizes exclude the reserved all-ones
// value. Inputs are bounded above, so every size fits in at most four bytes.
fn element(id: u32, body: &[u8], out: &mut Vec<u8>) {
    let id = id.to_be_bytes();
    out.extend_from_slice(&id[id.iter().position(|&b| b != 0).unwrap_or(3)..]);
    let mut width = 1;
    while body.len() as u64 >= (1u64 << (7 * width)) - 1 {
        width += 1;
    }
    let size = ((body.len() as u64) | (1u64 << (7 * width))).to_be_bytes();
    out.extend_from_slice(&size[8 - width..]);
    out.extend_from_slice(body);
}
fn uint(id: u32, value: u64, out: &mut Vec<u8>) {
    let bytes = value.to_be_bytes();
    element(
        id,
        &bytes[bytes.iter().position(|&b| b != 0).unwrap_or(7)..],
        out,
    );
}
