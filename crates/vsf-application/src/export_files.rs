//! File adapter for the editor's conversion engine. Never mutate the source.
pub use crate::review_files::{Error, Result};
use crate::{
    conversion::{
        self, ConversionFormat, ConversionOptions, ConversionPrecision, ConversionReport,
        ConversionSeverity,
    },
    encoding::{Codec, Decoding},
    new_output,
    review_files::{self, Budget, CapturedFile, digest},
    srt_limits, subtitle_file,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{path::Path, sync::atomic::AtomicBool};
use subtitle_formats::Format;

pub enum Mode<'a> {
    Preview,
    Write,
    Accept(&'a str),
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Blocked,
    NeedsReview,
    Preview,
    Written,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub schema_version: u32,
    pub status: Status,
    pub decoding: Decoding,
    pub review_id: Option<String>,
    pub output_sha256: Option<String>,
    pub conversion: ConversionReport,
}

fn extension(path: &Path) -> Result<&str> {
    path.extension()
        .and_then(|ext| ext.to_str())
        .ok_or_else(|| Error::Invalid("Expected a subtitle file extension".into()))
}

fn text_format(ext: &str) -> Result<ConversionFormat> {
    Format::from_extension(ext)
        .ok_or_else(|| Error::Invalid("Expected SRT, ASS or SSA".into()))?
        .try_into()
        .map_err(Error::Invalid)
}

pub fn export(
    source: &Path,
    output: &Path,
    encoding: Option<Codec>,
    precision: ConversionPrecision,
    mode: Mode<'_>,
    cancel: &AtomicBool,
) -> Result<Report> {
    let input_ext = extension(source)?;
    text_format(input_ext)?;
    let ext = extension(output)?;
    let target = if ext.eq_ignore_ascii_case("stl") {
        ConversionFormat::Stl25
    } else {
        text_format(ext)?
    };
    let budget = Budget::cancellable(cancel);
    let input = CapturedFile::read(source, srt_limits::MAX_BYTES, &budget)?;
    let destination = new_output::resolve(output).map_err(review_files::output_error)?;
    review_files::protect(&destination, &input.identity)?;
    let (parsed, decoding) =
        subtitle_file::import_document(&input.bytes, Some(input_ext), encoding)
            .map_err(Error::Invalid)?;
    if decoding.guessed() {
        return Err(Error::Invalid(
            "Confirm the source encoding with --encoding CODEC before exporting".into(),
        ));
    }
    let proposal = budget.pure(conversion::propose(
        &parsed.document,
        &parsed.source,
        ConversionOptions { target, precision },
        || budget.checkpoint(),
    ))?;
    let mut report = Report {
        schema_version: 1,
        status: Status::Blocked,
        decoding,
        review_id: None,
        output_sha256: proposal.bytes().map(digest),
        conversion: proposal.report().clone(),
    };
    let Some(bytes) = proposal.bytes() else {
        return Ok(report);
    };
    // Bind acceptance to the captured input, resolved destination, options,
    // all reported issues and exact proposed bytes, never the display mode.
    let mut hash = Sha256::new();
    serde_json::to_writer(
        &mut hash,
        &(
            "vsf export v1",
            &input.identity,
            &destination,
            decoding,
            &report.conversion,
            &report.output_sha256,
        ),
    )
    .map_err(|e| Error::Invalid(e.to_string()))?;
    let id = format!("{:x}", hash.finalize());
    if let Mode::Accept(value) = mode
        && value != id
    {
        return Err(Error::Changed(
            "review ID does not match the recomputed export".into(),
        ));
    }
    report.review_id = Some(id);
    let lossy = report
        .conversion
        .issues
        .iter()
        .any(|issue| issue.severity == ConversionSeverity::Loss);
    budget.check()?;
    report.status = if lossy && !matches!(mode, Mode::Accept(_)) {
        Status::NeedsReview
    } else if matches!(mode, Mode::Preview) {
        Status::Preview
    } else {
        review_files::publish(
            output,
            target.extension(),
            bytes,
            &budget,
            |out| {
                if out != destination {
                    return Err(Error::Changed("output directory changed".into()));
                }
                review_files::protect(out, &input.identity)
            },
            || input.identity.verify(&budget),
            |_| Ok(()),
        )?;
        Status::Written
    };
    Ok(report)
}
