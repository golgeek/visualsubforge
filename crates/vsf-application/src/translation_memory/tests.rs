use super::*;
use crate::{encoding::Codec, translation::SpeakerOrigin::*};
use std::io::Cursor;
use subtitle_formats::Format::*;

fn publication() -> Publication {
    Publication {
        memory_id: "a".repeat(32),
        publication_id: "b".repeat(32),
    }
}

fn cue(index: u32, text: &str, speakers: Option<Vec<Speaker>>) -> ApprovedCue {
    ApprovedCue {
        index,
        cue_id: u64::from(index) + 1,
        start_ms: 100,
        end_ms: 350,
        text: text.into(),
        speakers,
    }
}

fn pair(id: usize) -> Pair {
    Pair {
        id: format!("{id:032x}"),
        direction: Direction {
            source: "en-GB".parse().unwrap(),
            target: "fr-CA".parse().unwrap(),
        },
        episode: format!("Îles · {}", (id - 1) / 1000 + 1),
        reference_sha256: "c".repeat(64),
        reference_codec: Codec::Utf8,
        offset_ms: -200,
        target_revision: 8,
        source: Group {
            format: WebVtt,
            cues: vec![
                cue(
                    0,
                    "<v Zoë>Fish & chips</v><v Li>?</v>",
                    Some(vec![
                        Speaker {
                            origin: Voice,
                            value: "Zoë".into(),
                        },
                        Speaker {
                            origin: Voice,
                            value: "Li".into(),
                        },
                    ]),
                ),
                cue(2, "  Again?\n<i>Now?</i>  ", Some(vec![])),
            ],
        },
        target: Group {
            format: Ass,
            cues: vec![cue(
                7,
                r"{\i1}Du poisson ?\NEncore ?",
                Some(vec![Speaker {
                    origin: Name,
                    value: "Zoë ".into(),
                }]),
            )],
        },
    }
}

fn term() -> Record {
    Record::Term(Term {
        id: "d".repeat(32),
        direction: Direction {
            source: "fr-CA".parse().unwrap(),
            target: "en-GB".parse().unwrap(),
        },
        source: "Îles".into(),
        preferred: "Islands".into(),
        note: Some("Carte\nNord".into()),
    })
}

fn stage(rows: Vec<Record>) -> Result<Vec<u8>> {
    let mut bytes = vec![];
    let digest = write_snapshot(&mut bytes, publication(), rows.into_iter().map(Ok), || {
        Ok(())
    })?;
    assert_eq!(digest, <[u8; 32]>::from(Sha256::digest(&bytes)));
    Ok(bytes)
}

fn open(bytes: &[u8]) -> Result<Snapshot<Cursor<&[u8]>>> {
    Snapshot::open(Cursor::new(bytes), || Ok(()))
}

