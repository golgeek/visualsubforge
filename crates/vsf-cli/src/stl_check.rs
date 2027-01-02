use std::{
    io::{self, Read, Write},
    path::Path,
    sync::atomic::AtomicBool,
};
use vsf_application::{
    regular_file::{OpenError, open_regular_file},
    stl_check::{
        self, Report, Status,
        profile::{MAX_PROFILE_BYTES, Profile, ProfileReport},
    },
};

fn read_profile(path: &Path) -> Result<Profile, (u8, String)> {
    let io_error = |e| (5, format!("Cannot read delivery profile: {e}"));
    let (file, _) = open_regular_file(path).map_err(|e| match e {
        OpenError::NotRegular => (2, "Profile must be a regular file".into()),
        OpenError::Open(e) | OpenError::Metadata(e) => io_error(e),
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_PROFILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    Profile::parse(&bytes).map_err(|e| (2, format!("Invalid delivery profile: {e}")))
}

pub fn run(
    file: &Path,
    profile: Option<&Path>,
    last_picture: Option<&str>,
    json: bool,
    cancelled: &AtomicBool,
) -> Result<u8, (u8, String)> {
    let profile = profile
        .map(|path| {
            let rules = read_profile(path)?;
            match last_picture {
                Some(tc) => rules.with_last_picture(tc).map_err(|e| (2, e)),
                None => Ok(rules),
            }
        })
        .transpose()?;
    let bytes = super::read_subtitle_input(file)?;
    let cancelled_error = || (130, "Cancelled".into());
    let write_error = |e| (5, format!("Cannot write STL report: {e}"));
    let status = if let Some(profile) = profile {
        let report = profile
            .check(&bytes, cancelled)
            .ok_or_else(cancelled_error)?;
        write_profile(&mut super::report_stdout(), &report, json).map_err(write_error)?;
        report.status
    } else {
        let report = stl_check::check(&bytes, cancelled).ok_or_else(cancelled_error)?;
        write_report(&mut super::report_stdout(), &report, json).map_err(write_error)?;
        report.status
    };
    Ok(match status {
        Status::Passed => 0,
        Status::Failed => 1,
        Status::Incomplete => 3,
    })
}

fn write_profile(out: &mut impl Write, report: &ProfileReport, json: bool) -> io::Result<()> {
    if json {
        serde_json::to_writer(&mut *out, report)?;
        return writeln!(out);
    }
    writeln!(
        out,
        "Overall: {:?} (structure + delivery rules)",
        report.status
    )?;
    write_report(out, &report.structure, false)?;
    let d = &report.delivery;
    writeln!(
        out,
        "Delivery errors: {}; warnings: {}; diagnostics omitted: {}",
        d.errors, d.warnings, d.omitted
    )?;
    writeln!(out, "Maximum text lines: {}", d.max_text_lines)?;
    use stl_check::profile::Tail;
    match d.tail {
        Tail::NotRequested => (),
        Tail::MissingLastPicture => writeln!(
            out,
            "Tail not checked: supply --last-picture HH:MM:SS:FF (last useful frame)"
        )?,
        Tail::Unavailable => writeln!(out, "Tail not checked: missing or unreliable timing")?,
        Tail::Checked => {
            if let Some(frames) = d.tail_frames {
                writeln!(out, "Tail: {frames} frames")?;
            }
        }
    }
    for (name, count) in stl_check::profile::COLOURS
        .iter()
        .zip(d.colour_lines)
        .skip(1)
    {
        if count > 0 {
            writeln!(out, "{name}: {count} lines")?;
        }
    }
    for issue in &d.diagnostics {
        if let (Some(block), Some(sn)) = (issue.block, issue.subtitle) {
            write!(out, "TTI {block}, SN {sn}, ")?;
        }
        if let Some(tc) = &issue.timecode {
            write!(out, "{tc}, ")?;
        }
        if let Some(line) = issue.line {
            write!(out, "line {line}, ")?;
        }
        writeln!(
            out,
            "{}: {} at byte {} [{}]: {}",
            issue.severity, issue.field, issue.offset, issue.code, issue.message
        )?;
    }
    Ok(())
}

fn write_report(out: &mut impl Write, report: &Report, json: bool) -> io::Result<()> {
    if json {
        serde_json::to_writer(&mut *out, report)?;
        return writeln!(out);
    }
    writeln!(
        out,
        "EBU STL check: {:?} — {} TTI blocks, {} subtitles, {} groups",
        report.status, report.blocks, report.subtitles, report.groups
    )?;
    if let Some(fps) = report.fps {
        writeln!(out, "Cadence: {fps} fps")?;
    }
    writeln!(
        out,
        "Measured maxima: {} bytes, {} characters, {} cells per line; {} display rows per subtitle",
        report.max_row_bytes, report.max_row_characters, report.max_row_cells, report.max_rows
    )?;
    writeln!(
        out,
        "Errors: {}; unsupported: {}; diagnostics omitted: {}",
        report.errors, report.unsupported, report.omitted
    )?;
    for d in &report.diagnostics {
        if let Some(block) = d.block {
            write!(out, "TTI {block}, ")?;
        }
        writeln!(
            out,
            "{} at byte {} [{}]: {}",
            d.field, d.offset, d.code, d.message
        )?;
    }
    Ok(())
}
