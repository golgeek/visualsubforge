# Check a binary EBU STL file

```sh
vsf check --subtitles captions.stl
vsf check --subtitles captions.stl --json
vsf check --subtitles captions.stl --profile delivery.json --last-picture 01:45:00:00 --json
```

`vsf check` selects the binary checker by the final `.stl` extension, regardless
of case. For text files, use an authoring profile instead. `--encoding` is for
text only. The binary checker reads one regular file of at most
16 MiB. It inspects the original bytes without importing, converting or
rewriting subtitles. It needs no video, desktop settings or media tools.

## Reading the structural result (no profile)

| Exit | JSON `status` | Meaning |
| --- | --- | --- |
| 0 | `passed` | No findings in the checked profile. |
| 1 | `failed` | The checker found a structural or profile error. |
| 3 | `incomplete` | The file uses features the checker cannot fully assess. Check `errors` too. |

Only `0` is a pass. Unsupported features take precedence over findings, even
if the diagnostic list is full. Invalid arguments or input limits (`2`), I/O
failures (`5`) and cancellation (`130`) are operational failures; do not rely
on a report in those cases.

`--json` writes one object to standard output (`schema_version: 1`). Use
`code`, `field` and `offset` for automation, not the human-readable `message`.
Offsets start at byte zero and can point to the end of a truncated file.
`block` is the physical TTI block number starting at one, not the subtitle
number. It is `null` for header diagnostics. For example, an `open_attribute`
at offset `1040` is at the start of the first block's text field. The first
100 diagnostics are listed. `omitted` counts the rest; `errors` and
`unsupported` include them. Counts and maxima describe only what was inspected,
not an estimate for missing or skipped data.

## Optional delivery profile

`--profile` reads a separate UTF-8 JSON object (regular file, at most 64 KiB).
It is not a `.vsfpreset`. Only `schema_version` (1) and `fps` (25 or 30) are
required. Omit a key to skip its check. Unknown, duplicated, null and invalid
values are argument errors (2); unreadable files are I/O errors (5).

```json
{
  "schema_version": 1,
  "fps": 25,
  "language": "09",
  "display_rows": 23,
  "programme_start": "01:00:00:00",
  "require_programme_title": true,
  "require_episode_title": false,
  "require_revision_number": true,
  "require_country": true,
  "max_characters": 36,
  "max_lines": 2,
  "require_double_height": true,
  "allowed_colours": ["white", "yellow"],
  "allowed_accents": "éèêë",
  "reject_markup": true,
  "warn_typographic_quotes": true,
  "warn_cps_above": 18,
  "min_tail_frames": 25
}
```

These are example limits, not the rules of any particular broadcaster.

- `language` is an LC code (two hex digits, 00–2B or 45–7F). `display_rows`
  checks MNR (1–23), not the number of lines of text. `programme_start`
  checks TCP, not TCF, using absolute same-day `HH:MM:SS:FF`. Title switches
  check for nonblank OPT and OET, not their editorial correctness.
- `require_revision_number` and `require_country` independently reject blank
  RN and CO fields. Both default to false. Enable them for a recipient that
  requires these fields, for example when validating STLXML with the IRT schema.
  The checker does not choose a revision or a country, verify their editorial
  meaning, or establish XML schema compliance. Older builds reject the new keys.
- `max_characters` (1–40) counts displayed characters including interior
  spaces, not encoded bytes, spacing controls, layout outside explicit boxes
  or the MNC declaration. `max_lines` (1–23) counts lines with visible text;
  the lower half of a double-height line is not a second line. Height and
  colour are checked on visible non-space glyphs, white by default per line.
- `allowed_colours` is a nonempty selection of red, green, yellow, blue,
  magenta, cyan and white. `allowed_accents` is a string of unique precomposed
  letters supported as CCT 00 accent pairs (empty means no pairs). It is
  case-sensitive and does not limit unaccented characters or punctuation.
- `reject_markup` flags common literal `i`, `b`, `u`, `s`, `font`, `span`
  and `br` tags, not arbitrary markup. `warn_typographic_quotes` flags
  A9, AA, B9 or BA once per displayed line. `warn_cps_above` (1–255)
  compares the total displayed characters to the duration in frames, at
  the actual file cadence, without rounding. Neither warning alone fails.
- `min_tail_frames` (0 to less than one day) compares the last TCO with
  `--last-picture`, the absolute timecode of the last useful **frame**, not
  the duration or the first frame after the programme. A margin equal to
  the minimum passes. A last picture without this rule is an argument error.
  No end is inferred from the file. The tail is unavailable if the structural
  check fails, coverage is incomplete or the cadence is not the expected one.

With a profile, JSON schema 2 contains the overall `status`, the unchanged
schema 1 report under `structure`, and a separate `delivery` object. Inspect
**both** diagnostic lists (each capped independently at 100 with exact totals).
Delivery diagnostics give severity, code, field, byte offset and, where
available, one-based block, stored subtitle number, start timecode and
one-based text line. `colour_lines` uses indices 1–7 in the order above;
index 0 is unused. A line with multiple colours counts once per colour.
`tail` is `not_requested`, `missing_last_picture`, `unavailable` or `checked`;
only the last includes a numeric `tail_frames`.