#[test]
fn fixes_the_wire_form_and_preserves_multiple_directions_and_grouped_alternatives() {
    let rows = || {
        let mut other = pair(2);
        other.target = Group {
            format: Ssa,
            cues: vec![cue(
                5,
                "Encore du poisson ?",
                Some(vec![Speaker {
                    origin: Actor,
                    value: "Li".into(),
                }]),
            )],
        };
        let mut plain = pair(3);
        plain.source = Group {
            format: Srt,
            cues: vec![cue(1, "Again?", None)],
        };
        plain.reference_codec = Codec::Western;
        plain.offset_ms = 300;
        vec![
            Record::Pair(pair(1)),
            Record::Pair(other),
            term(),
            Record::Pair(plain),
        ]
    };
    let bytes = stage(rows()).unwrap();
    let header = r#"{"format":"vsfTranslationMemory","version":1,"publication":{"memoryId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","publicationId":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},"records":4}"#;
    let glossary = r#"{"term":{"id":"dddddddddddddddddddddddddddddddd","direction":{"source":"fr-CA","target":"en-GB"},"source":"Îles","preferred":"Islands","note":"Carte\nNord"}}"#;
    let lines: Vec<_> = std::str::from_utf8(&bytes).unwrap().lines().collect();
    assert_eq!(lines[0], header);
    assert_eq!(
        lines[1],
        concat!(
            r#"{"pair":{"id":"00000000000000000000000000000001","direction":{"source":"en-GB","target":"fr-CA"},"episode":"Îles · 1","#,
            r#""referenceSha256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","referenceCodec":"utf-8","offsetMs":-200,"targetRevision":8,"#,
            r#""source":{"format":"vtt","cues":[{"index":0,"cueId":1,"startMs":100,"endMs":350,"text":"<v Zoë>Fish & chips</v><v Li>?</v>","#,
            r#""speakers":[{"origin":"voice","value":"Zoë"},{"origin":"voice","value":"Li"}]},"#,
            r#"{"index":2,"cueId":3,"startMs":100,"endMs":350,"text":"  Again?\n<i>Now?</i>  ","speakers":[]}]},"#,
            r#""target":{"format":"ass","cues":[{"index":7,"cueId":8,"startMs":100,"endMs":350,"text":"{\\i1}Du poisson ?\\NEncore ?","#,
            r#""speakers":[{"origin":"name","value":"Zoë "}]}]}}}"#,
        )
    );
    assert_eq!(lines[3], glossary);
    assert!(lines[4].contains(r#""text":"Again?","speakers":null"#));
    let mut snapshot = open(&bytes).unwrap();
    assert_eq!(snapshot.publication(), &publication());
    assert_eq!(snapshot.digest(), <[u8; 32]>::from(Sha256::digest(&bytes)));
    assert_eq!(snapshot.record_count(), 4);
    assert!(snapshot.get(4).is_err());
    for (index, expected) in rows().into_iter().enumerate().rev() {
        assert_eq!(snapshot.get(index).unwrap(), expected);
    }
    assert_eq!(open(&stage(vec![]).unwrap()).unwrap().record_count(), 0);
}

#[test]
fn rejects_truncation_appends_invalid_utf8_and_unsupported_or_lossy_rewrites() {
    let mut bytes = stage(vec![term()]).unwrap();
    for length in 0..bytes.len() {
        assert!(open(&bytes[..length]).is_err());
    }
    let text = std::str::from_utf8(&bytes).unwrap();
    for (from, to) in [
        ("vsfTranslationMemory", "elsewhere"),
        ("version\":1", "version\":2"),
        ("records\":1", "records\":200001"),
        ("records\":1", "records\":0"),
        ("records\":1", "records\":1,\"records\":1"),
        ("term", "draft"),
        ("fr-CA", "invalid_tag"),
        ("en-GB", "EN-GB"),
        ("dddd", "DDDD"),
        ("aaaaaaaa", "no"),
        ("\n", "\r\n"),
        ("\"note\"", "\"private text\""),
    ] {
        let bad = text.replace(from, to);
        assert_ne!(text, bad);
        assert!(!open(bad.as_bytes()).err().unwrap().contains("private text"));
    }
    bytes.push(b'\n');
    assert!(open(&bytes).is_err());
    bytes.pop();
    bytes[0] = 0xff;
    assert!(open(&bytes).is_err());
}

fn assert_invalid_pair(pair: Pair) {
    let row = Record::Pair(pair);
    let header = stage(vec![term()]).unwrap();
    let header = &header[..=header.iter().position(|b| *b == b'\n').unwrap()];
    assert!(open(&[header, &encode(&row).unwrap()].concat()).is_err());
    assert!(stage(vec![row]).is_err());
}

#[test]
fn validates_evidence_on_both_read_and_write() {
    for corrupt in [
        |p: &mut Pair| p.episode.clear(),
        |p: &mut Pair| p.offset_ms = i64::MIN,
        |p: &mut Pair| p.reference_sha256.clear(),
        |p: &mut Pair| p.reference_codec = Codec::Western,
        |p: &mut Pair| p.source.cues[1].index = 0,
        |p: &mut Pair| p.source.cues[1].cue_id = 1,
        |p: &mut Pair| p.source.cues[1].end_ms = u64::MAX,
        |p: &mut Pair| p.source.cues[0].start_ms = 350,
        |p: &mut Pair| p.source.cues[0].text.push('\0'),
        |p: &mut Pair| p.target.cues.clear(),
        |p: &mut Pair| p.target.cues[0].text = " ".into(),
        |p: &mut Pair| p.target.cues[0].text = "é".repeat(32769),
        |p: &mut Pair| p.target.format = Srt,
        |p: &mut Pair| p.target.format = WebVtt,
        |p: &mut Pair| p.source.format = Ssa,
        |p: &mut Pair| p.source.cues[0].speakers = Some(vec![]),
        |p: &mut Pair| p.source.cues[0].speakers.as_mut().unwrap().reverse(),
        |p: &mut Pair| p.source.cues[0].speakers.as_mut().unwrap()[0].value = "Jay".into(),
        |p: &mut Pair| p.source.cues[1].text = "<i>Ambiguous".into(),
    ] {
        let mut p = pair(1);
        corrupt(&mut p);
        assert_invalid_pair(p);
    }
    let mut p = pair(1);
    p.id = "d".repeat(32);
    assert!(stage(vec![Record::Pair(p), term()]).is_err());
    let data = String::from_utf8(stage(vec![Record::Pair(pair(1)), term()]).unwrap()).unwrap();
    assert!(open(data.replace(&"d".repeat(32), &pair(1).id).as_bytes()).is_err());
    assert!(open(data.replace("Islands", " ").as_bytes()).is_err());
}

#[test]
fn ambiguous_webvtt_can_be_quoted_without_claiming_speaker_evidence() {
    let mut p = pair(1);
    p.source.cues[0] = cue(0, "<v Li><i>Unclosed", None);
    let bytes = stage(vec![Record::Pair(p)]).unwrap();
    assert!(open(&bytes).is_ok());
}

#[test]
fn limits_bytes_before_parsing_and_counts_escaped_output() {
    let mut line = Vec::new();
    let mut offset = MAX_BYTES - MAX_LINE as u64;
    let mut input = Cursor::new(vec![b'x'; MAX_LINE * 2]);
    assert!(read_line(&mut input, &mut line, &mut 0).is_err());
    assert_eq!(input.position(), MAX_LINE as u64 + 1);
    check_size(&mut offset, MAX_LINE).unwrap();
    assert!(check_size(&mut offset, 1).is_err());
    let mut p = pair(1);
    p.target.cues[0].text = "\u{1}".repeat(65530);
    assert!(
        stage(vec![Record::Pair(p)])
            .unwrap_err()
            .contains("256 KiB")
    );
}

#[test]
fn rereads_only_the_verified_bytes_of_an_indexed_record() {
    let mut snapshot =
        Snapshot::open(Cursor::new(stage(vec![term()]).unwrap()), || Ok(())).unwrap();
    let data = snapshot.reader.get_mut();
    let start = data.windows(7).position(|s| s == b"Islands").unwrap();
    data[start] = b'i';
    assert!(open(data).is_ok());
    assert!(snapshot.get(0).unwrap_err().contains("changed"));
    snapshot.reader.get_mut().clear();
    assert!(snapshot.get(0).is_err());
}

#[test]
fn cancellation_or_io_failure_never_returns_a_partial_snapshot_or_digest() {
    let bytes = stage(vec![term()]).unwrap();
    for cancel in 0..3 {
        let guard = || {
            let mut n = 0;
            move || {
                n += 1;
                if n > cancel {
                    Err("Cancelled".into())
                } else {
                    Ok(())
                }
            }
        };
        assert_eq!(
            Snapshot::open(Cursor::new(&bytes), guard()).err().unwrap(),
            "Cancelled"
        );
        assert_eq!(
            write_snapshot(
                std::io::sink(),
                publication(),
                [Ok(term())].into_iter(),
                guard()
            )
            .unwrap_err(),
            "Cancelled"
        );
    }
    let mut short = vec![0; bytes.len() - 1];
    assert!(
        write_snapshot(
            &mut short[..],
            publication(),
            [Ok(term())].into_iter(),
            || Ok(())
        )
        .is_err()
    );
    assert!(
        write_snapshot(
            std::io::sink(),
            publication(),
            [Ok(term()), Err("lost input".into())].into_iter(),
            || Ok(())
        )
        .is_err()
    );
}

#[test]
#[ignore = "season-sized translation memory measurement"]
fn season_snapshot() {
    let mut file = tempfile::tempfile().unwrap();
    let start = std::time::Instant::now();
    let digest = write_snapshot(
        &mut file,
        publication(),
        (1..24001).map(|i| Ok(Record::Pair(pair(i)))),
        || Ok(()),
    )
    .unwrap();
    let staged = start.elapsed();
    let bytes = file.metadata().unwrap().len();
    let start = std::time::Instant::now();
    let mut snapshot = Snapshot::open(file, || Ok(())).unwrap();
    let opened = start.elapsed();
    assert_eq!(snapshot.digest(), digest);
    assert_eq!(snapshot.record_count(), 24000);
    for i in [23999, 0, 12345] {
        assert_eq!(snapshot.get(i).unwrap(), Record::Pair(pair(i + 1)));
    }
    eprintln!("24,000 grouped pairs, {bytes} bytes. Stage {staged:?}, open {opened:?}");
}

#[test]
fn recognizes_future_versions_before_enforcing_the_v1_wire_format() {
    let v1 = String::from_utf8(stage(vec![]).unwrap()).unwrap();
    for header in [
        v1.replace("\"records\"", "\"extra\":true,\"records\""),
        v1.replace("\"publication\"", "\"generation\""),
        v1.replace("\"version\":1", "\"version\" : 1"),
    ] {
        let future = header.replace("1,", "2,");
        assert_eq!(
            open(future.as_bytes()).err().unwrap(),
            "Unsupported translation memory version"
        );
        assert!(open(header.as_bytes()).is_err());
    }
    let invalid_utf8 = b"{\"format\":\"vsfTranslationMemory\",\"version\":2,\"more\":\"\xff\"}\n";
    assert_eq!(
        open(invalid_utf8).err().unwrap(),
        "Malformed translation memory line"
    );
    for header in [
        r#"{"format":"other","version":2}"#,
        r#"["vsfTranslationMemory",2]"#,
        r#"{"format":"vsfTranslationMemory","version":2,"version":1}"#,
    ] {
        assert_ne!(
            open(format!("{header}\n").as_bytes()).err().unwrap(),
            "Unsupported translation memory version"
        );
    }
}

#[test]
fn retries_an_interrupted_eof_check_without_ignoring_trailing_bytes() {
    struct InterruptedEnd {
        input: Cursor<Vec<u8>>,
        interrupted: bool,
        suffix: &'static [u8],
    }
    impl Seek for InterruptedEnd {
        fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
            self.input.seek(pos)
        }
    }
    impl Read for InterruptedEnd {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            let n = self.input.read(buf)?;
            if n > 0 {
                return Ok(n);
            }
            if !self.interrupted {
                self.interrupted = true;
                return Err(std::io::ErrorKind::Interrupted.into());
            }
            self.suffix.read(buf)
        }
    }
    for suffix in [b"".as_slice(), b"x"] {
        let reader = InterruptedEnd {
            input: Cursor::new(stage(vec![term()]).unwrap()),
            interrupted: false,
            suffix,
        };
        let result = Snapshot::open(reader, || Ok(()));
        if suffix.is_empty() {
            assert_eq!(result.unwrap().get(0).unwrap(), term());
        } else {
            assert_eq!(
                result.err().unwrap(),
                "Unexpected data after translation memory records"
            );
        }
    }
}

