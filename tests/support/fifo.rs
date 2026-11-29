//! Exercise a reader with no FIFO writer, including bounded cleanup on failure.
use std::{
    path::Path,
    process::Command,
    sync::mpsc::{self, RecvTimeoutError},
    thread,
    time::Duration,
};

pub fn read_without_writer<T: Send + 'static>(read: impl FnOnce(&Path) -> T + Send + 'static) -> T {
    let dir = tempfile::tempdir().unwrap();
    let fifo = dir.path().join("input.srt");
    assert!(
        Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap()
            .success()
    );

    let path = fifo.clone();
    let (send, receive) = mpsc::channel();
    let reader = thread::spawn(move || {
        let result = read(&path);
        let _ = send.send(());
        result
    });
    let bound = Duration::from_secs(2);
    if receive.recv_timeout(bound) == Err(RecvTimeoutError::Timeout) {
        // Pair with a blocked open and close immediately to deliver EOF.
        // Reap the writer even if the reader finished just after the timeout.
        let mut writer = Command::new("sh")
            .args(["-c", ": > \"$1\"", "fifo-writer"])
            .arg(&fifo)
            .spawn()
            .unwrap();
        let released = receive.recv_timeout(bound);
        let _ = writer.kill();
        writer.wait().unwrap();
        assert_ne!(
            released,
            Err(RecvTimeoutError::Timeout),
            "FIFO reader did not exit after cleanup"
        );
        reader.join().unwrap();
        panic!("FIFO reader timed out waiting for a writer");
    }
    reader.join().unwrap()
}
