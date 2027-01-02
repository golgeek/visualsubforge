//! Presentation-only ASS packets. Accepted text and SRT persistence are untouched.
//! A minimal Matroska subtitle stream carries integer millisecond timestamps;
//! serializing an ASS file would round them to centiseconds. mpv's public hex://
//! memory stream copies the bytes and owns their lifetime with the subtitle track.
use subtitle_core::Document;

use vsf_application::ass_preview;

#[cfg(test)]
use ass_preview::MAX_BYTES;
// SRT has no style sheet or script resolution. These are explicit preview defaults,
// matching the conventional 384x288 ASS canvas. Inline overrides take precedence.
const HEADER: &str = "[Script Info]\nScriptType: v4.00+\nPlayResX: 384\nPlayResY: 288\nWrapStyle: 0\nScaledBorderAndShadow: yes\nYCbCr Matrix: None\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,sans-serif,20,&H00FFFFFF,&H0000FFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";

pub(super) use vsf_application::subtitle_text::has_markup;
#[cfg(test)]
use vsf_application::subtitle_text::srt_to_ass as preview_text;

/// The bounded source URL is the only object handed to the existing command
/// boundary. No disk files, custom native callbacks or background resources.
pub(super) fn serialize(document: &Document) -> Result<Option<String>, String> {
    // Preserve the established Mac preview font when Default is authoritative.
    let header = if cfg!(target_os = "macos") {
        HEADER.replace("Default,sans-serif,", "Default,Hiragino Sans,")
    } else {
        HEADER.to_owned()
    };
    ass_preview::styled_srt(document, &header)
        .map(|bytes| bytes.map(hex_url))
        .map_err(|error| error.to_string())
}

pub(super) fn serialize_document(
    document: &Document,
    source: &subtitle_formats::ass::Source,
) -> Result<Option<super::Source>, String> {
    ass_preview::document(document, source)
        .map(|track| {
            track.map(|track| super::Source {
                url: hex_url(track.bytes),
                styled: true,
                fonts_omitted: track.fonts_omitted,
            })
        })
        .map_err(|error| error.to_string())
}

