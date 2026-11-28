//! The first request starts a single desktop worker. Only that thread opens,
//! uses and drops arboard. Windows opens the global clipboard during an
//! operation. On Linux the retained handle serves the CLIPBOARD selection;
//! persistence after exit depends on another owner such as a clipboard manager.
//! Exit closes admission and joins the worker outside the state/document locks.
//! This module exports no IPC commands.
use std::{
    fmt,
    sync::{
        Mutex,
        mpsc::{self, Receiver, Sender},
    },
    thread::{self, JoinHandle},
};
use vsf_application::srt_limits::MAX_BYTES;

#[derive(Debug)]
pub(crate) enum Error {
    Unavailable(String),
    Busy,
    NoText,
    TooLarge,
    Other(String),
    ReplyLost,
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unavailable(reason) => write!(f, "Clipboard unavailable: {reason}"),
            Self::Busy => f.write_str("Clipboard is busy"),
            Self::NoText => f.write_str("Clipboard has no text"),
            Self::TooLarge => f.write_str("Clipboard text exceeds 16 MiB"),
            Self::Other(reason) => write!(f, "Clipboard operation failed: {reason}"),
            Self::ReplyLost => f.write_str("Clipboard worker stopped before replying"),
        }
    }
}
impl From<arboard::Error> for Error {
    fn from(value: arboard::Error) -> Self {
        match value {
            arboard::Error::ClipboardOccupied => Self::Busy,
            arboard::Error::ContentNotAvailable => Self::NoText,
            arboard::Error::ClipboardNotSupported => Self::Unavailable(value.to_string()),
            _ => Self::Other(value.to_string()),
        }
    }
}
type Result<T> = std::result::Result<T, Error>;
pub(crate) trait TextClipboard {
    fn read(&self) -> Result<String>;
    fn write(&self, text: String) -> Result<()>;
}
enum Request {
    Read(Sender<Result<String>>),
    Write(String, Sender<Result<()>>),
}
struct Worker {
    requests: Sender<Request>,
    thread: JoinHandle<()>,
}
#[derive(Default)]
struct State {
    worker: Option<Worker>,
    closed: bool,
}
pub(crate) struct ClipboardOwner {
    state: Mutex<State>,
    serve: fn(Receiver<Request>),
}
impl Default for ClipboardOwner {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            serve,
        }
    }
}
fn bounded(text: String) -> Result<String> {
    if text.len() > MAX_BYTES {
        Err(Error::TooLarge)
    } else {
        Ok(text)
    }
}
fn serve(requests: Receiver<Request>) {
    let mut handle = None;
    for request in requests {
        // An initialization failure belongs to this request. Another explicit
        // invocation may open the clipboard if it has since become available.
        let clipboard = match &mut handle {
            Some(clipboard) => Ok(clipboard),
            None => arboard::Clipboard::new()
                .map(|c| handle.insert(c))
                .map_err(|e| Error::Unavailable(e.to_string())),
        };
        match request {
            Request::Read(reply) => {
                let result = clipboard.and_then(|c| bounded(c.get_text()?));
                let _ = reply.send(result);
            }
            Request::Write(text, reply) => {
                let _ = reply.send(clipboard.and_then(|c| c.set_text(text).map_err(Error::from)));
            }
        }
    }
}
impl ClipboardOwner {
    fn request<T>(&self, make: impl FnOnce(Sender<Result<T>>) -> Request) -> Result<T> {
        let (reply, receive) = mpsc::channel();
        {
            let mut state = self
                .state
                .lock()
                .map_err(|_| Error::Unavailable("worker state unavailable".into()))?;
            if state.closed {
                return Err(Error::Unavailable("application is closing".into()));
            }
            let worker = match &state.worker {
                Some(worker) => worker,
                None => {
                    let (requests, queue) = mpsc::channel();
                    let serve = self.serve;
                    let thread = thread::Builder::new()
                        .name("subtitle-clipboard".into())
                        .spawn(move || serve(queue))
                        .map_err(|e| Error::Unavailable(e.to_string()))?;
                    state.worker.insert(Worker { requests, thread })
                }
            };
            worker
                .requests
                .send(make(reply))
                .map_err(|_| Error::Unavailable("worker stopped".into()))?;
        }
        receive.recv().map_err(|_| Error::ReplyLost)?
    }
    pub(crate) fn shutdown(&self) {
        let worker = {
            let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
            state.closed = true;
            state.worker.take()
        };
        if let Some(Worker { requests, thread }) = worker {
            drop(requests);
            if thread.join().is_err() {
                log::error!("Clipboard worker panicked during shutdown");
            }
        }
    }
}
impl TextClipboard for ClipboardOwner {
    fn read(&self) -> Result<String> {
        self.request(Request::Read)
    }
    fn write(&self, text: String) -> Result<()> {
        self.request(|reply| Request::Write(text, reply))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_lazy_worker_serves_requests_and_shutdown_joins_before_returning() {
        use std::sync::atomic::{AtomicBool, Ordering};
        static DONE: AtomicBool = AtomicBool::new(false);
        let owner = ClipboardOwner {
            serve: |requests| {
                for request in requests {
                    if let Request::Read(reply) = request {
                        reply
                            .send(Ok(format!("{:?}", thread::current().id())))
                            .unwrap();
                    }
                }
                DONE.store(true, Ordering::Release);
            },
            ..Default::default()
        };
        assert!(owner.state.lock().unwrap().worker.is_none());
        let id = owner.read().unwrap();
        assert_ne!(id, format!("{:?}", thread::current().id()));
        assert_eq!(owner.read().unwrap(), id);
        owner.shutdown();
        assert!(DONE.load(Ordering::Acquire));
        assert!(matches!(owner.read(), Err(Error::Unavailable(_))));
        owner.shutdown();
    }
}
