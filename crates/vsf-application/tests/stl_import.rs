use vsf_application::conversion::{
    self, ConversionFormat, ConversionOptions, ConversionPrecision, StlSettings,
};

const OPTIONS: ConversionOptions = ConversionOptions {
    target: ConversionFormat::Stl25,
    precision: ConversionPrecision::Exact,
};

fn fixture(settings: &StlSettings) -> Vec<u8> {
    let input =
        "1\n01:00:00,040 --> 01:00:01,000\nÉté\n\n2\n01:00:02,000 --> 01:00:03,000\nFin\n\n";
    let parsed = subtitle_formats::parse(input, None).unwrap();
    let (proposal, _) =
        conversion::propose_stl(&parsed.document, &parsed.source, OPTIONS, settings, || {
            Ok(())
        })
        .unwrap();
    proposal.bytes().unwrap().to_vec()
}

#[test]
fn old_presets_still_deserialize_and_episode_title_is_cp850() {
    let mut preset = serde_json::to_value(StlSettings::default()).unwrap();
    preset.as_object_mut().unwrap().remove("episodeTitle");
    let settings = serde_json::from_value(preset.clone()).unwrap();
    assert_eq!(&fixture(&settings)[48..80], &[b' '; 32]);
    preset["episodeTitle"] = "Épisode".into();
    let settings = serde_json::from_value(preset).unwrap();
    assert_eq!(&fixture(&settings)[48..56], b"\x90pisode ");
}

use vsf_application::conversion::{
    Proposal, StlFrame, StlImport, StlOrigin, import_stl, repropose_stl,
};

fn reexport(
    input: &StlImport,
    settings: &StlSettings,
    origin: &StlOrigin,
) -> (Proposal, Vec<StlFrame>) {
    repropose_stl(
        &input.parsed.document,
        &input.parsed.source,
        OPTIONS,
        settings,
        origin,
        || Ok(()),
    )
    .unwrap()
}

#[test]
fn extended_srt_position_survives_review_export_and_reopening() {
    let input = "1\n00:00:01,040 --> 00:00:03,000\n{\\pos(78,100)}{\\1c&H00FFFF&}Été à Paris{\\1c}\nBonjour !\n\n2\n00:00:03,200 --> 00:00:04,800\nCafé\n\n";
    let src = subtitle_formats::parse(input, None).unwrap();
    let (p, frames) = conversion::propose_stl(
        &src.document,
        &src.source,
        OPTIONS,
        &StlSettings::default(),
        || Ok(()),
    )
    .unwrap();
    let bytes = p.bytes().unwrap();
    assert_eq!(&bytes[1037..1039], &[5, 0]);
    assert_eq!(&bytes[1165..1167], &[22, 2]);
    assert!(
        p.report()
            .issues
            .iter()
            .all(|i| i.severity == conversion::ConversionSeverity::Notice)
    );
    assert!(
        p.report()
            .issues
            .iter()
            .any(|i| i.code == "stl_srt_position")
    );
    let reopened = import_stl(bytes).unwrap();
    let (again, decoded) = reexport(&reopened, &reopened.origin.settings, &reopened.origin);
    assert_eq!(again.bytes().unwrap(), bytes);
    for result in [&frames, &decoded] {
        let rows = &result[0].rows;
        assert_eq!(rows.len(), 2);
        assert_eq!(
            (
                rows[0].row,
                rows[0].column,
                rows[0].color,
                rows[0].text.as_str()
            ),
            (5, 4, 3, "Été à Paris")
        );
        assert_eq!(
            (
                rows[1].row,
                rows[1].column,
                rows[1].color,
                rows[1].text.as_str()
            ),
            (7, 5, 7, "Bonjour !")
        );
    }
    assert_eq!(src.source.serialize(&src.document).unwrap(), input);
}

