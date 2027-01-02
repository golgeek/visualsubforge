use super::*;
use crate::{
    translation::{Offset, PageRequest, Reference, TargetIndex, TranslationLanguages},
    translation_memory::review::{Comparison::*, Review},
    translation_memory_file::Memory,
};

const ORIGINAL: &str = "WEBVTT\n\n00:00:00.100 --> 00:00:02.500\n<v Lee>Stay here.</v>\n\n00:00:02.600 --> 00:00:04.000\n<v Pat>Now!\n\n00:00:05.100 --> 00:00:05.900\nGone\n";
const TRANSLATION: &str = r"[Script Info]
ScriptType: v4.00+
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:00.80,Default,Lee,0,0,0,,Reste
Dialogue: 0,0:00:00.80,0:00:02.50,Default,Lee,0,0,0,,{\i1}ici.
Dialogue: 0,0:00:02.50,0:00:03.70,Default,Pat,0,0,0,,Allez !
";

fn read(text: &str, extension: &str) -> Reference {
    Reference::parse(text.as_bytes().to_vec(), Some(extension), || Ok(())).unwrap()
}

fn languages() -> TranslationLanguages {
    TranslationLanguages {
        source: Some("en-US".parse().unwrap()),
        target: Some("fr-CA".parse().unwrap()),
    }
}

fn review<'a>(
    reference: &'a Reference,
    target: &'a subtitle_formats::Parsed,
    languages: &'a TranslationLanguages,
) -> Review<'a> {
    Review {
        reference,
        target,
        target_revision: 71,
        languages,
        offset: Offset::new(-300).unwrap(),
        episode: "Îles · 3",
    }
}

#[test]
fn explicit_split_does_not_follow_a_bridge_or_save_skipped_rows() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let page = PageRequest {
        offset: 0,
        limit: 3,
    };
    let rows = source.browse(review.offset, page, || Ok(())).unwrap();
    assert_eq!(rows.rows[0].mapped_start_ms, -200);
    let reverse = TargetIndex::new(&target.document, || Ok(())).unwrap();
    let links: Vec<_> = rows
        .rows
        .iter()
        .map(|s| {
            reverse
                .matches(s, page, || Ok(()))
                .unwrap()
                .rows
                .iter()
                .map(|r| (r.target_index, r.overlap_ms))
                .collect::<Vec<_>>()
        })
        .collect();
    assert_eq!(
        links,
        [vec![(0, 800), (1, 1400)], vec![(1, 200), (2, 1200)], vec![]]
    );

    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("series.vsftm");
    let mut memory = Memory::create(&path, &[], || Ok(())).unwrap();
    let initial = memory.review_index(|| Ok(())).unwrap();
    let split = review.propose(&[0], &[0, 1], || Ok(())).unwrap();
    let skipped = review.propose(&[1], &[2], || Ok(())).unwrap();
    assert_eq!(initial.compare(&split).unwrap(), New);
    assert_eq!(memory.record_count(), 0);
    let record = split.approve("1".repeat(32)).unwrap();
    memory
        .version()
        .replace([Ok(record)].into_iter(), &[], || Ok(()))
        .unwrap();
    let mut reopened = Memory::open(&path, || Ok(())).unwrap();
    assert_eq!(reopened.record_count(), 1);
    let Record::Pair(pair) = reopened.get(0).unwrap() else {
        panic!()
    };
    assert_eq!(pair.direction.source.as_str(), "en-US");
    assert_eq!(pair.direction.target.as_str(), "fr-CA");
    assert_eq!(pair.episode, "Îles · 3");
    assert_eq!(pair.reference_sha256, source.fingerprint());
    assert_eq!(pair.reference_codec, Codec::Utf8);
    assert_eq!(pair.offset_ms, -300);
    assert_eq!(pair.target_revision, 71);
    assert_eq!(pair.source.cues.len(), 1);
    let cue = &pair.source.cues[0];
    assert_eq!((cue.start_ms, cue.end_ms), (100, 2500));
    assert_eq!(cue.speakers.as_ref().unwrap()[0].origin, Voice);
    assert_eq!(pair.target.cues.len(), 2);
    let second = &pair.target.cues[1];
    assert_eq!((second.cue_id, second.index), (2, 1));
    assert_eq!(second.text, r"{\i1}ici.");
    assert_eq!(second.speakers.as_ref().unwrap()[0].origin, Name);
    let index = reopened.review_index(|| Ok(())).unwrap();
    assert_ne!(index.publication(), initial.publication());
    assert_ne!(index.digest(), initial.digest());
    assert_eq!(index.compare(&skipped).unwrap(), New);
    let again = review.propose(&[0], &[0, 1], || Ok(())).unwrap();
    assert_eq!(index.compare(&again).unwrap(), Duplicate);
    // A deliberate correction with no positive overlap.
    let corrected = review.propose(&[2], &[0], || Ok(())).unwrap();
    assert_eq!(corrected.evidence().source.cues[0].speakers, Some(vec![]));
}

