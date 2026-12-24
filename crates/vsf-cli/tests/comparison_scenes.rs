use std::{fs, process::Command};

#[test]
fn compare_scene_changes_without_media_and_reject_bad_sidecars_before_publication() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    fs::write(
        dir.join("a.srt"),
        "1\n00:00:01,000 --> 00:00:02,000\nTest\n",
    )
    .unwrap();
    fs::write(
        dir.join("b.srt"),
        "1\n00:00:01,150 --> 00:00:02,150\nTest\n",
    )
    .unwrap();
    let compare = || {
        Command::new(env!("CARGO_BIN_EXE_vsf"))
            .current_dir(dir)
            .args([
                "compare",
                "a.srt",
                "b.srt",
                "--scene-changes",
                "cuts.scenechange",
                "--html",
                "report.html",
                "--json",
                "--embed-package",
            ])
            .output()
            .unwrap()
    };
    let cuts = dir.join("cuts.scenechange");
    let report = dir.join("report.html");
    assert_eq!(compare().status.code(), Some(5));
    fs::write(&cuts, "not a time").unwrap();
    assert_eq!(compare().status.code(), Some(2));
    assert!(!report.exists());
    fs::write(&cuts, "00:00:01.100\n00:00:01.100\n").unwrap();
    let result = compare();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let json: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(json["scene_changes_ms"], serde_json::json!([1100]));
    let html = fs::read_to_string(&report).unwrap();
    assert!(html.contains("Cut 00:00:01.100 · original only"));
    assert!(html.contains("In +150 ms · Out +150 ms"));
    assert!(html.contains("<summary>Timing diagram</summary>"));
    let embedded = vsf_application::review_file::read(&report).unwrap();
    assert!(
        !String::from_utf8(embedded.write().unwrap())
            .unwrap()
            .contains("scene_changes")
    );
}