#[test]
fn srt_placement_obeys_anchors_limits_and_explicit_overrides() {
    let export = |text: &str, settings: &StlSettings| {
        let input = format!("1\n00:00:01,000 --> 00:00:02,000\n{text}\n\n");
        let src = subtitle_formats::parse(&input, None).unwrap();
        conversion::propose_stl(&src.document, &src.source, OPTIONS, settings, || Ok(())).unwrap()
    };
    let defaults = StlSettings::default();
    let (p, frames) = export(r"{\an7\pos(192,144)}Été", &defaults);
    assert_eq!(&p.bytes().unwrap()[1037..1039], &[13, 0]);
    assert_eq!(frames[0].rows[0].column, 20);
    let (p, _) = export(r"{\an9}Top", &defaults);
    assert_eq!(&p.bytes().unwrap()[1037..1039], &[1, 3]);
    let (p, frames) = export(r"{\pos(384,288)}<i>Fin</i>", &defaults);
    assert_eq!(&p.bytes().unwrap()[1037..1039], &[22, 0]);
    assert_eq!(frames[0].rows[0].column, 37);
    assert!(p.report().issues.iter().any(|i| i.code == "stl_style"));
    let (p, frames) = export(
        r"{\pos(78,100)}Texte",
        &StlSettings {
            placements: vec![conversion::StlPlacement {
                cue_id: "1".into(),
                inherited: false,
                row: Some(12),
                align: 3,
                offsets: vec![],
            }],
            ..Default::default()
        },
    );
    assert_eq!(&p.bytes().unwrap()[1037..1039], &[12, 3]);
    assert!(frames[0].inferred.is_none());
    assert!(
        p.report()
            .issues
            .iter()
            .any(|i| i.code == "stl_srt_override")
    );
    let (p, frames) = export(r"{\pos(78,100)\pos(0,0)}Conflicting", &defaults);
    assert!(frames[0].inferred.is_none());
    assert!(
        p.report()
            .issues
            .iter()
            .any(|i| i.severity != conversion::ConversionSeverity::Notice)
    );
}

#[test]
fn static_position_replaces_inherited_staircase_but_not_new_stl_edits() {
    let input = "1\n00:00:01,040 --> 00:00:03,000\n{\\1c&H00FFFF&}Été à Paris{\\1c}\nBonjour !\n\n";
    let src = subtitle_formats::parse(input, None).unwrap();
    let settings = StlSettings {
        placements: vec![conversion::StlPlacement {
            cue_id: "1".into(),
            inherited: false,
            row: Some(3),
            align: 0,
            offsets: vec![2, 9],
        }],
        ..Default::default()
    };
    let (master, before) =
        conversion::propose_stl(&src.document, &src.source, OPTIONS, &settings, || Ok(())).unwrap();
    let rows = &before[0].rows;
    assert_eq!(
        (
            rows[0].row,
            rows[0].column,
            rows[1].column,
            rows[0].bytes,
            rows[0].cells
        ),
        (3, 6, 12, 22, 19)
    );
    let original = import_stl(master.bytes().unwrap()).unwrap();
    let moved =
        subtitle_formats::parse(&input.replace("{\\1c&", "{\\pos(79,86)}{\\1c&"), None).unwrap();
    let project = |settings: &StlSettings| {
        conversion::repropose_stl(
            &moved.document,
            &moved.source,
            OPTIONS,
            settings,
            &original.origin,
            || Ok(()),
        )
        .unwrap()
    };
    let (p, frames) = project(&original.origin.settings);
    let rows = &frames[0].rows;
    assert_eq!(
        (rows[0].row, rows[1].row, rows[0].column, rows[1].column),
        (4, 6, 4, 5)
    );
    assert_eq!(frames[0].inferred.as_ref().unwrap().offsets, [0, 2]);
    let reopened = import_stl(p.bytes().unwrap()).unwrap();
    let (again, decoded) = reexport(&reopened, &reopened.origin.settings, &reopened.origin);
    assert_eq!(again.bytes(), p.bytes());
    assert_eq!(decoded[0].rows[1].column, 5);
    // A user can choose the exact original grid again after adding an SRT anchor.
    let (restored, manual_frames) = project(&settings);
    assert!(manual_frames[0].inferred.is_none());
    assert_eq!(manual_frames[0].rows[0].row, 3);
    assert_eq!(manual_frames[0].rows[1].column, 12);
    assert_eq!(&restored.bytes().unwrap()[1037..1039], &[3, 0]);
    let mut manual = original.origin.settings.clone();
    manual.placements[0].row = Some(8);
    let (_, frames) = project(&manual);
    assert_eq!((frames[0].rows[0].row, frames[0].rows[1].column), (8, 12));
}

