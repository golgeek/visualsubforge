//! Subtitle state and reversible edits. No filesystem, UI or media dependencies.
mod document;
mod editor;
mod error;
pub use document::{
    Assignment, Cue, CueId, CueMetadata, Document, Milliseconds, Role, ass_style_name,
    replace_ass_style_name,
};
pub use error::Error;

pub type Result<T> = std::result::Result<T, Error>;

pub use editor::{
    CueReplacement, CueText, CueTiming, CueUpdate, DEFAULT_HISTORY_BUDGET_BYTES, Edit, EditOutcome,
    Editor, TEXT_COALESCE_WINDOW, TextCommit, TextEditSession,
};
