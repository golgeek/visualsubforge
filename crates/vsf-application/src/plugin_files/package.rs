//! Explicit local packages; never search outside the selected manifest directory.
use super::{
    Budget, Error, Result,
    input::{CapturedFile, FileIdentity, changed},
};
use crate::plugins::{LegacySource, MAX_FILES, MAX_PACKAGE_BYTES, Manifest, Package};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

const MAX_MANIFEST_BYTES: usize = 512 * 1024;
const MAX_ENTRIES: usize = 1024;
const MAX_DEPTH: usize = 16;

pub struct LoadedPackage {
    imported_root: Option<PathBuf>,
    pub(super) package: Package,
    pub(super) fingerprint: String,
    pub(super) files: Vec<FileIdentity>,
}
impl LoadedPackage {
    pub fn read(manifest: &Path, budget: &Budget<'_>) -> Result<Self> {
        budget.check()?;
        let kind = fs::symlink_metadata(manifest)
            .map_err(|e| Error::Io(format!("Cannot inspect plugin manifest: {e}")))?;
        if !kind.is_file() || kind.is_symlink() {
            return Err(Error::Invalid(
                "Choose a regular plugin manifest; symbolic links are unsupported".into(),
            ));
        }
        let captured = CapturedFile::read(manifest, MAX_MANIFEST_BYTES, budget)?;
        let manifest: Manifest = serde_json::from_slice(&captured.bytes)
            .map_err(|e| Error::Invalid(format!("Invalid plugin manifest: {e}")))?;
        let root = captured
            .identity
            .canonical_path
            .parent()
            .ok_or_else(|| Error::Invalid("Plugin manifest needs a parent directory".into()))?
            .to_owned();
        let mut files = vec![captured.identity];
        let folder = Scripts::capture(root, budget, false)?;
        files.extend(folder.files);
        let scripts = folder.scripts;
        let package = Package {
            manifest,
            files: scripts,
            legacy: folder.legacy,
        };
        let fingerprint = budget.pure(package.fingerprint())?;
        Ok(Self {
            imported_root: None,
            package,
            fingerprint,
            files,
        })
    }
    pub fn package(&self) -> &Package {
        &self.package
    }
    pub fn fingerprint(&self) -> &str {
        &self.fingerprint
    }
    pub fn files(&self) -> &[FileIdentity] {
        &self.files
    }
    pub(super) fn catalog_root(&self) -> Option<(&Path, Option<&str>)> {
        match &self.imported_root {
            Some(root) => Some((root, Some(&self.package.manifest.entry))),
            None => Some((self.files.first()?.canonical_path.parent()?, None)),
        }
    }
    pub fn manifest_path(&self) -> &Path {
        &self.files[0].requested_path
    }
    pub fn verify(&self, budget: &Budget<'_>) -> Result<()> {
        let now = match &self.imported_root {
            Some(root) => Self::read_vss(
                root,
                &self.package.manifest.entry,
                &self.fingerprint,
                budget,
            ),
            None => Self::read(self.manifest_path(), budget),
        }
        .map_err(|e| changed(e, self.manifest_path()))?;
        if now.files != self.files || now.fingerprint != self.fingerprint {
            return Err(Error::Changed(self.manifest_path().display().to_string()));
        }
        Ok(())
    }
    pub(super) fn protect(&self, output: &Path) -> Result<()> {
        for file in &self.files {
            super::protect(output, file)?;
        }
        Ok(())
    }
}

struct Scripts {
    files: Vec<FileIdentity>,
    scripts: BTreeMap<String, String>,
    legacy: BTreeMap<String, LegacySource>,
    oversized: bool,
}

