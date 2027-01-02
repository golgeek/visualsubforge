//! Rust preparation only. The existing script input must not gain access.
use serde_json::{Value, json};
use std::collections::BTreeMap;
use subtitle_core::Milliseconds;
use subtitle_formats::srt;
use vsf_application::{
    plugins::{Api, Capture, Context, Key, Manifest, Mode, Package, Preferences, Request},
    subtitle_file::parse_document,
    translation::{Offset, PageRequest, Reference, TranslationLanguages},
};

fn capture(api: Api, text: &str, extension: &str) -> Capture {
    configured_capture(api, text, extension, |_, _| {})
}

fn configured_capture(
    api: Api,
    text: &str,
    extension: &str,
    configure: impl FnOnce(&mut Manifest, &mut Request),
) -> Capture {
    let target = parse_document(text.as_bytes(), Some(extension)).unwrap();
    let mut request = Request {
        key: Key {
            generation: 1,
            revision: 2,
            context: 3,
        },
        scope: target
            .document
            .cues()
            .iter()
            .take(1)
            .map(|cue| cue.id())
            .collect(),
        mode: Mode::Check,
        context: Context {
            selection: vec![],
            text_selection: None,
            cursor: None,
            preferences: Preferences {
                minimum_blank_ms: 80,
                minimum_duration_ms: 800,
                maximum_duration_ms: 7000,
                cps_target: 20.0,
                rs_target_index: None,
            },
            scenes: None,
        },
        settings: BTreeMap::new(),
    };
    let mut package = Package {
        manifest: Manifest {
            version: 1,
            id: "test".into(),
            name: "Test".into(),
            api,
            entry: "main.js".into(),
            requires: vec![],
            editorial_languages: vec![],
            settings: BTreeMap::new(),
        },
        files: BTreeMap::from([("main.js".into(), "// target only".into())]),
        legacy: BTreeMap::new(),
    };
    configure(&mut package.manifest, &mut request);
    Capture::new(target.document, target.source, package, request, || Ok(())).unwrap()
}

fn reference(text: &str, extension: &str) -> Reference {
    Reference::parse(text.as_bytes().to_vec(), Some(extension), || Ok(())).unwrap()
}

fn srt_rows(count: usize, step: u64, text: &str) -> String {
    let stamp = |ms| srt::format_time(Milliseconds::new(ms).unwrap());
    (0..count)
        .map(|i| {
            let at = i as u64 * step;
            format!(
                "{}\n{} --> {}\n{text}\n\n",
                i + 1,
                stamp(at),
                stamp(at + 1000)
            )
        })
        .collect()
}

fn payload(capture: &Capture, original: Option<(&Reference, Offset)>) -> Result<Value, String> {
    let tags = TranslationLanguages::default();
    let data = capture.translation_evidence(&tags, original, || Ok(()))?;
    Ok(serde_json::to_value(data).unwrap())
}

#[test]
fn shared_overlap_signed_times_and_file_order_do_not_grant_script_access() {
    let original = reference(
        concat!(
            "WEBVTT private header\n\n",
            "00:00.100 --> 00:00.900\n<v Zoë><i>Original</i></v>\n\n",
            "00:00.100 --> 00:00.700\n<v Li>Uncertain</v><v>Bad\n\n",
            "00:01.000 --> 00:02.500\nLater\n\n",
        ),
        "vtt",
    );
    let text = srt_rows(3, 1000, "Target");
    let tags = TranslationLanguages {
        source: Some("zh-hant-TW".parse().unwrap()),
        target: Some("fr-ca".parse().unwrap()),
    };
    let offset = Offset::new(-500).unwrap();
    for api in [Api::Vsf1, Api::Vss1] {
        let job = capture(api, &text, "srt");
        let before = job.execution(|| Ok(())).unwrap();
        let data = job
            .translation_evidence(&tags, Some((&original, offset)), || Ok(()))
            .unwrap();
        let data = serde_json::to_value(data).unwrap();
        assert_eq!(
            data["languages"],
            json!({"source":"zh-Hant-TW","target":"fr-CA"})
        );
        let source = &data["reference"];
        assert_eq!(source["offsetMs"], -500);
        assert_eq!(source["chronological"], json!([0, 1, 2]));
        let rows = &source["cues"];
        assert_eq!(rows[2]["speakers"], json!({"known":[]}));
        assert_eq!(rows[0]["text"], "<v Zoë><i>Original</i></v>");
        assert_eq!(rows[0]["reading"], "Original");
        assert_eq!(rows[0]["speakers"], json!({"known":[{"voice":"Zoë"}]}));
        assert_eq!(rows[0]["startMs"], 100);
        assert_eq!(rows[0]["endMs"], 900);
        assert_eq!(rows[0]["mappedStartMs"], -400);
        assert_eq!(rows[0]["mappedEndMs"], 400);
        assert_eq!(rows[1]["speakers"], "unreliable");
        assert!(!rows[1]["warning"].is_null());
        assert_eq!(data["targets"][0]["speakers"], "unavailable");
        assert_eq!(
            data["targets"][0]["matches"],
            json!([
                {"sourceIndex":0,"overlapMs":400},
                {"sourceIndex":1,"overlapMs":200},
                {"sourceIndex":2,"overlapMs":500}
            ])
        );
        assert_eq!(
            data["targets"][1]["matches"],
            json!([{"sourceIndex":2,"overlapMs":1000}])
        );
        assert_eq!(data["targets"][2]["matches"], json!([]));
        let encoded = data.to_string();
        assert!(!encoded.contains("private header"));
        assert!(!encoded.contains(original.fingerprint()));
        let after = job.execution(|| Ok(())).unwrap();
        assert_eq!(before.script, after.script);
        assert_eq!(before.input, after.input);
        assert!(!after.input.to_string().contains("Original"));
    }
}