#[test]
fn round_trips_live_speaker_evidence_without_normalizing_unicode_spaces() {
    use crate::translation::{SpeakerEvidence, speakers};
    for (format, input, expected) in [
        (Srt, "1\n00:00:00,101 --> 00:00:00,353\nHello\n", None),
        (
            WebVtt,
            "WEBVTT\n\n00:00.101 --> 00:00.353\n<v \u{a0}>Hello</v><v \u{3000}>!</v>\n",
            Some(vec!["\u{a0}", "\u{3000}"]),
        ),
        (
            Ass,
            "[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.10,0:00:00.35,Default, \t\u{a0},0,0,0,,Hello\\Nworld\n",
            Some(vec!["\u{a0}"]),
        ),
        (
            Ssa,
            "[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Marked, Start, End, Style, Actor, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:00.10,0:00:00.35,Default,\t\u{3000} \t,0,0,0,,Hello\n",
            Some(vec!["\u{3000} \t"]),
        ),
    ] {
        let parsed = subtitle_formats::parse(input, Some(format)).unwrap();
        let live = &parsed.document.cues()[0];
        let values = match speakers(&parsed, 0).unwrap() {
            SpeakerEvidence::Unavailable => None,
            SpeakerEvidence::Absent => Some(vec![]),
            SpeakerEvidence::Present(items) => Some(
                items
                    .into_iter()
                    .map(|s| Speaker {
                        origin: s.origin,
                        value: s.value.into(),
                    })
                    .collect::<Vec<_>>(),
            ),
        };
        assert_eq!(
            values
                .as_ref()
                .map(|v| v.iter().map(|s| s.value.as_str()).collect::<Vec<_>>()),
            expected
        );
        let mut row = pair(1);
        row.source = Group {
            format,
            cues: vec![ApprovedCue {
                index: 0,
                cue_id: live.id().0,
                start_ms: live.start().get(),
                end_ms: live.end().get(),
                text: live.text().into(),
                speakers: values,
            }],
        };
        let row = Record::Pair(row);
        let expected = encode(&row).unwrap();
        let bytes = stage(vec![row]).unwrap();
        assert_eq!(
            encode(&open(&bytes).unwrap().get(0).unwrap()).unwrap(),
            expected
        );
    }
}

