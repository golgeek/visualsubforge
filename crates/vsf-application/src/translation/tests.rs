use super::*;
use subtitle_core::{Edit, Editor};
use subtitle_formats::srt;

fn ms(value: u64) -> Milliseconds {
    Milliseconds::new(value).unwrap()
}
fn page(offset: usize, limit: usize) -> PageRequest {
    PageRequest { offset, limit }
}
fn srt_bytes(intervals: &[(u64, u64)]) -> Vec<u8> {
    intervals
        .iter()
        .enumerate()
        .map(|(i, &(start, end))| {
            format!(
                "{}\n{} --> {}\nReference {i} 世界 😀\n\n",
                i + 1,
                srt::format_time(ms(start)),
                srt::format_time(ms(end)),
            )
        })
        .collect::<String>()
        .into_bytes()
}
fn reference(intervals: &[(u64, u64)]) -> Reference {
    Reference::parse(srt_bytes(intervals), Some("srt"), || Ok(())).unwrap()
}
fn indices(p: &Page<'_>) -> Vec<usize> {
    p.rows.iter().map(|r| r.source_index).collect()
}

#[test]
fn every_format_keeps_an_immutable_reference_and_independent_editable_copy() {
    for (extension, bytes) in [
        (
            "srt",
            "\u{feff}7\r\n00:00:01,001 --> 00:00:03,999\r\n{\\an8}<i>World 世界</i>\r\n\r\n"
                .as_bytes(),
        ),
        (
            "ass",
            include_bytes!("../../../../tests/fixtures/subtitles/styles.ass").as_slice(),
        ),
        (
            "ssa",
            include_bytes!("../../../../tests/fixtures/subtitles/styles.ssa").as_slice(),
        ),
        (
            "vtt",
            include_bytes!("../../../../tests/fixtures/subtitles/styles.vtt").as_slice(),
        ),
    ] {
        let reference = Reference::parse(bytes.to_vec(), Some(extension), || Ok(())).unwrap();
        let shared = reference.clone();
        assert!(Arc::ptr_eq(&reference.0, &shared.0));
        let fingerprint = reference.fingerprint().to_owned();
        let original = reference.cues().to_vec();
        assert_eq!(reference.format().extension(), extension);
        let target = reference.copy_target();
        assert_eq!(
            target
                .source
                .serialize(&target.document)
                .unwrap()
                .as_bytes(),
            bytes
        );
        let mut editor = Editor::with_properties(target.document, target.source);
        let cue = editor.document().cues()[0].clone();
        editor
            .apply_edit_with_properties(
                0,
                Edit::Text {
                    id: cue.id(),
                    start: cue.start(),
                    end: cue.end(),
                    text: format!("{} traduit", cue.text()),
                },
                crate::subtitle_file::validate_document,
            )
            .unwrap();
        assert_ne!(
            editor.document().cues()[0].text(),
            reference.cues()[0].text()
        );
        let output = editor.properties().serialize(editor.document()).unwrap();
        let reparsed =
            crate::subtitle_file::parse_document(output.as_bytes(), Some(extension)).unwrap();
        assert_eq!(reparsed.document.cues(), editor.document().cues());
        assert_eq!(reference.cues(), original);
        assert_eq!(reference.original_bytes(), bytes);
        assert_eq!(shared.fingerprint(), fingerprint);
        editor.undo(editor.revision()).unwrap();
        assert_eq!(
            editor
                .properties()
                .serialize(editor.document())
                .unwrap()
                .as_bytes(),
            bytes
        );
        editor.redo(editor.revision()).unwrap();
        assert_eq!(
            editor.properties().serialize(editor.document()).unwrap(),
            output
        );
    }
}