#[test]
fn unsorted_srt_keeps_file_positions_separate_from_chronological_matches() {
    let original = reference(
        concat!(
            "1\n00:00:00,100 --> 00:00:00,700\nLater\n\n",
            "2\n00:00:00,000 --> 00:00:00,900\nFirst\n\n",
            "3\n00:00:00,000 --> 00:00:00,700\nTied\n\n"
        ),
        "srt",
    );
    let target = capture(Api::Vss1, &srt_rows(1, 1000, "Target"), "srt");
    let data = payload(&target, Some((&original, Offset::default()))).unwrap();
    assert_eq!(data["reference"]["chronological"], json!([1, 2, 0]));
    assert_eq!(data["reference"]["cues"][0]["text"], "Later");
    assert_eq!(
        data["targets"][0]["matches"],
        json!([
            {"sourceIndex":1,"overlapMs":900},
            {"sourceIndex":2,"overlapMs":700},
            {"sourceIndex":0,"overlapMs":600}
        ])
    );
}

#[test]
fn target_only_and_absent_fields_stay_distinct_from_empty_evidence() {
    let target = capture(
        Api::Vsf1,
        include_str!("../../../tests/fixtures/subtitles/styles.ass"),
        "ass",
    );
    let tags = TranslationLanguages {
        source: None,
        target: Some("pt-BR".parse().unwrap()),
    };
    let data =
        serde_json::to_value(target.translation_evidence(&tags, None, || Ok(())).unwrap()).unwrap();
    assert_eq!(data["languages"], json!({"source":null,"target":"pt-BR"}));
    assert_eq!(data["reference"], Value::Null);
    assert_eq!(
        data["targets"][0],
        json!({"matches":null,"speakers":{"known":[{"name":"actor"}]}})
    );
    assert_eq!(data["targets"][1]["speakers"], json!({"known":[]}));
    let tags = TranslationLanguages {
        source: Some("en".parse().unwrap()),
        ..tags
    };
    assert!(target.translation_evidence(&tags, None, || Ok(())).is_err());

    let source = reference(
        &include_str!("../../../tests/fixtures/subtitles/styles.ssa")
            .replace(", Name,", ", Actor,"),
        "ssa",
    );
    let data = payload(&target, Some((&source, Offset::new(50).unwrap()))).unwrap();
    assert_eq!(data["languages"], json!({"source":null,"target":null}));
    assert_eq!(
        data["reference"]["cues"][0]["speakers"],
        json!({"known":[{"actor":"actor"}]})
    );
    assert_eq!(data["targets"][0]["matches"][0]["overlapMs"], 1950);
    assert!(!data.to_string().contains("Opaque:"));
}

#[test]
fn vss_signed_boundary_is_checked_after_mapping_even_for_unmatched_rows() {
    let text = srt_rows(1, 1000, "target");
    let vss = capture(Api::Vss1, &text, "srt");
    let modern = capture(Api::Vsf1, &text, "srt");
    let original = reference(&text, "srt");
    for (ms, fits) in [
        (i32::MAX as i64 - 1000, true),
        (i32::MAX as i64 - 999, false),
        (i32::MIN as i64, true),
        (i32::MIN as i64 - 1, false),
    ] {
        let input = Some((&original, Offset::new(ms).unwrap()));
        assert_eq!(payload(&vss, input).is_ok(), fits);
        assert_eq!(
            payload(&modern, input).unwrap()["reference"]["cues"][0]["mappedStartMs"],
            ms
        );
    }
}

#[test]
fn vss_rejects_an_out_of_range_offset_even_when_the_mapped_times_fit() {
    let source = reference("1\n00:00:01,000 --> 00:00:02,000\nLater\n\n", "srt");
    let input = Some((&source, Offset::new(i32::MIN as i64 - 1).unwrap()));
    let text = srt_rows(1, 0, "target");
    assert!(payload(&capture(Api::Vss1, &text, "srt"), input).is_err());
    assert!(payload(&capture(Api::Vsf1, &text, "srt"), input).is_ok());
}

#[test]
fn oversized_webvtt_target_is_distinct_from_ambiguous_speaker_markup() {
    let cue = |text: &str| {
        capture(
            Api::Vsf1,
            &format!("WEBVTT\n\n00:00.000 --> 00:01.000\n{text}\n\n"),
            "vtt",
        )
    };
    let large = cue(&"x".repeat(65537));
    assert!(payload(&large, None).is_err());
    assert!(large.execution(|| Ok(())).is_ok());
    let ambiguous = cue("<v Li>Hi</v><v>Bad");
    assert_eq!(
        payload(&ambiguous, None).unwrap()["targets"][0]["speakers"],
        "unreliable"
    );
}

