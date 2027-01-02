# Translation memory snapshot format

Use [Translation Reference](manual-translation.md#share-a-translation-memory-across-projects)
to create an empty `.vsftm` file, attach an existing one, locate it after a
move or detach it. The Rust application library can validate, read and
replace snapshots. Approval and search remain separate work.
Opening a project, matching cues and saving subtitles never add records.

## Project links

A [project](projects.md#subtitle-languages) with a memory uses version 11.
Its translation context stores just the selected path and stable memory ID
under `memory`. A path inside the project folder is relative to that folder.
Each project keeps its own languages. A newer publication of the same memory
can serve both episodes. Relocation checks the ID, so choosing an unrelated
memory requires a separate attachment. Two backup copies with the same ID
can diverge. Check which file is current before selecting one.

A saved link can point to an offline file. Restoring the project keeps the
link without reading records or creating a replacement. Restore the missing
file or locate a verified copy. Recovery version 12 keeps absolute selected
and resolved names and the same memory ID. It does not back up the memory.
Keep a separate copy of the complete snapshot. Project and recovery files
can reveal filenames. Review packages contain no memory link or records.

Save As protects the memory’s selected and resolved filenames. If you
redirect a symbolic link to a missing file, that name is protected too.
Choose another name for the subtitle. Ordinary Save can still replace a
working subtitle that has a separate hard-linked reference. The reference
keeps its original bytes.

## Version 1

The file holds private dialogue. Keep the entire file together when making
an offline backup. No index or journal travels with it. Anyone with read
access can see the text. Treat every file as untrusted input.

Use the compact UTF-8 JSON Lines produced by
[`write_snapshot`](../crates/vsf-application/src/translation_memory.rs).
Each line ends with LF, including the last. No BOM, blank lines or trailing
bytes. The reader requires a byte-for-byte round trip through the v1 encoder,
including field order, string escaping and explicit nulls. Do not reformat
the file. The [wire tests](../crates/vsf-application/src/translation_memory/tests.rs)
pin example bytes. A change to those conventions needs a compatibility reader
or a new version. The reader checks the format and version before applying
v1 rules, so a future header can change other fields. If the version is
unsupported, keep the original and use a compatible reader to migrate a
separately verified copy.

The first line gives the format, version, publication and exact record count.
For example, an empty snapshot consists of this line alone.

```json
{"format":"vsfTranslationMemory","version":1,"publication":{"memoryId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","publicationId":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},"records":0}
```

IDs are nonzero 128-bit values in lowercase hexadecimal. The memory ID
follows the file across moves. The file adapter uses operating system randomness
for new memory IDs and a fresh publication ID for each replacement. Every record ID must be unique across
both [record types](../crates/vsf-application/src/translation_memory/records.rs).
Each carries a required source and target language in the direction and
casing used by [Translation Reference](manual-translation.md#set-the-subtitle-languages).
Keep regional variants and reverse directions separate.

- A `pair` represents one explicit approval. It holds an episode or series
  label, the reference byte SHA-256 and effective codec, the signed offset
  in milliseconds and the accepted target revision. Both sides carry the
  format (`srt`, `ass`, `ssa` or `vtt`) and one or more cues in file order.
  Preserve each zero-based position, cue ID, unshifted millisecond interval
  and raw text including markup. Add the offset to source times only when
  mapping to the target timeline. Mapped times can be negative. A cue ID or
  revision alone cannot identify a live document. ASS and SSA require 10 ms
  increments and literal `\N` hard breaks instead of physical newlines.
  SRT disallows blank lines inside a cue. WebVTT requires nondecreasing
  cue starts, no empty lines or literal `-->` in text, and strictly
  increasing internal timestamps inside the original interval.
- `speakers` is null when unavailable, an empty list when checked and absent,
  or ordered raw values with their origin. ASS and SSA keep `name` and
  `actor` separately. WebVTT can carry multiple `voice` values. SRT has no
  speaker fields. ASS and SSA names follow Translation Reference. Omit
  leading ASCII spaces and tabs, preserve trailing and Unicode whitespace,
  and reject commas and line breaks. Supplied WebVTT evidence must agree with
  the voice tags in order. Use null when markup makes identification
  unreliable.
- A `term` carries a source term, preferred translation and optional usage
  note. It never counts as a dialogue approval.

The codec enforces record identity. It cannot verify human intent. Approval
must check for repeats using direction, grouped evidence and provenance
before assigning IDs. Preserve alternatives with distinct IDs, retain the
chosen ID on correction and omit only selected IDs on removal. Never use
the source wording alone as a unique key.

## Reviewing groups in Rust

The [pair review module](../crates/vsf-application/src/translation_memory/review.rs)
prepares one proposal at a time. The desktop approval workflow is still pending.
Give `Review::propose` an accepted target snapshot, its revision, the reference,
confirmed offset, both subtitle languages and an episode or series label.
Choose positions on each side in file order. A translator can combine a split
or correct a match even when the times no longer overlap. The proposal keeps
only the selected cues. It never follows another timing link or selects a speaker
on the translator’s behalf. Ambiguous WebVTT markup leaves that cue’s speaker
evidence unavailable and preserves the raw text.

Build `review_index` once from a validated memory on a worker. It checks each
row against the captured bytes and skips glossary terms. Compare the ordered
raw cue texts, including markup, whitespace and cue boundaries. The source
language and target language must both match, including regional variants.

| Result | Meaning |
| --- | --- |
| New | No saved pair has the same source wording in this direction. |
| Alternative | The source wording matches, but the proposed target wording is different from every saved choice for it. |
| Same wording | Both sides match an existing pair, with different provenance. |
| Duplicate | Both sides and their stable provenance match an existing pair. |

Stable provenance includes the label, original reference digest and decoding,
offset, formats, source positions, original times and explicit speaker evidence.
Keep target positions, cue IDs and target revision in the record. Ignore them
when identifying repeats. For example, splitting an earlier target cue moves
later cues without changing their translations. Two identical target groups
at the same times with the same speakers can therefore count as a repeat
for the same source occurrence. Comparison hints never replace or remove
entries.

Pass the current ordered selection to `Index::compare_batch` on a worker.
Each result describes two independent comparisons. One checks the saved
snapshot. The other checks only earlier proposals in this selection. A
missing match means new source wording in that collection. For example,
if two identical groups have never been saved, both are new to the memory.
The second also points to the first proposal as a duplicate.

Each comparison returns one example. A duplicate takes priority over the
same wording from another occurrence, which takes priority over an
alternative. Ties use the first matching entry in file or selection order.
Use `reviewed_pair` on the captured memory to read the saved example,
including its ID. It checks the snapshot digest and rereads the indexed
row. The earlier proposal position is zero-based. Recompute the batch
after skipping, reordering or regrouping proposals. Cancellation discards
the entire result. Review at most 200,000 proposals at once. The size and
record limits for the resulting file still apply separately.

A proposal has no record ID. After explicit approval, `Proposal::approve`
takes a new ID and returns a record without writing it. The caller must
recheck the live document, revision, selected cues, reference, languages,
offset and memory version before publication. Discard stale or cancelled
reviews. Keep the existing file version guard for writes even if the
comparison index has a matching publication ID.

## Limits and failure handling

Allow at most 200,000 records, 128 MiB overall and 256 KiB per encoded line
including LF. Per side, allow 1–64 cues with 64 KiB of combined UTF-8 text
and speaker values. Each speaker value is limited to 4 KiB. A supplied list
can contain up to 64 voices. A null list omits evidence without limiting the
number of voice tags in the raw text. Episode labels allow 1 KiB, terms and
preferred translations 4 KiB each, notes 16 KiB. Reject oversize input in full.

Run on a worker and check cancellation between records. Opening validates
the entire stream, retaining only row locations and digests with the
publication and file digest. A lookup rereads and checks one row. The digest
detects changes relative to the captured bytes. It cannot authenticate a file
or detect a replacement at the original path.

## File publication and recovery

Use the [file adapter](../crates/vsf-application/src/translation_memory_file.rs)
on a worker in a trusted local directory. Include original and resolved
paths for all protected inputs, even ones that have since moved. Keep the
document and attachment current through commit. The adapter cannot check
whether the user approved the records or the project still points here.
If a protected source is a broken symlink, restore the target or relink
the source before saving. The writer cannot rule out a link to the memory
or its lock file.

- `Memory::create` publishes an empty snapshot only if the name is free.
  Existing files and dangling links are refused.
- `Memory::open` follows a link to an existing regular file. Read-only
  and multiply linked files are supported. An open reader keeps its captured
  file through a save. Reopen to see the new version. Retry an open that
  reports a change during replacement.
- `memory.version().replace(...)` takes a complete sequence of records.
  Stream unchanged rows with `memory.get(i)`. The writer holds the VSF
  save lease, flushes and syncs a private sibling and verifies it against the
  staged digest. A failed flush always cancels publication. It reopens the
  current destination and checks the original publication and digest. Before
  renaming, it checks the resolved paths, file identities, lengths and
  modification times, source aliases, link counts and write access again.
  An existing symlink stays in place. The resolved file is replaced.

If another VSF writer holds the lease, retry after it finishes. If the file
changed or moved, reopen it and review the intended changes against that
copy. For a read-only or multiply linked file, work on a separate writable
copy. Never overwrite malformed input. Restore a known good backup to a new
name and validate it before use. The sibling lock files contain no records.
Leave them in place so cooperating writers continue to use the same locks.

Cancellation is checked between records and before the final checks
and rename. That last step cannot be interrupted. An error or observed
cancellation discards the stage on normal unwind. A crash can leave a private temporary file. Keep the last verified
snapshot and backup. Once the rename succeeds, cancellation cannot undo it.
There is no guarantee of directory durability after power loss or protection
against uncooperative writers racing the final checks. Use a private folder.
Unix replacements start with owner-only permissions. Windows files inherit
directory permissions. Custom metadata on the old file is not copied.

Run the synthetic season check with
`cargo test --release --locked -p vsf-application --lib season_snapshot -- --ignored --nocapture`.
It measures staging and reopening 24,000 grouped pairs, including validation
and index construction. To include file sync, verification and replacement,
run `cargo test --release --locked -p vsf-application --lib season_file_publication -- --ignored --nocapture`.
The second measurement adds one pair by rewriting the verified rows.
Neither measurement simulates power loss or concurrent writers.
