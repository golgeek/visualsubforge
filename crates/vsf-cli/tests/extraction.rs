use std::{path::PathBuf, process::Command};
#[test]
#[ignore = "requires synthetic media-fixtures.py corpus and FFmpeg"]
fn lists_extracts_and_refuses_input_overwrite() {
    let video = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/generated/subtitle-extraction/offset.mkv")
        .canonicalize()
        .unwrap();
    let listing = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(["extract", "--list", "--json"])
        .arg(&video)
        .output()
        .unwrap();
    assert!(
        listing.status.success(),
        "{}",
        String::from_utf8_lossy(&listing.stderr)
    );
    let listing: serde_json::Value = serde_json::from_slice(&listing.stdout).unwrap();
    assert_eq!(listing["schema_version"], 1);
    assert_eq!(listing["tracks"][0]["index"], 2);
    assert_eq!(listing["tracks"][0]["language"], "fra");
    let original = std::fs::read(&video).unwrap();
    let refusal = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .arg("extract")
        .arg(&video)
        .args(["--track", "2", "-o"])
        .arg(&video)
        .output()
        .unwrap();
    assert!(!refusal.status.success());
    assert_eq!(std::fs::read(&video).unwrap(), original);
    let root = tempfile::tempdir().unwrap();
    let output = root.path().join("new.srt");
    let extraction = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .arg("extract")
        .arg(&video)
        .args(["--track", "2", "-o"])
        .arg(&output)
        .output()
        .unwrap();
    assert!(
        extraction.status.success(),
        "{}",
        String::from_utf8_lossy(&extraction.stderr)
    );
    assert_eq!(
        std::fs::read_to_string(output).unwrap(),
        "1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n\n"
    );
    assert!(
        String::from_utf8(extraction.stdout)
            .unwrap()
            .starts_with("Extracted 2 cues to ")
    );
    let output = root.path().join("one.vtt");
    let single = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .arg("extract")
        .arg(&video)
        .args(["--track", "4", "-o"])
        .arg(output)
        .output()
        .unwrap();
    assert!(single.status.success());
    assert!(
        String::from_utf8(single.stdout)
            .unwrap()
            .starts_with("Extracted 1 cue to ")
    );
}

#[cfg(unix)]
#[test]
#[ignore = "requires FFmpeg"]
fn json_receipt_prints_the_resolved_utf8_output() {
    let root = tempfile::tempdir().unwrap();
    let subtitles = root.path().join("input.srt");
    std::fs::write(&subtitles, "1\n00:00:01,000 --> 00:00:02,000\nFirst\n").unwrap();
    let video = root.path().join("input.mkv");
    let mux = Command::new("ffmpeg")
        .args(["-v", "error", "-i"])
        .arg(subtitles)
        .args(["-c:s", "copy"])
        .arg(&video)
        .output()
        .unwrap();
    assert!(
        mux.status.success(),
        "{}",
        String::from_utf8_lossy(&mux.stderr)
    );

    let parent = root.path().join("résultats");
    std::fs::create_dir(&parent).unwrap();
    let alias = root.path().join("alias");
    std::os::unix::fs::symlink(&parent, &alias).unwrap();
    let extraction = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .arg("extract")
        .arg(video)
        .args(["--json", "--track", "0", "-o"])
        .arg(alias.join("new.srt"))
        .output()
        .unwrap();
    assert!(
        extraction.status.success(),
        "{}",
        String::from_utf8_lossy(&extraction.stderr)
    );
    let receipt: serde_json::Value = serde_json::from_slice(&extraction.stdout).unwrap();
    let resolved = parent.join("new.srt").canonicalize().unwrap();
    assert_eq!(receipt["output"].as_str(), resolved.to_str());
}

#[test]
#[ignore = "requires generated scene fixtures and FFmpeg"]
fn sparse_subtitles_publish_only_after_complete_demux() {
    let root = tempfile::tempdir().unwrap();
    let fixtures = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/fixtures/generated");
    for (name, complete) in [("demux-intact", true), ("demux-incomplete", false)] {
        let output = root.path().join(format!("{name}.srt"));
        let run = Command::new(env!("CARGO_BIN_EXE_vsf"))
            .arg("extract")
            .arg(fixtures.join(format!("{name}.mkv")))
            .args(["--track", "2", "-o"])
            .arg(&output)
            .output()
            .unwrap();
        assert_eq!(
            run.status.success(),
            complete,
            "{name}: {}",
            String::from_utf8_lossy(&run.stderr)
        );
        if complete {
            let subtitles = std::fs::read_to_string(output).unwrap();
            assert!(subtitles.contains("First") && subtitles.contains("Later"));
        } else {
            assert!(String::from_utf8_lossy(&run.stderr).contains("File ended prematurely"));
            assert!(!output.exists());
        }
    }
}