impl Scripts {
    fn capture(root: PathBuf, budget: &Budget<'_>, vss_import: bool) -> Result<Self> {
        let mut files = Vec::new();
        let mut scripts = BTreeMap::new();
        let mut legacy = BTreeMap::new();
        let mut pending = vec![(root.clone(), 0)];
        let mut entries = 0;
        let mut bytes = 0;
        while let Some((directory, depth)) = pending.pop() {
            budget.check()?;
            if depth > MAX_DEPTH {
                return Err(Error::Invalid(
                    "Plugin package directory nesting exceeds 16".into(),
                ));
            }
            for entry in fs::read_dir(&directory)
                .map_err(|e| Error::Io(format!("Cannot list plugin package: {e}")))?
            {
                budget.check()?;
                entries += 1;
                if entries > MAX_ENTRIES {
                    return Err(Error::Invalid(
                        "Plugin package has more than 1024 directory entries".into(),
                    ));
                }
                let entry = entry.map_err(|e| Error::Io(e.to_string()))?;
                let path = entry.path();
                let kind = fs::symlink_metadata(&path).map_err(|e| Error::Io(e.to_string()))?;
                if kind.is_symlink() || (!kind.is_dir() && !kind.is_file()) {
                    return Err(Error::Invalid(
                        "Plugin packages cannot contain symbolic links or special files".into(),
                    ));
                }
                let canonical = path.canonicalize().map_err(|e| Error::Io(e.to_string()))?;
                if !canonical.starts_with(&root) {
                    return Err(Error::Invalid(
                        "Plugin package path escaped its root".into(),
                    ));
                }
                if kind.is_dir() {
                    pending.push((path, depth + 1));
                    continue;
                }
                if path.extension().is_none_or(|e| e != "js") {
                    continue;
                }
                if scripts.len() >= MAX_FILES {
                    return Err(Error::Invalid(
                        "Plugin package has more than 64 JavaScript files".into(),
                    ));
                }
                let relative = path
                    .strip_prefix(&root)
                    .map_err(|e| Error::Invalid(e.to_string()))?;
                let name = relative
                    .components()
                    .map(|part| {
                        part.as_os_str()
                            .to_str()
                            .ok_or_else(|| Error::Invalid("Plugin filenames must be UTF-8".into()))
                    })
                    .collect::<Result<Vec<_>>>()?
                    .join("/");
                let file = CapturedFile::read(&path, MAX_PACKAGE_BYTES - bytes, budget)?;
                if !file.identity.canonical_path.starts_with(&root) {
                    return Err(Error::Changed(path.display().to_string()));
                }
                bytes += file.bytes.len();
                let text = if vss_import {
                    match decode_vss(file.bytes) {
                        Script::Utf8(text) => text,
                        Script::Legacy(source) => {
                            legacy.insert(
                                name.clone(),
                                LegacySource {
                                    sha256: file.identity.sha256.clone(),
                                    unavailable: source.is_none(),
                                },
                            );
                            // Keep unavailable paths visible to wildcard loads. The
                            // adapter refuses them before evaluating any source.
                            source.unwrap_or_default()
                        }
                    }
                } else {
                    String::from_utf8(file.bytes).map_err(|_| {
                        Error::Invalid(format!("Plugin script {name} must be UTF-8"))
                    })?
                };
                scripts.insert(name, text);
                files.push(file.identity);
            }
        }

        files.sort_by(|a, b| a.requested_path.cmp(&b.requested_path));
        // Expansion can exceed the execution cap even within the raw read
        // budget. Keep independent UTF-8 entries and refuse the entire fallback.
        let oversized = scripts.values().map(String::len).sum::<usize>() > MAX_PACKAGE_BYTES;
        if oversized {
            skip_legacy(&mut scripts, &mut legacy);
        }
        Ok(Self {
            oversized,
            files,
            scripts,
            legacy,
        })
    }
    fn import(path: &Path, budget: &Budget<'_>) -> Result<Self> {
        budget.check()?;
        let kind = fs::symlink_metadata(path)
            .map_err(|e| Error::Io(format!("Cannot inspect VSS folder: {e}")))?;
        if !path.is_absolute() || kind.is_symlink() || !kind.is_dir() {
            return Err(Error::Invalid(
                "Choose a local VSS folder without symbolic links".into(),
            ));
        }
        Self::capture(
            path.canonicalize().map_err(|e| Error::Io(e.to_string()))?,
            budget,
            true,
        )
    }
}

enum Script {
    Utf8(String),
    Legacy(Option<String>),
}

fn decode_vss(bytes: Vec<u8>) -> Script {
    if bytes.contains(&0) || bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        return Script::Legacy(None);
    }
    let invalid = match String::from_utf8(bytes) {
        Ok(source) => return Script::Utf8(source),
        Err(error) => error,
    };
    // Broken explicitly marked UTF-8 must never be treated as another code page.
    if invalid.as_bytes().starts_with(b"\xef\xbb\xbf") {
        return Script::Legacy(None);
    }
    Script::Legacy(
        invalid
            .as_bytes()
            .iter()
            .copied()
            .map(windows_1252)
            .collect(),
    )
}

// The only differences from Latin-1. Reject the five undefined bytes instead
// of introducing control or replacement characters into executable source.
fn windows_1252(byte: u8) -> Option<char> {
    const EXTENDED: [char; 32] = [
        '€', '\0', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\0', 'Ž', '\0', '\0',
        '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\0', 'ž', 'Ÿ',
    ];
    if (0x80..=0x9f).contains(&byte) {
        let c = EXTENDED[usize::from(byte - 0x80)];
        (c != '\0').then_some(c)
    } else {
        Some(char::from(byte))
    }
}

pub const GENERAL_ENTRY: &str = "general/general_plugin.js";

fn manifest(entry: &str) -> Manifest {
    let mut requires = vec!["approximate-text-width".into()];
    if entry == GENERAL_ENTRY {
        requires.push("vss-general".into());
    }
    Manifest {
        version: 1,
        id: format!("vss.{}", &super::digest(entry.as_bytes())[..60]),
        name: entry.into(),
        api: crate::plugins::Api::Vss1,
        entry: entry.into(),
        requires,
        editorial_languages: vec![],
        settings: BTreeMap::new(),
    }
}

pub struct VssEntry {
    pub entry: String,
    pub fingerprint: String,
    pub name: String,
    pub description: String,
    pub parameters: Vec<(String, String, String)>,
}