#[test]
fn a_supported_stl_edit_is_not_a_compatibility_loss() {
    let mut input = import_stl(&fixture(&StlSettings::default())).unwrap();
    change_first(
        &mut input,
        Some("{\\pos(79,93)}{\\1c&H00FFFF&}Été à Paris\n{\\1c}Bonjour !"),
        None,
    );
    let (p, frames) = reexport(&input, &input.origin.settings, &input.origin);
    assert!(
        p.report()
            .issues
            .iter()
            .any(|i| i.code == "stl_srt_position")
    );
    assert!(
        p.report()
            .issues
            .iter()
            .all(|i| i.severity == conversion::ConversionSeverity::Notice),
        "{:?}",
        p.report().issues
    );
    assert_eq!(frames[0].rows[0].color, 3);
    assert_eq!(frames[0].rows[1].color, 7);
    let mut reopened = import_stl(p.bytes().unwrap()).unwrap();
    change_first(
        &mut reopened,
        Some("{\\1c&H00FF00&}Été à Paris\n{\\1c}Bonjour !"),
        None,
    );
    let (updated, frames) = reexport(&reopened, &reopened.origin.settings, &reopened.origin);
    assert_eq!(frames[0].rows[0].color, 2);
    assert!(
        updated
            .report()
            .issues
            .iter()
            .all(|i| i.severity == conversion::ConversionSeverity::Notice)
    );
    change_first(&mut reopened, Some("<i>Été à Paris</i>\nBonjour !"), None);
    let (styled, _) = reexport(&reopened, &reopened.origin.settings, &reopened.origin);
    assert!(
        styled
            .report()
            .issues
            .iter()
            .any(|i| i.code == "stl_style" && i.severity == conversion::ConversionSeverity::Loss)
    );
}

fn sample() -> Vec<u8> {
    let mut b = fixture(&StlSettings {
        episode_title: "Épisode".into(),
        creation_date: "2024-02-29".into(),
        ..Default::default()
    });
    b[236..251].copy_from_slice(b"1 2    2    1  ");
    b[274..277].copy_from_slice(b"Fra");
    b[309..314].copy_from_slice(b"Other");
    b[511] = 0xfe;
    for (i, t) in b[1024..].as_chunks_mut::<128>().0.iter_mut().enumerate() {
        t[0] = 8;
        t[1..3].copy_from_slice(&(255 + i as u16).to_le_bytes());
    }
    let t = &mut b[1024..1152];
    t[13] = 18;
    t[14] = 0;
    let tf = b"\r\x03  \x0b\x0b\xc2Et\xc2e\n\n\x8a\x8a\x8a\x8a\r \x0b\x0b\xfa\n\n";
    t[16..].fill(0x8f);
    t[16..16 + tf.len()].copy_from_slice(tf);
    b
}

#[test]
fn detached_projection_preserves_controls_blank_display_rows_and_numbering() {
    fn shared<T: Send + Sync + std::fmt::Debug>() {}
    shared::<StlOrigin>();
    let original = sample();
    let input = import_stl(&original).unwrap();
    let settings = &input.origin.settings;
    assert_eq!(settings.creation_date, "2024-02-29");
    assert_eq!(settings.revision_number, "01");
    assert_eq!(settings.episode_title, "Épisode");
    assert_eq!(settings.placements[0].offsets, [2, 1]);
    let cue = &input.parsed.document.cues()[0];
    assert_eq!(cue.start().get(), 3_600_040);
    assert_eq!(cue.end().get(), 3_601_000);
    assert_eq!(conversion::stl_line_count(cue, &input.parsed.source), 2);
    assert!(cue.text().contains("Été\n"));
    assert_eq!(input.parsed.source.format(), subtitle_formats::Format::Srt);
    let (p, frames) = reexport(&input, settings, &input.origin);
    assert_eq!(p.bytes().unwrap(), original);
    let rows = &frames[0].rows;
    assert_eq!(
        (
            rows[0].text.as_str(),
            rows[0].row,
            rows[0].column,
            rows[0].color
        ),
        ("Été", 18, 6, 3)
    );
    assert_eq!(
        (rows[0].bytes, rows[0].characters, rows[0].cells),
        (13, 3, 11)
    );
    assert_eq!(
        (
            rows[1].text.as_str(),
            rows[1].row,
            rows[1].column,
            rows[1].color
        ),
        ("œ", 22, 4, 7)
    );
}

