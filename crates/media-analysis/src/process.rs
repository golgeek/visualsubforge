//! Owns each direct child until it is reaped. No shell or detached process is used.
use crate::{Cancellation, Error, Result};
use std::{
    io::{BufRead, BufReader, Read},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

struct Reap(Child);
impl Drop for Reap {
    fn drop(&mut self) {
        // Also covers cancellation, reader failures, and unwinding.
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub(crate) fn run<T: Send>(
    command: Command,
    cancellation: &Cancellation,
    timeout: Duration,
    read: impl FnOnce(Box<dyn Read + Send>) -> Result<T> + Send,
) -> Result<T> {
    run_pipe(command, cancellation, timeout, Pipe::Stdout, read)
}

// trace_headers writes packet metadata to stderr; drain the unused pipe too.
pub(crate) fn run_stderr<T: Send>(
    command: Command,
    cancellation: &Cancellation,
    timeout: Duration,
    read: impl FnOnce(Box<dyn Read + Send>) -> Result<T> + Send,
) -> Result<T> {
    run_pipe(command, cancellation, timeout, Pipe::Stderr, read)
}

enum Pipe {
    Stdout,
    Stderr,
    Demux,
}

/// A full demux must finish without an input error, even if FFmpeg exits zero.
pub(crate) fn run_demux<T: Send>(
    mut command: Command,
    cancellation: &Cancellation,
    timeout: Duration,
    read: impl FnOnce(Box<dyn Read + Send>) -> Result<T> + Send,
) -> Result<T> {
    command.args(["-loglevel", "level+error"]);
    run_pipe(command, cancellation, timeout, Pipe::Demux, read)
}

struct Diagnostic {
    prefix: Vec<u8>,
    demux_error: Option<String>,
}

fn read_diagnostic(reader: impl Read, check_demux: bool) -> std::io::Result<Diagnostic> {
    let mut reader = BufReader::new(reader);
    let mut diagnostic = Diagnostic {
        prefix: Vec::new(),
        demux_error: None,
    };
    let mut line = Vec::new();
    loop {
        line.clear();
        if (&mut reader).take(4096).read_until(b'\n', &mut line)? == 0 {
            break;
        }
        diagnostic
            .prefix
            .extend(line.iter().take(16_384 - diagnostic.prefix.len()));
        if check_demux && diagnostic.demux_error.is_none() {
            let text = String::from_utf8_lossy(&line);
            if let Some((component, line)) = text.split_once("] ")
                && let Some(message) = ["[error] ", "[fatal] ", "[panic] "].iter().find_map(|level| line.strip_prefix(level))
                // Older FFmpeg labels the Matroska demuxer by name instead of in#N.
                && (component.starts_with("[in#") || message.starts_with("File ended prematurely"))
            {
                diagnostic.demux_error = Some(message.trim_end().to_owned());
            }
        }
        // Diagnostic lines and FFmpeg metadata can be arbitrarily long.
        if !line.ends_with(b"\n") {
            reader.skip_until(b'\n')?;
        }
    }
    Ok(diagnostic)
}

fn run_pipe<T: Send>(
    mut command: Command,
    cancellation: &Cancellation,
    timeout: Duration,
    pipe: Pipe,
    read: impl FnOnce(Box<dyn Read + Send>) -> Result<T> + Send,
) -> Result<T> {
    if cancellation.is_cancelled() {
        return Err(Error::Cancelled);
    }
    let label = command.get_program().to_string_lossy().into_owned();
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    thread::scope(|scope| {
        // Declared inside the scope so early returns kill the child BEFORE scoped
        // reader threads are joined. Otherwise a blocked read could deadlock cleanup.
        let mut child = Reap(
            command
                .spawn()
                .map_err(|e| Error::Message(format!("{label}: {e}")))?,
        );
        let stdout = child
            .0
            .stdout
            .take()
            .ok_or_else(|| Error::Message("Missing stdout pipe".into()))?;
        let stderr = child
            .0
            .stderr
            .take()
            .ok_or_else(|| Error::Message("Missing stderr pipe".into()))?;
        let (selected, other): (Box<dyn Read + Send>, Box<dyn Read + Send>) =
            if matches!(pipe, Pipe::Stderr) {
                (Box::new(stderr), Box::new(stdout))
            } else {
                (Box::new(stdout), Box::new(stderr))
            };
        let output = scope.spawn(move || read(selected));
        let diagnostic = scope.spawn(move || read_diagnostic(other, matches!(pipe, Pipe::Demux)));
        let start = Instant::now();
        let status = loop {
            if cancellation.is_cancelled() {
                return Err(Error::Cancelled);
            }
            if start.elapsed() >= timeout {
                return Err(Error::Timeout);
            }
            if let Some(status) = child.0.try_wait()? {
                break status;
            }
            thread::sleep(Duration::from_millis(10));
        };
        let output = output
            .join()
            .map_err(|_| Error::Message("Output reader panicked".into()))?;
        let diagnostic = diagnostic
            .join()
            .map_err(|_| Error::Message("Diagnostic reader panicked".into()))??;
        if cancellation.is_cancelled() {
            return Err(Error::Cancelled);
        }
        // Preserve parse/limit errors rather than replacing them with a broken-pipe diagnostic.
        let output = output?;
        if !status.success() {
            return Err(Error::Message(format!(
                "{label} exited {status}: {}",
                String::from_utf8_lossy(&diagnostic.prefix)
            )));
        }
        if let Some(message) = diagnostic.demux_error {
            return Err(Error::Message(format!("Incomplete media: {message}")));
        }
        Ok(output)
    })
}

pub(crate) fn limited(reader: impl Read, limit: u64) -> Result<Vec<u8>> {
    limited_with_message(reader, limit, "Probe output exceeds limit")
}

pub(crate) fn limited_with_message(
    mut reader: impl Read,
    limit: u64,
    message: &str,
) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    (&mut reader).take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        // Returning closes the pipe; the supervisor will reap or time out the child.
        return Err(Error::Message(message.into()));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Spawn the test binary itself so lifecycle tests need no FFmpeg or shell.
    #[test]
    fn child() {
        if let Ok(mode) = std::env::var("VSF_PROCESS_TEST_CHILD") {
            match mode.as_str() {
                "sleep" => thread::sleep(Duration::from_secs(60)),
                "diagnostic" => {
                    use std::io::Write;
                    std::io::stderr().write_all(&vec![b'x'; 100_000]).unwrap();
                    std::process::exit(7);
                }
                _ => panic!("Unknown test child mode"),
            }
        }
    }

    #[expect(
        clippy::disallowed_methods,
        reason = "Launches the test harness as a controlled child"
    )]
    fn child_command(mode: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.args(["--exact", "process::tests::child", "--nocapture"]);
        command.env("VSF_PROCESS_TEST_CHILD", mode);
        command
    }

    #[test]
    fn timeout_reaps_a_child_with_blocked_readers() {
        let start = Instant::now();
        let result = run(
            child_command("sleep"),
            &Cancellation::default(),
            Duration::from_millis(100),
            |r| limited(r, 1024),
        );
        assert!(matches!(result, Err(Error::Timeout)));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn cancellation_reaps_a_child_with_blocked_readers() {
        let token = Cancellation::default();
        thread::scope(|scope| {
            scope.spawn(|| {
                thread::sleep(Duration::from_millis(100));
                token.cancel();
            });
            let start = Instant::now();
            let result = run(
                child_command("sleep"),
                &token,
                Duration::from_secs(10),
                |r| limited(r, 1024),
            );
            assert!(matches!(result, Err(Error::Cancelled)));
            assert!(start.elapsed() < Duration::from_secs(5));
        });
    }

    #[test]
    fn large_diagnostics_do_not_deadlock_or_grow_without_bound() {
        let error = run(
            child_command("diagnostic"),
            &Cancellation::default(),
            Duration::from_secs(5),
            |r| limited(r, 1024),
        )
        .unwrap_err();
        assert!(error.to_string().contains("exited"));
        assert!(error.to_string().len() < 17_000);
    }
}
