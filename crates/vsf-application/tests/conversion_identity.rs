use vsf_application::conversion::{self, ConversionFormat, ConversionOptions, ConversionPrecision};

fn script(target: ConversionFormat, styles: &str, events: &str) -> String {
    let (version, section) = match target {
        ConversionFormat::Ssa => ("v4.00+", "[V4+ Styles]"),
        ConversionFormat::Ass => ("v4.00", "[V4 Styles]"),
        _ => unreachable!(),
    };
    format!(
        "[Script Info]\nScriptType: {version}\n{section}\nFormat: Name, Fontname\n{styles}\n[Events]\nFormat: Start, End, Style, Actor, Text\n{events}\n"
    )
}

fn convert(input: &str, target: ConversionFormat) -> subtitle_formats::Parsed {
    let parsed = subtitle_formats::parse(input, None).unwrap();
    let result = conversion::propose(
        &parsed.document,
        &parsed.source,
        ConversionOptions {
            target,
            precision: ConversionPrecision::Exact,
        },
        || Ok(()),
    )
    .unwrap();
    subtitle_formats::parse(result.output().unwrap(), None).unwrap()
}

#[test]
fn conversion_keeps_distinct_style_references_and_definitions() {
    for target in [ConversionFormat::Ass, ConversionFormat::Ssa] {
        let input = script(
            target,
            "Style: Title ,First\nStyle: Title,Second",
            "Dialogue: 0:00:01.00,0:00:02.00,  Title ,Alice,One\nDialogue: 0:00:03.00,0:00:04.00,Title,Bob,Two",
        );
        for parsed in [
            subtitle_formats::parse(&input, None).unwrap(),
            convert(&input, target),
        ] {
            let styles = parsed.source.ass().unwrap().styles();
            assert_eq!(styles.len(), 2);
            for (cue, (name, font)) in parsed
                .document
                .cues()
                .iter()
                .zip([("Title ", "First"), ("Title", "Second")])
            {
                let reference = cue.metadata().unwrap().style_name().unwrap();
                assert_eq!(reference, name);
                let style = styles.iter().find(|s| s.name == reference).unwrap();
                assert!(
                    style
                        .fields
                        .iter()
                        .any(|(key, value)| key == "Fontname" && value == font)
                );
            }
        }
    }
}

#[test]
fn conversion_keeps_the_style_named_by_an_inline_reset() {
    for target in [ConversionFormat::Ass, ConversionFormat::Ssa] {
        let input = script(
            target,
            "Style: Title ,First",
            r"Dialogue: 0:00:01.00,0:00:02.00,Title ,Alice,{\rTitle }Caption",
        );
        let parsed = convert(&input, target);
        assert_eq!(parsed.source.ass().unwrap().styles()[0].name, "Title ");
        assert_eq!(parsed.document.cues()[0].text(), r"{\rTitle }Caption");
    }
}

#[test]
fn conversion_keeps_actor_alias_and_ignores_its_leading_padding() {
    for target in [ConversionFormat::Ass, ConversionFormat::Ssa] {
        let input = script(
            target,
            "Style: Title,First",
            "Dialogue: 0:00:01.00,0:00:02.00,Title,   Alice ,Caption",
        );
        let parsed = convert(&input, target);
        assert_eq!(
            parsed.document.cues()[0].metadata().unwrap().get("Name"),
            Some("Alice ")
        );
    }
}
