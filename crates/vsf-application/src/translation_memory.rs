//! Portable translation memory snapshots. Run on a worker. This codec owns
//! neither the destination path nor publication, approval or editor state.
use crate::Result;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
};

mod records;
pub mod review;
pub use records::{ApprovedCue, Direction, Group, Pair, Record, Speaker, Term, valid_id};

#[cfg(test)]
mod tests;

const FORMAT: &str = "vsfTranslationMemory";
const VERSION: u32 = 1;
pub(crate) const MAX_BYTES: u64 = 128 * 1024 * 1024;
const MAX_LINE: usize = 256 * 1024;
const MAX_RECORDS: usize = 200_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Publication {
    pub memory_id: String,
    pub publication_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Header {
    format: String,
    version: u32,
    publication: Publication,
    records: usize,
}

impl Header {
    fn read(line: &[u8]) -> Result<Self> {
        // Future versions may change every field except the format discriminator.
        // Inspect it before requiring the exact v1 fields and canonical bytes.
        #[derive(Deserialize)]
        struct Version {
            format: String,
            version: u32,
        }
        const MALFORMED: &str = "Malformed translation memory line";
        let text = std::str::from_utf8(line).map_err(|_| MALFORMED)?;
        // Serde also accepts positional arrays for structs. Require a JSON object.
        if !text.trim_ascii_start().starts_with('{') {
            return Err(MALFORMED.into());
        }
        let version: Version = serde_json::from_str(text).map_err(|_| MALFORMED)?;
        if version.format != FORMAT {
            return Err("Expected a VSF translation memory".into());
        }
        if version.version != VERSION {
            return Err("Unsupported translation memory version".into());
        }
        decode(line)
    }

    fn validate(&self) -> Result<()> {
        let Publication {
            memory_id,
            publication_id,
        } = &self.publication;
        if !records::valid_id(memory_id)
            || !records::valid_id(publication_id)
            || memory_id == publication_id
        {
            return Err("Invalid translation memory or publication ID".into());
        }
        if self.records > MAX_RECORDS {
            return Err("Translation memory exceeds 200,000 records".into());
        }
        Ok(())
    }
}

struct Location {
    offset: u64,
    length: usize,
    digest: [u8; 32],
}

/// A disposable index tied to one open stream. No dialogue is cached.
pub struct Snapshot<R> {
    reader: R,
    publication: Publication,
    digest: [u8; 32],
    rows: Vec<Location>,
}

impl<R: Read + Seek> Snapshot<R> {
    /// Validate the whole input before making any records available.
    pub fn open(mut reader: R, mut checkpoint: impl FnMut() -> Result<()>) -> Result<Self> {
        checkpoint()?;
        reader
            .rewind()
            .map_err(|_| "Cannot rewind translation memory")?;
        let mut input = BufReader::new(reader);
        let mut line = Vec::new();
        let mut offset = 0;
        read_line(&mut input, &mut line, &mut offset)?;
        let header = Header::read(&line)?;
        header.validate()?;
        let mut hash = Sha256::new();
        hash.update(&line);
        let mut ids = HashSet::new();
        let mut rows = Vec::new();
        for index in 0..header.records {
            checkpoint()?;
            let start = offset;
            read_line(&mut input, &mut line, &mut offset)?;
            let record: Record = decode(&line)?;
            record
                .validate(&mut ids)
                .map_err(|e| format!("Record {}. {e}", index + 1))?;
            hash.update(&line);
            rows.push(Location {
                offset: start,
                length: line.len(),
                digest: Sha256::digest(&line).into(),
            });
        }
        loop {
            match input.fill_buf() {
                Ok([]) => break,
                Ok(_) => return Err("Unexpected data after translation memory records".into()),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => checkpoint()?,
                Err(_) => return Err("Cannot check end of translation memory".into()),
            }
        }
        checkpoint()?;
        Ok(Self {
            reader: input.into_inner(),
            publication: header.publication,
            digest: hash.finalize().into(),
            rows,
        })
    }

    pub fn publication(&self) -> &Publication {
        &self.publication
    }

    /// SHA-256 at validation time. A writer must recheck the current file
    /// under its lease even when all requested records still match.
    pub fn digest(&self) -> [u8; 32] {
        self.digest
    }

    pub fn record_count(&self) -> usize {
        self.rows.len()
    }

    /// Retrieve one validated row by zero-based position. A file descriptor
    /// may outlive a rename and its contents may have been edited in place.
    pub fn get(&mut self, index: usize) -> Result<Record> {
        let row = self
            .rows
            .get(index)
            .ok_or("Unknown translation memory record")?;
        let mut line = vec![0; row.length];
        self.reader
            .seek(SeekFrom::Start(row.offset))
            .and_then(|_| self.reader.read_exact(&mut line))
            .map_err(|_| "Cannot reread translation memory record")?;
        if <[u8; 32]>::from(Sha256::digest(&line)) != row.digest {
            return Err("Translation memory record changed. Reopen the memory.".into());
        }
        decode(&line)
    }
}

fn read_line(input: &mut impl BufRead, line: &mut Vec<u8>, offset: &mut u64) -> Result<()> {
    line.clear();
    input
        .take(MAX_LINE as u64 + 1)
        .read_until(b'\n', line)
        .map_err(|_| "Cannot read translation memory")?;
    check_size(offset, line.len())?;
    if !line.ends_with(b"\n") {
        return Err("Incomplete translation memory line".into());
    }
    Ok(())
}

fn check_size(offset: &mut u64, length: usize) -> Result<()> {
    if length > MAX_LINE {
        return Err("Translation memory line exceeds 256 KiB".into());
    }
    *offset += length as u64;
    if *offset > MAX_BYTES {
        return Err("Translation memory exceeds 128 MiB".into());
    }
    Ok(())
}

fn encode(value: &impl Serialize) -> Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec(value).map_err(|_| "Cannot encode translation memory")?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn decode<T: DeserializeOwned + Serialize>(line: &[u8]) -> Result<T> {
    // Never put private text or unknown field names in an error. Require the
    // v1 wire form so a rewrite cannot silently normalize another spelling.
    let value: T = serde_json::from_slice(line).map_err(|_| "Malformed translation memory line")?;
    if encode(&value)? != line {
        return Err("Expected a canonical translation memory line".into());
    }
    Ok(value)
}

/// Write only to a new private staging stream. Discard it on any error,
/// including cancellation. The caller must sync and verify before publication.
pub fn write_snapshot(
    mut stage: impl Write,
    publication: Publication,
    mut records: impl ExactSizeIterator<Item = Result<Record>>,
    mut checkpoint: impl FnMut() -> Result<()>,
) -> Result<[u8; 32]> {
    checkpoint()?;
    let header = Header {
        format: FORMAT.into(),
        version: VERSION,
        publication,
        records: records.len(),
    };
    header.validate()?;
    let mut hash = Sha256::new();
    let mut offset = 0;
    let mut append = |line: Vec<u8>| -> Result<()> {
        check_size(&mut offset, line.len())?;
        stage
            .write_all(&line)
            .map_err(|_| "Cannot stage translation memory")?;
        hash.update(line);
        Ok(())
    };
    append(encode(&header)?)?;
    let mut ids = HashSet::new();
    for _ in 0..header.records {
        checkpoint()?;
        let record = records
            .next()
            .ok_or("Missing translation memory record")??;
        record.validate(&mut ids)?;
        append(encode(&record)?)?;
    }
    if records.next().is_some() {
        return Err("Unexpected additional translation memory record".into());
    }
    stage
        .flush()
        .map_err(|_| "Cannot flush staged translation memory")?;
    checkpoint()?;
    Ok(hash.finalize().into())
}