#[test]
fn rejects_unrepresentable_ass_and_ssa_evidence_on_read_and_write() {
    for format in [Ass, Ssa] {
        for corrupt in [
            |c: &mut ApprovedCue| c.speakers.as_mut().unwrap()[0].value = " Zoë".into(),
            |c: &mut ApprovedCue| c.speakers.as_mut().unwrap()[0].value = "\tZoë".into(),
            |c: &mut ApprovedCue| c.speakers.as_mut().unwrap()[0].value = "A,B".into(),
            |c: &mut ApprovedCue| c.speakers.as_mut().unwrap()[0].value = "A\nB".into(),
            |c: &mut ApprovedCue| c.speakers.as_mut().unwrap()[0].value.clear(),
            |c: &mut ApprovedCue| c.text.push('\n'),
            |c: &mut ApprovedCue| c.start_ms = 101,
            |c: &mut ApprovedCue| c.end_ms = 351,
        ] {
            let mut p = pair(1);
            p.target.format = format;
            corrupt(&mut p.target.cues[0]);
            assert_invalid_pair(p);
        }
    }
}

#[test]
fn enforces_source_format_boundaries_even_without_speaker_claims() {
    for (format, text) in [
        (Srt, "A\n\nB"),
        (Srt, "A\n \nB"),
        (WebVtt, "A\n\nB"),
        (WebVtt, "A --> B"),
        (WebVtt, "<00:00.100>at start"),
        (WebVtt, "at end<00:00.350>"),
        (WebVtt, "A<00:00.200>B<00:00.150>C"),
    ] {
        let mut p = pair(1);
        p.source = Group {
            format,
            cues: vec![cue(0, text, None)],
        };
        assert_invalid_pair(p);
    }
    let mut p = pair(1);
    p.source.cues[1].start_ms = 90;
    assert_invalid_pair(p);

    let mut p = pair(1);
    p.source.cues[0] = cue(0, "A<00:00.101>B<00:00.349>C", None);
    let bytes = stage(vec![Record::Pair(p)]).unwrap();
    assert!(open(&bytes).is_ok());
}