#[test]
fn overlap_is_half_open_not_row_position_and_handles_unsorted_nested_cues() {
    let r = reference(&[
        (2000, 3000),
        (0, 10000),
        (1000, 2000),
        (2000, 2500),
        (4000, 5000),
    ]);
    let overlaps = r
        .matches(ms(2000), ms(2400), Offset::default(), page(0, 200), || {
            Ok(())
        })
        .unwrap();
    assert_eq!(indices(&overlaps), [1, 0, 3]);
    assert_eq!(overlaps.total, 3);
    assert!(overlaps.rows.iter().all(|r| r.overlap_ms == Some(400)));
    assert_eq!(
        indices(
            &r.matches(ms(2000), ms(2400), Offset::default(), page(1, 1), || Ok(()))
                .unwrap()
        ),
        [0]
    );
    assert_eq!(
        indices(
            &r.browse(Offset::default(), page(0, 200), || Ok(()))
                .unwrap()
        ),
        [0, 1, 2, 3, 4]
    );
    assert_eq!(
        indices(
            &r.matches(ms(5000), ms(10000), Offset::default(), page(0, 200), || Ok(
                ()
            ))
            .unwrap()
        ),
        [1]
    );
    assert_eq!(
        r.matches(
            ms(10000),
            ms(11000),
            Offset::default(),
            page(0, 200),
            || Ok(())
        )
        .unwrap()
        .total,
        0
    );
    let gap = reference(&[(1000, 2000), (4000, 5000)]);
    assert_eq!(
        gap.matches(ms(2000), ms(4000), Offset::default(), page(0, 200), || Ok(
            ()
        ))
        .unwrap()
        .total,
        0
    );
}

#[test]
fn signed_offsets_do_not_clamp_rewrite_or_overflow() {
    let r = reference(&[
        (0, 1000),
        (1000, 2000),
        (Milliseconds::MAX - 1000, Milliseconds::MAX),
    ]);
    let original = r.original_bytes().to_vec();
    let shifted = r
        .matches(
            ms(0),
            ms(1000),
            Offset::new(-1500).unwrap(),
            page(0, 200),
            || Ok(()),
        )
        .unwrap();
    assert_eq!(indices(&shifted), [1]);
    assert_eq!(
        (
            shifted.rows[0].mapped_start_ms,
            shifted.rows[0].mapped_end_ms,
            shifted.rows[0].overlap_ms
        ),
        (-500, 500, Some(500))
    );
    let positive = Offset::new(Milliseconds::MAX as i64).unwrap();
    assert_eq!(
        positive.map(ms(Milliseconds::MAX)),
        2 * Milliseconds::MAX as i64
    );
    assert_eq!(
        r.matches(ms(0), ms(Milliseconds::MAX), positive, page(0, 200), || Ok(
            ()
        ))
        .unwrap()
        .total,
        0
    );
    let negative = Offset::new(-(Milliseconds::MAX as i64)).unwrap();
    assert_eq!(
        r.matches(ms(0), ms(1), negative, page(0, 200), || Ok(()))
            .unwrap()
            .total,
        0
    );
    for invalid in [
        i64::MIN,
        i64::MAX,
        Milliseconds::MAX as i64 + 1,
        -(Milliseconds::MAX as i64) - 1,
    ] {
        assert!(Offset::new(invalid).is_err());
    }
    assert_eq!(r.original_bytes(), original);
}

#[test]
fn indexed_queries_agree_with_an_independent_brute_force_oracle() {
    let mut seed = 73_u64;
    let mut next = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        seed >> 32
    };
    let intervals: Vec<_> = (0..2000)
        .map(|_| {
            let start = next() % 100_000;
            (start, start + 1 + next() % 15_000)
        })
        .collect();
    let r = reference(&intervals);
    for _ in 0..100 {
        let start = next() % 100_000;
        let end = start + 1 + next() % 20_000;
        let offset = next() as i64 % 30_000 - 15_000;
        let skip = (next() % 250) as usize;
        let limit = (next() % 200 + 1) as usize;
        let mut expected: Vec<_> = intervals
            .iter()
            .enumerate()
            .filter_map(|(i, &(a, b))| {
                let shifted_start = a as i64 + offset;
                let shifted_end = b as i64 + offset;
                let overlap = shifted_end.min(end as i64) - shifted_start.max(start as i64);
                (overlap > 0).then_some((a, i, overlap as u64))
            })
            .collect();
        expected.sort_by_key(|&(start, i, _)| (start, i));
        let actual = r
            .matches(
                ms(start),
                ms(end),
                Offset::new(offset).unwrap(),
                page(skip, limit),
                || Ok(()),
            )
            .unwrap();
        assert_eq!(actual.total, expected.len());
        assert_eq!(
            actual
                .rows
                .iter()
                .map(|row| (row.source_index, row.overlap_ms.unwrap()))
                .collect::<Vec<_>>(),
            expected
                .iter()
                .skip(skip)
                .take(limit)
                .map(|&(_, i, overlap)| (i, overlap))
                .collect::<Vec<_>>()
        );
    }
}