#[test]
fn repeats_ignore_session_ids_but_preserve_provenance_direction_and_alternatives() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let mut review = review(&source, &target, &languages);
    let propose = |r: &Review<'_>| r.propose(&[0], &[0, 1], || Ok(())).unwrap();
    let Record::Pair(mut saved) = propose(&review).approve("a".repeat(32)).unwrap() else {
        panic!()
    };
    saved.target_revision = 0;
    saved.target.cues[0].cue_id = 88;
    saved.source.cues[0].cue_id = 56;
    let bytes = stage(vec![term(), Record::Pair(saved)]).unwrap();
    let index = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    let compare = |r: &Review<'_>| index.compare(&propose(r)).unwrap();
    assert_eq!(compare(&review), Duplicate);
    review.episode = "Îles · 8";
    assert_eq!(compare(&review), SameWording);
    review.episode = "Îles · 3";
    review.offset = Offset::new(300).unwrap();
    assert_eq!(compare(&review), SameWording);
    review.offset = Offset::new(-300).unwrap();
    let changed = read(&TRANSLATION.replace("Lee", "Pat"), "ass").copy_target();
    review.target = &changed;
    assert_eq!(compare(&review), SameWording);
    let alternative = read(&TRANSLATION.replace("Reste", "Attends"), "ass").copy_target();
    review.target = &alternative;
    assert_eq!(compare(&review), Alternative);
    let second = propose(&review).approve("2".repeat(32)).unwrap();
    let bytes = stage(vec![open(&bytes).unwrap().get(1).unwrap(), second]).unwrap();
    let both = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    assert_eq!(both.compare(&propose(&review)).unwrap(), Duplicate);
    review.target = &target;
    assert_eq!(both.compare(&propose(&review)).unwrap(), Duplicate);
    let mut other = languages.clone();
    other.target = Some("fr-FR".parse().unwrap());
    review.languages = &other;
    assert_eq!(compare(&review), New);
    let reversed = TranslationLanguages {
        source: languages.target.clone(),
        target: languages.source.clone(),
    };
    review.languages = &reversed;
    assert_eq!(compare(&review), New);
}

#[test]
fn preserve_legacy_decoding_and_distinguish_unavailable_voices() {
    let source = Reference::parse_with(
        b"1\n00:00:01,000 --> 00:00:02,000\nCaf\xe9\n".to_vec(),
        Some("srt"),
        Some(Codec::Western),
        || Ok(()),
    )
    .unwrap();
    let target = read(
        include_str!("../../../../../tests/fixtures/subtitles/styles.ssa"),
        "ssa",
    )
    .copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let p = review.propose(&[0], &[0, 1], || Ok(())).unwrap();
    let evidence = p.evidence();
    assert_eq!(evidence.reference_codec, Codec::Western);
    assert_eq!(evidence.source.cues[0].text, "Café");
    assert_eq!(evidence.source.cues[0].speakers, None);
    assert_eq!(evidence.target.format, Ssa);
    assert_eq!(evidence.target.cues[1].speakers, Some(vec![]));
    assert!(p.approve("0".repeat(32)).is_err());

    let ambiguous = read(&ORIGINAL.replace("</v>", "</b>"), "vtt");
    let other = Review {
        reference: &ambiguous,
        ..review
    };
    let p = other.propose(&[0, 1], &[0], || Ok(())).unwrap();
    assert_eq!(p.evidence().source.cues[0].speakers, None);
    assert_eq!(
        p.evidence().source.cues[1].speakers.as_ref().unwrap()[0].value,
        "Pat"
    );
    stage(vec![p.approve("c".repeat(32)).unwrap()]).unwrap();
}

