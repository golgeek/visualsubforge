use subtitle_formats::Format;
use vsf_application::conversion::release::{
    self,
    SrtFlavor::{self, *},
    SrtProjection,
};
const ASS: &str = include_str!("../../../tests/fixtures/subtitles/station.ass");
const SRT: &str = include_str!("../../../tests/fixtures/subtitles/station.srt");
fn project(text: &str, flavor: SrtFlavor) -> SrtProjection {
    let source = subtitle_formats::parse(text, None).unwrap();
    let result = release::project(&source.document, &source.source, flavor, || Ok(())).unwrap();
    if let Some(output) = &result.output {
        let parsed = subtitle_formats::parse(output, Some(Format::Srt)).unwrap();
        assert_eq!(parsed.document.cues().len(), result.document.cues().len());
        for (index, (a, b)) in parsed
            .document
            .cues()
            .iter()
            .zip(result.document.cues())
            .enumerate()
        {
            assert_eq!(a.id().0, index as u64 + 1);
            assert_eq!(
                (a.start(), a.end(), a.text()),
                (b.start(), b.end(), b.text())
            );
        }
    }
    result
}
fn has(p: &SrtProjection, code: &str) -> bool {
    p.report.issues.iter().any(|issue| issue.code == code)
}
#[test]
fn positions_use_the_srt_canvas_once_and_warn_on_estimated_script_sizes() {
    let source = include_str!("../../../tests/fixtures/subtitles/styles.ssa")
        .replace("Red title", r"{\a3\pos(600,337.5)}Red title");
    let result = project(&source, Extended);
    assert!(!has(&result, "estimated_canvas"));
    let srt = result.output.unwrap();
    assert!(srt.contains(r"{\an3}{\pos(360,270)}<b>Red title</b>"));
    assert_eq!(project(&srt, Extended).output.unwrap(), srt);
    let unknown = source.replace("PlayResY: 360", "");
    assert!(has(&project(&unknown, Extended), "estimated_canvas"));
    assert!(!has(&project(&unknown, Basic), "estimated_canvas"));
}

#[test]
fn station_omit_paths_resolve_emphasis_and_keep_lyrics_once() {
    for mode in [Extended, Basic, Plain] {
        let result = project(ASS, mode);
        let cues = result.document.cues();
        assert_eq!(cues.len(), 5);
        assert_eq!(
            cues[0].text(),
            match mode {
                Extended => r"{\an8}{\pos(192,32)}<b>West Gate</b>",
                Basic => "<b>West Gate</b>",
                Plain => "West Gate",
            }
        );
        assert_eq!(cues[3].id().0, 5);
        assert_eq!(
            cues[3].text(),
            if mode == Plain {
                "東京 Tokyo"
            } else {
                "<b>東京</b> Tokyo"
            }
        );
        assert_eq!(cues[4].text(), "Next train");
        assert_eq!(
            result
                .output
                .as_ref()
                .unwrap()
                .matches("Next train")
                .count(),
            1
        );
        for code in [
            "empty_omitted",
            "drawing_removed",
            "overlap",
            "timed_removed",
            "other_records_removed",
        ] {
            assert!(has(&result, code), "{code}");
        }
    }
}
#[test]
fn basic_preserves_emphasis_plain_removes_it_and_extended_normalizes_static_coordinates() {
    for mode in [Extended, Basic, Plain] {
        let result = project(SRT, mode);
        let cues = result.document.cues();
        assert_eq!(cues[1].start().get(), 1001);
        assert_eq!(
            cues[2].text(),
            if mode == Plain {
                "On the train."
            } else {
                "On the <i>train</i>."
            }
        );
        assert_eq!(cues[3].end().get(), 8126);
        assert_eq!(
            cues[3].text(),
            if mode == Extended {
                r"{\an3}Příští vlak"
            } else {
                "Příští vlak"
            }
        );
    }
    let input = SRT.replace("00:00:06,000", "00:00:06,000 X1:24 X2:56 Y1:20 Y2:28");
    assert!(project(&input, Extended).output.unwrap().contains(" X1:24"));
    let clean = project(&input, Basic);
    assert!(has(&clean, "srt_rectangle"));
    assert!(!clean.output.unwrap().contains(" X1:24"));
}
fn single(text: &str) -> String {
    format!("49\n00:00:01,001 --> 00:00:03,008\n{text}\n\n")
}
#[test]
fn only_syntax_is_removed_and_ambiguous_cases_are_reported() {
    let literal = r"C:\new\home {literal} café 👩‍🔬";
    let basic = project(&single(literal), Basic);
    assert_eq!(basic.document.cues()[0].text(), literal);
    let rich = single(r"{\i1}A{\b1}B{\i0}C{\b0}\N<u><font color='red'>déjà</font></u>");
    assert_eq!(
        project(&rich, Basic).document.cues()[0].text(),
        "<i>A</i><b><i>B</i>C</b>\n<u>déjà</u>"
    );
    assert_eq!(project(&rich, Plain).document.cues()[0].text(), "ABC\ndéjà");
    let incomplete = "{\\i1\n}Hello";
    let ambiguous = project(&single(incomplete), Plain);
    assert_eq!(ambiguous.document.cues()[0].text(), incomplete);
    assert!(has(&ambiguous, "ambiguous_text"));
    let duplicate = project(&single(r"{\an7}{\an5}Hello"), Extended);
    assert!(has(&duplicate, "placement_conflict"));
    assert_eq!(duplicate.document.cues()[0].text(), "Hello");
    let drawing = project(&single(r"{\p1}m 0 0 l 6 6{\p0}"), Basic);
    assert!(drawing.output.is_none() && has(&drawing, "empty_release"));
}

