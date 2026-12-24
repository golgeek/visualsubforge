//! Shared by the CLI and desktop Cargo build scripts. No network or Python needed.
use std::{env, fs, path::Path, process::Command};

fn git(root: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .current_dir(root)
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args(args)
        .output()
        .ok()?;
    output.status.success().then(|| {
        String::from_utf8_lossy(&output.stdout)
            .trim_end()
            .to_string()
    })
}

fn valid(version: &str) -> bool {
    let version = match version.split_once("-beta.") {
        Some((base, serial)) => {
            if !serial
                .parse::<u32>()
                .is_ok_and(|n| (1..=99999).contains(&n) && n.to_string() == serial)
            {
                return false;
            }
            base
        }
        None => version,
    };
    version != "0.0.0"
        && version.split('.').count() == 3
        && version.split('.').all(|part| {
            part.parse::<u16>()
                .is_ok_and(|value| value.to_string() == part)
        })
}

fn watch(path: &Path) {
    println!("cargo:rerun-if-changed={}", path.display());
}

fn stamped(root: &Path, version: &str, head: Option<&str>, changes: &str) -> bool {
    if !valid(version) {
        return false;
    }
    let path = root.join("build/.vsf-release");
    watch(&path);
    let Ok(receipt) = fs::read_to_string(path) else {
        return false;
    };
    let mut lines = receipt.lines();
    if lines.next() != Some(version) {
        return false;
    }
    let Some(commit) = lines
        .next()
        .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
    else {
        return false;
    };
    // A shipped source bundle has the verified stamp but no Git directory.
    let Some(head) = head else { return true };
    if commit != head {
        return false;
    }
    let files = [
        "Cargo.lock",
        "Cargo.toml",
        "package-lock.json",
        "package.json",
        "src-tauri/tauri.conf.json",
    ];
    if changes.lines().ne(files) {
        return false;
    }
    let mut args = vec!["hash-object", "--no-filters"];
    args.extend(files);
    let Some(hashes) = git(root, &args) else {
        return false;
    };
    lines.eq(hashes
        .lines()
        .zip(files)
        .map(|(hash, file)| format!("{hash} {file}")))
}

fn identity(root: &Path, version: &str) -> Option<String> {
    if !root.join(".git").exists() {
        return stamped(root, version, None, "").then(|| version.into());
    }
    // A linked worktree owns HEAD and its index. Ref storage belongs to the common directory.
    let worktree = git(root, &["rev-parse", "--absolute-git-dir"])?;
    let common = git(
        root,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    for name in ["HEAD", "index"] {
        watch(&Path::new(&worktree).join(name));
    }
    let common = Path::new(&common);
    watch(&common.join("refs"));
    let packed = common.join("packed-refs");
    if packed.exists() {
        watch(&packed);
    }
    // A tracked edit may not touch the index at all, e.g. changing the README.
    for file in git(root, &["ls-files", "-z"])?.split_terminator('\0') {
        if !file.contains(['\n', '\r']) {
            watch(&root.join(file));
        }
    }
    let head = git(root, &["rev-parse", "HEAD"])?;
    let changes = git(root, &["diff", "--name-only", "HEAD"])?;
    if stamped(root, version, Some(&head), &changes) {
        return Some(version.into());
    }
    let detail = if changes.is_empty() {
        let tags = git(root, &["tag", "--points-at", "HEAD"])?;
        let releases: Vec<_> = tags
            .lines()
            .filter_map(|tag| {
                let version = tag.strip_prefix('v').filter(|s| valid(s))?;
                // Directory timestamps can stay unchanged on Windows when Git
                // removes a tag. Cargo also invalidates a watched file if it vanishes.
                let loose = common.join("refs/tags").join(tag);
                if loose.is_file() {
                    watch(&loose);
                }
                Some(version)
            })
            .collect();
        // A tested commit can carry both the beta and its final tag. Retain
        // the development identity if tags disagree about the base version.
        if version == "0.0.0"
            && let Some(first) = releases.first()
        {
            let base = first.split('-').next()?;
            if releases.iter().all(|v| v.split('-').next() == Some(base)) {
                let latest = releases.iter().max_by_key(|v| {
                    v.split_once("-beta.")
                        .and_then(|(_, n)| n.parse::<u32>().ok())
                        .unwrap_or(u32::MAX)
                })?;
                return Some((*latest).into());
            }
        }
        git(root, &["log", "-1", "--format=%cs"])?
    } else {
        "modified".into()
    };
    Some(format!("Development · {} · {detail}", head.get(..7)?))
}

pub fn emit(relative_root: &str) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join(relative_root);
    let display = identity(&root, env!("CARGO_PKG_VERSION"))
        .unwrap_or_else(|| "Development · source archive".into());
    println!("cargo:rustc-env=VSF_BUILD_IDENTITY={display}");
}
