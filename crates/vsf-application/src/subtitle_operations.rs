//! Conservative structural-edit policy, independent of desktop and renderer.
use crate::Result;
use crate::subtitle_markup::{MAX_CUE_BYTES, Projection};
use std::borrow::Cow;
use subtitle_core::{Cue, Milliseconds};
use subtitle_formats::Format;

/// Keep the reason alongside the existing diagnostic. Desktop clients translate
/// the reason while edit commands and the CLI retain the original wording.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CueProblem {
    Short { step: u32 },
    NamedWebVtt,
    EventEffects,
    LargeCue,
    WebVttMarkup,
    TimedMarkup,
    Positioning,
    EmptySpeaker,
    TwoSpeakers,
    NonAdjacent { first: u32, second: u32 },
    Metadata,
    CrossTag,
    LargeMerge,
    MissingCue,
    Other,
}

#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
pub struct CueRefusal {
    pub problem: CueProblem,
    pub detail: String,
}

type Check<T> = std::result::Result<T, CueRefusal>;

impl CueRefusal {
    fn new(problem: CueProblem, detail: impl Into<String>) -> Self {
        Self {
            problem,
            detail: detail.into(),
        }
    }
}
impl From<String> for CueRefusal {
    fn from(detail: String) -> Self {
        Self::new(CueProblem::Other, detail)
    }
}
impl From<&str> for CueRefusal {
    fn from(detail: &str) -> Self {
        Self::new(CueProblem::Other, detail)
    }
}
impl From<subtitle_core::Error> for CueRefusal {
    fn from(error: subtitle_core::Error) -> Self {
        let problem = match error {
            subtitle_core::Error::MergeMetadataMismatch => CueProblem::Metadata,
            subtitle_core::Error::MissingCue { .. } => CueProblem::MissingCue,
            _ => CueProblem::Other,
        };
        Self::new(problem, error)
    }
}

pub fn validate_split(cue: &Cue, format: Format) -> Result<()> {
    inspect_cue(cue, format, false)
        .map(|_| ())
        .map_err(|e| e.detail)
}

/// The two endpoints of an accepted cue lie on the source time grid.
pub fn split_midpoint(cue: &Cue, format: Format) -> Result<Milliseconds> {
    split_midpoint_detailed(cue, format).map_err(|e| e.detail)
}

pub fn split_midpoint_detailed(cue: &Cue, format: Format) -> Check<Milliseconds> {
    inspect_cue(cue, format, false)?;
    let step = format.time_step_ms();
    let ticks = (cue.end().get() - cue.start().get()) / step;
    if ticks < 2 {
        return Err(CueRefusal::new(
            CueProblem::Short { step: step as u32 },
            format!("Cue is too short to split in half: each half needs at least {step} ms."),
        ));
    }
    // Give the first half the extra tick when the duration is odd.
    Ok(Milliseconds::new(
        cue.start().get() + ticks.div_ceil(2) * step,
    )?)
}

fn needs_projection(text: &str, format: Format) -> bool {
    match format {
        Format::Ass | Format::Ssa => text.contains('{'),
        Format::Srt => text.contains('<') || text.contains("{\\"),
        Format::WebVtt => text.contains('<'),
    }
}

fn inspect_cue(cue: &Cue, format: Format, require_projection: bool) -> Check<Option<Projection>> {
    let text = cue.text();
    if format == Format::WebVtt
        && !subtitle_formats::webvtt::metadata(cue)?
            .identifier
            .is_empty()
    {
        return Err(CueRefusal::new(
            CueProblem::NamedWebVtt,
            "Named WebVTT cues cannot be split or merged automatically: identifiers must stay unique and may be referenced by CSS. Edit the cue manually",
        ));
    }
    if cue
        .metadata()
        .and_then(|m| m.get("Effect"))
        .is_some_and(|value| !value.trim().is_empty())
    {
        return Err(CueRefusal::new(
            CueProblem::EventEffects,
            "Split cannot preserve cue-relative event effects; edit these cues manually",
        ));
    }
    if !require_projection && !needs_projection(text, format) {
        return Ok(None);
    }
    if text.len() > MAX_CUE_BYTES {
        return Err(CueRefusal::new(
            CueProblem::LargeCue,
            "Split requires manual review for text larger than 64 KiB",
        ));
    }
    let projection = Projection::for_format(text, format);
    if projection.timed || projection.ambiguous.is_some() {
        return Err(if format == Format::WebVtt {
            CueRefusal::new(
                CueProblem::WebVttMarkup,
                "Split cannot preserve absolute WebVTT timestamp markers or ambiguous markup; edit these cues manually",
            )
        } else {
            CueRefusal::new(
                CueProblem::TimedMarkup,
                "Split cannot preserve cue-relative effects or ambiguous markup; edit these cues manually",
            )
        });
    }
    Ok(Some(projection))
}