#[test]
fn dense_input_is_refused_in_full_and_cancellation_does_not_change_the_capture() {
    let target = capture(Api::Vsf1, &srt_rows(501, 0, "Target"), "srt");
    let dense = reference(&srt_rows(201, 0, "Source"), "srt");
    assert!(
        payload(&target, Some((&dense, Offset::default())))
            .unwrap_err()
            .contains("200 reference matches")
    );
    let original = reference(&srt_rows(200, 0, "Source"), "srt");
    let input = Some((&original, Offset::default()));
    assert!(
        payload(&target, input)
            .unwrap_err()
            .contains("100,000 reference matches")
    );
    let tags = TranslationLanguages::default();
    let mut remaining = 8;
    let error = target
        .translation_evidence(&tags, input, || {
            remaining -= 1;
            if remaining == 0 {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        })
        .err()
        .unwrap();
    assert_eq!(error, "cancelled");
    let input = Some((&original, Offset::new(1000).unwrap()));
    assert_eq!(
        payload(&target, input).unwrap()["targets"][0]["matches"],
        json!([])
    );
}

#[test]
fn reading_and_escaped_payload_limits_never_return_partial_data() {
    let target = capture(Api::Vsf1, &srt_rows(1, 0, "Target"), "srt");
    let large = reference(&srt_rows(1, 0, &"x".repeat(65537)), "srt");
    assert!(
        payload(&target, Some((&large, Offset::default())))
            .unwrap_err()
            .contains("64 KiB")
    );
    let quoted = reference(&srt_rows(80, 1000, &"\"".repeat(60000)), "srt");
    assert!(
        payload(&target, Some((&quoted, Offset::default())))
            .unwrap_err()
            .contains("16 MiB")
    );
}

#[test]
#[ignore = "10k reference preparation measurement"]
fn prepare_two_episode_tracks() {
    let target = capture(Api::Vsf1, &srt_rows(10000, 1000, "Café"), "srt");
    let source = reference(&srt_rows(10000, 1000, "<i>Coffee</i>"), "srt");
    let tags = TranslationLanguages::default();
    let offset = Offset::new(-250).unwrap();
    let start = std::time::Instant::now();
    let data = target
        .translation_evidence(&tags, Some((&source, offset)), || Ok(()))
        .unwrap();
    let elapsed = start.elapsed();
    let bytes = serde_json::to_vec(&data).unwrap();
    let data: Value = serde_json::from_slice(&bytes).unwrap();
    let rows = data["targets"].as_array().unwrap();
    assert_eq!(rows.len(), 10000);
    for (i, row) in rows.iter().enumerate() {
        let ms = |n| Milliseconds::new(n).unwrap();
        let start = 1000 * i as u64;
        let expected = source
            .matches(
                ms(start),
                ms(start + 1000),
                offset,
                PageRequest {
                    offset: 0,
                    limit: 200,
                },
                || Ok(()),
            )
            .unwrap();
        assert_eq!(row["matches"].as_array().unwrap().len(), expected.total);
        for (j, link) in expected.rows.iter().enumerate() {
            assert_eq!(row["matches"][j]["sourceIndex"], link.source_index);
            assert_eq!(row["matches"][j]["overlapMs"], link.overlap_ms.unwrap());
        }
    }
    eprintln!("10k + 10k. Prepared in {elapsed:?}, {} bytes", bytes.len());
}

#[test]
fn provisional_split_rows_cannot_be_presented_as_accepted_evidence() {
    let job = configured_capture(
        Api::Vss1,
        &srt_rows(1, 0, "Target"),
        "srt",
        |manifest, request| {
            manifest.requires.push("vss-general".into());
            request.mode = Mode::Fix;
            request
                .settings
                .insert("Action".into(), json!("OnSplitSubtitle"));
            request.context.selection.clone_from(&request.scope);
            request.context.cursor = Some(Milliseconds::new(500).unwrap());
        },
    );
    assert!(payload(&job, None).unwrap_err().contains("staged split"));
}

#[test]
#[ignore = "full reference work and row budget boundaries"]
fn bounded_even_with_few_actual_matches() {
    // One long cue makes every short cue a candidate at the end of the episode.
    let short = srt_rows(8000, 1000, "Short");
    let source = reference(&short.replacen("00:00:01,000", "03:00:00,000", 1), "srt");
    let targets = |count| capture(Api::Vsf1, &srt_rows(count, 0, "Target"), "srt");
    let input = Some((&source, Offset::new(-8000000).unwrap()));
    let tags = TranslationLanguages::default();
    assert!(
        targets(8000)
            .translation_evidence(&tags, input, || Ok(()))
            .is_ok()
    );
    assert!(
        payload(&targets(8001), input)
            .unwrap_err()
            .contains("inspection limit")
    );
    assert!(
        payload(&targets(92001), input)
            .unwrap_err()
            .contains("combined subtitle cues")
    );
}
