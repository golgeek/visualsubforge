use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
};

fn run(dir: &Path, args: &[&str], input: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_vsf"))
        .arg("combine")
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    child.wait_with_output().unwrap()
}
fn block(label: u32, start: u32, end: u32, text: &str) -> String {
    format!("{label}\n00:00:{start:02},000 --> 00:00:{end:02},000\n{text}\n\n")
}
fn success(out: Output) -> String {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}
fn error(out: Output, code: i32, diagnostic: &str) {
    let message = String::from_utf8(out.stderr).unwrap();
    assert_eq!(out.status.code(), Some(code), "{message}");
    assert!(message.contains(diagnostic), "{message}");
    assert!(out.stdout.is_empty());
}
#[test]
fn three_parts_in_every_order_and_mixed_stdin_give_canonical_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let a = block(15, 8, 9, "fin");
    let b = block(12, 1, 3, "début\n日本語");
    let c = block(16, 2, 4, "overlap");
    for (name, part) in [("a.srt", &a), ("b.srt", &b), ("c.SRT", &c)] {
        fs::write(dir.join(name), part).unwrap();
    }
    let expected =
        block(1, 1, 3, "début\n日本語") + &block(2, 2, 4, "overlap") + &block(3, 8, 9, "fin");
    for order in [
        ["a.srt", "b.srt", "c.SRT"],
        ["a.srt", "c.SRT", "b.srt"],
        ["b.srt", "a.srt", "c.SRT"],
        ["b.srt", "c.SRT", "a.srt"],
        ["c.SRT", "a.srt", "b.srt"],
        ["c.SRT", "b.srt", "a.srt"],
    ] {
        let summary = success(run(
            dir,
            &[order[0], order[1], order[2], "-o", "output.SRT"],
            b"",
        ));
        assert_eq!(summary.lines().count(), 1);
        assert!(summary.contains("3 cues from 3") && summary.contains("output.SRT"));
        assert_eq!(
            fs::read(dir.join("output.SRT")).unwrap(),
            expected.as_bytes()
        );
        fs::remove_file(dir.join("output.SRT")).unwrap();
    }
    let pipe = format!("\u{feff}{}\u{feff}{b}{c}", a.replace('\n', "\r\n"));
    success(run(dir, &["--output", "result.srt"], pipe.as_bytes()));
    assert_eq!(
        fs::read(dir.join("result.srt")).unwrap(),
        expected.as_bytes()
    );
}
#[test]
fn ties_and_duplicates_keep_encounter_order_but_shorter_equal_starts_sort_first() {
    let dir = tempfile::tempdir().unwrap();
    fs::write(
        dir.path().join("first.srt"),
        block(7, 1, 5, "one") + &block(8, 1, 5, "one"),
    )
    .unwrap();
    fs::write(
        dir.path().join("second.srt"),
        block(2, 1, 5, "two") + &block(3, 1, 2, "short"),
    )
    .unwrap();
    for (index, (a, b, texts)) in [
        ("first.srt", "second.srt", ["one", "one", "two"]),
        ("second.srt", "first.srt", ["two", "one", "one"]),
    ]
    .into_iter()
    .enumerate()
    {
        let output = format!("{index}.srt");
        success(run(dir.path(), &[a, b, "-o", &output], b""));
        let expected = block(1, 1, 2, "short")
            + &block(2, 1, 5, texts[0])
            + &block(3, 1, 5, texts[1])
            + &block(4, 1, 5, texts[2]);
        assert_eq!(
            fs::read_to_string(dir.path().join(output)).unwrap(),
            expected
        );
    }
}
#[test]
fn paths_supply_boundaries_and_can_have_literal_timing_dialogue() {
    for (suffix, line) in [("", 4), ("\n", 5)] {
        let d = tempfile::tempdir().unwrap();
        let first = block(7, 1, 3, "one").trim_end().to_owned() + suffix;
        let second = block(1, 2, 4, "00:00:00,000 --> 00:00:01,000");
        fs::write(d.path().join("a.srt"), &first).unwrap();
        fs::write(d.path().join("b.srt"), &second).unwrap();
        success(run(d.path(), &["a.srt", "b.srt", "-o", "ok.srt"], b""));
        error(
            run(d.path(), &["-o", "bad.srt"], (first + &second).as_bytes()),
            2,
            &format!("stdin: Line {line}"),
        );
        assert_eq!(fs::read_dir(d.path()).unwrap().count(), 3);
    }
}
#[test]
fn refused_inputs_and_destinations_leave_no_new_files() {
    let dir = tempfile::tempdir().unwrap();
    let dir = dir.path();
    let cue = block(1, 1, 2, "original");
    fs::write(dir.join("part.srt"), &cue).unwrap();
    for (name, text) in [
        ("wrong.ass", &cue[..]),
        ("wrong.srt", "WEBVTT\n\n"),
        ("ass.srt", "[Script Info]\nScriptType: v4.00+"),
        ("exists.srt", "keep"),
    ] {
        fs::write(dir.join(name), text).unwrap();
    }
    for name in ["wrong.ass", "wrong.srt", "ass.srt"] {
        error(run(dir, &[name, "-o", "out.srt"], b""), 2, name);
    }
    error(
        run(dir, &["absent.srt", "-o", "out.srt"], b""),
        5,
        "absent.srt",
    );
    for output in ["exists.srt", "part.srt"] {
        error(
            run(dir, &["part.srt", "-o", output], b""),
            2,
            "already exists",
        );
    }
    error(run(dir, &["part.srt", "-o", "out.txt"], b""), 2, ".srt");
    error(run(dir, &["-o", "out.srt"], b""), 2, "stdin line 1");
    error(run(dir, &["-o", "out.srt"], b"1\n\xff"), 2, "stdin line 2");
    error(
        run(dir, &["-o", "out.srt"], &vec![b'x'; 16 * 1024 * 1024 + 1]),
        2,
        "16 MiB",
    );
    assert_eq!(fs::read_to_string(dir.join("exists.srt")).unwrap(), "keep");
    assert_eq!(fs::read_to_string(dir.join("part.srt")).unwrap(), cue);
    assert_eq!(fs::read_dir(dir).unwrap().count(), 5);
}

#[cfg(unix)]
#[path = "../../../tests/support/fifo.rs"]
mod fifo;

#[cfg(unix)]
#[test]
fn combine_refuses_subtitle_fifo_with_invalid_input_exit() {
    let out = fifo::read_without_writer(|path| {
        run(path.parent().unwrap(), &["input.srt", "-o", "out.srt"], b"")
    });
    assert_eq!(out.status.code(), Some(2));
    assert_eq!(
        String::from_utf8(out.stderr).unwrap(),
        "vsf: input.srt: Subtitles must be a regular file\n"
    );
    assert!(out.stdout.is_empty());
}