pub struct VssFolder {
    pub entries: Vec<VssEntry>,
    pub dependencies: Vec<String>,
    pub windows1252: Vec<String>,
    pub unavailable: Vec<String>,
    pub oversized: bool,
    /// Alternative approvals when the user declines Windows-1252 decoding.
    pub utf8_only: BTreeMap<String, String>,
}

// Keep filenames and raw digests in the approval even when skipped. A script
// cannot opt back into a different interpretation at execution time.
fn skip_legacy(
    scripts: &mut BTreeMap<String, String>,
    legacy: &mut BTreeMap<String, LegacySource>,
) {
    for (name, info) in legacy {
        info.unavailable = true;
        if let Some(text) = scripts.get_mut(name) {
            *text = String::new();
        }
    }
}

// Static hints only. Never interpret expressions, expose source text through
// IPC or apply a guessed value. The runtime validates actual parameter types.
pub fn inspect_vss(root: &Path, budget: &Budget<'_>) -> Result<VssFolder> {
    let folder = Scripts::import(root, budget)?;
    let mut entries = vec![];
    let mut dependencies = vec![];
    let hints = regex::Regex::new(r#"(?m)^\s*(Name|Description)\s*:\s*["']([^"'\r\n]{1,256})["']"#)
        .expect("constant metadata pattern");
    let params=regex::Regex::new(r#"(?m)^\s*(Param\w{1,123})\s*:\s*\{\s*Value\s*:\s*("[^"\r\n]{0,256}"|'[^'\r\n]{0,256}'|[\d.\-]+|true|false)\s*,\s*Unit\s*:\s*["']([^"'\r\n]{0,80})["']"#).expect("constant parameter pattern");
    let mut package = Package {
        manifest: manifest(GENERAL_ENTRY),
        files: folder.scripts,
        legacy: folder.legacy,
    };
    let mut windows1252 = vec![];
    let mut unavailable = vec![];
    for (entry, source) in &package.files {
        if let Some(info) = package.legacy.get(entry) {
            if info.unavailable {
                unavailable.push(entry.clone());
                continue;
            }
            windows1252.push(entry.clone());
        }
        if entry != GENERAL_ENTRY
            && (entry.contains('/')
                || entry.starts_with("action_")
                || !source.contains("VSSPlugin")
                || !source.contains("HasError"))
        {
            dependencies.push(entry.clone());
            continue;
        }
        package.manifest = manifest(entry);
        let fingerprint = budget.pure(package.fingerprint())?;
        let mut info = VssEntry {
            entry: entry.clone(),
            fingerprint,
            name: entry.clone(),
            description: String::new(),
            parameters: vec![],
        };
        for fields in hints.captures_iter(source).take(2) {
            if &fields[1] == "Name" {
                info.name = fields[2].to_owned();
            } else {
                info.description = fields[2].to_owned();
            }
        }
        for fields in params.captures_iter(source).take(64) {
            info.parameters.push((
                fields[1].to_owned(),
                fields[2].to_owned(),
                fields[3].to_owned(),
            ));
        }
        entries.push(info);
    }
    if entries.is_empty() && folder.oversized {
        return Err(Error::Invalid(format!(
            "No usable VSS entries. Decoded scripts exceed 1 MiB. Reduce the folder size and retry: {}",
            unavailable.join(", ")
        )));
    }
    if entries.is_empty() && !unavailable.is_empty() {
        return Err(Error::Invalid(format!(
            "No usable VSS entries. Convert scripts with unsupported encoding to UTF-8 and retry: {}",
            unavailable.join(", ")
        )));
    }
    if entries.is_empty() {
        return Err(Error::Invalid(
            "No top-level VSS checkers or general/general_plugin.js found".into(),
        ));
    }
    let mut utf8_only = BTreeMap::new();
    if !windows1252.is_empty() {
        skip_legacy(&mut package.files, &mut package.legacy);
        for item in &entries {
            if !package.legacy.contains_key(&item.entry) {
                package.manifest = manifest(&item.entry);
                utf8_only.insert(item.entry.clone(), budget.pure(package.fingerprint())?);
            }
        }
    }
    Ok(VssFolder {
        utf8_only,
        oversized: folder.oversized,
        entries,
        dependencies,
        windows1252,
        unavailable,
    })
}

impl LoadedPackage {
    pub fn read_vss(root: &Path, entry: &str, expected: &str, budget: &Budget<'_>) -> Result<Self> {
        let folder = Scripts::import(root, budget)?;
        let mut package = Package {
            manifest: manifest(entry),
            files: folder.scripts,
            legacy: folder.legacy,
        };
        let mut fingerprint = budget.pure(package.fingerprint())?;
        if expected != fingerprint
            && !package.legacy.contains_key(entry)
            && package.legacy.values().any(|info| !info.unavailable)
        {
            skip_legacy(&mut package.files, &mut package.legacy);
            fingerprint = budget.pure(package.fingerprint())?;
        }
        if expected != fingerprint {
            return Err(Error::Invalid(
                "VSS folder changed. Refresh and review it before running again.".into(),
            ));
        }
        Ok(Self {
            imported_root: Some(root.to_owned()),
            package,
            fingerprint,
            files: folder.files,
        })
    }
}
