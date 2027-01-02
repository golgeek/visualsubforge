//! Exercise the public command with hand-built bytes, not a subtitle writer.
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

#[test]
fn reports_a_short_header_as_a_finding_without_modifying_input() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("short.STL");
    fs::write(&file, b"850STL25.01").unwrap();
    let output = run(&file, &["--json"]);
    assert_eq!(output.status.code(), Some(1), "{output:?}");
    assert!(output.stderr.is_empty());
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["schema_version"], 1);
    assert_eq!(report["status"], "failed");
    let d = &report["diagnostics"][0];
    assert_eq!(d["code"], "short_gsi");
    assert_eq!(d["offset"], 11);
    assert_eq!(d["field"], "GSI");
    assert!(d["block"].is_null());
    let output = run(&file, &[]);
    assert_eq!(output.status.code(), Some(1));
    assert!(
        String::from_utf8(output.stdout)
            .unwrap()
            .contains("GSI at byte 11")
    );
    assert_eq!(fs::read(&file).unwrap(), b"850STL25.01");
}
#[test]
fn status_coverage_metrics_and_locations_are_available_in_both_modes() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("station exchange.StL");
    let mut bytes = vec![b' '; 1024];
    bytes[..16].copy_from_slice(b"437STL30.0110009");
    bytes[238..274].copy_from_slice(b"000010000100140231010000000100000011");
    bytes.extend([0, 1, 0, 255, 0, 1, 0, 0, 0, 1, 0, 0, 29, 20, 0, 0]);
    bytes.extend([13, 1, 0xc2, b'e', 0x8a, 13, b'A']);
    bytes.resize(1152, 0x8f);
    fs::write(&file, &bytes).unwrap();
    let output = run(&file, &["--json"]);
    assert_eq!(output.status.code(), Some(0), "{output:?}");
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["status"], "passed");
    assert_eq!(report["fps"], 30);
    assert_eq!(report["max_row_bytes"], 4);
    assert_eq!(report["max_row_characters"], 1);
    assert_eq!(report["max_row_cells"], 3);
    assert_eq!(report["max_rows"], 4);
    assert!(report["diagnostics"].as_array().unwrap().is_empty());
    bytes[1040] = 0x80;
    fs::write(&file, &bytes).unwrap();
    let output = run(&file, &[]);
    assert_eq!(output.status.code(), Some(1));
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.contains("TTI 1, TF at byte 1040"), "{text}");
    assert!(text.contains("open subtitling"));
    bytes[11] = b'0';
    fs::write(&file, &bytes).unwrap();
    let output = run(&file, &["--json"]);
    assert_eq!(output.status.code(), Some(3));
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["status"], "incomplete");
    assert_eq!(report["unsupported"], 1);
    assert_eq!(report["errors"], 0);
    assert_eq!(report["diagnostics"][0]["field"], "DSC");
}

#[test]
fn argument_limit_and_io_errors_do_not_print_a_report() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("input.stl");
    let output = run(&file, &["--json"]);
    assert_eq!(output.status.code(), Some(5));
    assert!(output.stdout.is_empty());
    assert!(!output.stderr.is_empty());
    fs::File::create(&file)
        .unwrap()
        .set_len(16 * 1024 * 1024 + 1)
        .unwrap();
    fs::create_dir(dir.path().join("folder.stl")).unwrap();
    for output in [
        run(&file, &["--json"]),
        run(&dir.path().join("folder.stl"), &[]),
        run(&file, &["--unknown"]),
    ] {
        assert_eq!(output.status.code(), Some(2));
        assert!(output.stdout.is_empty());
        assert!(!output.stderr.is_empty());
    }
}
#[test]
fn only_the_last_extension_selects_the_binary_checker() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("binary.stl.srt");
    fs::write(&input, "1\n00:00:01,000 --> 00:00:03,000\nHello\n").unwrap();
    let missing = run(&input, &["--json"]);
    assert_eq!(missing.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&missing.stderr).contains("--profile"));
    let checked = run(&input, &["--profile", "vsf-default", "--json"]);
    let text: Value = serde_json::from_slice(&checked.stdout).unwrap();
    assert!(text.get("schemaVersion").is_some());
    let file = input.with_extension("stl");
    fs::rename(input, &file).unwrap();
    let invalid = run(&file, &["--json"]);
    assert_eq!(invalid.status.code(), Some(1));
    let binary: Value = serde_json::from_slice(&invalid.stdout).unwrap();
    assert_eq!(binary["diagnostics"][0]["code"], "short_gsi");
    let encoding = run(&file, &["--encoding", "utf-8"]);
    assert_eq!(encoding.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&encoding.stderr).contains("--encoding"));
    assert!(encoding.stdout.is_empty());
}