use std::{fs, path::Path};
use vsf_application::{
    conversion::{
        ConversionPrecision,
        variants::{self, ReleaseRecipe, ReleaseRequest, ReleaseScope, ReleaseVariant},
    },
    encoding::Codec,
};

fn request(root: &Path) -> ReleaseRequest {
    let files = [
        ("{episode}.ass", None),
        ("{episode}.srt", Some(Extended)),
        ("{episode}.no-tags.srt", Some(Basic)),
        ("{episode}.ansi.srt", Some(Plain)),
    ]
    .into_iter()
    .enumerate()
    .map(|(index, (pattern, srt))| ReleaseVariant {
        pattern: pattern.into(),
        srt,
        enabled: index < 3,
        codec: if index == 3 {
            Codec::Western
        } else {
            Codec::Utf8
        },
    })
    .collect();
    ReleaseRequest {
        folder: root.display().to_string(),
        episode: "E03".into(),
        sample_id: "1".into(),
        loss_offset: 0,
        changes: vec![],
        approvals: vec![],
        recipe: ReleaseRecipe {
            files,
            precision: ConversionPrecision::Exact,
            scope: ReleaseScope::All,
        },
    }
}
fn prepare(text: &str, request: &ReleaseRequest) -> variants::Plan {
    let input = subtitle_formats::parse(text, None).unwrap();
    variants::prepare(&input.document, &input.source, request, &[], || Ok(())).unwrap()
}
#[test]
fn three_outputs_use_one_source_and_legacy_loss_blocks_the_whole_set() {
    let root = tempfile::tempdir().unwrap();
    let mut r = request(root.path());
    r.recipe.files[3].enabled = true;
    let plan = prepare(ASS, &r);
    let loss = &plan.summary.files[3];
    assert!(plan.summary.blocked);
    assert_eq!(loss.loss_count, 2);
    assert!(loss.losses[0].contains("#5 ") && loss.losses[0].contains("東京"));
    assert!(plan.stage(|| Ok(())).is_err());
    assert_eq!(root.path().read_dir().unwrap().count(), 0);
    r.recipe.files[3].codec = Codec::Japanese;
    let plan = prepare(ASS, &r);
    assert!(!plan.summary.blocked, "{:?}", plan.summary);
    assert!(
        plan.summary.files[1]
            .sample
            .as_ref()
            .unwrap()
            .contains(r"\pos(192,32)")
    );
    let written = plan.stage(|| Ok(())).unwrap().publish();
    assert_eq!(written.len(), 4);
    assert!(written.iter().all(|w| w.error.is_none()));
    let read = |name: &str| fs::read(root.path().join(name)).unwrap();
    let ass = String::from_utf8(read("E03.ass")).unwrap();
    assert!(ass.contains("Dialogue: 2,0:00:00.00,0:00:06.00,Title,,0,0,0,,"));
    assert!(ass.contains("[Private]\nStation: unchanged"));
    assert!(!ass.contains(",retain,"));
    assert!(
        String::from_utf8(read("E03.no-tags.srt"))
            .unwrap()
            .contains("<b>West Gate</b>")
    );
    let legacy = read("E03.ansi.srt");
    let (reopened, _) = vsf_application::subtitle_file::import_document(
        &legacy,
        Some("srt"),
        Some(Codec::Japanese),
    )
    .unwrap();
    assert_eq!(reopened.document.cues()[3].text(), "東京 Tokyo");
    assert!(prepare(ASS, &r).summary.blocked);
}
#[test]
fn preflight_rejects_equivalent_names_removed_sources_bad_timing_and_cancel() {
    let root = tempfile::tempdir().unwrap();
    let mut r = request(root.path());
    let p = prepare(SRT, &r);
    assert!(p.summary.blocked);
    assert!(
        p.summary.files[0]
            .issues
            .iter()
            .any(|i| i.code == "precision_required")
    );
    r.recipe.precision = ConversionPrecision::Nearest;
    let plan = prepare(SRT, &r);
    assert!(!plan.summary.blocked);
    assert!(
        plan.summary.files[0]
            .issues
            .iter()
            .any(|i| i.code == "rounded")
    );
    let mut ticks = 0;
    assert!(
        plan.stage(|| {
            ticks += 1;
            if ticks > 6 {
                Err("cancelled".into())
            } else {
                Ok(())
            }
        })
        .is_err()
    );
    assert_eq!(root.path().read_dir().unwrap().count(), 0);
    let input = subtitle_formats::parse(SRT, None).unwrap();
    assert!(
        variants::prepare(
            &input.document,
            &input.source,
            &r,
            &[root.path().join("e03.srt")],
            || Ok(())
        )
        .unwrap()
        .summary
        .blocked
    );
    r.recipe.files[2].pattern = "{episode}.SRT".into();
    assert!(prepare(SRT, &r).summary.blocked);
    r.recipe.files[2].pattern = "../{episode}.srt".into();
    assert!(r.recipe.validate().is_err());
}
#[test]
fn partial_late_race_does_not_overwrite_and_failed_file_can_be_retried() {
    let root = tempfile::tempdir().unwrap();
    let mut r = request(root.path());
    let stage = prepare(ASS, &r).stage(|| Ok(())).unwrap();
    let occupied = root.path().join("E03.srt");
    fs::write(&occupied, "other writer").unwrap();
    let result = stage.publish();
    assert!(result[0].error.is_none() && result[1].error.is_some() && result[2].error.is_none());
    assert_eq!(fs::read_to_string(&occupied).unwrap(), "other writer");
    for (file, status) in r.recipe.files.iter_mut().zip(result) {
        file.enabled = status.error.is_some()
    }
    r.recipe.files[1].pattern = "{episode}.new.srt".into();
    let retry = prepare(ASS, &r).stage(|| Ok(())).unwrap().publish();
    assert_eq!(retry.len(), 1);
    assert!(retry[0].error.is_none());
}
#[test]
fn legacy_variant_diagnostics_cover_metadata_and_paged_unsupported_characters() {
    let root = tempfile::tempdir().unwrap();
    let mut r = request(root.path());
    r.recipe.files[0].codec = Codec::Western;
    let input = ASS.replace("West Gate", &"ō".repeat(48));
    let p = prepare(&input, &r);
    let output = &p.summary.files[0];
    assert_eq!(output.loss_count, 52);
    assert_eq!(output.losses.len(), 40);
    assert!(output.losses[0].contains("Title:"));
    r.loss_offset = 40;
    let p = prepare(&input, &r);
    assert_eq!(p.summary.files[0].losses.len(), 12);
    r.recipe.files[0].codec = Codec::Utf8;
    r.recipe.files[2].codec = Codec::Western;
    let compatible = single("Café — 5 €");
    r.recipe.precision = ConversionPrecision::Nearest;
    let plan = prepare(&compatible, &r);
    assert!(!plan.summary.blocked, "{:?}", plan.summary);
    plan.stage(|| Ok(())).unwrap().publish();
    let bytes = fs::read(root.path().join("E03.no-tags.srt")).unwrap();
    assert!(!bytes.starts_with(b"\xef\xbb\xbf"));
    assert!(
        Codec::Western
            .decode(&bytes)
            .unwrap()
            .contains("Café — 5 €")
    );
}