#[test]
fn unboxed_attributes_are_preserved_unless_explicitly_removed() {
    let mut b = fixture(&StlSettings::default());
    let tf = b"\r\x06A\x80B\x81\x8a\rC";
    b[1037] = 20;
    b[1040..1152].fill(0x8f);
    b[1040..1040 + tf.len()].copy_from_slice(tf);
    let input = import_stl(&b).unwrap();
    assert_eq!(input.origin.open_attributes, 2);
    let settings = &input.origin.settings;
    let (p, frames) = reexport(&input, settings, &input.origin);
    assert_eq!(p.bytes().unwrap(), b);
    assert_eq!(frames[0].rows[0].text, "AB");
    assert_eq!(frames[0].rows[1].color, 7);
    let original = &frames[0].rows[0];
    assert_eq!(original.bytes, 6);
    assert_eq!(original.characters, 2);
    assert_eq!(original.column, 20);
    assert_eq!(original.cells, 4);
    let check = |p: &Proposal| {
        vsf_application::stl_check::check(
            p.bytes().unwrap(),
            &std::sync::atomic::AtomicBool::new(false),
        )
        .unwrap()
        .errors
    };
    assert_eq!(check(&p), 2);
    let (p, frames) = reexport(&input, settings, &input.origin.normalize_open_attributes());
    b[1040..1152].fill(0x8f);
    b[1040..1047].copy_from_slice(b"\r\x06AB\x8a\rC");
    assert_eq!(p.bytes().unwrap(), b);
    assert_eq!(check(&p), 0);
    assert_eq!(frames[0].rows[0].bytes, 4);
    assert_eq!(frames[0].rows[0].column, original.column);
    assert_eq!(frames[0].rows[0].cells, 4);
    assert_eq!(import_stl(&b).unwrap().parsed, input.parsed);
}

fn change_first(input: &mut StlImport, text: Option<&str>, start: Option<u64>) {
    use subtitle_core::{Cue, Document, Milliseconds};
    let mut cues = input.parsed.document.cues().to_vec();
    let first = &cues[0];
    cues[0] = Cue::new(
        first.id(),
        start
            .map(|ms| Milliseconds::new(ms).unwrap())
            .unwrap_or(first.start()),
        first.end(),
        text.unwrap_or(first.text()).to_owned(),
    )
    .unwrap();
    input.parsed.document = Document::new(cues).unwrap();
}

#[test]
fn timing_and_episode_edits_only_patch_the_requested_bytes() {
    let mut expected = sample();
    let mut input = import_stl(&expected).unwrap();
    change_first(&mut input, None, Some(3_600_080));
    let mut settings = input.origin.settings.clone();
    settings.episode_title = "B".into();
    expected[48..80].fill(b' ');
    expected[48] = b'B';
    expected[271] = b'2';
    expected[1032] = 2;
    let (p, _) = reexport(&input, &settings, &input.origin);
    assert_eq!(p.bytes().unwrap(), expected);
    change_first(&mut input, None, Some(3_600_060));
    assert!(
        reexport(&input, &settings, &input.origin)
            .0
            .bytes()
            .is_none()
    );
    let options = ConversionOptions {
        precision: ConversionPrecision::Nearest,
        ..OPTIONS
    };
    let (p, _) = repropose_stl(
        &input.parsed.document,
        &input.parsed.source,
        options,
        &settings,
        &input.origin,
        || Ok(()),
    )
    .unwrap();
    assert_eq!(p.bytes().unwrap(), expected);
    assert!(p.report().issues.iter().any(|i| i.code == "stl_rounded"));
    settings.programme_start = "01:00:00:03".into();
    assert!(
        repropose_stl(
            &input.parsed.document,
            &input.parsed.source,
            options,
            &settings,
            &input.origin,
            || Ok(())
        )
        .unwrap()
        .0
        .report()
        .blocked()
    );
}