#[test]
#[ignore = "season-sized translation memory file measurement"]
fn season_file_publication() {
    use crate::translation_memory_file::Memory;
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("season");
    let empty = Memory::create(&path, &[], || Ok(())).unwrap();
    let start = std::time::Instant::now();
    let mut memory = empty
        .version()
        .replace(
            (1..24001).map(|i| Ok(Record::Pair(pair(i)))),
            &[],
            || Ok(()),
        )
        .unwrap();
    let published = start.elapsed();
    let start = std::time::Instant::now();
    let updated = memory
        .version()
        .replace(
            (0..memory.record_count() + 1).map(|i| {
                if i == 24000 {
                    Ok(Record::Pair(pair(i + 1)))
                } else {
                    memory.get(i)
                }
            }),
            &[],
            || Ok(()),
        )
        .unwrap();
    let replaced = start.elapsed();
    let mut reopened = Memory::open(&path, || Ok(())).unwrap();
    assert_eq!(reopened.publication(), updated.publication());
    assert_eq!(reopened.record_count(), 24001);
    for i in [24000, 0, 12345] {
        assert_eq!(reopened.get(i).unwrap(), Record::Pair(pair(i + 1)));
    }
    eprintln!(
        "24,000 grouped pairs. Publish {published:?}, append one by replacement {replaced:?}"
    );
}

#[test]
fn restoring_a_memory_keeps_grouped_evidence_and_terms_separate() {
    use crate::translation_memory_file::Memory;
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("season");
    let backup = root.path().join("backup");
    let memory = Memory::create(&path, &[], || Ok(())).unwrap();
    let published = memory
        .version()
        .replace(
            [Ok(Record::Pair(pair(1))), Ok(term())].into_iter(),
            &[],
            || Ok(()),
        )
        .unwrap();
    std::fs::copy(&path, &backup).unwrap();
    published
        .version()
        .replace(std::iter::empty(), &[], || Ok(()))
        .unwrap();
    let mut restored = Memory::open(&backup, || Ok(())).unwrap();
    assert_eq!(restored.publication(), published.publication());
    assert_eq!(restored.get(0).unwrap(), Record::Pair(pair(1)));
    assert_eq!(restored.get(1).unwrap(), term());
    assert_eq!(Memory::open(&path, || Ok(())).unwrap().record_count(), 0);
}

mod review;