/// Optional local walkthrough for external decoder checks. Use a fresh folder.
#[test]
#[ignore = "writes original synthetic examples to VSF_RELEASE_FIXTURES"]
fn export_episode_for_external_review() {
    let root = std::path::PathBuf::from(
        std::env::var_os("VSF_RELEASE_FIXTURES").expect("Choose a new absolute output folder"),
    );
    fs::create_dir(&root).unwrap();
    let edited = root.join("edited");
    fs::create_dir(&edited).unwrap();
    edit_station(&edited);
    // Start from the Windows-1250 reading of a short ambiguous file.
    let bytes = Codec::Central.encode(&single("Příští vlak")).unwrap();
    let open = |codec| {
        vsf_application::subtitle_file::import_document(&bytes, Some("srt"), Some(codec))
            .unwrap()
            .0
    };
    assert_eq!(
        open(Codec::Western).document.cues()[0].text(),
        "Pøíští vlak"
    );
    let corrected = open(Codec::Central);
    let mut recipe = request(&root);
    recipe.episode = "E02".into();
    recipe.recipe.precision = ConversionPrecision::Nearest;
    recipe.recipe.files[3].codec = Codec::Central;
    recipe.recipe.files[3].enabled = true;
    let plan = variants::prepare(&corrected.document, &corrected.source, &recipe, &[], || {
        Ok(())
    })
    .unwrap();
    assert!(
        plan.stage(|| Ok(()))
            .unwrap()
            .publish()
            .iter()
            .all(|row| row.error.is_none())
    );
    let mut recipe = request(&root);
    recipe.recipe.files[3].enabled = true;
    recipe.recipe.files[3].codec = Codec::Japanese;
    let plan = prepare(ASS, &recipe);
    println!("{}", serde_json::to_string_pretty(&plan.summary).unwrap());
    assert!(
        plan.stage(|| Ok(()))
            .unwrap()
            .publish()
            .iter()
            .all(|row| row.error.is_none())
    );
}

