//! One paused picture on demand. A webview cannot paint over a native
//! child window on all platforms. No raw pixels or paths cross IPC.
use crate::media::{Action, Media};
use std::io::Read;
use tauri::{Manager, http};

const MAX_BYTES: u64 = 32 * 1024 * 1024;
static BUSY: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn key(path: &str) -> Option<(u64, u64)> {
    let (session, clock) = path.strip_prefix('/')?.split_once('-')?;
    if session.len() > 16
        || clock.len() > 16
        || !session
            .bytes()
            .chain(clock.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    Some((session.parse().ok()?, clock.parse().ok()?))
}

fn capture(media: &Media, session: u64, clock: u64) -> Option<Vec<u8>> {
    let _only = BUSY.try_lock().ok()?;
    if session == 0 || media.current_session() != session {
        return None;
    }
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    let dir = builder.prefix("vsf-place-").tempdir().ok()?;
    let path = dir.path().join("frame.png");
    let status = media
        .request(
            Action::PlacementFrame {
                path: path.to_str()?.to_owned(),
                clock,
            },
            session,
        )
        .ok()?;
    if !status.loaded
        || !status.paused
        || status.seeking
        || status.session != session
        || media.current_session() != session
        || status
            .position_seconds
            .is_none_or(|t| (t * 1000.).round() as u64 != clock)
    {
        return None;
    }
    let mut image = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut image)
        .ok()?;
    (image.len() as u64 <= MAX_BYTES && image.starts_with(b"\x89PNG\r\n\x1a\n")).then_some(image)
}

pub(crate) fn serve(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let target = key(request.uri().path());
    if ctx.webview_label() != "main" || request.method() != http::Method::GET || target.is_none() {
        responder.respond(reply(None));
        return;
    }
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let image = target.and_then(|(session, clock)| {
            capture(app.try_state::<Media>()?.inner(), session, clock)
        });
        responder.respond(reply(image));
    });
}
fn reply(image: Option<Vec<u8>>) -> http::Response<Vec<u8>> {
    let mut response = http::Response::new(Vec::new());
    if let Some(image) = image {
        *response.body_mut() = image;
        response.headers_mut().insert(
            http::header::CONTENT_TYPE,
            http::HeaderValue::from_static("image/png"),
        );
    } else {
        *response.status_mut() = http::StatusCode::NOT_FOUND;
    }
    response.headers_mut().insert(
        http::header::CACHE_CONTROL,
        http::HeaderValue::from_static("no-store"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_a_session_and_paused_time_identify_a_frame() {
        assert_eq!(key("/25-18000"), Some((25, 18000)));
        for bad in [
            "/../frame",
            "/2-3.png",
            "/2--1",
            "/2-3/",
            "/+2-0",
            "/2-%2Fetc",
        ] {
            assert_eq!(key(bad), None)
        }
        assert!(capture(&Media::default(), 1, 0).is_none());
        assert_eq!(reply(None).status(), 404);
        assert!(
            serde_json::from_str::<Action>(r#"{"kind":"placementFrame","clock":0,"path":"x"}"#)
                .is_err()
        );
    }
}