pub(super) fn hex_url(output: Vec<u8>) -> String {
    let mut url = String::with_capacity(6 + output.len() * 2);
    url.push_str("hex://");
    const HEX: &[u8] = b"0123456789abcdef";
    for byte in output {
        url.push(HEX[(byte >> 4) as usize] as char);
        url.push(HEX[(byte & 15) as usize] as char);
    }
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overrides_and_text_escapes_survive_but_plain_braces_remain_visible() {
        let tags = r"{\an8\c&H0000FF&\b1\t(0,800,\fs40)\move(10,20,30,40)}Hello\N{\r}World\h!";
        assert_eq!(preview_text(tags), tags);
        assert_eq!(
            preview_text(r"{\a6}SSA {ordinary} {\broken"),
            format!(r"{{\a6}}SSA \{{ordinary\}} \{{\{}broken", '\u{2060}')
        );
        assert_eq!(preview_text(r"{\N"), format!(r"\{{\{}N", '\u{2060}'));
        assert_eq!(preview_text("one\r\ntwo\n三"), r"one\Ntwo\N三");
        assert_eq!(preview_text(r"{\r}\{literal\}"), r"{\r}\{literal\}");
        assert!(!has_markup(r"C:\new\here \{\an8}"));
        assert_eq!(
            preview_text(r"C:\new\here"),
            format!("C:\\{}new\\{}here", '\u{2060}', '\u{2060}')
        );
    }

    #[test]
    fn escaped_srt_override_stays_literal_in_mixed_preview_packets() {
        let parsed = subtitle_formats::srt::parse("1\n00:00:00,000 --> 00:00:01,000\nShow \\{\\an8} here\n\n2\n00:00:01,000 --> 00:00:02,000\n{\\an8}Styled\n").unwrap();
        let bytes = decode_url(&serialize(&parsed.document).unwrap().unwrap());
        for packet in [
            "0,0,Default,,0,0,0,,Show \\\u{2060}\\{\\\u{2060}an8\\} here",
            r"1,0,Default,,0,0,0,,{\an8}Styled",
        ] {
            assert!(
                bytes
                    .windows(packet.len())
                    .any(|part| part == packet.as_bytes()),
                "{packet}"
            );
        }
    }

    #[test]
    #[ignore = "requires FFmpeg built with libass"]
    fn render_escaped_srt_override_in_preview_and_export() {
        use vsf_application::conversion::{
            self, ConversionFormat, ConversionOptions, ConversionPrecision,
        };
        let srt = "1\n00:00:00,000 --> 00:00:01,000\nShow \\{\\an8} here\n\n2\n00:00:01,000 --> 00:00:02,000\n{\\an8}Styled\n";
        let parsed = subtitle_formats::parse(srt, Some(subtitle_formats::Format::Srt)).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let exported = conversion::propose(
            &parsed.document,
            &parsed.source,
            ConversionOptions {
                target: ConversionFormat::Ass,
                precision: ConversionPrecision::Exact,
            },
            || Ok(()),
        )
        .unwrap();
        std::fs::write(dir.path().join("export.ass"), exported.output().unwrap()).unwrap();
        let preview = serialize(&parsed.document).unwrap().unwrap();
        std::fs::write(dir.path().join("preview.mks"), decode_url(&preview)).unwrap();
        for filename in ["export.ass", "preview.mks"] {
            let output = std::process::Command::new("ffmpeg")
                .current_dir(dir.path())
                .args([
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:s=384x288:r=1:d=2",
                    "-vf",
                    &format!("subtitles={filename}"),
                    "-pix_fmt",
                    "gray",
                    "-f",
                    "rawvideo",
                    "-",
                ])
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            assert_eq!(output.stdout.len(), 2 * 384 * 288);
            for (index, frame) in output
                .stdout
                .as_chunks::<{ 384 * 288 }>()
                .0
                .iter()
                .enumerate()
            {
                let row = frame
                    .as_chunks::<384>()
                    .0
                    .iter()
                    .position(|line| line.iter().any(|&value| value > 127))
                    .expect("subtitle ink");
                eprintln!("{filename} frame {index}: first bright subtitle pixel at y={row}");
                assert_eq!(row >= 144, index == 0);
            }
        }
    }

    #[test]
    fn html_styles_stay_balanced_and_malformed_html_remains_literal() {
        assert_eq!(
            preview_text(r"{\an8}<b>outer <b>inner</b> outer</b>"),
            r"{\an8}{\b1}outer inner outer{\b0}"
        );
        assert_eq!(
            preview_text(r"<B>bold <i>italic</i></B> <u>under</u>"),
            r"{\b1}bold {\i1}italic{\i0}{\b0} {\u1}under{\u0}"
        );
        for text in [
            r"{\an8}<b>x",
            r"<b><i>x</b></i>",
            r"<font color=red>x</font> &lt;",
        ] {
            assert_eq!(preview_text(text), text);
        }
    }

    #[test]
    fn document_packets_use_source_styles_script_settings_and_event_fields() {
        for (extension, text) in [
            (
                "ass",
                include_str!("../../../tests/fixtures/subtitles/styles.ass"),
            ),
            (
                "ssa",
                include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
            ),
        ] {
            let parsed =
                subtitle_formats::parse(text, subtitle_formats::Format::from_extension(extension))
                    .unwrap();
            let url = serialize_document(&parsed.document, parsed.source.ass().unwrap())
                .unwrap()
                .unwrap()
                .url;
            let bytes = decode_url(&url);
            let contains = |text: &str| {
                bytes
                    .windows(text.len())
                    .any(|window| window == text.as_bytes())
            };
            assert!(contains("PlayResX: 640"));
            assert!(contains("Style: Title,sans-serif,36"));
            assert!(!contains("PlayResX: 384"));
            assert!(!contains("Dialogue:"));
            assert!(contains(if extension == "ass" {
                "0,2,Title,actor,0000,0000,0000,,Red title"
            } else {
                "0,,Title,actor,0000,0000,0000,,Red title"
            }));
            assert!(contains("Second line\\N世界"));
            assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), text);

            let padded = text.replace("Title,", " \tTitle ,");
            let parsed = subtitle_formats::parse(&padded, None).unwrap();
            let preview = serialize_document(&parsed.document, parsed.source.ass().unwrap())
                .unwrap()
                .unwrap();
            let bytes = decode_url(&preview.url);
            let style = b",Title ,actor,";
            assert!(bytes.windows(style.len()).any(|w| w == style));
            assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), padded);
        }
    }

    fn decode_url(url: &str) -> Vec<u8> {
        url.as_bytes()[6..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect()
    }
    fn probe_data(value: &serde_json::Value) -> String {
        let hex: String = value
            .as_str()
            .unwrap()
            .lines()
            .filter_map(|line| line.split_once(": "))
            .flat_map(|(_, data)| data.split("  ").next().unwrap().split_whitespace())
            .collect();
        String::from_utf8(decode_url(&format!("hex://{hex}"))).unwrap()
    }

    #[test]
    #[ignore = "requires FFprobe; writes generated native evidence"]
    fn native_demux_retains_ass_ssa_headers_and_normalized_event_packets() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/generated/ass-ssa/native");
        std::fs::create_dir_all(&dir).unwrap();
        for (extension, source) in [
            (
                "ass",
                include_str!("../../../tests/fixtures/subtitles/styles.ass"),
            ),
            (
                "ssa",
                include_str!("../../../tests/fixtures/subtitles/styles.ssa"),
            ),
        ] {
            let parsed = subtitle_formats::parse(
                source,
                subtitle_formats::Format::from_extension(extension),
            )
            .unwrap();
            let url = serialize_document(&parsed.document, parsed.source.ass().unwrap())
                .unwrap()
                .unwrap()
                .url;
            let path = dir.join(format!("{extension}.mks"));
            std::fs::write(&path, decode_url(&url)).unwrap();
            std::fs::write(dir.join(format!("{extension}.url")), &url).unwrap();
            let output = std::process::Command::new("ffprobe")
                .args([
                    "-v",
                    "error",
                    "-show_streams",
                    "-show_packets",
                    "-show_data",
                    "-of",
                    "json",
                ])
                .arg(&path)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            std::fs::write(
                dir.join(format!("{extension}-ffprobe.json")),
                &output.stdout,
            )
            .unwrap();
            let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
            let header = probe_data(&json["streams"][0]["extradata"]);
            assert!(header.contains("PlayResY: 360"));
            assert!(header.contains("Style: Title,sans-serif,36"));
            let packets = json["packets"].as_array().unwrap();
            assert_eq!(packets.len(), 2);
            assert_eq!(packets[0]["pts"], 1000);
            assert_eq!(packets[0]["duration"], 2000);
            assert_eq!(packets[1]["duration"], 3000);
            assert_eq!(
                probe_data(&packets[0]["data"]),
                if extension == "ass" {
                    "0,2,Title,actor,0000,0000,0000,,Red title"
                } else {
                    "0,,Title,actor,0000,0000,0000,,Red title"
                }
            );
            assert!(probe_data(&packets[1]["data"]).ends_with("Second line\\N世界"));
        }
    }

    #[test]
    fn transport_is_bounded_even_when_literal_escaping_expands() {
        use subtitle_core::{Cue, CueId, Milliseconds};
        let doc = Document::new(vec![
            Cue::new(
                CueId(1),
                Milliseconds::new(0).unwrap(),
                Milliseconds::new(1).unwrap(),
                "{".repeat(MAX_BYTES / 3),
            )
            .unwrap(),
        ])
        .unwrap();
        assert!(serialize(&doc).unwrap_err().contains("4 MiB"));
        assert!(
            serialize(&Document::new(vec![]).unwrap())
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn oversized_embedded_fonts_keep_subtitle_packets_and_saved_bytes() {
        let base = include_str!("../../../tests/fixtures/subtitles/embedded-font.ass");
        let original = format!("{base}{}", format!("{}\n", "!".repeat(79)).repeat(27000));
        let parsed = subtitle_formats::parse(&original, None).unwrap();
        let src = super::super::serialize_source(&parsed.document, &parsed.source)
            .unwrap()
            .unwrap();
        assert!(src.fonts_omitted);
        let bytes = decode_url(&src.url);
        assert!(!bytes.windows(7).any(|w| w == b"[Fonts]"));
        assert!(bytes.windows(14).any(|w| w == b"VSF Fixture Fo"));
        assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), original);
    }

    #[test]
    fn embedded_font_header_and_source_are_preserved() {
        let source = include_str!("../../../tests/fixtures/subtitles/embedded-font.ass");
        let parsed = subtitle_formats::parse(source, Some(subtitle_formats::Format::Ass)).unwrap();
        let header = parsed.source.ass().unwrap().preview_header();
        let attachment = source.split_once("[Fonts]\n").unwrap().1;
        assert!(header.contains(attachment));
        assert!(header.contains("Style: Default,VSF Fixture Font,"));
        let url = serialize_document(&parsed.document, parsed.source.ass().unwrap())
            .unwrap()
            .unwrap()
            .url;
        assert!(
            decode_url(&url)
                .windows(attachment.len())
                .any(|part| part == attachment.as_bytes())
        );
        assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), source);
    }

    #[test]
    #[ignore = "exports production font-preview packets for native composition checks"]
    fn native_font_preview_sources() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/generated/fonts/sources");
        std::fs::create_dir_all(&dir).unwrap();
        let base = include_str!("../../../tests/fixtures/subtitles/styles.ass");
        let embedded = include_str!("../../../tests/fixtures/subtitles/embedded-font.ass");
        for (name, source) in [
            ("generic", base.to_owned()),
            ("explicit", base.replace("sans-serif", "Hiragino Sans GB")),
            (
                "missing",
                base.replace("sans-serif", "VSF Definitely Missing Font"),
            ),
            ("embedded", embedded.to_owned()),
            (
                "without-attachment",
                embedded.split_once("[Fonts]").unwrap().0.to_owned(),
            ),
            ("missing-glyph", base.replace("世界", "\u{10ffff}")),
        ] {
            let parsed =
                subtitle_formats::parse(&source, Some(subtitle_formats::Format::Ass)).unwrap();
            let url = serialize_document(&parsed.document, parsed.source.ass().unwrap())
                .unwrap()
                .unwrap()
                .url;
            std::fs::write(dir.join(format!("{name}.url")), &url).unwrap();
            std::fs::write(dir.join(format!("{name}.mks")), decode_url(&url)).unwrap();
            assert_eq!(parsed.source.serialize(&parsed.document).unwrap(), source);
        }
        // Exercise authoring output, not a separately hand-encoded OpenType
        // packet. The external probe disables platform fonts for these cases.
        let parsed = subtitle_formats::parse(embedded, None).unwrap();
        let id = parsed.source.ass().unwrap().attachments(1).entries[0].id as u32;
        for (name, bytes) in [
            (
                "embedded-cff",
                include_bytes!("../../../tests/fixtures/subtitles/fixture-font-cff.otf").as_slice(),
            ),
            (
                "embedded-cff2",
                include_bytes!("../../../tests/fixtures/subtitles/fixture-font-cff2.otf")
                    .as_slice(),
            ),
        ] {
            let proposal = vsf_application::authoring::attachments::propose(
                &parsed.document,
                &parsed.source,
                vsf_application::authoring::attachments::FontEdit::Put {
                    replace: Some(id),
                    name: "Replacement.otf",
                    bytes,
                },
                || Ok(()),
            )
            .unwrap();
            let url = serialize_document(proposal.document(), proposal.source().ass().unwrap())
                .unwrap()
                .unwrap()
                .url;
            std::fs::write(dir.join(format!("{name}.url")), &url).unwrap();
            std::fs::write(dir.join(format!("{name}.mks")), decode_url(&url)).unwrap();
        }
    }

    /// Independently demux the production bytes with the real native tool. Also
    /// retain reproducible inputs for the separate mpv composition check.
    #[test]
    #[ignore = "requires FFprobe; writes generated native evidence"]
    fn native_demux_preserves_milliseconds_overlaps_and_raw_override_packets() {
        let original = "7\n00:00:02,001 --> 00:00:03,007\n{\\an8\\1c&H0000FF&\\b1}Red top\n\n3\n00:00:01,001 --> 00:00:02,999\n{\\a6}<i>SSA</i>\\NLine\n\n9\n00:00:01,001 --> 00:00:02,007\n{\\move(30,140,350,140)\\fs32\\fad(100,100)}Moving\n\n";
        let parsed = subtitle_formats::srt::parse(original).unwrap();
        let url = serialize(&parsed.document).unwrap().unwrap();
        let bytes: Vec<u8> = url.as_bytes()[6..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
            .collect();
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/fixtures/generated/quality/ass-native");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("preview.mks"), &bytes).unwrap();
        std::fs::write(dir.join("preview.url"), &url).unwrap();
        let output = std::process::Command::new("ffprobe")
            .args(["-v", "error", "-show_packets", "-show_data", "-of", "json"])
            .arg(dir.join("preview.mks"))
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        std::fs::write(dir.join("ffprobe.json"), &output.stdout).unwrap();
        let json: serde_json::Value = serde_json::from_slice(&output.stdout).unwrap();
        let packets = json["packets"].as_array().unwrap();
        let times: Vec<_> = packets
            .iter()
            .map(|p| (p["pts"].as_u64().unwrap(), p["duration"].as_u64().unwrap()))
            .collect();
        assert_eq!(times, [(1001, 1998), (1001, 1006), (2001, 1006)]);
        // FFprobe's ASCII column wraps at 16 bytes; decode its hex column before
        // asserting full packets, including every tag and original ReadOrder.
        let payloads: Vec<String> = packets
            .iter()
            .map(|p| {
                let hex: String = p["data"]
                    .as_str()
                    .unwrap()
                    .lines()
                    .filter_map(|line| line.split_once(": "))
                    .flat_map(|(_, data)| data.split("  ").next().unwrap().split_whitespace())
                    .collect();
                let bytes: Vec<_> = hex
                    .as_bytes()
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
                    .collect();
                String::from_utf8(bytes).unwrap()
            })
            .collect();
        assert_eq!(
            payloads,
            [
                r"1,0,Default,,0,0,0,,{\a6}{\i1}SSA{\i0}\NLine",
                r"2,0,Default,,0,0,0,,{\move(30,140,350,140)\fs32\fad(100,100)}Moving",
                r"0,0,Default,,0,0,0,,{\an8\1c&H0000FF&\b1}Red top",
            ]
        );
        assert_eq!(
            subtitle_formats::srt::serialize(&parsed.document, &parsed.source).unwrap(),
            original
        );
    }
}