#[test]
fn dense_paging_retains_all_matches_and_cancellation_is_non_mutating() {
    let r = reference(&vec![(1000, 5000); 10000]);
    let mut all = vec![];
    for offset in (0..10000).step_by(200) {
        let result = r
            .matches(
                ms(2000),
                ms(3000),
                Offset::default(),
                page(offset, 200),
                || Ok(()),
            )
            .unwrap();
        assert_eq!(result.total, 10000);
        assert_eq!(result.rows.len(), 200);
        all.extend(indices(&result));
    }
    assert_eq!(all, (0..10000).collect::<Vec<_>>());
    let mut checkpoints = 0;
    let cancelled = r.matches(ms(2000), ms(3000), Offset::default(), page(0, 200), || {
        checkpoints += 1;
        if checkpoints == 3 {
            Err("cancelled".into())
        } else {
            Ok(())
        }
    });
    assert_eq!(cancelled.unwrap_err(), "cancelled");
    assert_eq!(
        r.matches(
            ms(2000),
            ms(3000),
            Offset::default(),
            page(9999, 200),
            || Ok(())
        )
        .unwrap()
        .rows
        .len(),
        1
    );
    assert_eq!(r.cues().len(), 10000);
}

#[test]
fn invalid_pages_intervals_and_cancelled_preparation_return_errors() {
    let r = reference(&[(1000, 2000)]);
    for invalid in [page(0, 0), page(0, MAX_PAGE_ROWS + 1)] {
        assert!(r.browse(Offset::default(), invalid, || Ok(())).is_err());
        assert!(
            r.matches(ms(0), ms(1000), Offset::default(), invalid, || Ok(()))
                .is_err()
        );
    }
    for (start, end) in [(1, 1), (2, 1)] {
        assert!(
            r.matches(ms(start), ms(end), Offset::default(), page(0, 1), || Ok(()))
                .is_err()
        );
    }
    assert!(
        r.browse(Offset::default(), page(usize::MAX, 200), || Ok(()))
            .unwrap()
            .rows
            .is_empty()
    );
    assert!(
        r.matches(
            ms(1000),
            ms(2000),
            Offset::default(),
            page(usize::MAX, 200),
            || Ok(())
        )
        .unwrap()
        .rows
        .is_empty()
    );
    assert_eq!(
        Reference::parse(srt_bytes(&[(0, 1)]), Some("srt"), || Err(
            "cancelled before parse".into()
        ))
        .unwrap_err()
        .to_string(),
        "cancelled before parse"
    );
    let mut checks = 0;
    let cancelled = Reference::parse(srt_bytes(&[(0, 1)]), Some("srt"), || {
        checks += 1;
        if checks == 2 {
            Err("cancelled after parse".into())
        } else {
            Ok(())
        }
    });
    assert_eq!(cancelled.unwrap_err().to_string(), "cancelled after parse");
    assert!(Reference::parse(vec![0xff], Some("srt"), || Ok(())).is_err());
    assert!(Reference::parse(b"not WebVTT".to_vec(), Some("vtt"), || Ok(())).is_err());
}