#[test]
fn reject_invalid_selections_and_discard_cancelled_reviews() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let mut review = review(&source, &target, &languages);
    for invalid in [&[][..], &[1, 0], &[0, 0], &[usize::MAX], &[0; 65]] {
        assert!(review.propose(invalid, &[0], || Ok(())).is_err());
        assert!(review.propose(&[0], invalid, || Ok(())).is_err());
    }
    for stop in 1..=5 {
        let mut calls = 0;
        assert!(
            review
                .propose(&[0], &[0, 1], || {
                    calls += 1;
                    if calls == stop {
                        return Err("cancel".into());
                    }
                    Ok(())
                })
                .is_err()
        );
    }
    let bytes = stage(vec![term(), Record::Pair(pair(1))]).unwrap();
    for stop in 1..=3 {
        let mut calls = 0;
        assert!(
            open(&bytes)
                .unwrap()
                .review_index(|| {
                    calls += 1;
                    if calls == stop {
                        return Err("cancel".into());
                    }
                    Ok(())
                })
                .is_err()
        );
    }
    review.episode = " ";
    assert!(review.propose(&[0], &[0], || Ok(())).is_err());
    review.episode = "Private";
    let missing = TranslationLanguages {
        source: None,
        target: languages.target.clone(),
    };
    review.languages = &missing;
    assert!(review.propose(&[0], &[0], || Ok(())).is_err());
}

fn srt(lines: impl Iterator<Item = String>) -> Reference {
    let text: String = lines
        .enumerate()
        .map(|(i, line)| format!("{}\n00:00:01,000 --> 00:00:02,000\n{line}\n\n", i + 1))
        .collect();
    read(&text, "srt")
}

#[test]
fn an_earlier_target_split_preserves_later_repeats() {
    let source = srt(["Stay here", "Now", "Gone"].into_iter().map(String::from));
    let before = srt(["Reste ici", "Allez", "Parti"]
        .into_iter()
        .map(String::from))
    .copy_target();
    let after = srt(["Reste", "ici", "Allez", "Parti"]
        .into_iter()
        .map(String::from))
    .copy_target();
    let languages = languages();
    let mut review = review(&source, &before, &languages);
    let records = (0..3)
        .map(|i| {
            review
                .propose(&[i], &[i], || Ok(()))
                .unwrap()
                .approve(format!("{:032x}", i + 1))
                .unwrap()
        })
        .collect();
    let bytes = stage(records).unwrap();
    let index = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    review.target = &after;
    let split = review.propose(&[0], &[0, 1], || Ok(())).unwrap();
    assert_eq!(index.compare(&split).unwrap(), Alternative);
    for i in [1, 2] {
        let shifted = review.propose(&[i], &[i + 1], || Ok(())).unwrap();
        assert_eq!(index.compare(&shifted).unwrap(), Duplicate);
        assert_eq!(shifted.evidence().target.cues[0].index as usize, i + 1);
    }
}