#[test]
fn ass_release_reorders_only_event_columns_and_keeps_attachments_and_comments() {
    let root = tempfile::tempdir().unwrap();
    let input = include_str!("../../../tests/fixtures/subtitles/embedded-font.ass");
    let r = request(root.path());
    let plan = prepare(input, &r);
    let issue = plan.summary.files[0]
        .issues
        .iter()
        .find(|i| i.code == "ass_columns")
        .unwrap();
    assert_eq!(issue.examples[0].detail, "Extra");
    plan.stage(|| Ok(())).unwrap().publish();
    let result = fs::read_to_string(root.path().join("E03.ass")).unwrap();
    assert!(
        result
            .contains("Comment: 0,0:00:01.00,0:00:02.00,Default,comment,0,0,0,,Keep this comment")
    );
    assert!(result.contains("Dialogue: 2,0:00:01.00,0:00:03.00,Title,actor,0000,0000,0000,,AB"));
    assert_eq!(
        input.split_once("[Unknown]").unwrap().1,
        result.split_once("[Unknown]").unwrap().1
    );
    let source = subtitle_formats::parse(input, Some(Format::Ass)).unwrap();
    assert_eq!(source.source.serialize(&source.document).unwrap(), input);
}
/// A complete accepted edit history and four files, including a non-UTF-8
/// copy. Each transformation sees the previous one's actual result.
#[test]
fn legacy_station_edit_repair_release_reopen_and_undo() {
    let folder = tempfile::tempdir().unwrap();
    edit_station(folder.path());
}