#[test]
fn reading_projection_preserves_format_distinctions_and_exposes_limits() {
    let srt = b"1\n00:00:01,000 --> 00:00:03,000\n{\\an8\\k20}<i>Bonjour</i>\\NWorld\n\n";
    let r = Reference::parse(srt.to_vec(), Some("srt"), || Ok(())).unwrap();
    let reading = r.reading(0).unwrap();
    assert_eq!(reading.text, "Bonjour\nWorld");
    assert!(reading.timed);
    assert_eq!(r.original_bytes(), srt);
    let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Alice><b>Été &amp; 世界</b></v> <00:00:02.000>{\\an8}literal\n";
    let r = Reference::parse(vtt.as_bytes().to_vec(), Some("vtt"), || Ok(())).unwrap();
    let reading = r.reading(0).unwrap();
    assert_eq!(reading.text, "Été & 世界 {\\an8}literal");
    assert!(reading.timed);
    assert_eq!(r.original_bytes(), vtt.as_bytes());
    let unknown = "1\n00:00:01,000 --> 00:00:03,000\n<img src=x onerror=alert(1)>世界\n\n";
    let r = Reference::parse(unknown.as_bytes().to_vec(), Some("srt"), || Ok(())).unwrap();
    assert_eq!(
        r.reading(0).unwrap().text,
        "<img src=x onerror=alert(1)>世界"
    );
    assert!(r.reading(0).unwrap().warning.is_some());
    assert!(r.reading(1).is_err());
    let long = format!(
        "1\n00:00:01,000 --> 00:00:03,000\n{}\n\n",
        "世".repeat(MAX_READING_BYTES / 3 + 1)
    );
    let r = Reference::parse(long.as_bytes().to_vec(), Some("srt"), || Ok(())).unwrap();
    assert!(r.reading(0).is_err());
    assert_eq!(r.original_bytes(), long.as_bytes());
}

#[test]
fn exact_byte_identity_keeps_encoding_and_line_ending_differences() {
    let bytes = srt_bytes(&[(1000, 2000)]);
    let plain = Reference::parse(bytes.clone(), Some("srt"), || Ok(())).unwrap();
    let crlf = String::from_utf8(bytes.clone())
        .unwrap()
        .replace('\n', "\r\n")
        .into_bytes();
    let windows = Reference::parse(crlf, Some("srt"), || Ok(())).unwrap();
    let mut bom = vec![0xef, 0xbb, 0xbf];
    bom.extend(&bytes);
    let marked = Reference::parse(bom, Some("srt"), || Ok(())).unwrap();
    assert_eq!(plain.cues(), windows.cues());
    assert_eq!(plain.cues(), marked.cues());
    assert_ne!(plain.fingerprint(), windows.fingerprint());
    assert_ne!(plain.fingerprint(), marked.fingerprint());
    assert_eq!(plain.fingerprint().len(), 64);
}

#[test]
fn legacy_reference_keeps_exact_bytes_and_explicit_reading_in_reviews() {
    use crate::encoding::Codec;
    let text = "1\r\n00:00:00,000 --> 00:00:01,000\r\nPříští vlak\r\n\r\n";
    let original = Codec::Central.encode(text).unwrap();
    let reference =
        Reference::parse_with(original.clone(), Some("srt"), Some(Codec::Central), || {
            Ok(())
        })
        .unwrap();
    let embedded = reference.embedded("Czech.srt");
    assert_eq!(embedded.decode().unwrap(), original);
    assert_eq!(
        embedded.parsed().unwrap().document.cues()[0].text(),
        "Příští vlak"
    );
    let restored = Reference::from_embedded(&embedded).unwrap();
    assert_eq!(restored.fingerprint(), reference.fingerprint());
    assert_eq!(restored.cues()[0].text(), "Příští vlak");
    let west = Reference::parse_with(original.clone(), Some("srt"), Some(Codec::Western), || {
        Ok(())
    })
    .unwrap();
    assert_eq!(
        west.embedded("other.srt").parsed().unwrap().document.cues()[0].text(),
        "Pøíští vlak"
    );
    assert!(Reference::parse(original, Some("vtt"), || Ok(())).is_err());
}