#[test]
fn stable_occurrence_fields_distinguish_identical_wording() {
    let source = srt(["Now", "Now"].into_iter().map(String::from));
    let target = srt(["Allez"].into_iter().map(String::from)).copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let proposed = review.propose(&[0], &[0], || Ok(())).unwrap();
    let compare = |change: fn(&mut Pair)| {
        let Record::Pair(mut saved) = review
            .propose(&[0], &[0], || Ok(()))
            .unwrap()
            .approve("1".repeat(32))
            .unwrap()
        else {
            unreachable!()
        };
        change(&mut saved);
        let bytes = stage(vec![Record::Pair(saved)]).unwrap();
        open(&bytes)
            .unwrap()
            .review_index(|| Ok(()))
            .unwrap()
            .compare(&proposed)
            .unwrap()
    };
    assert_eq!(compare(|_| {}), Duplicate);
    assert_eq!(
        compare(|p| p.reference_sha256 = "a".repeat(64)),
        SameWording
    );
    assert_eq!(compare(|p| p.reference_codec = Codec::Western), SameWording);
    assert_eq!(compare(|p| p.source.format = Ass), SameWording);
    assert_eq!(compare(|p| p.target.format = Ass), SameWording);
    assert_eq!(compare(|p| p.source.cues[0].index = 1), SameWording);
    assert_eq!(compare(|p| p.source.cues[0].start_ms += 10), SameWording);
    assert_eq!(compare(|p| p.source.cues[0].end_ms += 10), SameWording);
    assert_eq!(compare(|p| p.target.cues[0].start_ms += 10), SameWording);
    assert_eq!(compare(|p| p.target.cues[0].end_ms += 10), SameWording);
}

#[test]
fn keep_cue_boundaries_and_validate_group_and_wire_limits() {
    let source = srt(["A", "B", "AB"].into_iter().map(String::from));
    let target = source.copy_target();
    let languages = languages();
    let mut review = review(&source, &target, &languages);
    let row = review
        .propose(&[0, 1], &[0, 1], || Ok(()))
        .unwrap()
        .approve("a".repeat(32))
        .unwrap();
    let bytes = stage(vec![row]).unwrap();
    let index = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    let comparison = |a: &[usize], b: &[usize]| {
        index
            .compare(&review.propose(a, b, || Ok(())).unwrap())
            .unwrap()
    };
    assert_eq!(comparison(&[2], &[0, 1]), New);
    assert_eq!(comparison(&[0, 1], &[2]), Alternative);

    let many = srt((0..65).map(|_| "a".repeat(1024)));
    review.reference = &many;
    let positions: Vec<_> = (0..65).collect();
    assert!(review.propose(&positions[..64], &[0], || Ok(())).is_ok());
    assert!(review.propose(&positions, &[0], || Ok(())).is_err());
    let large = srt((0..64).map(|_| "a".repeat(1025)));
    review.reference = &large;
    assert!(review.propose(&positions[..64], &[0], || Ok(())).is_err());

    let escaped = srt((0..64).map(|_| "\"".repeat(1024)));
    review.reference = &escaped;
    let escaped_target = escaped.copy_target();
    review.target = &escaped_target;
    let p = review
        .propose(&positions[..64], &positions[..64], || Ok(()))
        .unwrap();
    assert!(p.approve("b".repeat(32)).is_err());
}