fn edit_station(folder: &Path) {
    use subtitle_core::{Assignment, CueId, Edit, Editor, Role};
    use vsf_application::{
        placement,
        quality::{
            Evaluation, Profile,
            scene::Scenes,
            timing_fix::{Families, Request, propose},
        },
        subtitle_file::{import_document, validate_document},
        text::selection::{self, Property, Selection},
    };
    let path = folder.join("input.ass");
    let bytes = Codec::Japanese.encode(ASS).unwrap();
    fs::write(&path, &bytes).unwrap();
    let (parsed, _) = import_document(&bytes, Some("ass"), Some(Codec::Japanese)).unwrap();
    let mut ed = Editor::with_properties(parsed.document, parsed.source);
    let groups = ed
        .document()
        .cues()
        .iter()
        .map(|cue| {
            let (role, group, locked) = match cue.id().0 {
                1 | 5 => (Role::Sign, 2u16, true),
                4 => (Role::Mask, 2, true),
                6 => (Role::Lyric, 3, false),
                _ => (Role::Speech, 1, false),
            };
            (
                cue.id(),
                Some(Assignment {
                    role,
                    group: group.try_into().unwrap(),
                    locked,
                }),
            )
        })
        .collect::<Vec<_>>();
    ed.set_assignments(0, &groups).unwrap();
    let cue = &ed.document().cues()[0];
    let mut pos = placement::inspect(ed.properties(), cue).unwrap().placement;
    pos.anchor = Some(3);
    pos.point = Some([600., 337.5]);
    let edit = placement::edit(ed.properties(), cue, pos).unwrap();
    ed.apply_edit_with_properties(1, edit, validate_document)
        .unwrap();
    let cue = &ed.document().cues()[0];
    let word = selection::inspect(
        Selection {
            text: cue.text(),
            start: 0,
            end: 4,
            visible: true,
            change: Some((Property::Fill, Some("#ABCDEF"))),
        },
        Format::Ass,
        "Title",
        ed.properties().ass().unwrap().styles(),
    )
    .unwrap()
    .result
    .unwrap();
    let edit = Edit::Text {
        id: CueId(1),
        start: cue.start(),
        end: cue.end(),
        text: word.text,
    };
    ed.apply_edit_with_properties(2, edit, validate_document)
        .unwrap();
    let profile = Profile::default();
    let plan = propose(
        ed.document().clone(),
        Evaluation::from(&profile).with_format(Format::Ass),
        &Scenes::NoMedia,
        Request {
            families: Families {
                gaps: true,
                speed: false,
                shots: false,
            },
            ..Default::default()
        },
        || Ok(()),
    )
    .unwrap();
    let edit = plan
        .select(&plan.default_units(), || Ok(()))
        .unwrap()
        .edit(ed.document())
        .unwrap();
    ed.apply_edit_with_properties(3, edit, validate_document)
        .unwrap();
    let mut request = request(folder);
    request.recipe.files[3].codec = Codec::Japanese;
    request.recipe.files[3].enabled = true;
    let plan = variants::prepare(
        ed.document(),
        ed.properties(),
        &request,
        std::slice::from_ref(&path),
        || Ok(()),
    )
    .unwrap();
    assert!(!plan.summary.blocked, "{:?}", plan.summary);
    let files = plan.stage(|| Ok(())).unwrap().publish();
    assert_eq!(files.len(), 4);
    for f in files {
        assert!(f.error.is_none());
        let data = fs::read(folder.join(&f.name)).unwrap();
        let codec = request.recipe.files[f.index as usize].codec;
        let (released, _) = import_document(&data, f.name.rsplit('.').next(), Some(codec)).unwrap();
        let cues = released.document.cues();
        assert_eq!(cues[0].end().get(), 6000);
        assert_eq!(cues[1].end().get(), 2820);
        assert_eq!(cues[2].start().get(), 2900);
        assert!(cues[cues.len() - 2].text().contains("東京"));
        match f.index {
            0 => {
                assert!(cues[0].text().contains(r"\pos(600,337.5)"));
                assert!(cues[0].text().contains(r"{\1c&HEFCDAB&}West"));
                assert!(cues[4].text().contains(r"\move("));
                assert_eq!(cues[5].text(), r"{\k50}Next {\kf150}train");
            }
            1 => assert_eq!(cues[0].text(), r"{\an3}{\pos(360,270)}<b>West Gate</b>"),
            2 => assert_eq!(cues[0].text(), "<b>West Gate</b>"),
            3 => assert_eq!(cues[0].text(), "West Gate"),
            _ => unreachable!(),
        }
        if f.index != 0 {
            assert_eq!(cues[4].text(), "Next train");
        }
    }
    // Each scoped file is derived from the same unfiltered revision.
    for (scope, episode, omitted, expected) in [
        (
            ReleaseScope::Speech,
            "Speech",
            vec!["1", "4", "5", "6"],
            [2, 2, 2, 2],
        ),
        (
            ReleaseScope::SignsAndSongs,
            "Signs",
            vec!["2", "3"],
            [4, 3, 3, 3],
        ),
    ] {
        request.episode = episode.into();
        request.recipe.scope = scope;
        let scoped =
            variants::prepare(ed.document(), ed.properties(), &request, &[], || Ok(())).unwrap();
        assert!(!scoped.summary.blocked, "{:?}", scoped.summary);
        assert_eq!(scoped.summary.omitted_ids, omitted);
        assert_eq!(
            scoped
                .summary
                .files
                .iter()
                .map(|f| f.cues)
                .collect::<Vec<_>>(),
            expected
        );
        for f in scoped.stage(|| Ok(())).unwrap().publish() {
            assert!(f.error.is_none());
            let data = fs::read(folder.join(&f.name)).unwrap();
            let codec = request.recipe.files[f.index as usize].codec;
            let (reopened, _) =
                import_document(&data, f.name.rsplit('.').next(), Some(codec)).unwrap();
            assert_eq!(
                reopened.document.cues().len(),
                expected[f.index as usize] as usize
            );
            let first = &reopened.document.cues()[0];
            assert_eq!(
                first.start().get(),
                if scope == ReleaseScope::Speech {
                    1000
                } else {
                    0
                }
            );
        }
    }
    assert_eq!(ed.revision(), 4);
    for _ in 0..4 {
        assert!(ed.undo(ed.revision()).unwrap());
    }
    assert_eq!(ed.properties().serialize(ed.document()).unwrap(), ASS);
    assert_eq!(fs::read(path).unwrap(), bytes);
}

