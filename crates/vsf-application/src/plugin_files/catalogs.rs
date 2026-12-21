//! Optional desktop display data. Never add catalogs to the execution
//! fingerprint, helper input, CLI reports or files approved for execution.
use super::{Budget, CapturedFile, LoadedPackage};
use serde::de::{Error, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use std::{collections::BTreeMap, fmt, fs, path::Path};

const MAX_BYTES: usize = 64 * 1024;
const MAX_ENTRIES: usize = 128;
pub type Catalogs = BTreeMap<String, BTreeMap<String, String>>;

struct Catalog(BTreeMap<String, String>);

impl<'de> Deserialize<'de> for Catalog {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Unique;
        impl<'de> Visitor<'de> for Unique {
            type Value = Catalog;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("a flat map of unique translation keys to strings")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Catalog, A::Error> {
                let mut entries = BTreeMap::new();
                while let Some((key, value)) = map.next_entry::<String, String>()? {
                    if entries.insert(key, value).is_some() {
                        return Err(A::Error::custom("duplicate translation key"));
                    }
                }
                Ok(Catalog(entries))
            }
        }
        deserializer.deserialize_map(Unique)
    }
}

impl LoadedPackage {
    /// Capture one package's optional data on the worker. Never publish a
    /// partial catalog set on a budget failure or let it block other packages.
    pub fn display_catalogs(&self, budget: &Budget<'_>) -> Catalogs {
        let Some((root, imported)) = self.catalog_root() else {
            return Catalogs::new();
        };
        read(root, imported, budget).unwrap_or_default()
    }
}

fn directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && !m.is_symlink())
}

fn read(root: &Path, imported: Option<&str>, budget: &Budget<'_>) -> Option<Catalogs> {
    budget.check().ok()?;
    let root = root.canonicalize().ok()?;
    let mut dir = root.join("locales");
    if !directory(&dir) || !dir.canonicalize().ok()?.starts_with(&root) {
        return None;
    }
    if let Some(entry) = imported {
        // Several reviewed VSS scripts can live under one imported root.
        let name = entry.strip_suffix(".js")?;
        for component in Path::new(name).components() {
            let std::path::Component::Normal(segment) = component else {
                return None;
            };
            dir.push(segment);
            if !directory(&dir) || !dir.canonicalize().ok()?.starts_with(&root) {
                return None;
            }
        }
    }
    let mut remaining = MAX_BYTES;
    let mut catalogs = Catalogs::new();
    for (index, item) in fs::read_dir(&dir).ok()?.enumerate() {
        budget.check().ok()?;
        if index >= MAX_ENTRIES {
            return None;
        }
        let item = item.ok()?;
        let path = item.path();
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let tag = path.file_stem()?.to_str()?;
        if tag.len() > 63
            || !tag
                .split(['-', '_'])
                .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric()))
        {
            continue;
        }
        if !item.file_type().ok()?.is_file() || !path.canonicalize().ok()?.starts_with(&root) {
            return None;
        }
        let file = CapturedFile::read(&path, remaining, budget).ok()?;
        if !file.identity.canonical_path.starts_with(&root) {
            return None;
        }
        remaining -= file.bytes.len();
        if let Ok(catalog) = serde_json::from_slice::<Catalog>(&file.bytes) {
            catalogs.insert(tag.to_owned(), catalog.0);
        }
    }
    Some(catalogs)
}
