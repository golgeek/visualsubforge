//! Output/argument adapter only; both application callers share the evaluator.
use crate::args::Check;
use std::{io::Write, sync::atomic::AtomicBool};
use vsf_application::{
    quality::{self, Error, Profile},
    resync::Cancellation,
};

pub fn error_code(error: &Error) -> u8 {
    match error {
        Error::UnknownTimingUnit | Error::Invalid(_) | Error::Limit(_) => 2,
        Error::Io(_) => 5,
        Error::Cancelled => 130,
    }
}

pub fn run(
    args: Check,
    cancel: &Cancellation,
    file_cancel: &AtomicBool,
) -> Result<u8, (u8, String)> {
    if args
        .subtitles
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("stl"))
    {
        if args.encoding.is_some() {
            return Err((2, "--encoding is not valid for binary EBU STL".into()));
        }
        return super::stl_check::run(
            &args.subtitles,
            args.profile.as_deref(),
            args.last_picture.as_deref(),
            args.json,
            file_cancel,
        );
    }
    if args.last_picture.is_some() {
        return Err((2, "--last-picture requires an .stl file".into()));
    }
    authoring(args, cancel).map_err(|error| (error_code(&error), error.to_string()))
}

fn authoring(args: Check, cancel: &Cancellation) -> quality::Result<u8> {
    let path = args
        .profile
        .as_deref()
        .ok_or_else(|| Error::Invalid("--profile is required for text subtitles".into()))?;
    let profile = match path.to_str().and_then(Profile::builtin) {
        Some(profile) => profile,
        None => quality::read_profile(path)?,
    };
    let (report, choice) =
        quality::check_encoded(&args.subtitles, &profile, args.encoding, |_, _| {
            if cancel.is_cancelled() {
                Err(Error::Cancelled)
            } else {
                Ok(())
            }
        })?;
    encoding_notice(choice, args.encoding.is_some());
    let status = if !report.complete {
        3
    } else if report.findings.is_empty() {
        0
    } else {
        1
    };
    let mut stdout = super::report_stdout();
    if args.json {
        serde_json::to_writer(&mut stdout, &report)
            .map_err(|e| Error::Io(format!("Cannot write quality report: {e}")))?;
        writeln!(stdout).map_err(|e| Error::Io(e.to_string()))?;
    } else {
        writeln!(
            stdout,
            "{} (revision {}) — {} cues, {} findings, {} affected cues",
            profile.name,
            profile.revision,
            report.metrics.len(),
            report.findings.len(),
            report.affected_cues
        )
        .map_err(|e| Error::Io(e.to_string()))?;
        if let Some(interpretation) = &report.text_interpretation {
            writeln!(stdout, "Text interpretation: {interpretation}")
                .map_err(|e| Error::Io(e.to_string()))?;
        }
        writeln!(
            stdout,
            "Coverage: {}",
            if report.complete {
                "all requested rules checked"
            } else {
                "partial — unsupported rules, skipped text or missing scene data"
            }
        )
        .map_err(|e| Error::Io(e.to_string()))?;
        if report.language_coverage.enabled {
            writeln!(
                stdout,
                "Language tools: {}; {} checked words, {} skipped words, {} skipped cues",
                profile.language_tools.dictionary.name(),
                report.language_coverage.checked_words,
                report.language_coverage.skipped_words,
                report.language_coverage.skipped_cues
            )
            .map_err(|e| Error::Io(e.to_string()))?;
        }
        writeln!(
            stdout,
            "Scene coverage: {:?} (completed visual detection remains heuristic)",
            report.scene_coverage
        )
        .map_err(|e| Error::Io(e.to_string()))?;
        for limitation in &profile.limitations {
            writeln!(stdout, "Not checked: {limitation}").map_err(|e| Error::Io(e.to_string()))?;
        }
        for finding in &report.findings {
            let measured = finding
                .measured
                .map_or_else(|| "unavailable".into(), |n| format!("{n:.3}"));
            writeln!(
                stdout,
                "Cue {} [{:?}/{:?}]: {} — measured {}; expected {}",
                finding.cue_index + 1,
                finding.severity,
                finding.rule,
                finding.explanation,
                measured,
                finding.expected
            )
            .map_err(|e| Error::Io(e.to_string()))?;
            if let Some(detail) = &finding.language {
                writeln!(
                    stdout,
                    "  Text {:?}, source UTF-16 {}..{}{}",
                    detail.word,
                    detail.start,
                    detail.end,
                    detail
                        .manual_reason
                        .as_deref()
                        .map(|r| format!("; {r}"))
                        .unwrap_or_default()
                )
                .map_err(|e| Error::Io(e.to_string()))?;
            }
        }
    }
    stdout.flush().map_err(|e| Error::Io(e.to_string()))?;
    Ok(status)
}

pub fn encoding_notice(choice: vsf_application::encoding::Decoding, explicit: bool) {
    if choice.guessed() {
        super::diagnostic(format!(
            "Guessed {}. Verify the text or use --encoding CODEC.",
            choice.codec.label()
        ));
    } else if explicit || choice.codec != vsf_application::encoding::Codec::Utf8 {
        super::diagnostic(format!("Using {}.", choice.codec.label()));
    }
}