/// Generate with scripts/ass-fixtures.py first. Keep timing diagnostics
/// separate from correctness gates and from the existing editing benchmark.
#[test]
#[ignore = "requires generated 10k ASS and SSA fixtures"]
fn dense_font_requirements_and_release_preflight() {
    use std::time::Instant;
    use vsf_application::{authoring::font_use, subtitle_file::import_document};
    let root = tempfile::tempdir().unwrap();
    let recipe = request(root.path());
    for format in ["ass", "ssa"] {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/fixtures/generated/ass-ssa")
            .join(format!("10000.{format}"));
        let bytes = fs::read(path).unwrap();
        let (parsed, _) = import_document(&bytes, Some(format), None).unwrap();
        assert_eq!(parsed.document.cues().len(), 10_000);
        for _ in 0..3 {
            let at = Instant::now();
            let fonts = font_use::collect(&parsed.document, &parsed.source, || Ok(())).unwrap();
            let collected = at.elapsed();
            assert!(!fonts.families.is_empty());
            let start = Instant::now();
            let plan = variants::prepare(&parsed.document, &parsed.source, &recipe, &[], || Ok(()))
                .unwrap();
            let elapsed = start.elapsed();
            assert!(!plan.summary.blocked, "{:?}", plan.summary);
            assert_eq!(plan.summary.files.len(), 3);
            assert!(plan.summary.files.iter().all(|f| f.cues == 10_000));
            println!("{format} font requirements {collected:?}, three-file preflight {elapsed:?}");
        }
        let mut calls = 0;
        let result = variants::prepare(&parsed.document, &parsed.source, &recipe, &[], || {
            calls += 1;
            if calls >= 500 {
                return Err("cancelled".into());
            }
            Ok(())
        });
        assert!(result.is_err());
        assert_eq!(root.path().read_dir().unwrap().count(), 0);
    }
}