#[test]
fn text_edits_rebuild_the_changed_field_but_keep_the_vertical_gap() {
    let original = sample();
    let mut input = import_stl(&original).unwrap();
    change_first(&mut input, Some("Revu\nEncore"), None);
    let (p, frames) = reexport(&input, &input.origin.settings, &input.origin);
    let b = p.bytes().unwrap();
    assert_eq!(&b[..1040], &original[..1040]);
    assert_eq!(&b[1152..], &original[1152..]);
    assert_eq!(frames[0].rows[0].text, "Revu");
    assert_eq!(frames[0].rows[0].color, 7);
    assert_eq!(frames[0].rows[1].row, 22);
    assert!(
        p.report().issues.iter().any(
            |i| i.code == "stl_reencoded" && i.severity == conversion::ConversionSeverity::Loss
        )
    );
    let reopened = import_stl(b).unwrap();
    assert_eq!(reopened.parsed.document, input.parsed.document);
    assert_eq!(
        reexport(&reopened, &reopened.origin.settings, &reopened.origin).1[0].rows[1].row,
        22
    );
}

#[test]
fn placement_change_cannot_reuse_hidden_controls_even_if_public_settings_change() {
    let original = sample();
    let mut input = import_stl(&original).unwrap();
    let p = &mut input.origin.settings.placements[0];
    p.row = Some(8);
    p.offsets = vec![3, 4];
    let (p, frames) = reexport(&input, &input.origin.settings, &input.origin);
    let b = p.bytes().unwrap();
    assert_eq!(b[1037], 8);
    assert_ne!(&b[1040..1152], &original[1040..1152]);
    assert_eq!(&b[1152..], &original[1152..]);
    assert_eq!(frames[0].rows[0].column, 7);
    assert_eq!(frames[0].rows[0].row, 8);
    let reopened = import_stl(b).unwrap();
    assert_eq!(reopened.origin.settings.placements[0].offsets, [3, 4]);
}

#[test]
fn removal_renumbers_from_original_sn_and_updates_counts_and_first_in() {
    let original = sample();
    let mut input = import_stl(&original).unwrap();
    input.parsed.document =
        subtitle_core::Document::new(vec![input.parsed.document.cues()[1].clone()]).unwrap();
    input.origin.settings.placements.remove(0);
    let (p, frames) = reexport(&input, &input.origin.settings, &input.origin);
    let b = p.bytes().unwrap();
    assert_eq!(&b[238..248], b"0000100001");
    assert_eq!(&b[264..272], b"01000200");
    assert_eq!(&b[1024..1027], &[8, 255, 0]);
    assert_eq!(&b[1027..], &original[1155..]);
    assert_eq!(frames[0].cue_id, "2");
    assert!(import_stl(b).is_ok());
}

fn with_field(field: &[u8]) -> Vec<u8> {
    let mut b = fixture(&StlSettings::default());
    b[1040..1152].fill(0x8f);
    b[1040..1040 + field.len()].copy_from_slice(field);
    b
}

#[test]
fn italic_toggles_do_not_block_review_at_the_cell_limit() {
    for count in [38, 39, 40] {
        let field = [b"\r\x80".as_slice(), &vec![b'A'; count], b"\x81"].concat();
        let mut bytes = with_field(&field);
        bytes[251..253].copy_from_slice(b"40");
        if count == 40 {
            assert!(
                import_stl(&bytes)
                    .unwrap_err()
                    .contains("41 teletext cells")
            );
            continue;
        }
        let input = import_stl(&bytes).unwrap();
        assert_eq!(input.origin.open_attributes, 2);
        let settings = &input.origin.settings;
        let (original, before) = reexport(&input, settings, &input.origin);
        assert_eq!(original.bytes().unwrap(), bytes);
        let (clean, after) = reexport(&input, settings, &input.origin.normalize_open_attributes());
        let check = |data: &[u8]| {
            vsf_application::stl_check::check(data, &std::sync::atomic::AtomicBool::new(false))
                .unwrap()
        };
        for (proposal, frames, errors) in [(&original, &before, 2), (&clean, &after, 0)] {
            let report = check(proposal.bytes().unwrap());
            let row = &frames[0].rows[0];
            assert_eq!(report.errors, errors);
            assert_eq!(report.max_row_characters, count);
            assert_eq!(report.max_row_bytes, count + 1 + errors);
            assert_eq!(report.max_row_cells, count + 1);
            assert_eq!(row.cells as usize, report.max_row_cells);
            assert_eq!(row.bytes as usize, report.max_row_bytes);
        }
        assert_eq!(
            import_stl(clean.bytes().unwrap()).unwrap().parsed,
            input.parsed
        );
    }
}

