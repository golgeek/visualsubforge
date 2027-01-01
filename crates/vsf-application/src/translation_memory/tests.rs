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

#[test]
fn validates_evidence_on_both_read_and_write() {
    let header = stage(vec![term()]).unwrap();
    let header = &header[..=header.iter().position(|b| *b == b'\n').unwrap()];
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
        let row = Record::Pair(p);
        assert!(open(&[header, &encode(&row).unwrap()].concat()).is_err());
        assert!(stage(vec![row]).is_err());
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
