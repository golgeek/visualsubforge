use std::{fs, path::Path, process::Command};
use vsf_application::{encoding::Codec, review_file};

fn compare(dir: &Path, flags: &[&str]) -> std::process::Output {
    Command::new(env!("CARGO_BIN_EXE_vsf"))
        .current_dir(dir)
        .args(["compare", "a.srt", "b.srt", "--json"])
        .args(flags)
        .output()
        .unwrap()
}

#[test]
fn legacy_comparison_keeps_both_choices_and_original_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let srt = "42\n00:00:01,000 --> 00:00:02,000\nCafé 10€\n";
    let cp = Codec::Western.encode(srt).unwrap();
    let latin = Codec::Latin9.encode(srt).unwrap();
    assert_eq!(cp[cp.len() - 2], 0x80);
    assert_eq!(latin[latin.len() - 2], 0xa4);
    for (a, b, first, second) in [
        (&cp[..], &latin[..], Codec::Western, Codec::Latin9),
        (&latin[..], &cp[..], Codec::Latin9, Codec::Western),
        (&latin[..], srt.as_bytes(), Codec::Latin9, Codec::Utf8),
    ] {
        fs::write(dir.join("a.srt"), a).unwrap();
        fs::write(dir.join("b.srt"), b).unwrap();
        assert_eq!(compare(dir, &[]).status.code(), Some(2));
        let html = format!("{}.html", second.label());
        let package = format!("{}.vsfreview", second.label());
        let out = compare(
            dir,
            &[
                "--original-encoding",
                first.label(),
                "--revised-encoding",
                second.label(),
                "--html",
                &html,
                "--embed-package",
                "--package",
                &package,
            ],
        );
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let json: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(json["changes"][0]["kind"], "unchanged");
        assert_eq!(json["changes"][0]["original"][0]["text"], "Café 10€");
        for file in [html, package] {
            let p = review_file::read(&dir.join(&file)).unwrap();
            assert_eq!(p.original.decode().unwrap(), a);
            assert_eq!(p.revised.decode().unwrap(), b);
            assert_eq!(p.original.codec, Some(first));
            assert_eq!(p.revised.codec, (second != Codec::Utf8).then_some(second));
            let out = Command::new(env!("CARGO_BIN_EXE_vsf"))
                .current_dir(dir)
                .args(["review", "show", &file, "--json"])
                .output()
                .unwrap();
            assert!(out.status.success());
            let reopened: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
            assert_eq!(reopened["statistics"], json["statistics"]);
        }
    }
    fs::write(dir.join("b.srt"), srt.replace("10€", "20€")).unwrap();
    let result = compare(dir, &["--original-encoding", "iso-8859-15"]);
    assert!(result.status.success());
    let json: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(json["changes"][0]["kind"], "text");
    assert_eq!(json["changes"][0]["revised"][0]["text"], "Café 20€");
}