#[test]
fn reverse_links_match_forward_evidence_in_both_clocks() {
    let source = reference(&[(500, 1500), (1500, 2500), (7500, 8000)]);
    let target = reference(&[
        (2000, 3000),
        (0, 1000),
        (1000, 2000),
        (0, 3000),
        (1000, 2000),
    ])
    .copy_target();
    let index = TargetIndex::new(&target.document, || Ok(())).unwrap();
    for shift in [-1500, -1000, -500, 500, 1500] {
        let offset = Offset::new(shift).unwrap();
        for row in source.browse(offset, page(0, 200), || Ok(())).unwrap().rows {
            let reverse = index.matches(&row, page(0, 200), || Ok(())).unwrap();
            let mut expected = Vec::new();
            for (position, cue) in target.document.cues().iter().enumerate() {
                let forward = source
                    .matches(cue.start(), cue.end(), offset, page(0, 200), || Ok(()))
                    .unwrap();
                for link in forward
                    .rows
                    .iter()
                    .filter(|link| link.source_index == row.source_index)
                {
                    expected.push((cue.start(), position, cue.id(), link.overlap_ms.unwrap()));
                }
            }
            expected.sort_by_key(|&(start, position, _, _)| (start, position));
            assert_eq!(reverse.total, expected.len());
            assert_eq!(
                reverse
                    .rows
                    .iter()
                    .map(|link| (
                        link.cue.start(),
                        link.target_index,
                        link.cue.id(),
                        link.overlap_ms
                    ))
                    .collect::<Vec<_>>(),
                expected
            );
        }
    }
}

#[test]
fn dense_reverse_lookup_pages_and_cancels_without_retaining_pairs() {
    let source = reference(&[(0, 1000)]);
    let rows = source
        .browse(Offset::default(), page(0, 1), || Ok(()))
        .unwrap();
    let row = &rows.rows[0];
    let target = reference(&[(100, 900); 10_000]).copy_target();
    let index = TargetIndex::new(&target.document, || Ok(())).unwrap();
    let mut remaining = 3;
    let cancel = || {
        remaining -= 1;
        if remaining == 0 {
            Err("stop".into())
        } else {
            Ok(())
        }
    };
    assert_eq!(
        index.matches(row, page(0, 200), cancel).unwrap_err(),
        "stop"
    );
    assert!(index.matches(row, page(0, 201), || Ok(())).is_err());
    let last = index.matches(row, page(9999, 200), || Ok(())).unwrap();
    assert_eq!(last.total, 10_000);
    assert_eq!(last.rows.len(), 1);
    assert_eq!(last.rows[0].target_index, 9999);
    assert_eq!(last.rows[0].overlap_ms, 800);
}

#[test]
fn mixed_format_speakers_are_explicit_and_never_resolve_ties() {
    use SpeakerOrigin::*;
    let ass = "[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Name, Actor, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,Zoé,Pat,0,0,0,,Oui\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,Lou,0,0,0,,Oui\n";
    let vtt = "WEBVTT\n\n00:00:00.500 --> 00:00:01.500\n<v.left Zoé>Yes</v> <v Lou>Yes</v>\n\n00:00:02.000 --> 00:00:03.000\n<v Pat>Right\n";
    let source = Reference::parse(ass.as_bytes().to_vec(), Some("ass"), || Ok(())).unwrap();
    let target = Reference::parse(vtt.as_bytes().to_vec(), Some("vtt"), || Ok(())).unwrap();
    let links = source
        .matches(
            ms(500),
            ms(1500),
            Offset::new(-500).unwrap(),
            page(0, 2),
            || Ok(()),
        )
        .unwrap();
    assert_eq!(indices(&links), [0, 1]);
    assert_eq!(
        source.speakers(links.rows[0].source_index).unwrap(),
        SpeakerEvidence::Present(vec![
            Speaker {
                origin: Name,
                value: "Zoé"
            },
            Speaker {
                origin: Actor,
                value: "Pat"
            }
        ])
    );
    assert_eq!(
        source.speakers(links.rows[1].source_index).unwrap(),
        SpeakerEvidence::Present(vec![Speaker {
            origin: Actor,
            value: "Lou"
        }])
    );
    let snapshot = target.copy_target();
    assert_eq!(
        speakers(&snapshot, 0).unwrap(),
        SpeakerEvidence::Present(vec![
            Speaker {
                origin: Voice,
                value: "Zoé"
            },
            Speaker {
                origin: Voice,
                value: "Lou"
            }
        ])
    );
    assert_eq!(
        speakers(&snapshot, 1).unwrap(),
        SpeakerEvidence::Present(vec![Speaker {
            origin: Voice,
            value: "Pat"
        }])
    );
    assert_eq!(target.reading(0).unwrap().text, "Yes Yes");
    assert_eq!(source.original_bytes(), ass.as_bytes());
    assert_eq!(target.original_bytes(), vtt.as_bytes());
}

