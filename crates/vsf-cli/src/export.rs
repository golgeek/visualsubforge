//! Terminal presentation only. The application owns conversion and publication.
use crate::args::Export;
use std::{
    io::{self, Write},
    sync::atomic::AtomicBool,
};
use vsf_application::{
    conversion::ConversionPrecision,
    export_files::{self, Error, Mode, Result, Status},
};

pub fn run(args: Export, cancel: &AtomicBool) -> Result<u8> {
    let mode = if args.preview {
        Mode::Preview
    } else if let Some(id) = &args.accept {
        Mode::Accept(id)
    } else {
        Mode::Write
    };
    let precision = if args.round {
        ConversionPrecision::Nearest
    } else {
        ConversionPrecision::Exact
    };
    let report = export_files::export(
        &args.subtitles,
        &args.output,
        args.encoding,
        precision,
        mode,
        cancel,
    )?;
    let (code, label) = match report.status {
        Status::Written => (0, "Written"),
        Status::Preview => (0, "Preview only"),
        Status::Blocked => (1, "Blocked; no file written"),
        Status::NeedsReview => (3, "Review required; no file written"),
    };
    let io_error = |e: io::Error| Error::Io(e.to_string());
    let mut out = super::report_stdout();
    if args.json {
        serde_json::to_writer(&mut out, &report).map_err(|e| Error::Io(e.to_string()))?;
        writeln!(out).map_err(io_error)?;
    } else {
        writeln!(
            out,
            "{label}: {} cues → {}",
            report.conversion.cues,
            args.output.display()
        )
        .map_err(io_error)?;
        for issue in &report.conversion.issues {
            writeln!(
                out,
                "{:?} {} ({}): {}",
                issue.severity, issue.code, issue.count, issue.message
            )
            .map_err(io_error)?;
            for example in &issue.examples {
                writeln!(
                    out,
                    "  {}: {:?}",
                    example.cue_id.as_deref().unwrap_or("-"),
                    example.detail
                )
                .map_err(io_error)?;
            }
        }
        if report.status != Status::Written
            && let Some(id) = report.review_id
        {
            writeln!(
                out,
                "After review, repeat without --preview and add --accept {id}"
            )
            .map_err(io_error)?;
        }
    }
    out.flush().map_err(io_error)?;
    Ok(code)
}