fn inspect_merge(cue: &Cue, format: Format, require_projection: bool) -> Check<Option<Projection>> {
    let projection = inspect_cue(cue, format, require_projection)?;
    if projection.as_ref().is_some_and(|p| {
        p.layout || (format == Format::Srt && crate::subtitle_text::has_markup(cue.text()))
    }) {
        return Err(CueRefusal::new(
            CueProblem::Positioning,
            "Merge cannot preserve independent positioning or mixed SRT/ASS style and escape contexts; edit these cues manually",
        ));
    }
    Ok(projection)
}

pub fn validate_merge(first: &Cue, second: &Cue, format: Format) -> Result<()> {
    merge_text([first, second].into_iter(), format, false)
        .map(|_| ())
        .map_err(|e| e.detail)
}

pub fn merge_separator(format: Format) -> &'static str {
    match format {
        Format::Ass | Format::Ssa => "\\N{\\r}",
        _ => "\n",
    }
}

fn dialogue_side(text: &str, projection: &Projection) -> Check<String> {
    if projection.visible.trim().is_empty() {
        return Err(CueRefusal::new(
            CueProblem::EmptySpeaker,
            "Merge as dialog needs text in both cues",
        ));
    }
    let mut result = String::with_capacity(text.len() + 2);
    let prefix_end = if projection.ass_document {
        projection
            .units
            .first()
            .map_or(text.len(), |unit| unit.source.start)
    } else {
        0
    };
    result.push_str(&text[..prefix_end]);
    if !projection.visible.trim_start().starts_with(['-', '–', '—']) {
        result.push_str("- ");
    }
    let mut copied = prefix_end;
    for unit in &projection.units {
        if &projection.visible[unit.visible.clone()] == "\n" {
            result.push_str(&text[copied..unit.source.start]);
            result.push(' ');
            copied = unit.source.end;
        }
    }
    result.push_str(&text[copied..]);
    if projection.implicit_voice_end {
        result.push_str("</v>");
    }
    Ok(result)
}

/// Validates the same document-order pairs as the desktop two-cue operation.
/// Only the application knows which separators and override syntax survive serialization.
pub fn merge_run(
    document: &subtitle_core::Document,
    ids: Vec<subtitle_core::CueId>,
    format: Format,
    dialogue: bool,
) -> Result<subtitle_core::Edit> {
    checked_merge(document, ids, format, dialogue).map_err(|e| e.detail)
}

fn checked_merge(
    document: &subtitle_core::Document,
    ids: Vec<subtitle_core::CueId>,
    format: Format,
    dialogue: bool,
) -> Check<subtitle_core::Edit> {
    if dialogue && ids.len() != 2 {
        return Err(CueRefusal::new(
            CueProblem::TwoSpeakers,
            "Merge as dialog needs exactly two cues",
        ));
    }
    let range = document.merge_range(&ids).map_err(|error| {
        if let subtitle_core::Error::NonAdjacentMerge { first, second } = error {
            let position = |id| document.cues().iter().position(|c| c.id() == id);
            if let (Some(a), Some(b)) = (position(first), position(second)) {
                let problem = match (u32::try_from(a + 1), u32::try_from(b + 1)) {
                    (Ok(first), Ok(second)) => CueProblem::NonAdjacent { first, second },
                    _ => CueProblem::Other,
                };
                return CueRefusal::new(
                    problem,
                    format!("Cues {} and {} are not adjacent", a + 1, b + 1),
                );
            }
        }
        CueRefusal::from(error)
    })?;
    let text = merge_text(document.cues()[range].iter(), format, dialogue)?;
    Ok(subtitle_core::Edit::MergeRun { ids, text })
}