#[test]
#[ignore = "season-sized review index and 10k-cue proposal measurement"]
fn season_review() {
    use std::time::Instant;
    let source = srt((0..10_000).map(|n| format!("Where is Éloïse? {n}")));
    let target = srt((0..10_000).map(|n| format!("Où est Éloïse ? {n}"))).copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let propose = |i| review.propose(&[i], &[i], || Ok(())).unwrap();
    let mut bytes = vec![];
    write_snapshot(
        &mut bytes,
        publication(),
        (0..24_000).map(|id| {
            let i = id % 10_000;
            let episode = format!("Îles · {}", id / 1000 + 1);
            let other = Review {
                episode: &episode,
                ..review
            };
            other
                .propose(&[i], &[i], || Ok(()))?
                .approve(format!("{:032x}", id + 1))
        }),
        || Ok(()),
    )
    .unwrap();
    let mut snapshot = open(&bytes).unwrap();
    let start = Instant::now();
    let index = snapshot.review_index(|| Ok(())).unwrap();
    let indexed = start.elapsed();
    let mut repeats = 0;
    for i in 0..10_000 {
        match index.compare(&propose(i)).unwrap() {
            Duplicate => repeats += 1,
            SameWording => (),
            _ => panic!("missing approval"),
        }
    }
    assert_eq!(repeats, 1000);
    eprintln!(
        "{} bytes, index {indexed:?}, 10k proposals {:?}",
        bytes.len(),
        start.elapsed() - indexed
    );

    let batch: Vec<_> = (0..10_000).map(propose).collect();
    let start = Instant::now();
    let rows = index.compare_batch(&batch, || Ok(())).unwrap();
    let elapsed = start.elapsed();
    assert_eq!(rows.len(), 10_000);
    for (i, row) in rows.iter().enumerate() {
        assert!(row.earlier.is_none());
        let saved = row.saved.as_ref().unwrap();
        let expected = if (2000..3000).contains(&i) {
            Duplicate
        } else {
            SameWording
        };
        assert_eq!(saved.comparison, expected);
        assert_eq!(
            snapshot.reviewed_pair(&saved.first).unwrap().id,
            format!("{:032x}", i + 1)
        );
    }
    eprintln!(
        "10k batch {elapsed:?}, with saved evidence {:?}",
        start.elapsed()
    );

    let repeated = || std::iter::repeat_n(&batch[0], MAX_RECORDS);
    let at_limit = index.compare_batch(repeated(), || Ok(())).unwrap();
    assert_eq!(at_limit.len(), MAX_RECORDS);
    assert_eq!(at_limit.last().unwrap().earlier.as_ref().unwrap().first, 0);
    drop(at_limit);
    let unknown_size = repeated().chain([&batch[0]]).filter(|_| true);
    assert!(index.compare_batch(unknown_size, || Ok(())).is_err());
}

#[test]
fn show_first_strongest_saved_and_pending_matches_independently() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let propose = |episode, positions: &[usize]| {
        Review { episode, ..review }
            .propose(&[0], positions, || Ok(()))
            .unwrap()
    };
    let saved = |episode, positions: &[usize], id| {
        propose(episode, positions)
            .approve(format!("{id:032x}"))
            .unwrap()
    };
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("series.vsftm");
    let original = Memory::create(&path, &[], || Ok(())).unwrap();
    let mut memory = original
        .version()
        .replace(
            [
                term(),
                saved("One", &[0], 1),
                saved("Two", &[0, 1], 2),
                saved("Three", &[0, 1], 3),
                saved("Three", &[0, 1], 4),
            ]
            .into_iter()
            .map(Ok),
            &[],
            || Ok(()),
        )
        .unwrap();
    let index = memory.review_index(|| Ok(())).unwrap();
    let alternative = propose("One", &[2]);
    let other = propose("Four", &[0, 1]);
    let repeat = propose("Three", &[0, 1]);
    let new = review.propose(&[1], &[2], || Ok(())).unwrap();
    let selected = [&alternative, &other, &repeat, &repeat, &repeat, &new, &new];
    let results = index.compare_batch(selected, || Ok(())).unwrap();
    let expected = [
        (Some((Alternative, 1)), None),
        (Some((SameWording, 2)), Some((Alternative, 0))),
        (Some((Duplicate, 3)), Some((SameWording, 1))),
        (Some((Duplicate, 3)), Some((Duplicate, 2))),
        (Some((Duplicate, 3)), Some((Duplicate, 2))),
        (None, None),
        (None, Some((Duplicate, 5))),
    ];
    assert_eq!(results.len(), expected.len());
    for (row, (stored, pending)) in results.iter().zip(expected) {
        let saved = row.saved.as_ref().map(|m| {
            let pair = memory.reviewed_pair(&m.first).unwrap();
            (m.comparison, u32::from_str_radix(&pair.id, 16).unwrap())
        });
        assert_eq!(saved, stored);
        assert_eq!(
            row.earlier.as_ref().map(|m| (m.comparison, m.first)),
            pending
        );
    }

    // Removing earlier choices only changes pending evidence.
    let fewer = index.compare_batch([&repeat, &new], || Ok(())).unwrap();
    assert_eq!(fewer[0].saved, results[2].saved);
    assert!(fewer.iter().all(|r| r.earlier.is_none()));
    assert_eq!(memory.record_count(), 5);
    assert_eq!(memory.publication(), index.publication());
}