Unsupported structure still returns 3. Otherwise any structural or delivery
error returns 1, even when a last picture is missing. Without errors, a
required but unverified tail returns 3. Only a complete check without errors
returns 0. No result certifies synchronization, editorial choices or acceptance.

## Checked structural subset

The target is one timed group on one disk, `STL25.01` or `STL30.01`, Level-1
teletext (`DSC=1`), Latin (`CCT=00`), one non-cumulative, non-comment block
per subtitle. A pass is **not** a broadcast certification or a rendering test.

- **Framing.** The checker reads a 1,024-byte General Subtitle Information
  (GSI) header and counts complete 128-byte Text and Timing Information (TTI)
  blocks independently of the header. `blocks`, `subtitles` and `groups` count
  physical blocks, final blocks (`EBN=FF`) and distinct group numbers. It
  compares these with `TNB`, `TNS` and `TNG` on a single disk. A missing or
  partial block is a finding. More than 99,999 blocks cannot fit in `TNB`.
- **Header.** Checks include code page, format, language code, decimal fields,
  dates when supplied, disk numbering and space padding. The user-defined
  area is opaque. For `CO`, three spaces mean unused. VSF accepts ASCII case
  variants of the ISO alpha-3 codes in its [UN M49](https://unstats.un.org/unsd/methodology/m49/overview/)
  snapshot and the country entries in EBU Appendix 4. It excludes bracketed
  aliases, private-use ranges and the escape code `OOO`. The lookup is local.
- **Sequence and timing.** Subtitle numbers are read little-endian and must
  advance by one; the first number is not fixed. With `TCS=1`, GSI times are
  ASCII `HHMMSSFF`, while TTI times are four binary values. `fps` is 25 or 30
  according to the format, or `null` if unknown. The first in-cue (`TCF`)
  refers to the whole list. Only on disk one is it compared with the first
  block's start (`TCI`); later disks still get timecode range checks.
  VSF assumes one day, a programme start no later than the first in-cue,
  positive durations and no overlap. Adjacent endpoints are allowed. There is
  no midnight rollover or drop-frame inference.

## Text and layout

The 112-byte text field uses `8A` for line breaks and `8F` for termination and
all remaining padding. The following maxima are independent:

| JSON field | Measurement |
| --- | --- |
| `max_row_bytes` | Bytes before justification, including controls and margins, excluding line breaks and padding. |
| `max_row_characters` | Displayed characters including retained spaces, checked against `MNC`. A supported floating accent and base count as one. |
| `max_row_cells` | Teletext cells including spacing controls and characters outside boxes, checked against 40. |
| `max_rows` | Single-height rows occupied by a subtitle, checked against `MNR` and the space from `VP` through row 23. |

For example, `0D 03 45 74 C2 65` encodes double-height yellow **Eté**:
six bytes, three characters, five cells and two display rows. `01`–`07` select
alpha colours. `0C` and `0D` select normal and double height. `80`–`85` are
open-subtitle attributes, not teletext controls. They count as bytes, not
cells. Each still fails QC at its original byte offset. The editor can retain
`80`/`81` (italics) for review. It ignores these toggles when trimming justified
margins and previewing placement; removing them requires an explicit choice.
For example, `0D 80` followed by 38 letters and `81` takes 41 bytes but only
39 cells. A genuine overflow above 40 cells still blocks import.

VSF uses these presentation conventions when checking an exchange file:

- `JC=0` preserves margins. `JC=1`, `2` or `3` ignores leading and trailing
  `20` spaces on each row before measuring layout. Each row starts at normal
  height. After a double-height row, one row empty after justification can
  represent the lower half. This accommodates both one and two `8A` separators
  without guessing height from blank rows alone.
- If a subtitle contains a start-box control, each row begins outside a box.
  Only boxed text contributes to displayed characters. Controls outside a box
  can still affect its contents. VSF checks consecutive `0B 0B` and `0A 0A`
  pairs; at the right edge a box can end with one or no end control. With no
  explicit boxes, VSF measures the text as supplied, without reserving cells
  for a downstream inserter. It requires visible content somewhere in each
  subtitle; spaces, non-breaking spaces and soft hyphens alone do not qualify.

## Limits and references

Multiple disks or groups, extensions (including user data), comments,
cumulative subtitles, unused timecodes, other defined display modes or
character tables, national code pages or language assignments, and unhandled
controls such as mosaics can yield `incomplete`. VSF does not assemble these
lists, decode all ISO 6937 combinations or simulate receivers. It checks a
subset of accent/letter pairs and flags malformed pairs. Without an explicit delivery profile it does not assess reading speed or
customer-specific limits. It never evaluates colour semantics or video sync.

- [EBU Tech 3264-E](https://tech.ebu.ch/docs/tech/tech3264.pdf), §§4–5,
  pp. 4–14, for file structure, timing and controls; Appendix 2, pp. 19 and 24,
  for Latin text and teletext; Appendices 3–4 for language and country codes.
- [ETSI EN 300 706 V1.2.1](https://www.etsi.org/deliver/etsi_en/300700_300799/300706/01.02.01_60/en_300706v010201p.pdf),
  §12, Table 26 and §G.3.1, for spacing attributes and box visibility.
- [EBU Tech 3360](https://tech.ebu.ch/docs/tech/tech3360.pdf), pp. 17, 21 and
  56–57, for teletext output and differing line-break conventions. This is
  mapping guidance, not an additional STL file specification.