#[test]
fn srt_rebuilds_recognized_unbalanced_tags_once() {
    for (input, styled) in [
        ("<i>Hello", "<i>Hello</i>"),
        ("Hello</b>", "Hello"),
        ("<i><b>Hello</i>", "<b><i>Hello</i></b>"),
        ("<u>Hello", "<u>Hello</u>"),
    ] {
        for mode in [Extended, Basic, Plain] {
            let result = project(&single(input), mode);
            assert!(has(&result, "ambiguous_text"));
            assert_eq!(
                result.document.cues()[0].text(),
                if mode == Plain { "Hello" } else { styled }
            );
        }
    }
    assert_eq!(
        project(&single("<mystery>Hello"), Plain).document.cues()[0].text(),
        "<mystery>Hello"
    );
}

#[test]
fn empty_ass_lines_are_reported_without_invalidating_other_files() {
    for (input, expected) in [
        (r"A\N\NB", "A\nB"),
        (r"A\N", "A"),
        (r"\NA", "A"),
        (r"\NA\N  \NB\N", "A\nB"),
    ] {
        let source = ASS.replace("Where are you?", input);
        for mode in [Extended, Basic, Plain] {
            let result = project(&source, mode);
            assert!(result.output.is_some());
            assert!(has(&result, "blank_lines_removed"));
            assert_eq!(result.document.cues()[1].text(), expected);
        }
    }
}

#[test]
fn legacy_changes_are_explicit_per_output_and_revalidated() {
    let dir = tempfile::tempdir().unwrap();
    let mut r = request(dir.path());
    r.recipe.files[3].enabled = true;
    let plan = prepare(ASS, &r);
    let mut change = plan.summary.files[3].proposal.clone().unwrap();
    assert_eq!(change.original, "東京");
    assert_eq!(change.cue_id, "5");
    for invalid in ["", "東", "<i>X", r"{\b1}", "X\nY", "X\\N"] {
        change.replacement = invalid.into();
        r.changes = vec![change.clone()];
        assert!(prepare(ASS, &r).summary.blocked);
    }
    change.replacement = "Tokio".into();
    r.changes = vec![change.clone()];
    let plan = prepare(ASS, &r);
    assert!(!plan.summary.blocked, "{:?}", plan.summary);
    assert!(plan.summary.files[3].changes[0].contains("Tokio"));
    assert!(
        plan.stage(|| Ok(()))
            .unwrap()
            .publish()
            .iter()
            .all(|w| w.error.is_none())
    );
    for ext in ["ass", "srt", "no-tags.srt", "ansi.srt"] {
        let data = fs::read(dir.path().join(format!("E03.{ext}"))).unwrap();
        let wanted = if ext == "ansi.srt" { "Tokio" } else { "東京" };
        assert!(data.windows(wanted.len()).any(|w| w == wanted.as_bytes()));
    }
    r.episode = "E04".into();
    r.changes[0].cue_id = "3".into();
    assert!(prepare(ASS, &r).summary.blocked);
    let protected = ASS.replace("東京", r"{\fn東京}West");
    r.recipe.files[0].codec = Codec::Western;
    r.changes.clear();
    let plan = prepare(&protected, &r);
    assert!(plan.summary.files[0].loss_count > 0);
    assert!(plan.summary.files[0].proposal.is_none());
}