#[test]
fn italic_padding_does_not_move_justified_text_when_normalized() {
    for (jc, column) in [(2, 20), (3, 39), (1, 1), (0, 1)] {
        let mut bytes = with_field(b"\r\x80A  \x81");
        bytes[1038] = jc;
        let input = import_stl(&bytes).unwrap();
        let settings = &input.origin.settings;
        let (original, before) = reexport(&input, settings, &input.origin);
        assert_eq!(original.bytes().unwrap(), bytes);
        let (clean, after) = reexport(&input, settings, &input.origin.normalize_open_attributes());
        let first = &before[0].rows[0];
        let last = &after[0].rows[0];
        assert_eq!((first.column, last.column), (column, column), "JC={jc}");
        let expected = if jc == 0 { "A  " } else { "A" };
        assert_eq!(first.text, expected);
        assert_eq!(first.text, last.text);
        assert_eq!((first.bytes, last.bytes), (6, 4));
        assert_eq!(first.cells, last.cells);
        assert_eq!(first.characters, last.characters);
        bytes[1040..1046].copy_from_slice(b"\rA  \x8f\x8f");
        assert_eq!(clean.bytes().unwrap(), bytes);
        assert_eq!(import_stl(&bytes).unwrap().parsed, input.parsed);
    }
}

#[test]
fn unsupported_structure_invalid_times_or_ambiguous_literals_are_not_imported() {
    let b = sample();
    for size in [0, 1023, 1024, 1151, 1152, 1279] {
        assert!(import_stl(&b[..size]).is_err());
    }
    for (offset, bad) in [
        (0, b'4'),
        (6, b'3'),
        (11, b'0'),
        (13, b'1'),
        (222, 0),
        (238, b'4'),
        (271, b'4'),
        (1027, 0),
        (1028, 1),
        (1032, 25),
        (1037, 23),
        (1038, 4),
        (1039, 1),
        (1151, 0),
        (1153, 2),
    ] {
        let mut bytes = b.clone();
        bytes[offset] = bad;
        assert!(import_stl(&bytes).is_err(), "offset {offset}");
    }
    for f in [
        b"\r<i>test</i>".as_slice(),
        b"\r{\\1c&H0000FF&}test",
        b"\r\x03A\\NB",
        b"\r\x03A\x01B",
        b"\r\x82A",
        b"\r\xc2X",
        b"\rA\x8a\rB\x8a\rC",
        b"\r\x0b\x0bA\n\n\x0b\x0bB\n\n",
    ] {
        assert!(import_stl(&with_field(f)).is_err(), "field {f:?}");
    }
    let input = import_stl(&with_field(b"\r2 < 3 \\N")).unwrap();
    assert_eq!(input.parsed.document.cues()[0].text(), r"2 < 3 \N");
}

#[test]
fn editing_open_attributes_needs_consent_and_cancellation_does_not_publish() {
    let mut input = import_stl(&with_field(b"\rA\x80B\x81")).unwrap();
    change_first(&mut input, Some("Test"), None);
    let settings = &input.origin.settings;
    assert!(
        reexport(&input, settings, &input.origin)
            .0
            .bytes()
            .is_none()
    );
    let (p, _) = reexport(&input, settings, &input.origin.normalize_open_attributes());
    assert_eq!(
        import_stl(p.bytes().unwrap())
            .unwrap()
            .parsed
            .document
            .cues()[0]
            .text(),
        "Test"
    );
    let mut calls = 0;
    let result = repropose_stl(
        &input.parsed.document,
        &input.parsed.source,
        OPTIONS,
        settings,
        &input.origin,
        || {
            calls += 1;
            if calls == 5 {
                Err("cancel".into())
            } else {
                Ok(())
            }
        },
    );
    assert!(matches!(result,Err(e) if e=="cancel"));
}

#[test]
fn automatic_justification_strips_padding_for_cells_not_encoded_bytes() {
    let b = with_field(b"  \rA  ");
    let input = import_stl(&b).unwrap();
    let (p, frames) = reexport(&input, &input.origin.settings, &input.origin);
    assert_eq!(p.bytes().unwrap(), b);
    let row = &frames[0].rows[0];
    assert_eq!((row.characters, row.cells, row.bytes), (1, 2, 6));
}
