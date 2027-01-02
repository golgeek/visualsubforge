use serde_json::Value;
use std::{
    fs,
    path::Path,
    process::{Command, Output},
};

const SRT: &str = "1\n10:00:01,040 --> 10:00:02,000\nCafé\n\n";

fn export(source: &Path, target: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(["export", "--subtitles"])
        .arg(source)
        .arg("--output")
        .arg(target)
        .args(args)
        .output()
        .unwrap()
}

fn json(result: Output, expected: i32) -> Value {
    assert_eq!(result.status.code(), Some(expected), "{result:?}");
    serde_json::from_slice(&result.stdout).unwrap()
}

#[test]
fn a_new_stl_uses_the_same_bytes_as_the_editor_and_passes_check() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("source.SRT");
    let target = dir.path().join("final.fr.StL");
    fs::write(&source, SRT).unwrap();
    let report = json(export(&source, &target, &["--json"]), 0);
    assert_eq!(report["status"], "written");
    assert_eq!(report["conversion"]["options"]["target"], "stl25");
    assert_eq!(report["conversion"]["outputBytes"], 1152);
    use vsf_application::conversion::{
        self, ConversionFormat, ConversionOptions, ConversionPrecision,
    };
    let doc = subtitle_formats::parse(SRT, None).unwrap();
    let proposal = conversion::propose(
        &doc.document,
        &doc.source,
        ConversionOptions {
            target: ConversionFormat::Stl25,
            precision: ConversionPrecision::Exact,
        },
        || Ok(()),
    )
    .unwrap();
    assert_eq!(fs::read(&target).unwrap(), proposal.bytes().unwrap());
    let checked = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .args(["check", "--subtitles"])
        .arg(&target)
        .arg("--json")
        .output()
        .unwrap();
    let result = json(checked, 0);
    assert_eq!(result["status"], "passed");
    assert_eq!(result["subtitles"], 1);
    assert_eq!(result["max_row_characters"], 4);
    assert_eq!(fs::read_to_string(source).unwrap(), SRT);
}

#[test]
fn precision_loss_needs_a_matching_review_before_publication() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("input.srt");
    let output = dir.path().join("delivery.stl");
    let raw = SRT.replace(",040", ",021");
    fs::write(&input, &raw).unwrap();
    let exact = json(export(&input, &output, &["--json"]), 1);
    assert_eq!(exact["status"], "blocked");
    assert!(exact["reviewId"].is_null());
    assert!(!output.exists());
    let review = json(
        export(&input, &output, &["--json", "--round", "--preview"]),
        3,
    );
    assert_eq!(review["status"], "needsReview");
    let id = review["reviewId"].as_str().unwrap();
    assert_eq!(id.len(), 64);
    assert!(
        review["conversion"]["issues"]
            .as_array()
            .unwrap()
            .iter()
            .any(|issue| issue["code"] == "stl_rounded")
    );
    let auto = json(export(&input, &output, &["--round", "--json"]), 3);
    assert_eq!(review, auto);
    assert!(!output.exists());
    let accept = ["--json", "--round", "--accept", id];
    let other = output.with_file_name("another.stl");
    assert_eq!(export(&input, &other, &accept).status.code(), Some(6));
    assert!(!other.exists());
    fs::write(&input, SRT).unwrap();
    assert_eq!(export(&input, &output, &accept).status.code(), Some(6));
    assert!(!output.exists());
    fs::write(&input, &raw).unwrap();
    let accepted = json(export(&input, &output, &accept), 0);
    assert_eq!(accepted["status"], "written");
    assert_eq!(accepted["reviewId"], id);
    assert_eq!(accepted["outputSha256"], review["outputSha256"]);
    assert_eq!(fs::read(output).unwrap()[1024 + 8], 1);
}

#[test]
fn no_file_during_preview_and_legacy_decoding_requires_confirmation() {
    let tmp = tempfile::tempdir().unwrap();
    let source = tmp.path().join("legacy.srt");
    let output = tmp.path().join("result.StL");
    fs::write(&source, b"1\n10:00:01,040 --> 10:00:02,000\nCaf\xe9\n\n").unwrap();
    let guess = export(&source, &output, &[]);
    assert_eq!(guess.status.code(), Some(2));
    assert!(!output.exists());
    let preview = json(
        export(
            &source,
            &output,
            &["--preview", "--encoding", "windows-1252", "--json"],
        ),
        0,
    );
    assert_eq!(preview["status"], "preview");
    assert_eq!(preview["decoding"]["codec"], "windows-1252");
    assert_eq!(preview["outputSha256"].as_str().unwrap().len(), 64);
    assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    let id = preview["reviewId"].as_str().unwrap();
    let stale = export(
        &source,
        &output,
        &["--accept", id, "--encoding", "iso-8859-15"],
    );
    assert_eq!(stale.status.code(), Some(6));
    assert!(!output.exists());
    let result = json(
        export(
            &source,
            &output,
            &["--json", "--accept", id, "--encoding", "windows-1252"],
        ),
        0,
    );
    assert_eq!(preview["outputSha256"], result["outputSha256"]);
    assert!(
        fs::read(output)
            .unwrap()
            .windows(5)
            .any(|s| s == b"Caf\xc2e")
    );
}