#[test]
fn speaker_fields_distinguish_blank_missing_and_unsupported() {
    use SpeakerEvidence::*;
    let ass = "[Script Info]\nScriptType: v4.00+\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Oui\n";
    let parse =
        |text: &str| Reference::parse(text.as_bytes().to_vec(), Some("ass"), || Ok(())).unwrap();
    let blank = parse(ass);
    assert_eq!(blank.speakers(0).unwrap(), Absent);
    let no_column = parse(&ass.replace(" Name,", "").replace("Default,,", "Default,"));
    assert_eq!(no_column.speakers(0).unwrap(), Unavailable);

    let cue = |text: String| Cue::new(subtitle_core::CueId(9), ms(0), ms(1000), text).unwrap();
    let mut target = blank.copy_target();
    target.document = subtitle_core::Document::new(vec![cue("Hello".into())]).unwrap();
    assert_eq!(speakers(&target, 0).unwrap(), Unavailable);
    assert!(speakers(&target, 1).is_err());
    let srt = Reference::parse(
        b"1\n00:00:00,000 --> 00:00:01,000\nPAT: <v Lou>Hello\n".to_vec(),
        Some("srt"),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(srt.speakers(0).unwrap(), Unavailable);

    let ssa = "[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Marked, Start, End, Style, Name, Actor, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,\tMo , Mo,0,0,0,,Hello\n";
    let source = Reference::parse(ssa.as_bytes().to_vec(), Some("ssa"), || Ok(())).unwrap();
    assert_eq!(source.format(), Format::Ssa);
    assert_eq!(
        source.speakers(0).unwrap(),
        Present(vec![
            Speaker {
                origin: SpeakerOrigin::Name,
                value: "Mo "
            },
            Speaker {
                origin: SpeakerOrigin::Actor,
                value: "Mo"
            }
        ])
    );
}

#[test]
fn voice_evidence_ignores_text_ambiguity_but_never_returns_partial_tags() {
    use SpeakerEvidence::*;
    let vtt = |text: &str| {
        Reference::parse(
            format!("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n{text}\n").into_bytes(),
            Some("vtt"),
            || Ok(()),
        )
        .unwrap()
    };
    let escaped = vtt("<v Jo &amp; Pat>a &lt; b</v>");
    assert_eq!(
        escaped.speakers(0).unwrap(),
        Present(vec![Speaker {
            origin: SpeakerOrigin::Voice,
            value: "Jo &amp; Pat"
        }])
    );
    assert_eq!(escaped.reading(0).unwrap().text, "a < b");
    let bare = vtt("Fish & chips");
    assert_eq!(bare.speakers(0).unwrap(), Absent);
    assert!(bare.reading(0).unwrap().warning.is_some());
    for text in [
        "<v Bob>R&D budget</v>",
        "<v Bob>Q & A",
        "&unknown; <v Bob>Hi</v>",
    ] {
        let r = vtt(text);
        assert!(r.reading(0).unwrap().warning.is_some());
        assert_eq!(
            r.speakers(0).unwrap(),
            Present(vec![Speaker {
                origin: SpeakerOrigin::Voice,
                value: "Bob"
            }])
        );
    }
    for text in [
        "PAT: <v Lou>Hello",
        "<v Lou>Hi</v><v>Bad",
        "<v Bob>R&D</i>",
        "<bad>&",
        "a < b",
    ] {
        assert!(vtt(text).speakers(0).is_err(), "{text}");
    }
    assert!(vtt(&"x".repeat(MAX_READING_BYTES + 1)).speakers(0).is_err());
}