#[test]
fn replacing_a_reviewed_file_requires_fresh_consent_and_an_unchanged_target() {
    let dir = tempfile::tempdir().unwrap();
    let mut r = request(dir.path());
    let path = dir.path().join("E03.srt");
    fs::write(&path, "previous release").unwrap();
    let blocked = prepare(ASS, &r);
    let view = &blocked.summary.files[1];
    assert!(blocked.summary.blocked && view.errors == ["exists"]);
    assert_eq!(Path::new(&view.path).file_name(), path.file_name());
    r.approvals.push(view.existing.clone().unwrap());
    let plan = prepare(ASS, &r);
    fs::write(&path, "changed by another author").unwrap();
    assert!(plan.stage(|| Ok(())).is_err());
    let input = subtitle_formats::parse(ASS, None).unwrap();
    assert!(variants::prepare(&input.document, &input.source, &r, &[], || Ok(())).is_err());
    r.approvals.clear();
    let source = dir.path().join("original.srt");
    fs::hard_link(&path, &source).unwrap();
    let alias = variants::prepare(
        &input.document,
        &input.source,
        &r,
        std::slice::from_ref(&source),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(alias.summary.files[1].errors, ["protected"]);
    assert!(alias.summary.files[1].existing.is_none());
    fs::remove_file(source).unwrap();
    let id = prepare(ASS, &r).summary.files[1].existing.clone().unwrap();
    r.approvals.push(id);
    let stage = prepare(ASS, &r).stage(|| Ok(())).unwrap();
    assert!(prepare(ASS, &r).stage(|| Ok(())).is_err());
    assert!(stage.publish().iter().all(|w| w.error.is_none()));
    assert!(fs::read_to_string(path).unwrap().contains("West Gate"));
}

#[test]
fn one_decision_replaces_two_hundred_lyric_notes_only_in_the_reviewed_variant() {
    let dir = tempfile::tempdir().unwrap();
    let mut r = request(dir.path());
    r.recipe.files[3].enabled = true;
    let input: String = (0..100)
        .map(|i| {
            format!(
                "{}\n00:{:02}:{:02},000 --> 00:{:02}:{:02},900\n<i>♪</i> Café ♪\n\n",
                i + 1,
                i / 60,
                i % 60,
                i / 60,
                i % 60
            )
        })
        .collect();
    let initial = prepare(&input, &r);
    let mut change = initial.summary.files[3].proposal.clone().unwrap();
    assert_eq!(change.original, "♪");
    change.replacement = "[music]".into();
    change.all = true;
    r.changes.push(change);
    r.sample_id = "99".into();
    let plan = prepare(&input, &r);
    assert!(!plan.summary.blocked, "{:?}", plan.summary);
    let file = &plan.summary.files[3];
    assert!(file.changes[0].starts_with("200 ×"));
    assert!(
        file.sample
            .as_ref()
            .unwrap()
            .contains("[music] Café [music]")
    );
    assert!(
        plan.stage(|| Ok(()))
            .unwrap()
            .publish()
            .iter()
            .all(|file| file.error.is_none())
    );
    let ansi = fs::read(dir.path().join("E03.ansi.srt")).unwrap();
    assert_eq!(
        Codec::Western
            .decode(&ansi)
            .unwrap()
            .matches("[music]")
            .count(),
        200
    );
    for ext in ["ass", "srt", "no-tags.srt"] {
        let data = fs::read_to_string(dir.path().join(format!("E03.{ext}"))).unwrap();
        assert_eq!(data.matches("♪").count(), 200);
        assert!(!data.contains("[music]"));
    }
    r.episode = "E04".into();
    r.changes[0].before = "stale".into();
    assert!(prepare(&input, &r).summary.blocked);
}

#[test]
fn bulk_corrections_never_rewrite_protected_ass_text() {
    let dir = tempfile::tempdir().unwrap();
    let mut r = request(dir.path());
    r.recipe.files[0].codec = Codec::Western;
    let input = ASS.replace("東京", r"{\fn♪}♪ Hello ♪");
    let plan = prepare(&input, &r);
    let mut change = plan.summary.files[0].proposal.clone().unwrap();
    change.replacement = "note".into();
    change.all = true;
    r.changes.push(change);
    let plan = prepare(&input, &r);
    assert!(plan.summary.blocked);
    assert!(plan.summary.files[0].changes[0].starts_with("2 ×"));
    assert!(plan.summary.files[0].proposal.is_none());
    assert!(plan.summary.files[0].loss_count > 0);
    assert!(plan.stage(|| Ok(())).is_err());
}

#[cfg(unix)]
#[path = "../../../tests/support/fifo.rs"]
mod fifo;

#[cfg(unix)]
#[test]
fn memory_path_that_became_a_fifo_never_blocks_overwrite_preview() {
    fifo::read_without_writer(|source| {
        let root = tempfile::tempdir().unwrap();
        let output = root.path().join("E03.srt");
        fs::write(&output, "keep").unwrap();
        let input = subtitle_formats::parse(ASS, None).unwrap();
        let plan = variants::prepare(
            &input.document,
            &input.source,
            &request(root.path()),
            &[source.to_owned()],
            || Ok(()),
        )
        .unwrap();
        assert_eq!(plan.summary.files[1].errors, ["protected"]);
        assert_eq!(fs::read(&output).unwrap(), b"keep");
    });
}