fn merge_text<'a>(
    cues: impl ExactSizeIterator<Item = &'a Cue> + Clone,
    format: Format,
    dialogue: bool,
) -> Check<String> {
    let separator = merge_separator(format);
    // Plain WebVTT can contain literal ampersands. In a run containing tags,
    // the existing formatted-text policy also checks character references.
    let tagged_vtt = format == Format::WebVtt && cues.clone().any(|cue| cue.text().contains('<'));
    let mut parts = Vec::with_capacity(cues.len());
    let mut bytes = 0usize;
    let mut markup = false;
    let mut unclosed_angle = false;
    for cue in cues {
        let text = cue.text();
        let projection =
            inspect_merge(cue, format, dialogue || (tagged_vtt && text.contains('&')))?;
        // An unmatched literal '<' can become a tag when a later SRT cue supplies '>'.
        if format == Format::Srt {
            if unclosed_angle && text.contains('>') {
                return Err(CueRefusal::new(
                    CueProblem::CrossTag,
                    "Merge would form an HTML tag across a cue boundary; edit these cues manually",
                ));
            }
            unclosed_angle |= text.rfind('<') > text.rfind('>');
        }
        markup |= projection.is_some();
        let side = match projection {
            Some(p) if dialogue => Cow::Owned(dialogue_side(text, &p)?),
            Some(p) if p.implicit_voice_end => Cow::Owned(format!("{text}</v>")),
            _ if text.is_empty() => continue,
            _ => Cow::Borrowed(text),
        };
        if !parts.is_empty() {
            bytes += separator.len();
            markup |= matches!(format, Format::Ass | Format::Ssa);
        }
        bytes += side.len();
        if markup && bytes > MAX_CUE_BYTES {
            return Err(CueRefusal::new(
                CueProblem::LargeMerge,
                "Merge requires manual review for formatted text larger than 64 KiB",
            ));
        }
        parts.push(side);
    }
    Ok(parts.join(separator))
}

#[derive(Clone, Copy)]
pub enum GroupOperation {
    Merge,
    Dialogue,
    Delete,
}

impl GroupOperation {
    pub fn edit(
        self,
        doc: &subtitle_core::Document,
        source: &subtitle_formats::Source,
        ids: Vec<subtitle_core::CueId>,
    ) -> Result<subtitle_core::Edit> {
        self.checked_edit(doc, source, ids).map_err(|e| e.detail)
    }
    fn checked_edit(
        self,
        doc: &subtitle_core::Document,
        source: &subtitle_formats::Source,
        ids: Vec<subtitle_core::CueId>,
    ) -> Check<subtitle_core::Edit> {
        match self {
            Self::Merge | Self::Dialogue => {
                checked_merge(doc, ids, source.format(), matches!(self, Self::Dialogue))
            }
            Self::Delete => Ok(subtitle_core::Edit::DeleteMany { ids }),
        }
    }
}

#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct GroupActions {
    pub merge_run: Option<CueRefusal>,
    pub merge_as_dialog: Option<CueRefusal>,
    pub delete_many: Option<CueRefusal>,
}

