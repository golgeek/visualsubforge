use std::{
    io::{self, IsTerminal, Read, Write},
    path::{Path, PathBuf},
    sync::mpsc,
    time::Duration,
};
use vsf_application::{
    atomic_file, cue_transfer, new_output, resync::Cancellation, srt_limits, subtitle_file,
};

type Result<T> = std::result::Result<T, (u8, String)>;

fn checkpoint(cancel: &Cancellation) -> Result<()> {
    if cancel.is_cancelled() {
        Err((130, "Cancelled".into()))
    } else {
        Ok(())
    }
}

fn read_stdin(cancel: &Cancellation) -> Result<Vec<u8>> {
    if io::stdin().is_terminal() {
        return Err((2, "Pass SRT file paths or pipe UTF-8 SRT on stdin".into()));
    }
    // The writer can leave the pipe open indefinitely. Only the reader waits
    // on it; returning from main on Ctrl+C lets the OS close the descriptor.
    let (send, receive) = mpsc::sync_channel(1);
    std::thread::Builder::new()
        .name("combine-stdin".into())
        .spawn(move || {
            let mut bytes = Vec::new();
            let result = io::stdin()
                .lock()
                .take(srt_limits::MAX_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
                .map(|_| bytes);
            let _ = send.send(result);
        })
        .map_err(|e| (5, format!("stdin: {e}")))?;
    loop {
        checkpoint(cancel)?;
        match receive.recv_timeout(Duration::from_millis(50)) {
            Ok(result) => return result.map_err(|e| (5, format!("stdin: {e}"))),
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Err((5, "stdin reader stopped".into()));
            }
        }
    }
}

fn line_at(prefix: &[u8]) -> usize {
    prefix.iter().filter(|&&b| b == b'\n').count() + 1
}

fn is_srt(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("srt"))
}

fn output_error(error: new_output::Error) -> (u8, String) {
    let code = match error {
        new_output::Error::InvalidInput(_) => 2,
        new_output::Error::Io(_) => 5,
    };
    (code, error.to_string())
}

pub fn run(files: &[PathBuf], output: &Path, cancel: &Cancellation) -> Result<u8> {
    if !is_srt(output) {
        return Err((
            2,
            format!("Choose a .srt output path: {}", output.display()),
        ));
    }
    let path = new_output::resolve(output).map_err(output_error)?;
    let mut inputs = Vec::new();
    let mut count = 0;
    if files.is_empty() {
        let bytes = read_stdin(cancel)?;
        if bytes.len() > srt_limits::MAX_BYTES {
            return Err((
                2,
                format!(
                    "stdin line {}: input exceeds 16 MiB",
                    line_at(&bytes[..srt_limits::MAX_BYTES])
                ),
            ));
        }
        let text = std::str::from_utf8(&bytes).map_err(|e| {
            (
                2,
                format!(
                    "stdin line {}: expected UTF-8 SRT",
                    line_at(&bytes[..e.valid_up_to()])
                ),
            )
        })?;
        let doc = cue_transfer::read_srt_text(text).map_err(|e| {
            let source = if text.trim_start_matches('\u{feff}').trim().is_empty() {
                "stdin line 1"
            } else {
                "stdin"
            };
            (2, format!("{source}: {e}"))
        })?;
        count = doc.cues().len();
        inputs.push(doc);
    } else {
        let mut total = 0;
        for file in files {
            checkpoint(cancel)?;
            let label = file.display();
            if file.extension().is_some() && !is_srt(file) {
                return Err((2, format!("{label}: combine accepts SRT files only")));
            }
            let bytes = subtitle_file::read_bounded(file).map_err(|e| {
                (
                    if e.kind() == io::ErrorKind::InvalidData {
                        2
                    } else {
                        5
                    },
                    format!("{label}: {e}"),
                )
            })?;
            total += bytes.len();
            srt_limits::validate_size(total).map_err(|e| (2, format!("{label}: {e}")))?;
            let doc = subtitle_file::parse(&bytes)
                .map_err(|e| (2, format!("{label}: expected numbered UTF-8 SRT: {e}")))?
                .document;
            if doc.cues().is_empty() {
                return Err((2, format!("{label}: expected at least one SRT cue")));
            }
            count = cue_transfer::combine_part_count(count, &doc)
                .map_err(|e| (2, format!("{label}: {e}")))?;
            inputs.push(doc);
        }
    }
    checkpoint(cancel)?;
    let text = cue_transfer::combine(&inputs).map_err(|e| (2, e))?;
    let prepared = atomic_file::prepare_with_checkpoint(&path, text.as_bytes(), || {
        checkpoint(cancel).map_err(|(_, e)| e)
    })
    .map_err(|e| (if cancel.is_cancelled() { 130 } else { 5 }, e))?;
    checkpoint(cancel)?;
    prepared.commit_new_checked().map_err(output_error)?;
    writeln!(
        io::stdout().lock(),
        "{count} cues from {} input(s) written to {}",
        inputs.len(),
        output.display()
    )
    .map_err(|e| (5, e.to_string()))?;
    Ok(0)
}
