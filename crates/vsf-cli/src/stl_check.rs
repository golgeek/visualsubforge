use std::{
    io::{self, Write},
    path::Path,
    sync::atomic::AtomicBool,
};
use vsf_application::stl_check::{self, Report, Status};

pub fn run(file: &Path, json: bool, cancelled: &AtomicBool) -> Result<u8, (u8, String)> {
    let bytes = super::read_subtitle_input(file)?;
    let report = stl_check::check(&bytes, cancelled).ok_or((130, "Cancelled".into()))?;
    write_report(&mut super::report_stdout(), &report, json)
        .map_err(|e| (5, format!("Cannot write STL report: {e}")))?;
    Ok(match report.status {
        Status::Passed => 0,
        Status::Failed => 1,
        Status::Incomplete => 3,
    })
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
