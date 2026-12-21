use super::MarkupWarning;
use crate::quality::Rule;

/// Keep the reason with each finding, even after a cached check. Desktop
/// clients can translate it independently of the selected dictionary.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum LanguageAdvice {
    Spelling,
    Capitalization,
    Apostrophe,
    Ellipsis,
    ReplaceSpace,
    InsertSpace,
    RemoveSpaces,
    DialogueMarker,
    OversizedCue,
    SkippedWords(u32),
    Markup(MarkupWarning),
}

impl LanguageAdvice {
    pub(super) fn rule(self) -> Rule {
        match self {
            Self::Spelling => Rule::Spelling,
            Self::Capitalization => Rule::Capitalization,
            Self::DialogueMarker => Rule::DialogueMarker,
            Self::Apostrophe
            | Self::Ellipsis
            | Self::ReplaceSpace
            | Self::InsertSpace
            | Self::RemoveSpaces => Rule::Typography,
            Self::OversizedCue | Self::SkippedWords(_) | Self::Markup(_) => Rule::LanguageCoverage,
        }
    }

    pub(super) fn description(self) -> String {
        match self {
            Self::Spelling => "Word is absent from the selected dictionary and current personal/ignored words.",
            Self::Capitalization => "Consider a capital at the document start or after an explicit question/exclamation sentence ending.",
            Self::Apostrophe => "Consider a typographic apostrophe inside this word.",
            Self::Ellipsis => "Consider one ellipsis character for exactly three dots.",
            Self::ReplaceSpace => "French punctuation convention: use a nonbreaking space before : ; ? !.",
            Self::InsertSpace => "French punctuation convention: insert a nonbreaking space before : ; ? !.",
            Self::RemoveSpaces => "English punctuation convention: remove spaces before punctuation.",
            Self::DialogueMarker => "Normalize an existing dialogue marker and its following space; no speaker is inferred.",
            Self::OversizedCue => "Cue exceeds the 64 KiB language-tool limit; review manually.",
            Self::SkippedWords(skipped) => return format!(
                "Spelling skipped {skipped} URL/email or unsupported/oversized word tokens; review manually."
            ),
            Self::Markup(warning) => warning.description(),
        }.into()
    }
}