/// The caller supplies one history-free trial. Undo each successful merge
/// before trying the next action against the same selection and source.
pub fn group_actions(
    mut trial: subtitle_core::Editor<subtitle_formats::Source>,
    ids: &[subtitle_core::CueId],
) -> GroupActions {
    let mut reason = |operation: GroupOperation| -> Check<()> {
        let edit = operation.checked_edit(trial.document(), trial.properties(), ids.to_vec())?;
        let outcome = trial.apply_edit_with_properties(
            trial.revision(),
            edit,
            crate::subtitle_file::validate_document,
        )?;
        if outcome.changed && !matches!(operation, GroupOperation::Delete) {
            trial.undo(trial.revision())?;
        }
        Ok(())
    };
    GroupActions {
        merge_run: reason(GroupOperation::Merge).err(),
        merge_as_dialog: reason(GroupOperation::Dialogue).err(),
        delete_many: reason(GroupOperation::Delete).err(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use subtitle_core::{CueId, Document, Editor, Milliseconds};
    use subtitle_formats::Format;

    fn document(texts: &[&str], format: Format) -> Document {
        let cue = |(i, text): (usize, &&str)| {
            let cue = Cue::new(
                CueId(i as u64 + 1),
                Milliseconds::new(1000).unwrap(),
                Milliseconds::new(6000).unwrap(),
                text.to_string(),
            )
            .unwrap();
            if format == Format::WebVtt {
                cue.with_metadata(subtitle_formats::webvtt::default_metadata().unwrap())
            } else {
                cue
            }
        };
        Document::new(texts.iter().enumerate().map(cue).collect()).unwrap()
    }

    #[test]
    fn merge_projection_work_is_bounded_by_input_bytes() {
        use crate::subtitle_markup::PROJECTED_BYTES;
        let mut texts = vec!["Caption"; 512];
        texts[0] = "<i>A</i>";
        let doc = document(&texts, Format::Srt);
        let ids = doc.cues().iter().map(Cue::id).collect();
        PROJECTED_BYTES.set(0);
        let subtitle_core::Edit::MergeRun { text, .. } =
            merge_run(&doc, ids, Format::Srt, false).unwrap()
        else {
            panic!()
        };
        let bytes = PROJECTED_BYTES.get();
        assert!(
            bytes <= 2 * text.len(),
            "projected {bytes} bytes for {} bytes of merged text",
            text.len()
        );
    }

    #[test]
    fn merge_accounts_for_final_markup_separator_and_voice_closer() {
        for (format, first, extra) in [
            (Format::Srt, "<i>A</i>", 1),
            (Format::Ass, "A", merge_separator(Format::Ass).len()),
            (Format::WebVtt, "<v Alice>A", 1 + "</v>".len()),
        ] {
            for over in [0, 1] {
                let last = "x".repeat(MAX_CUE_BYTES - first.len() - extra + over);
                let doc = document(&[first, &last], format);
                let result = merge_run(&doc, vec![CueId(1), CueId(2)], format, false);
                assert_eq!(result.is_ok(), over == 0, "{format:?}, excess {over}");
            }
        }
    }

    #[test]
    fn plain_webvtt_keeps_literal_ampersands_while_formatted_runs_check_entities() {
        let plain = document(&["Art & science", "Next"], Format::WebVtt);
        assert!(validate_split(&plain.cues()[0], Format::WebVtt).is_ok());
        assert!(validate_merge(&plain.cues()[0], &plain.cues()[1], Format::WebVtt).is_ok());
        for (body, safe) in [("Art & science", false), ("Art &amp; science", true)] {
            let doc = document(&["<b>Title</b>", body, "End"], Format::WebVtt);
            let ids = doc.cues().iter().map(Cue::id).collect();
            assert_eq!(merge_run(&doc, ids, Format::WebVtt, false).is_ok(), safe);
        }
    }

    #[test]
    fn merge_preserves_literal_angles_without_forming_tags_between_cues() {
        for (parts, safe) in [
            (["2 < 3", "4 > 3", "A"], false),
            (["2 < 3", "4", "5"], true),
            (["4 > 3", "2 < 3", "0"], true),
        ] {
            let doc = document(&parts, Format::Srt);
            let ids = doc.cues().iter().map(Cue::id).collect();
            assert_eq!(merge_run(&doc, ids, Format::Srt, false).is_ok(), safe);
        }
        let plain = "a".repeat(MAX_CUE_BYTES);
        let doc = document(&[&plain, "b"], Format::Srt);
        assert!(validate_merge(&doc.cues()[0], &doc.cues()[1], Format::Srt).is_ok());
    }

    #[test]
    fn ass_commands_after_comments_guard_split_and_merge() {
        for format in [Format::Ass, Format::Ssa] {
            for prefix in [r"{\fad(1000,0)}", r"{note\fad(1000,0)}", "{note}"] {
                let text = format!("{prefix}Hello");
                let doc = document(&[&text, "world"], format);
                let safe = prefix == "{note}";
                assert_eq!(
                    validate_split(&doc.cues()[0], format).is_ok(),
                    safe,
                    "{text}"
                );
                assert_eq!(
                    merge_run(&doc, vec![CueId(1), CueId(2)], format, false).is_ok(),
                    safe,
                    "{text}"
                );
            }
        }
    }

    #[test]
    fn dialogue_prefixes_each_side_after_overrides_and_flattens_internal_breaks() {
        for (format, left, right, expected) in [
            (
                Format::Ass,
                r"{\i1}Où vas-tu ?",
                "Au port.",
                r"{\i1}- Où vas-tu ?\N{\r}- Au port.",
            ),
            (
                Format::Ssa,
                r"{\i1}{\b1}– Où\Nvas-tu ?",
                r"{\i0}Au\nport.",
                r"{\i1}{\b1}– Où vas-tu ?\N{\r}{\i0}- Au port.",
            ),
            (
                Format::Srt,
                "— Où\nvas-tu ?",
                "Au port.",
                "— Où vas-tu ?\n- Au port.",
            ),
            (
                Format::WebVtt,
                "Hello",
                "- Already\nmarked",
                "- Hello\n- Already marked",
            ),
        ] {
            let mut editor = Editor::new(document(&[left, right], format));
            let edit =
                merge_run(editor.document(), vec![CueId(1), CueId(2)], format, true).unwrap();
            editor.apply_edit(0, edit, |_| Ok(())).unwrap();
            assert_eq!(editor.document().cues()[0].text(), expected);
        }
    }

    #[test]
    fn dialogue_needs_visible_text_in_both_cues() {
        for (format, left, right) in [
            (Format::Srt, "", ""),
            (Format::Srt, "", "B"),
            (Format::Srt, "A", " "),
            (Format::Ass, r"{\i1}{\b0}", "B"),
            (Format::Ssa, "A", r"{\i1}\N\h"),
            (Format::WebVtt, "<i>&nbsp;</i>", "B"),
        ] {
            let result = merge_run(
                &document(&[left, right], format),
                vec![CueId(1), CueId(2)],
                format,
                true,
            );
            assert_eq!(
                result
                    .err()
                    .expect("empty speaker was accepted")
                    .to_string(),
                "Merge as dialog needs text in both cues"
            );
        }
    }

    #[test]
    fn webvtt_merged_text_closes_implicit_voices_at_each_boundary() {
        for (texts, dialogue, expected) in [
            (
                vec!["<v Alice>one", "plain"],
                false,
                "<v Alice>one</v>\nplain",
            ),
            (
                vec!["<v Alice>one", "plain"],
                true,
                "- <v Alice>one</v>\n- plain",
            ),
            (
                vec!["<v Alice>one", "<v Bob>two", "three"],
                false,
                "<v Alice>one</v>\n<v Bob>two</v>\nthree",
            ),
        ] {
            let doc = document(&texts, Format::WebVtt);
            let ids = doc.cues().iter().map(Cue::id).collect();
            let subtitle_core::Edit::MergeRun { text, .. } =
                merge_run(&doc, ids, Format::WebVtt, dialogue).unwrap()
            else {
                panic!()
            };
            assert_eq!(text, expected);
        }
    }

    #[test]
    fn run_checks_every_pair_and_omits_empty_plain_operands() {
        let ids = vec![CueId(1), CueId(2), CueId(3)];
        assert!(
            merge_run(
                &document(&["A", "B", r"{\k10}C"], Format::Ass),
                ids.clone(),
                Format::Ass,
                false
            )
            .is_err()
        );
        assert!(
            merge_run(
                &document(&["A", "B", "C"], Format::Srt),
                ids.clone(),
                Format::Srt,
                true
            )
            .is_err()
        );
        let large = "X".repeat(MAX_CUE_BYTES / 2);
        let marked = format!("<i>{large}</i>");
        assert!(
            merge_run(
                &document(&[&marked, &large, "C"], Format::Srt),
                ids.clone(),
                Format::Srt,
                false
            )
            .is_err()
        );
        let mut editor = Editor::new(document(&["A", "", "C"], Format::Srt));
        let edit = merge_run(editor.document(), ids, Format::Srt, false).unwrap();
        editor.apply_edit(0, edit, |_| Ok(())).unwrap();
        assert_eq!(editor.document().cues()[0].text(), "A\nC");
    }
}
