#[cfg(unix)]
#[path = "../../../tests/support/fifo.rs"]
mod fifo;

use vsf_application::{quality, subtitle_file};

#[cfg(unix)]
#[test]
fn subtitle_fifo_is_invalid_data_without_a_writer() {
    let error = fifo::read_without_writer(subtitle_file::read_bounded).unwrap_err();
    assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
    assert_eq!(error.to_string(), "Subtitles must be a regular file");
}

#[cfg(unix)]
#[test]
fn quality_preset_fifo_is_invalid_without_a_writer() {
    let error = fifo::read_without_writer(quality::read_profile).unwrap_err();
    assert_eq!(
        error,
        quality::Error::Invalid("Quality preset must be a regular file".into())
    );
}

#[test]
fn missing_inputs_keep_their_io_errors() {
    let dir = tempfile::tempdir().unwrap();
    let missing = dir.path().join("missing");
    let original = std::fs::File::open(&missing).unwrap_err();
    let subtitle = subtitle_file::read_bounded(&missing).unwrap_err();
    assert_eq!(subtitle.kind(), original.kind());
    assert_eq!(
        subtitle.to_string(),
        format!("Cannot read subtitles: {original}")
    );
    assert_eq!(
        quality::read_profile(&missing).unwrap_err(),
        quality::Error::Io(format!("Cannot open Quality preset: {original}"))
    );
}
