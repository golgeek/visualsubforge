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
fn station_omit_paths_resolve_emphasis_and_keep_lyrics_once() {
    for mode in [Extended, Basic, Plain] {
        let result = project(ASS, mode);
        let cues = result.document.cues();
        assert_eq!(cues.len(), 5);
        assert_eq!(
            cues[0].text(),
            match mode {
                Extended => r"{\an8}{\pos(320,40)}<b>West Gate</b>",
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
