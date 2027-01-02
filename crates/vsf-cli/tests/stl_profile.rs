//! Delivery rules are optional and cannot turn structural failures into passes.
use serde_json::Value;
use std::{
    fs,
    path::Path,
    process::{Command, Output},
};

fn run(file: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(["check", "--subtitles"])
        .arg(file)
        .args(args)
        .output()
        .unwrap()
}

fn sample() -> Vec<u8> {
    let mut bytes = vec![b' '; 1024];
    bytes[..16].copy_from_slice(b"850STL25.011000F");
    bytes[238..274].copy_from_slice(b"000010000100140231100000001000002411");
    bytes.extend([7, 255, 0, 255, 0, 10, 0, 0, 24, 10, 0, 1, 0, 22, 2, 0]);
    bytes.extend([13, 3, b'E', b't', 0xc2, b'e']);
    bytes.resize(1152, 0x8f);
    bytes
}

#[test]
fn delivery_is_opt_in_and_does_not_change_the_structural_report() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("station.StL");
    let rules = dir.path().join("station.json");
    fs::write(&file, sample()).unwrap();
    fs::write(&rules, r#"{"schema_version":1,"fps":25,"language":"09"}"#).unwrap();
    let old = run(&file, &["--json"]);
    assert_eq!(old.status.code(), Some(0));
    let structure: Value = serde_json::from_slice(&old.stdout).unwrap();
    assert_eq!(structure["schema_version"], 1);
    assert!(structure.get("delivery").is_none());
    let args = ["--profile", rules.to_str().unwrap(), "--json"];
    let output = run(&file, &args);
    assert_eq!(output.status.code(), Some(1), "{output:?}");
    assert!(output.stderr.is_empty());
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["schema_version"], 2);
    assert_eq!(report["structure"], structure);
    assert_eq!(report["status"], "failed");
    assert_eq!(report["delivery"]["errors"], 1);
    assert_eq!(report["delivery"]["diagnostics"][0]["field"], "LC");
    let text = run(&file, &args[..2]);
    assert!(
        String::from_utf8(text.stdout)
            .unwrap()
            .contains("LC at byte 14")
    );
    assert_eq!(fs::read(file).unwrap(), sample());
}

#[test]
fn requires_real_last_picture_to_check_tail_and_compares_in_frames() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("station.StL");
    let rules = dir.path().join("station.json");
    fs::write(&file, sample()).unwrap();
    fs::write(
        &rules,
        r#"{"schema_version":1,"fps":25,"min_tail_frames":25}"#,
    )
    .unwrap();
    let args = ["--json", "--profile", rules.to_str().unwrap()];
    let output = run(&file, &args);
    assert_eq!(output.status.code(), Some(3), "{output:?}");
    let r: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(r["status"], "incomplete");
    assert_eq!(r["structure"]["status"], "passed");
    assert_eq!(r["delivery"]["tail"], "missing_last_picture");
    let check = |tc| {
        run(
            &file,
            &[
                "--profile",
                rules.to_str().unwrap(),
                "--json",
                "--last-picture",
                tc,
            ],
        )
    };
    let ok = check("10:00:02:00");
    assert_eq!(ok.status.code(), Some(0), "{ok:?}");
    let r: Value = serde_json::from_slice(&ok.stdout).unwrap();
    assert_eq!(r["delivery"]["tail"], "checked");
    assert_eq!(r["delivery"]["tail_frames"], 25);
    let short = check("10:00:01:24");
    assert_eq!(short.status.code(), Some(1));
    let r: Value = serde_json::from_slice(&short.stdout).unwrap();
    assert_eq!(r["delivery"]["diagnostics"][0]["code"], "tail_margin");
    assert_eq!(r["delivery"]["diagnostics"][0]["offset"], 1033);
    assert_eq!(r["delivery"]["diagnostics"][0]["subtitle"], 255);
    assert_eq!(check("10:00:00:00").status.code(), Some(1));
    assert_eq!(check("10:00:01:25").status.code(), Some(2));
    assert_eq!(
        run(&file, &["--last-picture", "10:00:04:00"]).status.code(),
        Some(2)
    );
    fs::write(&rules, r#"{"schema_version":1,"fps":25}"#).unwrap();
    assert_eq!(check("10:00:02:00").status.code(), Some(2));
}

#[test]
fn refuses_invalid_large_and_nonregular_profiles_without_success_output() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("station.StL");
    let rules = dir.path().join("station.json");
    fs::write(&file, sample()).unwrap();
    let check = |path: &Path, exit| {
        let output = run(&file, &["--profile", path.to_str().unwrap(), "--json"]);
        assert_eq!(output.status.code(), Some(exit));
        assert!(!output.stderr.is_empty());
        assert!(output.stdout.is_empty());
    };
    check(&rules, 5);
    check(dir.path(), 2);
    fs::write(&rules, b"{bad").unwrap();
    check(&rules, 2);
    let mut profile = br#"{"schema_version":1,"fps":25}"#.to_vec();
    profile.resize(65537, b' ');
    fs::write(&rules, &profile).unwrap();
    check(&rules, 2);
    fs::write(&rules, &profile[..65536]).unwrap();
    assert_eq!(
        run(&file, &["--profile", rules.to_str().unwrap()])
            .status
            .code(),
        Some(0)
    );
}
#[test]
fn last_picture_is_only_for_stl_delivery_profiles() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("test.srt");
    fs::write(&file, "1\n00:00:01,000 --> 00:00:03,000\nHello\n").unwrap();
    let result = run(
        &file,
        &["--profile", "vsf-default", "--last-picture", "10:00:00:00"],
    );
    assert_eq!(result.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&result.stderr).contains("--last-picture"));
    assert!(result.stdout.is_empty());
}
