//! Optional sidecar discovery. Never inspect subtitle contents or descend into directories.
use std::{fs, path::Path};

const MAX_ENTRIES: usize = 65_536;
const MAX_MATCHES: usize = 32;

fn language_tag(tag: &str) -> bool {
    let mut parts = tag.split(['-', '_']);
    let language = parts.next().unwrap_or_default();
    if !(2..=3).contains(&language.len()) || !language.bytes().all(|c| c.is_ascii_alphabetic()) {
        return false;
    }
    let script = parts.next();
    let region = match script {
        Some(s) if s.len() == 4 && s.bytes().all(|c| c.is_ascii_alphabetic()) => parts.next(),
        other => other,
    };
    region.is_none_or(|s| {
        (s.len() == 2 && s.bytes().all(|c| c.is_ascii_alphabetic()))
            || (s.len() == 3 && s.bytes().all(|c| c.is_ascii_digit()))
    }) && parts.next().is_none()
}

fn exact_match(stem: &str, name: &str) -> Option<bool> {
    let (base, extension) = name.rsplit_once('.')?;
    let (prefix, rest) = base.split_at_checked(stem.len())?;
    if !prefix.eq_ignore_ascii_case(stem) {
        return None;
    }
    subtitle_formats::Format::from_extension(extension)?;
    if rest.is_empty() {
        Some(true)
    } else {
        language_tag(rest.strip_prefix('.')?).then_some(false)
    }
}

pub(super) fn discover(video: &Path, current: impl Fn() -> bool) -> Vec<String> {
    // No offer on partial scans. Never present an arbitrary subset as a single match.
    let Some(stem) = video.file_stem().and_then(|s| s.to_str()) else {
        return vec![];
    };
    let Some(directory) = video.parent().and_then(|p| fs::read_dir(p).ok()) else {
        return vec![];
    };
    let mut files = vec![];
    for (index, entry) in directory.enumerate() {
        if index >= MAX_ENTRIES || !current() {
            return vec![];
        }
        let Ok(entry) = entry else { return vec![] };
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(exact) = exact_match(stem, name) else {
            continue;
        };
        if !entry.file_type().is_ok_and(|kind| kind.is_file())
            || name.chars().any(|c| {
                c.is_control()
                    || matches!(c, '\\' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
            })
        {
            continue;
        }
        if files.len() == MAX_MATCHES {
            return vec![];
        }
        if let Ok(path) = entry.path().into_os_string().into_string() {
            files.push((!exact, path));
        }
    }
    files.sort_unstable();
    files.into_iter().map(|(_, path)| path).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_first_then_languages_in_stable_order() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let video = dir.join("E\u{301}pisode 01 字幕.mkv");
        let file = |suffix: &str| dir.join(format!("E\u{301}pisode 01 字幕{suffix}"));
        for suffix in [
            ".zh-Hant-TW.vtt",
            ".fr.ass",
            ".es-419.ssa",
            ".EN_us.SRT",
            ".srt",
            ".en.srt.bak",
            "0.srt",
            ".vtt.copy",
            ".part2.srt",
            ".abc--us.srt",
            ".exe",
        ] {
            fs::write(file(suffix), []).unwrap();
        }
        fs::create_dir(file(".de.srt")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(file(".srt"), file(".ja.srt")).unwrap();
        assert_eq!(
            discover(&video, || true),
            [
                ".srt",
                ".EN_us.SRT",
                ".es-419.ssa",
                ".fr.ass",
                ".zh-Hant-TW.vtt"
            ]
            .map(|s| file(s).into_os_string().into_string().unwrap())
        );
        assert!(discover(&video, || false).is_empty());
        assert!(discover(&dir.join("E\u{301}pisode 0.mkv"), || true).is_empty());
        assert!(discover(&dir.join("missing/movie.mp4"), || true).is_empty());
    }

    #[test]
    fn avoid_partial_offers_on_overflow() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        for n in 0..MAX_MATCHES {
            fs::write(dir.join(format!("Film.en-{n:03}.vtt")), []).unwrap();
        }
        let video = dir.join("Film.mp4");
        assert_eq!(discover(&video, || true).len(), MAX_MATCHES);
        fs::write(dir.join("Film.srt"), []).unwrap();
        assert!(discover(&video, || true).is_empty());
    }
}