#[test]
fn saved_evidence_rejects_reused_publication_ids_and_edited_bytes() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let proposal = || review.propose(&[0], &[0, 1], || Ok(())).unwrap();
    let bytes = stage(vec![proposal().approve("1".repeat(32)).unwrap()]).unwrap();
    let mut snapshot = Snapshot::open(Cursor::new(bytes.clone()), || Ok(())).unwrap();
    let index = snapshot.review_index(|| Ok(())).unwrap();
    let rows = index.compare_batch([&proposal()], || Ok(())).unwrap();
    let row = &rows[0].saved.as_ref().unwrap().first;
    let changed = stage(vec![proposal().approve("2".repeat(32)).unwrap()]).unwrap();
    let mut other = open(&changed).unwrap();
    assert_eq!(index.publication(), other.publication());
    assert!(other.reviewed_pair(row).is_err());
    assert_eq!(
        open(&bytes).unwrap().reviewed_pair(row).unwrap().id,
        "1".repeat(32)
    );
    *snapshot.reader.get_mut() = changed;
    assert!(snapshot.reviewed_pair(row).is_err());
}

#[test]
fn cancelled_batch_keeps_no_partial_matches_or_positions() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let a = review.propose(&[0], &[0], || Ok(())).unwrap();
    let b = review.propose(&[0], &[1], || Ok(())).unwrap();
    let bytes = stage(vec![term()]).unwrap();
    let index = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    for stop in 1..=4 {
        let mut calls = 0;
        assert_eq!(
            index
                .compare_batch([&a, &b, &a], || {
                    calls += 1;
                    if calls == stop {
                        return Err("cancel".into());
                    }
                    Ok(())
                })
                .unwrap_err(),
            "cancel"
        );
    }
    assert!(index.compare_batch([], || Err("cancel".into())).is_err());
    let oversized = std::iter::repeat_n(&a, MAX_RECORDS + 1);
    assert!(
        index
            .compare_batch(oversized, || panic!("count known"))
            .is_err()
    );
    let rows = index.compare_batch([&a], || Ok(())).unwrap();
    assert!(rows[0].saved.is_none() && rows[0].earlier.is_none());
}

#[test]
fn earlier_matches_respect_language_variants_and_direction() {
    let source = read(ORIGINAL, "vtt");
    let target = read(TRANSLATION, "ass").copy_target();
    let languages = languages();
    let review = review(&source, &target, &languages);
    let propose = |from: &str, to: &str| {
        let languages = TranslationLanguages {
            source: Some(from.parse().unwrap()),
            target: Some(to.parse().unwrap()),
        };
        Review {
            languages: &languages,
            ..review
        }
        .propose(&[0], &[0], || Ok(()))
        .unwrap()
    };
    let bytes = stage(vec![]).unwrap();
    let index = open(&bytes).unwrap().review_index(|| Ok(())).unwrap();
    let ca = propose("en-US", "fr-CA");
    let fr = propose("en-US", "fr-FR");
    let reverse = propose("fr-CA", "en-US");
    let rows = index
        .compare_batch([&ca, &fr, &reverse, &fr], || Ok(()))
        .unwrap();
    assert!(rows[..3].iter().all(|r| r.earlier.is_none()));
    let repeated = rows[3].earlier.as_ref().unwrap();
    assert_eq!((repeated.comparison, repeated.first), (Duplicate, 1));
}
